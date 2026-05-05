import { v2 as cloudinary } from "cloudinary";
import { IntegrationError } from "../errors.ts";

type CloudinaryUploadResult = {
  secure_url: string;
  public_id: string;
  bytes: number;
  format?: string;
  width?: number;
  height?: number;
};

let configured = false;

function configureOnce() {
  if (configured) return;

  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || "").trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();
  const cloudinaryUrl = (process.env.CLOUDINARY_URL || "").trim();

  if (cloudName && apiKey && apiSecret) {
    cloudinary.config({
      secure: true,
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
    });
  } else if (cloudinaryUrl) {
    process.env.CLOUDINARY_URL = cloudinaryUrl;
    cloudinary.config({ secure: true });
  } else {
    throw new IntegrationError(
      "Missing Cloudinary configuration",
      "cloudinary",
      "CONFIG_MISSING",
      undefined,
      "Set CLOUDINARY_URL or CLOUDINARY_CLOUD_NAME/CLOUDINARY_API_KEY/CLOUDINARY_API_SECRET",
    );
  }

  configured = true;
}

function mapCloudinaryError(err: unknown): IntegrationError {
  const e = err as { http_code?: unknown; message?: unknown; name?: unknown };
  const status = typeof e.http_code === "number" ? e.http_code : undefined;
  const msg = typeof e.message === "string" ? e.message : "Cloudinary error";

  if (status === 401) return new IntegrationError(msg, "cloudinary", "UNAUTHORIZED", status);
  if (status === 403) return new IntegrationError(msg, "cloudinary", "FORBIDDEN", status);
  if (status === 404) return new IntegrationError(msg, "cloudinary", "NOT_FOUND", status);
  if (status === 413) return new IntegrationError(msg, "cloudinary", "PAYLOAD_TOO_LARGE", status);
  if (status && status >= 500) return new IntegrationError(msg, "cloudinary", "UPSTREAM_UNAVAILABLE", status);
  if (status && status >= 400) return new IntegrationError(msg, "cloudinary", "BAD_REQUEST", status);
  return new IntegrationError(msg, "cloudinary", "UNKNOWN", status, JSON.stringify({ name: e.name }));
}

export async function uploadImage(params: { publicId: string; buffer: Buffer }) {
  configureOnce();

  try {
    const result = await new Promise<CloudinaryUploadResult>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          public_id: params.publicId,
          resource_type: "image",
          overwrite: false,
        },
        (error, uploadResult) => {
          if (error) return reject(error);
          if (!uploadResult) return reject(new Error("Missing upload result"));
          resolve(uploadResult as unknown as CloudinaryUploadResult);
        },
      );
      stream.end(params.buffer);
    });

    return {
      url: result.secure_url,
      publicId: result.public_id,
      bytes: result.bytes,
      format: result.format || "",
      width: result.width ?? null,
      height: result.height ?? null,
      storage: "cloudinary" as const,
    };
  } catch (err) {
    throw mapCloudinaryError(err);
  }
}

