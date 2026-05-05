import express, { Response } from "express";
import { requireAuth, AuthedRequest } from "../../../middleware/requireAuth.ts";
import { httpResponse } from "../../../lib/httpResponse.ts";
import * as userService from "../../../business/services/userService.ts";

const router = express.Router();

const RATE_WINDOW_MS = 10_000;
const RATE_MAX = 30;
const buckets = new Map<string, number[]>();

router.get("/suggest", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const rl = userService.rateLimitSuggest(buckets, {
      userId: req.userId || null,
      now: Date.now(),
      windowMs: RATE_WINDOW_MS,
      max: RATE_MAX,
    });
    if (!rl.ok) {
      res.setHeader("Retry-After", String(Math.ceil(rl.retryAfterMs / 1000)));
      return httpResponse(429, "Too many requests", {}, res);
    }

    const qRaw = req.query.email;
    const q = typeof qRaw === "string" ? qRaw.trim() : "";

    const out = await userService.suggestUsers({ q, limit: 10 });
    return httpResponse(200, "ok", out, res);
  } catch (error) {
    console.error("Suggest users error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

export default router;

