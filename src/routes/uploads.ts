import express, { Response } from "express";
import multer, { MulterError } from "multer";
import { v2 as cloudinary } from "cloudinary";
import { httpResponse } from "../lib/httpResponse.ts";
import { requireAuth, AuthedRequest } from "../middleware/requireAuth.ts";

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

let cloudinaryConfigured = false;
function ensureCloudinaryConfigured() {
  if (cloudinaryConfigured) return;

  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || "").trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();
  const cloudinaryUrl = (process.env.CLOUDINARY_URL || "").trim();

  // Prefer explicit vars (less error-prone than parsing URL).
  if (cloudName && apiKey && apiSecret) {
    cloudinary.config({
      secure: true,
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
    });
  } else if (cloudinaryUrl) {
    process.env.CLOUDINARY_URL = cloudinaryUrl;
    cloudinary.config({ secure: true });
  } else {
    throw new Error(
      "Missing Cloudinary config (set CLOUDINARY_URL or CLOUDINARY_CLOUD_NAME/CLOUDINARY_API_KEY/CLOUDINARY_API_SECRET)",
    );
  }
  cloudinaryConfigured = true;
}

/**
 * POST /uploads/image (auth required)
 * multipart/form-data: field name "image"
 * Returns: { url, publicId, bytes, format, width, height }
 */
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
      ensureCloudinaryConfigured();

      if (!req.file) return httpResponse(400, "Missing image file", {}, res);
      if (!Buffer.isBuffer(req.file.buffer) || req.file.buffer.length === 0) {
        return httpResponse(400, "Image upload was empty", {}, res);
      }

      const folder = (process.env.CLOUDINARY_FOLDER || "karmalock").trim();
      const userPart = (req.userId || "unknown").slice(-12);
      const publicId = `${folder}/${userPart}/${Date.now()}`;

      const result = await new Promise<{
        secure_url: string;
        public_id: string;
        bytes: number;
        format?: string;
        width?: number;
        height?: number;
      }>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            public_id: publicId,
            resource_type: "image",
            overwrite: false,
          },
          (error, uploadResult) => {
            if (error) return reject(error);
            if (!uploadResult) return reject(new Error("Missing upload result"));
            resolve(uploadResult as any);
          },
        );
        stream.end(req.file!.buffer);
      });

      return httpResponse(
        200,
        "Uploaded",
        {
          url: result.secure_url,
          publicId: result.public_id,
          bytes: result.bytes,
          format: result.format || "",
          width: result.width ?? null,
          height: result.height ?? null,
          storage: "cloudinary",
        },
        res,
      );
    } catch (error) {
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

