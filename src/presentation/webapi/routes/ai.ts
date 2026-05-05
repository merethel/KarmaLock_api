// presentation/webapi/routes/ai.ts — Google Gemini (multimodal) only
import express, { NextFunction, Request, Response } from "express";
import multer, { MulterError } from "multer";
import sharp from "sharp";
import { httpResponse } from "../../../lib/httpResponse.ts";
import { generateContent } from "../../../integrations/gemini/geminiClient.ts";
import {
  IntegrationError,
  integrationErrorToHttpStatus,
} from "../../../integrations/errors.ts";

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });

const MAX_AI_IMAGE_BYTES = 5 * 1024 * 1024;

async function downsizeForAi(input: Buffer): Promise<Buffer> {
  let pipeline = sharp(input, { failOn: "none" }).rotate();
  pipeline = pipeline.resize({
    width: 1600,
    height: 1600,
    fit: "inside",
    withoutEnlargement: true,
  });

  const qualities = [80, 70, 60, 50, 40, 30];
  for (const q of qualities) {
    const out = await pipeline.jpeg({ quality: q, mozjpeg: true }).toBuffer();
    if (out.length <= MAX_AI_IMAGE_BYTES) return out;
  }

  return await sharp(input, { failOn: "none" })
    .rotate()
    .resize({
      width: 1024,
      height: 1024,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 30, mozjpeg: true })
    .toBuffer();
}

function promptForViews(viewCount: 1 | 3): string {
  const viewHint =
    viewCount === 3
      ? `Three photos are provided in order: (1) front, (2) side, (3) detail. Combine them into one consistent description of a single item.`
      : `A single photo of the item is provided.`;

  return `
You are an assistant that extracts product/belonging info from product photos.
${viewHint}

Return ONLY valid JSON (no markdown, no code fences) matching this shape:

{
  "category": "bicycle" | "ski" | "tv" | "laptop" | "phone" | "camera" | "watch" | "bag" | "other",
  "title": string,
  "brand": string,
  "model": string,
  "color": string,
  "serialNumber": string,
  "estimatedValue": number | string,
  "description": string,
  "confidence": number,
  "attributes": Record<string, string | number | boolean>,
  "specs": Record<string, string | number | boolean>
}

You may also use "name" instead of "title" or "type" instead of "category" if needed; prefer "title" and "category".

Rules:
- confidence is 0..1 overall confidence.
- If unsure, use empty strings and lower confidence.
- Put type-specific details in attributes and specs.
- Do not include markdown or commentary, JSON only.
`.trim();
}

function normalizeSuggestion(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const o = { ...(raw as Record<string, unknown>) };

  if ((o.title === undefined || o.title === "") && typeof o.name === "string") {
    o.title = o.name;
  }
  if ((o.category === undefined || o.category === "") && typeof o.type === "string") {
    o.category = o.type;
  }

  const ev = o.estimatedValue;
  if (ev !== undefined && ev !== null && ev !== "") {
    const attrs =
      o.attributes && typeof o.attributes === "object" && !Array.isArray(o.attributes)
        ? { ...(o.attributes as Record<string, unknown>) }
        : {};
    if (attrs.estimatedValue === undefined) {
      attrs.estimatedValue = ev;
      o.attributes = attrs;
    }
  }

  return o;
}

function parseModelJsonContent(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
    if (fence) return JSON.parse(fence[1].trim());
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new Error("Could not parse JSON from model output");
  }
}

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
  const prompt = promptForViews(params.viewCount);
  try {
    const text = await generateContent({
      prompt,
      images: params.images.map((i) => ({
        base64: i.buffer.toString("base64"),
        mimeType: i.mimeType,
      })),
    });

    const parsed = parseModelJsonContent(text);
    const suggestion = normalizeSuggestion(parsed);
    httpResponse(200, "Described", { suggestion }, params.res);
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

      const processed = await Promise.all(files.map((f) => downsizeForAi(f.buffer)));
      await describeFromImages({
        viewCount: 3,
        res,
        images: processed.map((b) => ({ buffer: b, mimeType: "image/jpeg" })),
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

      const processed = await downsizeForAi(req.file.buffer);
      await describeFromImages({
        viewCount: 1,
        res,
        images: [{ buffer: processed, mimeType: "image/jpeg" }],
      });
    } catch (e) {
      console.error("describe-belonging-photo:", e);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

export default router;

