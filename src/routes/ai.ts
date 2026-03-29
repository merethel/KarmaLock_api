// routes/ai.ts
import express, { Request, Response } from "express";
import multer from "multer";
import { httpResponse } from "../lib/httpResponse.ts";

const router = express.Router();
const upload = multer({ limits: { fileSize: 5 * 1024 * 1024 } }); // 5MB

const OLLAMA_URL = process.env.OLLAMA_URL || "http://localhost:11434";
const OLLAMA_MODEL = process.env.OLLAMA_VISION_MODEL || "llava"; // e.g. llava:latest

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
- Put type-specific details in attributes and specs (e.g. screenSizeIn, purchaseDate, estimatedValue).
- Do not include markdown or commentary, JSON only.
`.trim();
}

function normalizeSuggestion(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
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

async function runDescribeBelonging(
  base64s: string[],
  viewCount: 1 | 3,
  res: Response,
): Promise<void> {
  const prompt = promptForViews(viewCount);

  const ollamaRes = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      stream: false,
      messages: [{ role: "user", content: prompt, images: base64s }],
    }),
  });

  if (!ollamaRes.ok) {
    const t = await ollamaRes.text();
    httpResponse(502, "Ollama error", { detail: t }, res);
    return;
  }

  const data = (await ollamaRes.json()) as { message?: { content?: string } };
  const text = data?.message?.content || "";

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    httpResponse(500, "Model returned non-JSON", { raw: text }, res);
    return;
  }

  const suggestion = normalizeSuggestion(parsed);
  httpResponse(200, "Described", { suggestion }, res);
}

/**
 * POST /ai/describe-belonging
 * multipart: exactly 3 files, field name "images" (order: front, side, detail)
 */
router.post(
  "/describe-belonging",
  upload.array("images", 3),
  async (req: Request, res: Response) => {
    try {
      const files = req.files;
      if (!Array.isArray(files) || files.length !== 3) {
        return httpResponse(
          400,
          "Exactly 3 images required (front, side, detail)",
          {},
          res,
        );
      }

      const base64s = files.map((f) => f.buffer.toString("base64"));
      await runDescribeBelonging(base64s, 3, res);
    } catch (e) {
      console.error(e);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

/**
 * POST /ai/describe-belonging-photo
 * Legacy: single file, field name "image"
 */
router.post(
  "/describe-belonging-photo",
  upload.single("image"),
  async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        return httpResponse(400, "Missing image file", {}, res);
      }

      const base64s = [req.file.buffer.toString("base64")];
      await runDescribeBelonging(base64s, 1, res);
    } catch (e) {
      console.error(e);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

export default router;
