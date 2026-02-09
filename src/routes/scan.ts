import express, { Request, Response } from "express";
import Belonging from "../models/belonging.ts";
import { httpResponse } from "../lib/httpResponse.ts";

const router = express.Router();

router.get("/:chipUid", async (req: Request, res: Response) => {
  try {
    const item = await Belonging
      .findOne({ chipUid: req.params.chipUid })
      .populate("owner", "name email imageUrl");

    if (!item) return httpResponse(404, "Chip not registered", {}, res);

    return httpResponse(200, "Chip found", { item }, res);
  } catch (error) {
    console.error(error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

export default router;
