import express, { Response } from "express";
import { requireAuth, AuthedRequest } from "../middleware/requireAuth.ts";
import { httpResponse } from "../lib/httpResponse.ts";
import User from "../models/user.ts";

const router = express.Router();

// Lightweight in-memory rate limit for autocomplete-ish endpoints.
// Keyed by userId to keep it simple.
const RATE_WINDOW_MS = 10_000;
const RATE_MAX = 30;
const buckets = new Map<string, number[]>();

function rateLimitSuggest(req: AuthedRequest, res: Response): boolean {
  const key = req.userId || "anon";
  const now = Date.now();
  const arr = buckets.get(key) || [];
  const filtered = arr.filter((t) => now - t < RATE_WINDOW_MS);
  filtered.push(now);
  buckets.set(key, filtered);

  if (filtered.length > RATE_MAX) {
    httpResponse(429, "Too many requests", {}, res);
    return false;
  }
  return true;
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * GET /users/suggest?email=<query>
 * Auth required.
 */
router.get("/suggest", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    if (!rateLimitSuggest(req, res)) return;

    const qRaw = req.query.email;
    const q = typeof qRaw === "string" ? qRaw.trim() : "";

    if (q.length < 2) {
      return httpResponse(200, "ok", { users: [] }, res);
    }

    const rx = new RegExp(escapeRegex(q), "i");
    const users = await User.find({
      $or: [{ email: { $regex: rx } }, { name: { $regex: rx } }],
    })
      .select("name email imageUrl")
      .limit(10);

    return httpResponse(
      200,
      "ok",
      {
        users: users.map((u) => ({
          id: String(u._id),
          name: u.name,
          email: u.email,
          imageUrl: u.imageUrl || null,
        })),
      },
      res,
    );
  } catch (error) {
    console.error("Suggest users error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

export default router;
