import express, { Response } from "express";
import Belonging from "../models/belonging.ts";
import { httpResponse } from "../lib/httpResponse.ts";
import { requireAuth, AuthedRequest } from "../middleware/requireAuth.ts";

const router = express.Router();

// Create belonging (auth required) — owner from token
router.post("/", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { chipUid, title, description, photoUrl } = req.body;

    if (!chipUid || !title) {
      return httpResponse(
        400,
        "Missing required fields (chipUid, title)",
        {},
        res,
      );
    }

    const existing = await Belonging.findOne({ chipUid });
    if (existing) return httpResponse(409, "Chip already registered", {}, res);

    const item = await Belonging.create({
      owner: req.userId,
      chipUid,
      title,
      description: description || "",
      photoUrl: photoUrl || "",
    });

    return httpResponse(201, "Belonging created", { item }, res);
  } catch (error) {
    console.error(error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

// List my belongings (auth required)
router.get("/", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const items = await Belonging.find({ owner: req.userId }).sort({
      createdAt: -1,
    });
    return httpResponse(200, "Belongings fetched", { items }, res);
  } catch (error) {
    console.error(error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

// Update / mark stolen (auth required, owner only)
router.patch("/:id", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const item = await Belonging.findById(req.params.id);
    if (!item) return httpResponse(404, "Belonging not found", {}, res);

    if (String(item.owner) !== String(req.userId)) {
      return httpResponse(403, "Not allowed", {}, res);
    }

    const { title, description, photoUrl, isStolen, stolenLocation } = req.body;

    if (title !== undefined) item.title = title;
    if (description !== undefined) item.description = description;
    if (photoUrl !== undefined) item.photoUrl = photoUrl;

    if (stolenLocation !== undefined) item.stolenLocation = stolenLocation;

    if (isStolen !== undefined) {
      item.isStolen = Boolean(isStolen);
      item.stolenAt = item.isStolen ? new Date() : null;
    }

    await item.save();
    return httpResponse(200, "Belonging updated", { item }, res);
  } catch (error) {
    console.error(error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

export default router;
