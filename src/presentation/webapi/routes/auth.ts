import express, { Request, Response } from "express";
import { httpResponse } from "../../../lib/httpResponse.ts";
import { requireAuth, AuthedRequest } from "../../../middleware/requireAuth.ts";
import * as authService from "../../../business/services/authService.ts";

const router = express.Router();

router.post("/register", async (req: Request, res: Response) => {
  try {
    const { name, email, password, imageUrl } = req.body;

    if (!name || !email || !password) {
      return httpResponse(400, "Missing required fields", {}, res);
    }

    const out = await authService.register({ name, email, password, imageUrl });
    if (!out.ok) return httpResponse(out.status, out.message, {}, res);
    return httpResponse(out.status, out.message, out.data, res);
  } catch (error) {
    console.error("Register error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

router.post("/login", async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return httpResponse(400, "Missing email or password", {}, res);
    }

    const out = await authService.login({ email, password });
    if (!out.ok) return httpResponse(out.status, out.message, {}, res);
    return httpResponse(out.status, out.message, out.data, res);
  } catch (error) {
    console.error("Login error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

router.get("/me", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const out = await authService.me(userId);
    if (!out.ok) return httpResponse(out.status, out.message, {}, res);
    return httpResponse(out.status, out.message, out.data, res);
  } catch (error) {
    console.error("Me error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

router.delete(
  "/account",
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const userId = req.userId!;
      const out = await authService.deleteAccount(userId);
      if (!out.ok) return httpResponse(out.status, out.message, {}, res);
      return httpResponse(out.status, out.message, out.data, res);
    } catch (error) {
      console.error("Delete account error:", error);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

export default router;

