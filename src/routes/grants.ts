import express, { Response } from "express";
import mongoose from "mongoose";
import { requireAuth, AuthedRequest } from "../middleware/requireAuth.ts";
import { httpResponse } from "../lib/httpResponse.ts";
import Belonging from "../models/belonging.ts";
import User from "../models/user.ts";
import Grant from "../models/grant.ts";

const router = express.Router();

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
    }).select("_id email");
    if (!recipient) return httpResponse(404, "Recipient not found", {}, res);

    if (String(recipient._id) === String(req.userId)) {
      return httpResponse(400, "Cannot grant to self", {}, res);
    }

    const existing = await Grant.findOne({
      belongingId: belonging._id,
      toUser: recipient._id,
      status: "active",
    });
    if (existing) {
      return httpResponse(200, "ok", { grant: existing }, res);
    }

    const grant = await Grant.create({
      belongingId: belonging._id,
      fromUser: req.userId,
      toUser: recipient._id,
      status: "active",
    });

    return httpResponse(201, "ok", { grant }, res);
  } catch (error) {
    // If two requests race, return the existing active grant (idempotent).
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
              status: "active",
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
 * POST /grants/:id/revoke (owner only)
 */
router.post("/:id/revoke", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return httpResponse(400, "Invalid id", {}, res);
    }

    const grant = await Grant.findById(id);
    if (!grant) return httpResponse(404, "Grant not found", {}, res);

    if (String(grant.fromUser) !== String(req.userId)) {
      return httpResponse(403, "Not allowed", {}, res);
    }

    if (grant.status !== "active") {
      return httpResponse(200, "ok", { grant }, res);
    }

    grant.status = "revoked";
    grant.revokedAt = new Date();
    await grant.save();

    return httpResponse(200, "ok", { grant }, res);
  } catch (error) {
    console.error("Revoke grant error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

export default router;
