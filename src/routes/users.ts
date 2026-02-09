import express, { Request, Response } from "express";
import User from "../models/user.ts";
import { httpResponse } from "../lib/httpResponse.ts";

const router = express.Router();

// Create user (register)
router.post("/", async (req: Request, res: Response) => {
  try {
    const { name, email, password, imageUrl } = req.body;

    if (!name || !email || !password) {
      return httpResponse(400, "Missing required fields", {}, res);
    }

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return httpResponse(409, "Email already in use", {}, res);
    }

    const user = new User({
      name,
      email,
      imageUrl: imageUrl || "",
      passwordHash: "", // will be set
      passwordSalt: "", // will be set
    });

    user.setPassword(password);
    await user.save();

    return httpResponse(
      201,
      "User created",
      {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          imageUrl: user.imageUrl,
        },
      },
      res
    );
  } catch (error) {
    console.error("Create user error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

//get users
router.get("/", async (req: Request, res: Response) => {
  try {
    const users = await User.find().select("name email imageUrl");
    return httpResponse(200, "Users fetched", { users }, res);
  } catch (error) {
    console.error("Fetch users error:", error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});


export default router;
