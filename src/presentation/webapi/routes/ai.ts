// presentation/webapi/routes/ai.ts — Google Gemini (multimodal) only
import express, { NextFunction, Request, Response } from "express";
import multer, { MulterError } from "multer";
import { httpResponse } from "../../../lib/httpResponse.ts";
import {
  IntegrationError,
  integrationErrorToHttpStatus,
} from "../../../integrations/errors.ts";
import * as aiService from "../../../business/services/aiService.ts";

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

function handleMulterError(err: unknown, res: Response): boolean {
  if (!(err instanceof MulterError)) return false;
  if (err.code === "LIMIT_UNEXPECTED_FILE") {
    httpResponse(400, "Too many files (max 3 images)", {}, res);
    return true;
  }
  httpResponse(400, `Upload error: ${err.message}`, {}, res);
  return true;
}

async function describeFromImages(params: {
  images: Array<{ buffer: Buffer; mimeType?: string }>;
  viewCount: 1 | 3;
  res: Response;
}) {
  try {
    const out = await aiService.describeBelongingFromPhotos({
      viewCount: params.viewCount,
      images: params.images,
    });
    httpResponse(200, "Described", out, params.res);
  } catch (e) {
    if (e instanceof IntegrationError) {
      httpResponse(
        integrationErrorToHttpStatus(e.code),
        "Gemini API error",
        {
          provider: e.integration,
          code: e.code,
          upstreamStatus: e.upstreamStatus ?? null,
          detail: e.detail ?? e.message,
        },
        params.res,
      );
      return;
    }
    console.error("describe:", e);
    httpResponse(502, "Gemini API error", { detail: String(e) }, params.res);
  }
}

router.get("/status", async (_req: Request, res: Response) => {
  const reachable = Boolean(
    (process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
      "").trim(),
  );
  return httpResponse(
    200,
    reachable ? "Gemini configured" : "Gemini not configured",
    {
      provider: "gemini",
      reachable,
      model: (process.env.GEMINI_MODEL || "gemini-flash-latest").trim(),
    },
    res,
  );
});

router.post(
  "/describe-belonging",
  (req: Request, res: Response, next: NextFunction) => {
    upload.array("images", 3)(req, res, (err: unknown) => {
      if (!err) return next();
      if (handleMulterError(err, res)) return;
      console.error("Upload error:", err);
      httpResponse(400, "Upload processing failed", {}, res);
    });
  },
  async (req: Request, res: Response) => {
    try {
      const files = req.files;
      if (!Array.isArray(files) || files.length !== 3) {
        return httpResponse(400, "Exactly 3 images required (front, side, detail)", {}, res);
      }
      if (files.some((f) => !Buffer.isBuffer(f.buffer) || f.buffer.length === 0)) {
        return httpResponse(
          400,
          "One or more images were empty. Try slightly lower camera quality or re-take the photo.",
          {},
          res,
        );
      }

      await describeFromImages({
        viewCount: 3,
        res,
        images: files.map((f) => ({ buffer: f.buffer, mimeType: f.mimetype })),
      });
    } catch (e) {
      console.error("describe-belonging:", e);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

router.post(
  "/describe-belonging-photo",
  (req: Request, res: Response, next: NextFunction) => {
    upload.single("image")(req, res, (err: unknown) => {
      if (!err) return next();
      if (handleMulterError(err, res)) return;
      console.error("Upload error:", err);
      httpResponse(400, "Upload processing failed", {}, res);
    });
  },
  async (req: Request, res: Response) => {
    try {
      if (!req.file) return httpResponse(400, "Missing image file", {}, res);
      if (!Buffer.isBuffer(req.file.buffer) || req.file.buffer.length === 0) {
        return httpResponse(400, "Image upload was empty", {}, res);
      }

      await describeFromImages({
        viewCount: 1,
        res,
        images: [{ buffer: req.file.buffer, mimeType: req.file.mimetype }],
      });
    } catch (e) {
      console.error("describe-belonging-photo:", e);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

export default router;

