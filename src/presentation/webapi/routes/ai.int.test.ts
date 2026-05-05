import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../../../business/services/aiService.ts", () => {
  return {
    describeBelongingFromPhotos: vi.fn(async () => ({
      suggestion: { title: "Test", category: "other" },
    })),
  };
});

import aiRouter from "./ai.ts";

describe("ai route integration", () => {
  it("returns 400 when missing images", async () => {
    const app = express();
    app.use("/ai", aiRouter);

    const res = await request(app).post("/ai/describe-belonging");
    expect(res.status).toBe(400);
  });

  it("returns 200 with suggestion for 3 images", async () => {
    const app = express();
    app.use("/ai", aiRouter);

    const res = await request(app)
      .post("/ai/describe-belonging")
      .attach("images", Buffer.from("1"), "1.jpg")
      .attach("images", Buffer.from("2"), "2.jpg")
      .attach("images", Buffer.from("3"), "3.jpg");

    expect(res.status).toBe(200);
    expect(res.body?.data?.suggestion?.title).toBe("Test");
  });
});

