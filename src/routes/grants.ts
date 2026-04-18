import express, { Response } from "express";
import mongoose from "mongoose";
import { requireAuth, AuthedRequest } from "../middleware/requireAuth.ts";
import { httpResponse } from "../lib/httpResponse.ts";
import Belonging from "../models/belonging.ts";
import User from "../models/user.ts";
import Grant from "../models/grant.ts";
import BelongingEvent from "../models/belongingEvent.ts";

const router = express.Router();

type GrantHistoryEventType =
  | "belonging.grant.created"
  | "belonging.grant.accepted"
  | "belonging.grant.declined"
  | "belonging.grant.revoked"
  | "belonging.grant.invite_cancelled";

async function userSnapshotForEvent(userId: mongoose.Types.ObjectId | string) {
  const u = await User.findById(userId).select("name email");
  if (!u) {
    return { id: String(userId), name: "", email: "" };
  }
  return {
    id: String(u._id),
    name: u.name || "",
    email: u.email || "",
  };
}

async function writeGrantBelongingEvent(params: {
  belongingId: mongoose.Types.ObjectId;
  actorId: string;
  type: GrantHistoryEventType;
  fromUserId: mongoose.Types.ObjectId | string;
  toUserId: mongoose.Types.ObjectId | string;
  grantId: string;
}) {
  const [fromUser, toUser] = await Promise.all([
    userSnapshotForEvent(params.fromUserId),
    userSnapshotForEvent(params.toUserId),
  ]);
  await BelongingEvent.create({
    belonging: params.belongingId,
    type: params.type,
    actor: params.actorId,
    metadata: {
      source: "grant",
      grantId: params.grantId,
      fromUser,
      toUser,
    },
  });
}

function isValidEmail(email: unknown): email is string {
  if (typeof email !== "string") return false;
  const e = email.trim().toLowerCase();
  if (!e) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

/**
 * POST /grants
 * body: { belongingId: string, toEmail: string, chipUid: string }
 */
router.post("/", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const belongingIdRaw = (req.body as { belongingId?: unknown }).belongingId;
    const chipUid = (req.body as { chipUid?: unknown }).chipUid;
    const toEmail = (req.body as { toEmail?: unknown }).toEmail;

    if (
      typeof belongingIdRaw !== "string" ||
      !mongoose.isValidObjectId(belongingIdRaw)
    ) {
      return httpResponse(400, "Invalid belongingId", {}, res);
    }
    if (typeof chipUid !== "string" || !chipUid.trim()) {
      return httpResponse(400, "Invalid chipUid", {}, res);
    }
    if (!isValidEmail(toEmail)) {
      return httpResponse(400, "Invalid toEmail", {}, res);
    }

    const belonging = await Belonging.findById(belongingIdRaw);
    if (!belonging) return httpResponse(404, "Belonging not found", {}, res);

    if (String(belonging.owner) !== String(req.userId)) {
      return httpResponse(403, "Not allowed", {}, res);
    }

    if (String(belonging.chipUid) !== chipUid.trim()) {
      return httpResponse(400, "chipUid does not match belonging", {}, res);
    }

    const recipient = await User.findOne({
      email: toEmail.trim().toLowerCase(),
    }).select("_id name email");
    if (!recipient) return httpResponse(404, "Recipient not found", {}, res);

    if (String(recipient._id) === String(req.userId)) {
      return httpResponse(400, "Cannot grant to self", {}, res);
    }

    const existing = await Grant.findOne({
      belongingId: belonging._id,
      toUser: recipient._id,
      status: { $in: ["pending", "active"] },
    });
    if (existing) {
      return httpResponse(200, "ok", { grant: existing }, res);
    }

    const grant = await Grant.create({
      belongingId: belonging._id,
      fromUser: req.userId,
      toUser: recipient._id,
      status: "pending",
    });

    await writeGrantBelongingEvent({
      belongingId: belonging._id,
      actorId: req.userId!,
      type: "belonging.grant.created",
      fromUserId: req.userId!,
      toUserId: recipient._id,
      grantId: String(grant._id),
    });

    return httpResponse(201, "ok", { grant }, res);
  } catch (error) {
    // If two requests race, return the existing pending/active grant (idempotent).
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: unknown }).code === 11000
    ) {
      try {
        const belongingIdRaw = (req.body as { belongingId?: unknown })
          .belongingId;
        const toEmail = (req.body as { toEmail?: unknown }).toEmail;
        if (
          typeof belongingIdRaw === "string" &&
          mongoose.isValidObjectId(belongingIdRaw) &&
          isValidEmail(toEmail)
        ) {
          const recipient = await User.findOne({
            email: toEmail.trim().toLowerCase(),
          }).select("_id");
          if (recipient) {
            const existing = await Grant.findOne({
              belongingId: new mongoose.Types.ObjectId(belongingIdRaw),
              toUser: recipient._id,
              status: { $in: ["pending", "active"] },
            });
            if (existing) return httpResponse(200, "ok", { grant: existing }, res);
          }
        }
      } catch {
        // fallthrough to 500
      }
    }
    console.error("Create grant error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/**
 * GET /grants/incoming
 * - Pending invites where toUser = me
 * - Recent revoked grants where toUser = me (so recipients can see "access removed"
 *   when the owner revokes; client excludes self-unsubscribe via selfRevokedGrantIds)
 *
 * Query:
 * - includeRevoked=true|false (default true)
 * - revokedWithinDays=1..90 (default 30) — only revoked with revokedAt >= now - N days
 */
router.get("/incoming", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const includeRevokedRaw = req.query.includeRevoked;
    const includeRevoked =
      includeRevokedRaw === undefined ||
      includeRevokedRaw === null ||
      String(includeRevokedRaw).toLowerCase() === "true" ||
      String(includeRevokedRaw) === "1";

    let revokedWithinDays = 30;
    const daysRaw = req.query.revokedWithinDays;
    if (typeof daysRaw === "string" && daysRaw.trim() !== "") {
      const n = Number(daysRaw);
      if (Number.isFinite(n) && Number.isInteger(n) && n >= 1 && n <= 90) {
        revokedWithinDays = n;
      }
    }

    const pending = await Grant.find({ toUser: req.userId, status: "pending" })
      .populate("fromUser", "name email imageUrl")
      .populate("belongingId", "title photoUrl chipUid")
      .sort({ createdAt: -1 })
      .exec();

    let revoked: typeof pending = [];
    if (includeRevoked) {
      const since = new Date(
        Date.now() - revokedWithinDays * 24 * 60 * 60 * 1000,
      );
      revoked = await Grant.find({
        toUser: req.userId,
        status: "revoked",
        revokedAt: { $gte: since, $ne: null },
      })
        .populate("fromUser", "name email imageUrl")
        .populate("belongingId", "title photoUrl chipUid")
        .sort({ revokedAt: -1 })
        .exec();
    }

    const activityTime = (g: (typeof pending)[0]) => {
      const r = g.revokedAt;
      const p = g.respondedAt;
      const u = g.updatedAt;
      const c = g.createdAt;
      const d = r || p || u || c;
      return d instanceof Date ? d.getTime() : 0;
    };

    const merged = [...pending, ...revoked].sort(
      (a, b) => activityTime(b) - activityTime(a),
    );

    // Return both `requests` and `grants` to match different client expectations.
    return httpResponse(200, "ok", { requests: merged, grants: merged }, res);
  } catch (error) {
    console.error("Incoming grants error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/**
 * GET /grants/outgoing
 * Requests created by me (any status)
 */
router.get("/outgoing", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const grants = await Grant.find({ fromUser: req.userId })
      .populate("toUser", "name email imageUrl")
      .populate("belongingId", "title photoUrl chipUid")
      .sort({ createdAt: -1 });
    return httpResponse(200, "ok", { requests: grants, grants }, res);
  } catch (error) {
    console.error("Outgoing grants error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/**
 * POST /grants/:id/accept
 * Recipient-only: pending -> active
 */
router.post("/:id/accept", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return httpResponse(400, "Invalid id", {}, res);
    }

    const grant = await Grant.findById(id);
    if (!grant) return httpResponse(404, "Grant not found", {}, res);

    if (String(grant.toUser) !== String(req.userId)) {
      return httpResponse(403, "Only the grant recipient can accept this invite", {}, res);
    }
    if (grant.status !== "pending") {
      return httpResponse(
        409,
        "Grant is not pending; it may have already been accepted or cancelled",
        { grant },
        res,
      );
    }

    grant.status = "active";
    grant.respondedAt = new Date();
    await grant.save();

    await writeGrantBelongingEvent({
      belongingId: grant.belongingId,
      actorId: req.userId!,
      type: "belonging.grant.accepted",
      fromUserId: grant.fromUser,
      toUserId: grant.toUser,
      grantId: String(grant._id),
    });

    return httpResponse(200, "ok", { grant }, res);
  } catch (error) {
    console.error("Accept grant error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/**
 * POST /grants/:id/decline
 * Recipient-only: pending -> declined
 */
router.post("/:id/decline", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return httpResponse(400, "Invalid id", {}, res);
    }

    const grant = await Grant.findById(id);
    if (!grant) return httpResponse(404, "Grant not found", {}, res);

    if (String(grant.toUser) !== String(req.userId)) {
      return httpResponse(403, "Only the grant recipient can decline this invite", {}, res);
    }
    // Idempotent:
    // - pending -> declined
    // - already declined/revoked -> return as-is
    // - active -> must use /revoke (unsubscribe)
    if (grant.status === "active") {
      return httpResponse(
        409,
        "This grant is already active; use POST /grants/:id/revoke to unsubscribe",
        { grant },
        res,
      );
    }
    if (grant.status === "pending") {
      grant.status = "declined";
      grant.respondedAt = new Date();
      await grant.save();

      await writeGrantBelongingEvent({
        belongingId: grant.belongingId,
        actorId: req.userId!,
        type: "belonging.grant.declined",
        fromUserId: grant.fromUser,
        toUserId: grant.toUser,
        grantId: String(grant._id),
      });
    }

    return httpResponse(200, "ok", { grant }, res);
  } catch (error) {
    console.error("Decline grant error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/**
 * POST /grants/:id/revoke
 * - Recipient: unsubscribe (active -> revoked)
 * - Belonging owner: cancel pending invite (pending -> declined) or revoke active access (active -> revoked)
 */
router.post("/:id/revoke", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return httpResponse(400, "Invalid grant id", {}, res);
    }

    const grant = await Grant.findById(id);
    if (!grant) return httpResponse(404, "Grant not found", {}, res);

    const belonging = await Belonging.findById(grant.belongingId).select("owner");
    if (!belonging) {
      return httpResponse(404, "Belonging not found for this grant", {}, res);
    }

    const me = req.userId!;
    const isOwner = String(belonging.owner) === String(me);
    const isRecipient = String(grant.toUser) === String(me);

    if (!isOwner && !isRecipient) {
      return httpResponse(
        403,
        "Only the belonging owner or the grant recipient can revoke this grant",
        { grant },
        res,
      );
    }

    if (isOwner) {
      if (grant.status === "pending") {
        grant.status = "declined";
        grant.respondedAt = new Date();
        await grant.save();

        await writeGrantBelongingEvent({
          belongingId: grant.belongingId,
          actorId: me,
          type: "belonging.grant.invite_cancelled",
          fromUserId: grant.fromUser,
          toUserId: grant.toUser,
          grantId: String(grant._id),
        });

        return httpResponse(200, "Grant invite cancelled", { grant }, res);
      }

      if (grant.status === "active") {
        grant.status = "revoked";
        grant.revokedAt = new Date();
        await grant.save();

        await writeGrantBelongingEvent({
          belongingId: grant.belongingId,
          actorId: me,
          type: "belonging.grant.revoked",
          fromUserId: grant.fromUser,
          toUserId: grant.toUser,
          grantId: String(grant._id),
        });

        return httpResponse(200, "Grant revoked", { grant }, res);
      }

      return httpResponse(
        409,
        "Grant cannot be revoked in its current state",
        { grant },
        res,
      );
    }

    // Recipient: active grants only
    if (grant.status !== "active") {
      return httpResponse(
        409,
        "Only active grants can be unsubscribed. Pending invites can be declined with POST /grants/:id/decline",
        { grant },
        res,
      );
    }

    grant.status = "revoked";
    grant.revokedAt = new Date();
    await grant.save();

    await writeGrantBelongingEvent({
      belongingId: grant.belongingId,
      actorId: me,
      type: "belonging.grant.revoked",
      fromUserId: grant.fromUser,
      toUserId: grant.toUser,
      grantId: String(grant._id),
    });

    return httpResponse(200, "Grant revoked", { grant }, res);
  } catch (error) {
    console.error("Revoke grant error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

export default router;
