import mongoose, { Document, Schema, Types } from "mongoose";

export type GrantStatus = "pending" | "active" | "revoked" | "declined";

export interface IGrant extends Document {
  belongingId: Types.ObjectId;
  fromUser: Types.ObjectId; // owner who granted
  toUser: Types.ObjectId; // recipient
  status: GrantStatus;
  respondedAt?: Date | null;
  revokedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const GrantSchema = new Schema(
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
      enum: ["pending", "active", "revoked", "declined"],
      default: "pending",
      index: true,
    },
    respondedAt: { type: Date, default: null, index: true },
    revokedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true },
);

// Idempotency: only one pending grant per (belongingId,toUser)
GrantSchema.index(
  { belongingId: 1, toUser: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "pending" } },
);

// Idempotency: only one active grant per (belongingId,toUser)
GrantSchema.index(
  { belongingId: 1, toUser: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "active" } },
);

export default mongoose.model<IGrant>("Grant", GrantSchema);
