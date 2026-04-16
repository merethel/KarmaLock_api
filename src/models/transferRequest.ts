import mongoose, { Document, Schema, Types } from "mongoose";

export type TransferStatus = "pending" | "accepted" | "declined";

export interface ITransferRequest extends Document {
  belongingId: Types.ObjectId;
  fromUser: Types.ObjectId;
  toUser: Types.ObjectId;
  status: TransferStatus;
  // Optional snapshot fields so the UI can render without extra queries
  title?: string;
  photoUrl?: string;
  chipUid?: string;
}

const TransferRequestSchema = new Schema(
  {
    belongingId: { type: Schema.Types.ObjectId, ref: "Belonging", required: true, index: true },
    fromUser: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    toUser: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    status: { type: String, enum: ["pending", "accepted", "declined"], default: "pending", index: true },
    title: { type: String, default: "" },
    photoUrl: { type: String, default: "" },
    chipUid: { type: String, default: "" },
  },
  { timestamps: true },
);

export default mongoose.model<ITransferRequest>("TransferRequest", TransferRequestSchema);

