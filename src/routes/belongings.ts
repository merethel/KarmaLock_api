import express, { Response } from "express";
import mongoose from "mongoose";
import Belonging from "../models/belonging.ts";
import { httpResponse } from "../lib/httpResponse.ts";
import { requireAuth, AuthedRequest } from "../middleware/requireAuth.ts";

const router = express.Router();

function normalizeEstimatedValueDkk(input: unknown): number | null {
  if (input === undefined) return null;
  if (input === null) return 0;

  if (typeof input === "number") {
    if (!Number.isFinite(input)) return null;
    if (!Number.isInteger(input)) return null;
    if (input < 0) return null;
    return input;
  }

  if (typeof input === "string") {
    const s = input.trim();
    if (!s) return 0;
    if (s.toLowerCase() === "n/a") return 0;
    const digitsOnly = s.replace(/\s+/g, "");
    if (!/^\d+$/.test(digitsOnly)) return null;
    const n = Number(digitsOnly);
    if (!Number.isSafeInteger(n)) return null;
    return n;
  }

  return null;
}

function normalizeAttributes(input: unknown): Record<string, unknown> | null {
  if (input === undefined) return null;
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  return { ...(input as Record<string, unknown>) };
}

// Create belonging (auth required) — owner from token
router.post("/", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const {
      chipUid,
      title,
      description,
      photoUrl,
      category,
      brand,
      model,
      color,
      serialNumber,
      attributes,
    } = req.body;

    if (!chipUid || !title) {
      return httpResponse(
        400,
        "Missing required fields (chipUid, title)",
        {},
        res,
      );
    }

    if (photoUrl !== undefined && photoUrl !== null && photoUrl !== "") {
      if (typeof photoUrl !== "string") {
        return httpResponse(400, "Invalid photoUrl", {}, res);
      }
      if (photoUrl.length > 2000) {
        // URLs should be short. Base64/data URLs will be huge and can OOM on small servers.
        return httpResponse(413, "Payload Too Large", {}, res);
      }
      if (!photoUrl.startsWith("https://") && !photoUrl.startsWith("http://")) {
        return httpResponse(400, "Invalid photoUrl", {}, res);
      }
    }

    if (category !== undefined && typeof category !== "string") {
      return httpResponse(400, "Invalid category", {}, res);
    }
    if (brand !== undefined && typeof brand !== "string") {
      return httpResponse(400, "Invalid brand", {}, res);
    }
    if (model !== undefined && typeof model !== "string") {
      return httpResponse(400, "Invalid model", {}, res);
    }
    if (color !== undefined && typeof color !== "string") {
      return httpResponse(400, "Invalid color", {}, res);
    }
    if (serialNumber !== undefined && typeof serialNumber !== "string") {
      return httpResponse(400, "Invalid serialNumber", {}, res);
    }

    const existing = await Belonging.findOne({ chipUid });
    if (existing) return httpResponse(409, "Chip already registered", {}, res);

    const attrs = normalizeAttributes(attributes);
    if (attributes !== undefined && attrs === null) {
      return httpResponse(400, "Invalid attributes", {}, res);
    }
    const normalizedAttrs: Record<string, unknown> = attrs || {};
    if (attrs && "estimatedValueDkk" in attrs) {
      const n = normalizeEstimatedValueDkk(attrs.estimatedValueDkk);
      if (n === null) {
        return httpResponse(400, "Invalid attributes.estimatedValueDkk", {}, res);
      }
      normalizedAttrs.estimatedValueDkk = n;
    }

    const item = await Belonging.create({
      owner: req.userId,
      chipUid,
      title,
      description: description || "",
      photoUrl: typeof photoUrl === "string" ? photoUrl : "",
      category: category || undefined,
      brand: brand || undefined,
      model: model || undefined,
      color: color || undefined,
      serialNumber: serialNumber || undefined,
      attributes: normalizedAttrs,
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

// Get belonging by id (auth required, owner only)
router.get("/:id", requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return httpResponse(400, "Invalid id", {}, res);
    }

    const item = await Belonging.findById(id);
    if (!item) return httpResponse(404, "Belonging not found", {}, res);

    if (String(item.owner) !== String(req.userId)) {
      return httpResponse(403, "Not allowed", {}, res);
    }

    return httpResponse(200, "Belonging fetched", { item }, res);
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

    const {
      title,
      description,
      photoUrl,
      category,
      brand,
      model,
      color,
      serialNumber,
      isStolen,
      stolenLocation,
      attributes,
    } = req.body;

    if (title !== undefined) item.title = title;
    if (description !== undefined) item.description = description;
    if (category !== undefined) item.category = category;
    if (brand !== undefined) item.brand = brand;
    if (model !== undefined) item.set("model", model);
    if (color !== undefined) item.color = color;
    if (serialNumber !== undefined) item.serialNumber = serialNumber;
    if (photoUrl !== undefined) {
      if (photoUrl !== null && photoUrl !== "") {
        if (typeof photoUrl !== "string") {
          return httpResponse(400, "Invalid photoUrl", {}, res);
        }
        if (photoUrl.length > 2000) {
          return httpResponse(413, "Payload Too Large", {}, res);
        }
        if (!photoUrl.startsWith("https://") && !photoUrl.startsWith("http://")) {
          return httpResponse(400, "Invalid photoUrl", {}, res);
        }
      }
      item.photoUrl = typeof photoUrl === "string" ? photoUrl : "";
    }

    const attrs = normalizeAttributes(attributes);
    if (attributes !== undefined && attrs === null) {
      return httpResponse(400, "Invalid attributes", {}, res);
    }
    if (attrs) {
      const current =
        item.attributes &&
        typeof item.attributes === "object" &&
        !Array.isArray(item.attributes)
          ? { ...(item.attributes as Record<string, unknown>) }
          : {};

      if ("estimatedValueDkk" in attrs) {
        const n = normalizeEstimatedValueDkk(attrs.estimatedValueDkk);
        if (n === null) {
          return httpResponse(400, "Invalid attributes.estimatedValueDkk", {}, res);
        }
        current.estimatedValueDkk = n;
      }

      for (const [k, v] of Object.entries(attrs)) {
        if (k === "estimatedValueDkk") continue;
        current[k] = v;
      }

      item.attributes = current;
    }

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

// Delete belonging (auth required, owner only)
router.delete(
  "/:id",
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const item = await Belonging.findById(req.params.id);
      if (!item) return httpResponse(404, "Belonging not found", {}, res);

      if (String(item.owner) !== String(req.userId)) {
        return httpResponse(403, "Not allowed", {}, res);
      }

      await Belonging.findByIdAndDelete(req.params.id);
      return httpResponse(200, "Belonging deleted", {}, res);
    } catch (error) {
      console.error(error);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

export default router;
