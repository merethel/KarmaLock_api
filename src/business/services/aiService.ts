import sharp from "sharp";
import { generateContent } from "../../integrations/gemini/geminiClient.ts";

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

export async function describeBelongingFromPhotos(params: {
  viewCount: 1 | 3;
  images: Array<{ buffer: Buffer; mimeType?: string }>;
}) {
  const prompt = promptForViews(params.viewCount);
  const processed = await Promise.all(params.images.map((i) => downsizeForAi(i.buffer)));

  const text = await generateContent({
    prompt,
    images: processed.map((b) => ({ base64: b.toString("base64"), mimeType: "image/jpeg" })),
  });

  const parsed = parseModelJsonContent(text);
  const suggestion = normalizeSuggestion(parsed);
  return { suggestion };
}

