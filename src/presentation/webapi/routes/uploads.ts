import express, { Response } from "express";
import multer, { MulterError } from "multer";
import { httpResponse } from "../../../lib/httpResponse.ts";
import { requireAuth, AuthedRequest } from "../../../middleware/requireAuth.ts";
import * as uploadService from "../../../business/services/uploadService.ts";
import { IntegrationError, integrationErrorToHttpStatus } from "../../../integrations/errors.ts";

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
});

function handleMulterError(err: unknown, res: Response): boolean {
  if (err instanceof MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      httpResponse(413, "File too large (max 10MB)", {}, res);
      return true;
    }
    httpResponse(400, `Upload error: ${err.message}`, {}, res);
    return true;
  }
  return false;
}

router.post(
  "/image",
  requireAuth,
  (req: AuthedRequest, res: Response, next) => {
    upload.single("image")(req, res, (err: unknown) => {
      if (err) {
        if (handleMulterError(err, res)) return;
        console.error("Upload error:", err);
        httpResponse(400, "Upload processing failed", {}, res);
        return;
      }
      next();
    });
  },
  async (req: AuthedRequest, res: Response) => {
    try {
      if (!req.file) return httpResponse(400, "Missing image file", {}, res);
      if (!Buffer.isBuffer(req.file.buffer) || req.file.buffer.length === 0) {
        return httpResponse(400, "Image upload was empty", {}, res);
      }

      const out = await uploadService.uploadImage({
        userId: req.userId || null,
        buffer: req.file.buffer,
      });

      return httpResponse(200, "Uploaded", out, res);
    } catch (error) {
      if (error instanceof IntegrationError) {
        return httpResponse(
          integrationErrorToHttpStatus(error.code),
          "Upload failed",
          {
            provider: error.integration,
            code: error.code,
            upstreamStatus: error.upstreamStatus ?? null,
            detail: error.detail ?? error.message,
          },
          res,
        );
      }
      console.error("Cloudinary upload error:", error);
      return httpResponse(
        500,
        "Upload failed",
        {
          hint:
            "Set correct Cloudinary env vars on Render. If you see 'Invalid Signature', the API secret is wrong.",
        },
        res,
      );
    }
  },
);

export default router;

