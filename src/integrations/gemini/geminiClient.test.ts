import { describe, expect, it, vi } from "vitest";
import { IntegrationError } from "../errors.ts";
import { generateContent } from "./geminiClient.ts";

describe("geminiClient.generateContent", () => {
  it("throws CONFIG_MISSING when api key absent", async () => {
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    try {
      await expect(
        generateContent({ prompt: "hi", images: [] }),
      ).rejects.toMatchObject({ code: "CONFIG_MISSING", integration: "gemini" });
    } finally {
      if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
    }
  });

  it("maps 503 to UPSTREAM_UNAVAILABLE", async () => {
    const prev = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "x";
    process.env.GEMINI_MAX_RETRIES = "1";
    process.env.GEMINI_RETRY_BASE_MS = "1";

    const fetchMock = vi.fn(async () => {
      return {
        ok: false,
        status: 503,
        text: async () => JSON.stringify({ error: { message: "overloaded", code: 503 } }),
      } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      await expect(
        generateContent({ prompt: "hi", images: [] }),
      ).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE", integration: "gemini", upstreamStatus: 503 });
    } finally {
      vi.unstubAllGlobals();
      if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
      else delete process.env.GEMINI_API_KEY;
      delete process.env.GEMINI_MAX_RETRIES;
      delete process.env.GEMINI_RETRY_BASE_MS;
    }
  });
});

