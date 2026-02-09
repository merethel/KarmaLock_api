import express, { Request, Response } from "express";
import Belonging from "../models/belonging.ts";
import User from "../models/user.ts";
import { httpResponse } from "../lib/httpResponse.ts";

const router = express.Router();

// Register chip + item
router.post("/", async (req: Request, res: Response) => {
  try {
    const { owner, chipUid, title, description, imageUrl } = req.body;

    if (!owner || !chipUid || !title) {
      return httpResponse(400, "Missing required fields", {}, res);
    }

    const user = await User.findById(owner);
    if (!user) return httpResponse(404, "User not found", {}, res);

    const existing = await Belonging.findOne({ chipUid });
    if (existing) return httpResponse(409, "Chip already registered", {}, res);

    const item = await Belonging.create({
      owner,
      chipUid,
      title,
      description: description || "",
      imageUrl: imageUrl || "",
    });

    return httpResponse(201, "Belonging created", { item }, res);
  } catch (error) {
    console.error(error);
    return httpResponse(500, `Internal server error \`${error}\``, {}, res);
  }
});

// List belongings by user
router.get("/", async (req: Request, res: Response) => {
  try {
    const owner = req.query.owner as string;
    if (!owner) return httpResponse(400, "owner query param required", {}, res);

    const items = await Belonging.find({ owner }).sort({ createdAt: -1 });
    return httpResponse(200, "Belongings fetched", { items }, res);
  } catch (error) {
    console.error(error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

// Mark stolen / update
router.patch("/:id", async (req: Request, res: Response) => {
  try {
    const { isStolen, title, description, imageUrl } = req.body;

    const update: any = {};
    if (title !== undefined) update.title = title;
    if (description !== undefined) update.description = description;
    if (imageUrl !== undefined) update.imageUrl = imageUrl;

    if (isStolen !== undefined) {
      update.isStolen = Boolean(isStolen);
      update.stolenAt = update.isStolen ? new Date() : null;
    }

    const item = await Belonging.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!item) return httpResponse(404, "Belonging not found", {}, res);

    return httpResponse(200, "Belonging updated", { item }, res);
  } catch (error) {
    console.error(error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

export default router;
