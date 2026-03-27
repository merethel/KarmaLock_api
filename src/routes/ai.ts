// routes/ai.ts
import express, { Request, Response } from "express";
import multer from "multer";
import { httpResponse } from "../lib/httpResponse.ts";

const router = express.Router();
const upload = multer({ limits: { fileSize: 5 * 1024 * 1024 } }); // 5MB

const OLLAMA_URL = process.env.OLLAMA_URL || "http://localhost:11434";
const OLLAMA_MODEL = process.env.OLLAMA_VISION_MODEL || "llava"; // e.g. llava:latest

router.post(
  "/describe-belonging",
  upload.single("image"),
  async (req: Request, res: Response) => {
    try {
      if (!req.file) return httpResponse(400, "Missing image file", {}, res);

      const base64 = req.file.buffer.toString("base64");

      const prompt = `
You are an assistant that extracts product/belonging info from a photo.
Return ONLY valid JSON matching this TypeScript type:

{
  category: "bicycle"|"ski"|"tv"|"laptop"|"phone"|"camera"|"watch"|"bag"|"other",
  title: string,
  brand: string,
  model: string,
  color: string,
  serialNumber: string,
  confidence: number,      // 0..1 overall confidence
  attributes: Record<string, string|number|boolean>
}

Rules:
- If you are unsure, leave fields as empty strings and lower confidence.
- Put type-specific details into attributes (e.g. screenSizeIn, resolution, frameSize, lengthCm).
- Do not include markdown, no code fences, JSON only.
`;

      const ollamaRes = await fetch(`${OLLAMA_URL}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: OLLAMA_MODEL,
          stream: false,
          messages: [{ role: "user", content: prompt, images: [base64] }],
        }),
      });

      if (!ollamaRes.ok) {
        const t = await ollamaRes.text();
        return httpResponse(500, "Ollama error", { detail: t }, res);
      }

      const data = await ollamaRes.json();
      const text = data?.message?.content || "";

      let parsed: any;
      try {
        parsed = JSON.parse(text);
      } catch {
        return httpResponse(500, "Model returned non-JSON", { raw: text }, res);
      }

      return httpResponse(200, "Described", { suggestion: parsed }, res);
    } catch (e) {
      console.error(e);
      return httpResponse(500, "Internal server error", {}, res);
    }
  },
);

export default router;
