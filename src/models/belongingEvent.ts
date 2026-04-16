import mongoose, { Document, Schema, Types } from "mongoose";

export type BelongingEventType = "belonging.updated";

export type BelongingEventChanges = Record<
  string,
  {
    from: unknown;
    to: unknown;
  }
>;

export interface IBelongingEvent extends Document {
  belonging: Types.ObjectId;
  type: BelongingEventType;
  actor: Types.ObjectId;
  metadata: {
    changes: BelongingEventChanges;
    source: "manual" | "system";
  };
  createdAt: Date;
  updatedAt: Date;
}

const BelongingEventSchema = new Schema(
  {
    belonging: { type: Schema.Types.ObjectId, ref: "Belonging", required: true },
    type: { type: String, required: true },
    actor: { type: Schema.Types.ObjectId, ref: "User", required: true },
    metadata: {
      changes: { type: Schema.Types.Mixed, required: true, default: {} },
      source: { type: String, required: true, default: "manual" },
    },
  },
  { timestamps: true },
);

BelongingEventSchema.index({ belonging: 1, _id: -1 });

export default mongoose.model<IBelongingEvent>(
  "BelongingEvent",
  BelongingEventSchema,
);
