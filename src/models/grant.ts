import mongoose, { Document, Schema, Types } from "mongoose";

export type GrantStatus = "active" | "revoked";

export interface IGrant extends Document {
  belongingId: Types.ObjectId;
  fromUser: Types.ObjectId; // owner who granted
  toUser: Types.ObjectId; // recipient
  status: GrantStatus;
  revokedAt?: Date | null;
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
      enum: ["active", "revoked"],
      default: "active",
      index: true,
    },
    revokedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true },
);

// Idempotency for "active" grants
GrantSchema.index(
  { belongingId: 1, toUser: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "active" } },
);

export default mongoose.model<IGrant>("Grant", GrantSchema);
