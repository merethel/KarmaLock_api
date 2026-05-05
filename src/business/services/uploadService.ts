import { uploadImage as uploadCloudinaryImage } from "../../integrations/cloudinary/cloudinaryClient.ts";
import { IntegrationError } from "../../integrations/errors.ts";

export async function uploadImage(params: { userId: string | null; buffer: Buffer }) {
  const folder = (process.env.CLOUDINARY_FOLDER || "karmalock").trim();
  const userPart = (params.userId || "unknown").slice(-12);
  const publicId = `${folder}/${userPart}/${Date.now()}`;

  try {
    return await uploadCloudinaryImage({ publicId, buffer: params.buffer });
  } catch (err) {
    if (err instanceof IntegrationError) throw err;
    throw err;
  }
}

