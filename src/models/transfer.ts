import mongoose, { Document, Schema, Types } from "mongoose";

export type TransferStatus = "pending" | "accepted" | "declined" | "cancelled";

// NOTE: We intentionally avoid a separate transfer_items table for now.
// A transfer references a single belonging via belongingId.
export interface ITransfer extends Document {
  belongingId: Types.ObjectId;
  fromUser: Types.ObjectId;
  toUser: Types.ObjectId;
  status: TransferStatus;
  respondedAt?: Date | null;
  seenBySenderAt?: Date | null;
  seenByRecipientAt?: Date | null;
  // Optional snapshot fields for UI
  title?: string;
  photoUrl?: string;
  chipUid?: string;
  note?: string;
}

const TransferSchema = new Schema(
  {
    belongingId: {
      type: Schema.Types.ObjectId,
      ref: "Belonging",
      required: true,
      index: true,
    },
    fromUser: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    toUser: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["pending", "accepted", "declined", "cancelled"],
      default: "pending",
      index: true,
    },
    respondedAt: { type: Date, default: null, index: true },
    seenBySenderAt: { type: Date, default: null, index: true },
    seenByRecipientAt: { type: Date, default: null, index: true },
    title: { type: String, default: "" },
    photoUrl: { type: String, default: "" },
    chipUid: { type: String, default: "" },
    note: { type: String, default: "" },
  },
  { timestamps: true },
);

export default mongoose.model<ITransfer>("Transfer", TransferSchema);

