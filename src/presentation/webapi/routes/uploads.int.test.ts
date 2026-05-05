import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../../../middleware/requireAuth.ts", () => {
  return {
    requireAuth: (req: any, _res: any, next: any) => {
      req.userId = "test-user";
      next();
    },
  };
});

vi.mock("../../../business/services/uploadService.ts", () => {
  return {
    uploadImage: vi.fn(async () => ({
      url: "https://example.com/x.jpg",
      publicId: "folder/abc",
      bytes: 123,
      format: "jpg",
      width: 10,
      height: 10,
      storage: "cloudinary",
    })),
  };
});

import uploadsRouter from "./uploads.ts";

describe("uploads route integration", () => {
  it("returns 400 if no file is provided", async () => {
    const app = express();
    app.use("/uploads", uploadsRouter);

    const res = await request(app)
      .post("/uploads/image")
      .set("Authorization", "Bearer fake");

    expect(res.status).toBe(400);
  });

  it("returns 200 on successful upload", async () => {
    const app = express();
    app.use("/uploads", uploadsRouter);

    const res = await request(app)
      .post("/uploads/image")
      .set("Authorization", "Bearer fake")
      .attach("image", Buffer.from("fake"), "a.jpg");

    expect(res.status).toBe(200);
    expect(res.body?.data?.storage).toBe("cloudinary");
  });
});

