import express, { Response } from "express";
import mongoose from "mongoose";
import { httpResponse } from "../lib/httpResponse.ts";
import { requireAuth, AuthedRequest } from "../middleware/requireAuth.ts";
import Belonging from "../models/belonging.ts";
import User from "../models/user.ts";
import Transfer from "../models/transfer.ts";
import BelongingEvent from "../models/belongingEvent.ts";
import Grant from "../models/grant.ts";

const router = express.Router();

function isValidEmail(email: unknown): email is string {
  if (typeof email !== "string") return false;
  const e = email.trim().toLowerCase();
  if (!e) return false;
  // "valid-ish" check: something@something.tld
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

function toObjectId(id: unknown): mongoose.Types.ObjectId | null {
  if (typeof id !== "string" || !mongoose.isValidObjectId(id)) return null;
  return new mongoose.Types.ObjectId(id);
}

async function userSnapshot(userId: mongoose.Types.ObjectId | string) {
  const u = await User.findById(userId).select("name email");
  if (!u) return null;
  return {
    id: String(u._id),
    name: u.name || "",
    email: u.email || "",
  };
}

async function upsertTransferHistoryEvent(params: {
  belongingId: mongoose.Types.ObjectId;
  transferId: mongoose.Types.ObjectId;
  type:
    | "belonging.transfer.requested"
    | "belonging.transfer.accepted"
    | "belonging.transfer.declined"
    | "belonging.transfer.cancelled";
  actorId: string;
  fromUserId: mongoose.Types.ObjectId | string;
  toUserId: mongoose.Types.ObjectId | string;
  note?: string;
}) {
  const [fromUser, toUser] = await Promise.all([
    userSnapshot(params.fromUserId),
    userSnapshot(params.toUserId),
  ]);
  if (!fromUser || !toUser) return;

  // One event per transfer. Starts as "requested" and is updated to accepted/declined.
  await BelongingEvent.findOneAndUpdate(
    {
      belonging: params.belongingId,
      "metadata.transferId": String(params.transferId),
    },
    {
      $set: {
        type: params.type,
        actor: params.actorId,
        "metadata.transferId": String(params.transferId),
        "metadata.note": typeof params.note === "string" ? params.note : "",
        "metadata.fromUser": fromUser,
        "metadata.toUser": toUser,
        "metadata.source": "manual",
      },
    },
    { upsert: true, setDefaultsOnInsert: true },
  );
}

/**
 * POST /transfers
 * body: { belongingId: string, toEmail: string, note?: string, historyNote?: string, vault?: { historyNote?: string } }
 */
router.post("/", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const belongingId = toObjectId(
      (req.body as { belongingId?: unknown }).belongingId,
    );
    const toEmail = (req.body as { toEmail?: unknown }).toEmail;
    const body = req.body as {
      note?: unknown;
      historyNote?: unknown;
      vault?: unknown;
    };
    const vaultHistoryNote =
      body.vault && typeof body.vault === "object" && !Array.isArray(body.vault)
        ? (body.vault as Record<string, unknown>).historyNote
        : undefined;
    const note = body.note ?? body.historyNote ?? vaultHistoryNote;

    if (!belongingId) {
      return httpResponse(400, "Invalid belongingId", {}, res);
    }
    if (!isValidEmail(toEmail)) {
      return httpResponse(400, "Invalid toEmail", {}, res);
    }
    if (note !== undefined && typeof note !== "string") {
      return httpResponse(400, "Invalid note", {}, res);
    }
    const noteNormalized =
      typeof note === "string" ? note.trim().slice(0, 500) : "";

    const fromUserId = req.userId!;
    const sender = await User.findById(fromUserId).select("email");
    if (!sender) return httpResponse(401, "Invalid credentials", {}, res);

    if (sender.email.toLowerCase() === toEmail.trim().toLowerCase()) {
      return httpResponse(400, "Cannot transfer to self", {}, res);
    }

    const recipient = await User.findOne({ email: toEmail.trim().toLowerCase() }).select("_id email");
    if (!recipient) return httpResponse(404, "Recipient not found", {}, res);

    const belonging = await Belonging.findById(belongingId);
    if (!belonging) return httpResponse(404, "Belonging not found", {}, res);

    if (String(belonging.owner) !== String(fromUserId)) {
      return httpResponse(403, "Not allowed", {}, res);
    }

    const existingPending = await Transfer.findOne({
      belongingId,
      status: "pending",
    });
    if (existingPending) {
      return httpResponse(409, "Transfer already pending", {}, res);
    }

    const request = await Transfer.create({
      belongingId,
      fromUser: fromUserId,
      toUser: recipient._id,
      status: "pending",
      title: belonging.title || "",
      photoUrl: belonging.photoUrl || "",
      chipUid: belonging.chipUid || "",
      note: noteNormalized,
    });

    await upsertTransferHistoryEvent({
      belongingId: belonging._id,
      transferId: request._id,
      type: "belonging.transfer.requested",
      actorId: fromUserId,
      fromUserId,
      toUserId: recipient._id,
      note: noteNormalized,
    });

    return httpResponse(201, "Transfer created", { request }, res);
  } catch (error) {
    console.error("Create transfer error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/** GET /transfers/incoming */
router.get("/incoming", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const requests = await Transfer.find({ toUser: req.userId })
      .populate("fromUser", "name email")
      .sort({ createdAt: -1 });
    return httpResponse(200, "Incoming transfers", { requests }, res);
  } catch (error) {
    console.error("Incoming transfers error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/** GET /transfers/outgoing */
router.get("/outgoing", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const requests = await Transfer.find({ fromUser: req.userId })
      .populate("toUser", "name email")
      .sort({ createdAt: -1 });
    return httpResponse(200, "Outgoing transfers", { requests }, res);
  } catch (error) {
    console.error("Outgoing transfers error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/**
 * POST /transfers/outgoing/seen
 * body: { ids: string[] }
 * Marks accepted/declined outgoing transfers as seen by sender.
 */
router.post(
  "/outgoing/seen",
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const ids = (req.body as { ids?: unknown }).ids;
      if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) {
        return httpResponse(400, "Invalid ids", {}, res);
      }
      const objectIds = ids
        .filter((id) => mongoose.isValidObjectId(id))
        .map((id) => new mongoose.Types.ObjectId(id));

      if (objectIds.length === 0) {
        return httpResponse(200, "Seen updated", { ok: true }, res);
      }

      await Transfer.updateMany(
        {
          _id: { $in: objectIds },
          fromUser: req.userId,
          status: { $in: ["accepted", "declined"] },
          seenBySenderAt: null,
        },
        { $set: { seenBySenderAt: new Date() } },
      );

      return httpResponse(200, "Seen updated", { ok: true }, res);
    } catch (error) {
      console.error("Outgoing seen error:", error);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

async function loadRequestOr404(id: string, res: Response) {
  if (!mongoose.isValidObjectId(id)) {
    httpResponse(400, "Invalid id", {}, res);
    return null;
  }
  const request = await Transfer.findById(id);
  if (!request) {
    httpResponse(404, "Transfer request not found", {}, res);
    return null;
  }
  return request;
}

/** POST /transfers/:id/accept */
router.post("/:id/accept", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const request = await loadRequestOr404(req.params.id, res);
    if (!request) return;

    if (String(request.toUser) !== String(req.userId)) {
      return httpResponse(403, "Not allowed", {}, res);
    }
    if (request.status !== "pending") {
      return httpResponse(409, "Transfer is not pending", { request }, res);
    }

    const belonging = await Belonging.findById(request.belongingId);
    if (!belonging) return httpResponse(404, "Belonging not found", {}, res);

    belonging.owner = request.toUser;
    try {
      await belonging.save();
    } catch (error) {
      if (error instanceof mongoose.Error.VersionError) {
        return httpResponse(409, "Belonging was updated by someone else", {}, res);
      }
      throw error;
    }

    // New owner must not remain a grant recipient on the same item (owner only, not collaborator).
    const now = new Date();
    await Grant.updateMany(
      {
        belongingId: belonging._id,
        toUser: request.toUser,
        status: { $in: ["pending", "active"] },
      },
      {
        $set: {
          status: "revoked",
          revokedAt: now,
        },
      },
    );

    await upsertTransferHistoryEvent({
      belongingId: belonging._id,
      transferId: request._id,
      type: "belonging.transfer.accepted",
      actorId: req.userId!,
      fromUserId: request.fromUser,
      toUserId: request.toUser,
      note: typeof request.note === "string" ? request.note : "",
    });

    request.status = "accepted";
    request.respondedAt = new Date();
    // Recipient has effectively "seen" it by acting on it.
    request.seenByRecipientAt = new Date();
    await request.save();

    return httpResponse(200, "Transfer accepted", { request }, res);
  } catch (error) {
    console.error("Accept transfer error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/** POST /transfers/:id/decline */
router.post("/:id/decline", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const request = await loadRequestOr404(req.params.id, res);
    if (!request) return;

    if (String(request.toUser) !== String(req.userId)) {
      return httpResponse(403, "Not allowed", {}, res);
    }
    if (request.status !== "pending") {
      return httpResponse(409, "Transfer is not pending", { request }, res);
    }

    request.status = "declined";
    request.respondedAt = new Date();
    request.seenByRecipientAt = new Date();
    await request.save();

    const belonging = await Belonging.findById(request.belongingId);
    if (belonging) {
      await upsertTransferHistoryEvent({
        belongingId: belonging._id,
        transferId: request._id,
        type: "belonging.transfer.declined",
        actorId: req.userId!,
        fromUserId: request.fromUser,
        toUserId: request.toUser,
        note: typeof request.note === "string" ? request.note : "",
      });
    }

    return httpResponse(200, "Transfer declined", { request }, res);
  } catch (error) {
    console.error("Decline transfer error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/** POST /transfers/:id/cancel (sender only) */
router.post("/:id/cancel", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const request = await loadRequestOr404(req.params.id, res);
    if (!request) return;

    if (String(request.fromUser) !== String(req.userId)) {
      return httpResponse(403, "Not allowed", {}, res);
    }
    if (request.status !== "pending") {
      return httpResponse(409, "Transfer is not pending", { request }, res);
    }

    request.status = "cancelled";
    request.respondedAt = new Date();
    // Sender has effectively "seen" it by acting on it.
    request.seenBySenderAt = new Date();
    await request.save();

    // Cancelled transfers should not show up in belonging history.
    await BelongingEvent.deleteOne({
      belonging: request.belongingId,
      "metadata.transferId": String(request._id),
    });

    return httpResponse(200, "Transfer cancelled", { request }, res);
  } catch (error) {
    console.error("Cancel transfer error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

export default router;

