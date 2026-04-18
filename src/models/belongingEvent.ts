import mongoose, { Document, Schema, Types } from "mongoose";

export type BelongingEventType =
  | "belonging.created"
  | "belonging.updated"
  | "belonging.grant.created"
  | "belonging.grant.accepted"
  | "belonging.grant.declined"
  | "belonging.grant.revoked"
  | "belonging.grant.invite_cancelled"
  | "belonging.transfer.requested"
  | "belonging.transfer.accepted"
  | "belonging.transfer.declined"
  | "belonging.transfer.cancelled";

export type BelongingEventChanges = Record<
  string,
  {
    from: unknown;
    to: unknown;
  }
>;

export type BelongingEventUserSnapshot = {
  id: string;
  name: string;
  email: string;
};

export interface IBelongingEvent extends Document {
  belonging: Types.ObjectId;
  type: BelongingEventType;
  actor: Types.ObjectId;
  metadata: {
    changes?: BelongingEventChanges;
    fromUser?: BelongingEventUserSnapshot;
    toUser?: BelongingEventUserSnapshot;
    note?: string;
    transferId?: string;
    grantId?: string;
    chipUid?: string;
    title?: string;
    /** ISO 8601 — belonging document createdAt (for reports that read metadata only) */
    belongingCreatedAt?: string;
    source: "manual" | "system" | "create" | "grant";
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
      changes: { type: Schema.Types.Mixed, required: false, default: undefined },
      fromUser: { type: Schema.Types.Mixed, required: false, default: undefined },
      toUser: { type: Schema.Types.Mixed, required: false, default: undefined },
      note: { type: String, required: false, default: "" },
      transferId: { type: String, required: false, default: undefined },
      grantId: { type: String, required: false, default: undefined },
      chipUid: { type: String, required: false, default: undefined },
      title: { type: String, required: false, default: undefined },
      belongingCreatedAt: { type: String, required: false, default: undefined },
      source: { type: String, required: true, default: "manual" },
    },
  },
  { timestamps: true },
);

BelongingEventSchema.index({ belonging: 1, _id: -1 });
BelongingEventSchema.index({ type: 1, "metadata.transferId": 1 });

export default mongoose.model<IBelongingEvent>(
  "BelongingEvent",
  BelongingEventSchema,
);
