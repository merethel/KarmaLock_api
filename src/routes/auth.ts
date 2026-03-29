import express, { Request, Response } from "express";
import User from "../models/user.ts";
import Belonging from "../models/belonging.ts";
import { httpResponse } from "../lib/httpResponse.ts";
import { signAccessToken } from "../lib/jwt.ts";
import { requireAuth, AuthedRequest } from "../middleware/requireAuth.ts";

const router = express.Router();

/**
 * POST /auth/register
 * body: { name, email, password, imageUrl? }
 */
router.post("/register", async (req: Request, res: Response) => {
  try {
    const { name, email, password, imageUrl } = req.body;

    if (!name || !email || !password) {
      return httpResponse(400, "Missing required fields", {}, res);
    }

    const existing = await User.findOne({ email });
    if (existing) return httpResponse(409, "Email already in use", {}, res);

    const user = new User({
      name,
      email,
      imageUrl: imageUrl || "",
      passwordHash: "",
      passwordSalt: "",
    });

    user.setPassword(password);
    await user.save();

    const token = signAccessToken(String(user._id));

    return httpResponse(
      201,
      "Registered",
      {
        token,
        user: {
          id: String(user._id),
          name: user.name,
          email: user.email,
          imageUrl: user.imageUrl,
        },
      },
      res
    );
  } catch (error) {
    console.error("Register error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/**
 * POST /auth/login
 * body: { email, password }
 */
router.post("/login", async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return httpResponse(400, "Missing email or password", {}, res);
    }

    const user = await User.findOne({ email });
    if (!user) return httpResponse(401, "Invalid credentials", {}, res);

    const ok = user.validatePassword(password);
    if (!ok) return httpResponse(401, "Invalid credentials", {}, res);

    const token = signAccessToken(String(user._id));

    return httpResponse(
      200,
      "Logged in",
      {
        token,
        user: {
          id: String(user._id),
          name: user.name,
          email: user.email,
          imageUrl: user.imageUrl,
        },
      },
      res
    );
  } catch (error) {
    console.error("Login error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/**
 * GET /auth/me (auth required)
 */
router.get("/me", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const userId = req.userId!;
    const user = await User.findById(userId).select("name email imageUrl");

    if (!user) return httpResponse(404, "User not found", {}, res);

    return httpResponse(
      200,
      "Me",
      {
        user: {
          id: String(user._id),
          name: user.name,
          email: user.email,
          imageUrl: user.imageUrl,
        },
      },
      res
    );
  } catch (error) {
    console.error("Me error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

/**
 * DELETE /auth/account (auth required)
 * Removes the user and all belongings they own.
 */
router.delete(
  "/account",
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const userId = req.userId!;
      const user = await User.findById(userId);
      if (!user) return httpResponse(404, "User not found", {}, res);

      await Belonging.deleteMany({ owner: userId });
      await User.findByIdAndDelete(userId);

      return httpResponse(200, "Account deleted", {}, res);
    } catch (error) {
      console.error("Delete account error:", error);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

export default router;