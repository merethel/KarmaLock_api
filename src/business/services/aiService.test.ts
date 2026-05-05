import { describe, expect, it, vi } from "vitest";
import { IntegrationError } from "../../integrations/errors.ts";
import sharp from "sharp";

vi.mock("../../integrations/gemini/geminiClient.ts", () => {
  return {
    generateContent: vi.fn(async () => {
      return JSON.stringify({
        type: "watch",
        name: "Rolex Submariner",
        brand: "Rolex",
        model: "Submariner",
        color: "black",
        serialNumber: "ABC123",
        estimatedValue: 120000,
        description: "A watch",
        confidence: 0.9,
        attributes: { foo: "bar" },
        specs: { bar: "baz" },
      });
    }),
  };
});

import { describeBelongingFromPhotos } from "./aiService.ts";

describe("aiService.describeBelongingFromPhotos", () => {
  it("parses model JSON and normalizes name/type -> title/category", async () => {
    const img = await sharp({
      create: { width: 2, height: 2, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .jpeg()
      .toBuffer();

    const out = await describeBelongingFromPhotos({
      viewCount: 1,
      images: [{ buffer: img, mimeType: "image/jpeg" }],
    });

    expect(out).toHaveProperty("suggestion");
    expect(out.suggestion.title).toBe("Rolex Submariner");
    expect(out.suggestion.category).toBe("watch");
  });

  it("propagates IntegrationError from gemini", async () => {
    const img = await sharp({
      create: { width: 2, height: 2, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .jpeg()
      .toBuffer();

    const { generateContent } = await import("../../integrations/gemini/geminiClient.ts");
    (generateContent as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => {
      throw new IntegrationError("no key", "gemini", "CONFIG_MISSING");
    });

    await expect(
      describeBelongingFromPhotos({
        viewCount: 1,
        images: [{ buffer: img, mimeType: "image/jpeg" }],
      }),
    ).rejects.toBeInstanceOf(IntegrationError);
  });
});

