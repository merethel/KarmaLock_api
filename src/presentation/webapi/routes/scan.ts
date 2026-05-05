import express, { Request, Response } from "express";
import { httpResponse } from "../../../lib/httpResponse.ts";
import * as scanService from "../../../business/services/scanService.ts";

const router = express.Router();

router.get("/:chipUid", async (req: Request, res: Response) => {
  try {
    const out = await scanService.lookupChip(req.params.chipUid);
    if (!out.ok) return httpResponse(out.status, out.message, {}, res);
    return httpResponse(out.status, out.message, out.data, res);
  } catch (error) {
    console.error(error);
    return httpResponse(500, "Internal server error", {}, res);
  }
});

export default router;

