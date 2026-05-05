import { IntegrationError } from "../errors.ts";

const GEMINI_API_BASE =
  process.env.GEMINI_API_BASE?.replace(/\/$/, "") ||
  "https://generativelanguage.googleapis.com/v1beta";

function apiKey(): string {
  return (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    ""
  ).trim();
}

function model(): string {
  return (process.env.GEMINI_MODEL || "gemini-flash-latest").trim();
}

function authHeaders(key: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "X-goog-api-key": key,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function maxRetries(): number {
  const n = parseInt(process.env.GEMINI_MAX_RETRIES || "5", 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 10) : 5;
}

function retryBaseMs(): number {
  const n = parseInt(process.env.GEMINI_RETRY_BASE_MS || "1200", 10);
  return Number.isFinite(n) && n >= 200 ? Math.min(n, 30000) : 1200;
}

function normalizeImageMime(mime: string | undefined): string {
  if (mime && /^image\/(jpeg|jpg|png|webp|gif)$/i.test(mime)) {
    return mime.toLowerCase() === "image/jpg" ? "image/jpeg" : mime.toLowerCase();
  }
  return "image/jpeg";
}

type GeminiPart = {
  text?: string;
  inlineData?: { mimeType: string; data: string };
};

function extractText(data: unknown): { text: string; blocked?: string; errMsg?: string; errCode?: number } {
  const d = data as {
    candidates?: Array<{
      content?: { parts?: GeminiPart[] };
      finishReason?: string;
    }>;
    promptFeedback?: { blockReason?: string };
    error?: { message?: string; code?: number };
  };

  if (d.error?.message) {
    return { text: "", errMsg: d.error.message, errCode: d.error.code };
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

function mapHttpStatusToIntegrationError(status: number, detail: string): IntegrationError {
  if (status === 401) return new IntegrationError("Gemini unauthorized", "gemini", "UNAUTHORIZED", status, detail);
  if (status === 403) return new IntegrationError("Gemini forbidden", "gemini", "FORBIDDEN", status, detail);
  if (status === 404) return new IntegrationError("Gemini not found", "gemini", "NOT_FOUND", status, detail);
  if (status === 413) return new IntegrationError("Gemini payload too large", "gemini", "PAYLOAD_TOO_LARGE", status, detail);
  if (status === 429) return new IntegrationError("Gemini rate limited", "gemini", "RATE_LIMITED", status, detail);
  if (status === 503) return new IntegrationError("Gemini overloaded", "gemini", "UPSTREAM_UNAVAILABLE", status, detail);
  if (status >= 400 && status < 500) return new IntegrationError("Gemini bad request", "gemini", "BAD_REQUEST", status, detail);
  if (status >= 500) return new IntegrationError("Gemini upstream error", "gemini", "UPSTREAM_ERROR", status, detail);
  return new IntegrationError("Gemini error", "gemini", "UNKNOWN", status, detail);
}

export async function generateContent(params: {
  prompt: string;
  images: Array<{ base64: string; mimeType?: string }>;
}): Promise<string> {
  const key = apiKey();
  if (!key) {
    throw new IntegrationError(
      "Gemini not configured",
      "gemini",
      "CONFIG_MISSING",
      undefined,
      "Set GEMINI_API_KEY (or GOOGLE_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY)",
    );
  }

  const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model())}:generateContent`;
  const parts: GeminiPart[] = [{ text: params.prompt }];
  for (const img of params.images) {
    parts.push({
      inlineData: {
        mimeType: normalizeImageMime(img.mimeType),
        data: img.base64,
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

  const attempts = maxRetries();
  const baseMs = retryBaseMs();

  let lastStatus: number | undefined;
  let lastDetail = "";

  for (let attempt = 0; attempt < attempts; attempt++) {
    let r: globalThis.Response;
    try {
      r = await fetch(url, {
        method: "POST",
        headers: authHeaders(key),
        body: buildBody(true),
      });
    } catch (e) {
      throw new IntegrationError("Cannot reach Gemini API", "gemini", "UPSTREAM_UNAVAILABLE", undefined, String(e));
    }

    let raw = "";
    try {
      raw = await r.text();
    } catch {
      raw = "";
    }

    // fallback if JSON responseMimeType rejected
    if (!r.ok && r.status === 400) {
      lastStatus = r.status;
      lastDetail = raw.slice(0, 2000);
      try {
        r = await fetch(url, {
          method: "POST",
          headers: authHeaders(key),
          body: buildBody(false),
        });
        raw = await r.text();
      } catch (e) {
        throw new IntegrationError("Cannot reach Gemini API", "gemini", "UPSTREAM_UNAVAILABLE", undefined, String(e));
      }
    }

    lastStatus = r.status;
    lastDetail = raw.slice(0, 2000);

    let data: unknown = undefined;
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      data = { raw: raw.slice(0, 500) };
    }

    if (r.ok) {
      const { text, blocked, errMsg } = extractText(data);
      if (errMsg) throw mapHttpStatusToIntegrationError(502, errMsg);
      if (blocked && !text.trim()) throw new IntegrationError("Gemini blocked", "gemini", "FORBIDDEN", 200, blocked);
      if (!text.trim()) throw new IntegrationError("Gemini returned empty content", "gemini", "UPSTREAM_ERROR", 200);
      return text;
    }

    const retryable = r.status === 503 || r.status === 429;
    const last = attempt === attempts - 1;
    if (retryable && !last) {
      const wait = baseMs * 2 ** attempt + Math.floor(Math.random() * 400);
      await sleep(wait);
      continue;
    }

    throw mapHttpStatusToIntegrationError(r.status, lastDetail);
  }

  throw mapHttpStatusToIntegrationError(lastStatus ?? 502, lastDetail);
}

