import mongoose, { Document, Schema, Types } from "mongoose";

export interface IBelonging extends Document {
  title: string;
  description: string;
  chipUid: string;
  owner: Types.ObjectId;
  category: string;
  brand: string;
  color: string;
  serialNumber: string;
  isStolen: boolean;
  stolenAt: Date | null;
  stolenLocation: string;
  photoUrl: string;
  attributes?: { estimatedValueDkk?: number; [key: string]: any };
  createdAt: Date;
  updatedAt: Date;
}

// models/belonging.ts
const BelongingSchema = new Schema(
  {
    chipUid: { type: String, required: true, unique: true, index: true },
    owner: { type: Schema.Types.ObjectId, ref: "User", required: true },

    title: { type: String, required: true },
    category: { type: String, default: "other" },

    brand: { type: String, default: "" },
    model: { type: String, default: "" },
    color: { type: String, default: "" },
    serialNumber: { type: String, default: "" },

    photoUrl: { type: String, default: "" },

    // flexible fields
    attributes: { type: Schema.Types.Mixed, default: {} },

    isStolen: { type: Boolean, default: false },
    stolenAt: { type: Date, default: null },
    stolenLocation: { type: String, default: "" },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
    toJSON: {
      transform: (_doc, ret) => {
        const out = ret as Record<string, unknown>;
        out.version = (out.__v as number | undefined) ?? 0;
        delete out.__v;
        return out;
      },
    },
  },
);

export default mongoose.model<IBelonging>("Belonging", BelongingSchema);
