import { v2 as cloudinary } from "cloudinary";

let cloudinaryConfigured = false;

function ensureCloudinaryConfigured() {
  if (cloudinaryConfigured) return;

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
    throw new Error(
      "Missing Cloudinary config (set CLOUDINARY_URL or CLOUDINARY_CLOUD_NAME/CLOUDINARY_API_KEY/CLOUDINARY_API_SECRET)",
    );
  }
  cloudinaryConfigured = true;
}

export async function uploadImage(params: { userId: string | null; buffer: Buffer }) {
  ensureCloudinaryConfigured();

  const folder = (process.env.CLOUDINARY_FOLDER || "karmalock").trim();
  const userPart = (params.userId || "unknown").slice(-12);
  const publicId = `${folder}/${userPart}/${Date.now()}`;

  const result = await new Promise<{
    secure_url: string;
    public_id: string;
    bytes: number;
    format?: string;
    width?: number;
    height?: number;
  }>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        public_id: publicId,
        resource_type: "image",
        overwrite: false,
      },
      (error, uploadResult) => {
        if (error) return reject(error);
        if (!uploadResult) return reject(new Error("Missing upload result"));
        resolve(uploadResult as unknown as any);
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
}

