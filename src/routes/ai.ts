// routes/ai.ts — Google Gemini (multimodal) only
import express, { NextFunction, Request, Response } from "express";
import multer, { MulterError } from "multer";
import sharp from "sharp";
import { httpResponse } from "../lib/httpResponse.ts";

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  // NOTE: No multer fileSize limit here; we downsize before sending to Gemini.
  // If you see server memory issues, reintroduce a cap or switch off memoryStorage.
});

const MAX_AI_IMAGE_BYTES = 5 * 1024 * 1024;

async function downsizeForAi(
  input: Buffer,
  mimeType: string,
): Promise<{ buffer: Buffer; mimeType: string }> {
  // Standardize to JPEG for smaller payloads and broad model support.
  // Also auto-rotate based on EXIF.
  let pipeline = sharp(input, { failOn: "none" }).rotate();

  // Keep a reasonable max dimension. (Large images waste tokens/bandwidth.)
  pipeline = pipeline.resize({
    width: 1600,
    height: 1600,
    fit: "inside",
    withoutEnlargement: true,
  });

  // Try descending qualities until we fit under the size cap.
  const qualities = [80, 70, 60, 50, 40, 30];
  for (const q of qualities) {
    const out = await pipeline.jpeg({ quality: q, mozjpeg: true }).toBuffer();
    if (out.length <= MAX_AI_IMAGE_BYTES) {
      return { buffer: out, mimeType: "image/jpeg" };
    }
  }

  // If still too big, shrink further and retry.
  const smaller = sharp(input, { failOn: "none" })
    .rotate()
    .resize({
      width: 1024,
      height: 1024,
      fit: "inside",
      withoutEnlargement: true,
    });
  const out = await smaller.jpeg({ quality: 30, mozjpeg: true }).toBuffer();
  return { buffer: out, mimeType: "image/jpeg" };
}

const GEMINI_API_BASE =
  process.env.GEMINI_API_BASE?.replace(/\/$/, "") ||
  "https://generativelanguage.googleapis.com/v1beta";

/** AI Studio often documents GEMINI_API_KEY; some stacks use GOOGLE_* names. */
function geminiApiKey(): string {
  return (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    ""
  ).trim();
}

function geminiModel(): string {
  return (process.env.GEMINI_MODEL || "gemini-flash-latest").trim();
}

function geminiAuthHeaders(key: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "X-goog-api-key": key,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function geminiMaxRetries(): number {
  const n = parseInt(process.env.GEMINI_MAX_RETRIES || "5", 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 10) : 5;
}

function geminiRetryBaseMs(): number {
  const n = parseInt(process.env.GEMINI_RETRY_BASE_MS || "1200", 10);
  return Number.isFinite(n) && n >= 200 ? Math.min(n, 30000) : 1200;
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

function parseModelJsonContent(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
    if (fence) {
      try {
        return JSON.parse(fence[1].trim());
      } catch {
        /* continue */
      }
    }
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("Could not parse JSON from model output");
  }
}

function normalizeImageMime(mime: string | undefined): string {
  if (mime && /^image\/(jpeg|jpg|png|webp|gif)$/i.test(mime)) {
    return mime.toLowerCase() === "image/jpg" ? "image/jpeg" : mime.toLowerCase();
  }
  return "image/jpeg";
}

/** Request/response parts — REST JSON uses camelCase (inlineData, mimeType). */
type GeminiPart = {
  text?: string;
  inlineData?: { mimeType: string; data: string };
};

function extractGeminiText(data: unknown): { text: string; blocked?: string } {
  const d = data as {
    candidates?: Array<{
      content?: { parts?: GeminiPart[] };
      finishReason?: string;
    }>;
    promptFeedback?: { blockReason?: string };
    error?: { message?: string; code?: number };
  };

  if (d.error?.message) {
    return { text: "", blocked: d.error.message };
  }
  if (d.promptFeedback?.blockReason) {
    return { text: "", blocked: `prompt blocked: ${d.promptFeedback.blockReason}` };
  }
  const c0 = d.candidates?.[0];
  if (c0?.finishReason && c0.finishReason !== "STOP" && c0.finishReason !== "MAX_TOKENS") {
    return { text: "", blocked: `finish: ${c0.finishReason}` };
  }
  const parts = c0?.content?.parts ?? [];
  const text = parts.map((p) => (typeof p.text === "string" ? p.text : "")).join("");
  return { text };
}

/**
 * Calls Gemini generateContent with text + N inline images.
 * Returns null if res was already sent with an error.
 */
async function fetchGeminiVisionText(
  base64s: string[],
  mimeTypes: string[],
  prompt: string,
  res: Response,
): Promise<string | null> {
  const key = geminiApiKey();
  if (!key) {
    httpResponse(500, "Gemini not configured", {
      missing: [
        "GEMINI_API_KEY (or GOOGLE_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY)",
      ],
      hint:
        "Add your key to .env in the project root and restart. For npm start, use --env-file (see package.json). On Render, set env vars in the dashboard.",
    }, res);
    return null;
  }

  const model = geminiModel();
  const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`;

  const parts: GeminiPart[] = [{ text: prompt }];
  for (let i = 0; i < base64s.length; i++) {
    parts.push({
      inlineData: {
        mimeType: normalizeImageMime(mimeTypes[i]),
        data: base64s[i],
      },
    });
  }

  const buildBody = (jsonMime: boolean) =>
    JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: jsonMime
        ? { temperature: 0.2, responseMimeType: "application/json" }
        : { temperature: 0.2 },
    });

  const maxAttempts = geminiMaxRetries();
  const baseMs = geminiRetryBaseMs();

  let r!: globalThis.Response;
  let raw!: string;
  let data: unknown;

  try {
    attemptLoop: for (let attempt = 0; attempt < maxAttempts; attempt++) {
      r = await fetch(url, {
        method: "POST",
        headers: geminiAuthHeaders(key),
        body: buildBody(true),
      });
      raw = await r.text();
      if (!r.ok && r.status === 400) {
        r = await fetch(url, {
          method: "POST",
          headers: geminiAuthHeaders(key),
          body: buildBody(false),
        });
        raw = await r.text();
      }

      if (r.ok) {
        try {
          data = JSON.parse(raw);
        } catch (e) {
          httpResponse(502, "Invalid JSON from Gemini", {
            detail: String(e),
            raw: raw.slice(0, 500),
          }, res);
          return null;
        }
        break attemptLoop;
      }

      const retryable = r.status === 503 || r.status === 429;
      const last = attempt === maxAttempts - 1;
      if (retryable && !last) {
        const wait =
          baseMs * 2 ** attempt + Math.floor(Math.random() * 400);
        console.warn(
          `Gemini ${r.status} (demand/rate limit), retry ${attempt + 2}/${maxAttempts} in ${wait}ms`,
        );
        await sleep(wait);
        continue;
      }

      try {
        data = JSON.parse(raw);
      } catch {
        data = { raw: raw.slice(0, 500) };
      }
      const detail =
        typeof data === "object" && data !== null && "error" in data
          ? JSON.stringify((data as { error?: unknown }).error)
          : JSON.stringify(data);
      console.error("Gemini generateContent failed:", r.status, detail.slice(0, 500));
      const clientStatus = r.status === 503 ? 503 : 502;
      const message =
        r.status === 503
          ? "Gemini is temporarily overloaded — try again in a moment"
          : "Gemini API error";
      httpResponse(clientStatus, message, {
        status: r.status,
        detail: detail.slice(0, 2000),
        hint:
          r.status === 503
            ? "Optional: set GEMINI_MODEL to another Flash/Pro id, or increase GEMINI_MAX_RETRIES / GEMINI_RETRY_BASE_MS."
            : undefined,
      }, res);
      return null;
    }
  } catch (e) {
    console.error("Gemini fetch failed:", e);
    httpResponse(502, "Cannot reach Gemini API", { detail: String(e) }, res);
    return null;
  }

  const { text, blocked } = extractGeminiText(data);
  if (blocked && !text.trim()) {
    httpResponse(502, "Gemini blocked or empty response", { detail: blocked }, res);
    return null;
  }
  if (!text.trim()) {
    httpResponse(502, "Gemini returned empty content", {}, res);
    return null;
  }
  return text;
}

async function runDescribeBelonging(
  base64s: string[],
  mimeTypes: string[],
  viewCount: 1 | 3,
  res: Response,
): Promise<void> {
  const prompt = promptForViews(viewCount);
  const text = await fetchGeminiVisionText(base64s, mimeTypes, prompt, res);
  if (text === null) return;

  let parsed: unknown;
  try {
    parsed = parseModelJsonContent(text);
  } catch {
    httpResponse(500, "Model returned non-JSON", { raw: text.slice(0, 2000) }, res);
    return;
  }

  const suggestion = normalizeSuggestion(parsed);
  httpResponse(200, "Described", { suggestion }, res);
}

router.get("/status", async (_req: Request, res: Response) => {
  const key = geminiApiKey();
  if (!key) {
    return httpResponse(200, "Gemini not configured", {
      provider: "gemini",
      reachable: false,
      missing: [
        "GEMINI_API_KEY or GOOGLE_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY",
      ],
      hint: "https://aistudio.google.com/apikey — put the key in root .env and restart (npm run dev / npm start).",
    }, res);
  }

  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const url = `${GEMINI_API_BASE}/models?pageSize=1`;
    const r = await fetch(url, {
      headers: { "X-goog-api-key": key },
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (!r.ok) {
      const body = await r.text();
      return httpResponse(200, "Gemini key rejected or error", {
        provider: "gemini",
        reachable: false,
        httpStatus: r.status,
        detail: body.slice(0, 400),
      }, res);
    }
    return httpResponse(200, "Gemini OK", {
      provider: "gemini",
      reachable: true,
      model: geminiModel(),
    }, res);
  } catch (e) {
    return httpResponse(200, "Gemini unreachable", {
      provider: "gemini",
      reachable: false,
      detail: String(e),
    }, res);
  }
});

function handleMulterError(err: unknown, res: Response): boolean {
  if (err instanceof MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      httpResponse(413, "Files too large", {}, res);
      return true;
    }
    if (err.code === "LIMIT_UNEXPECTED_FILE") {
      httpResponse(400, "Too many files (max 3 images)", {}, res);
      return true;
    }
    if (err.code === "LIMIT_PART_COUNT" || err.code === "LIMIT_FILE_COUNT") {
      httpResponse(400, "Too many parts in upload", {}, res);
      return true;
    }
    console.error("MulterError:", err.code, err.message);
    httpResponse(400, `Upload error: ${err.message}`, {}, res);
    return true;
  }
  return false;
}

router.post(
  "/describe-belonging",
  (req: Request, res: Response, next: NextFunction) => {
    upload.array("images", 3)(req, res, (err: unknown) => {
      if (err) {
        if (handleMulterError(err, res)) return;
        console.error("Upload error:", err);
        httpResponse(400, "Upload processing failed", {}, res);
        return;
      }
      next();
    });
  },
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

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (!Buffer.isBuffer(f.buffer) || f.buffer.length === 0) {
          console.error(`Upload slot ${i}: missing buffer (size=${f.size}, mimetype=${f.mimetype})`);
          return httpResponse(
            400,
            "One or more images were empty. Try slightly lower camera quality or re-take the photo.",
            {},
            res,
          );
        }
      }

      const processed = await Promise.all(
        files.map((f) => downsizeForAi(f.buffer, f.mimetype)),
      );
      const base64s = processed.map((p) => p.buffer.toString("base64"));
      const mimeTypes = processed.map((p) => p.mimeType);
      await runDescribeBelonging(base64s, mimeTypes, 3, res);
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
      if (err) {
        if (handleMulterError(err, res)) return;
        console.error("Upload error:", err);
        httpResponse(400, "Upload processing failed", {}, res);
        return;
      }
      next();
    });
  },
  async (req: Request, res: Response) => {
    try {
      if (!req.file) {
        return httpResponse(400, "Missing image file", {}, res);
      }
      if (!Buffer.isBuffer(req.file.buffer) || req.file.buffer.length === 0) {
        return httpResponse(400, "Image upload was empty", {}, res);
      }

      const processed = await downsizeForAi(req.file.buffer, req.file.mimetype);
      const base64s = [processed.buffer.toString("base64")];
      const mimeTypes = [processed.mimeType];
      await runDescribeBelonging(base64s, mimeTypes, 1, res);
    } catch (e) {
      console.error("describe-belonging-photo:", e);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

export default router;
