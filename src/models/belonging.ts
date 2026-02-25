import mongoose, { Document, Schema, Types } from "mongoose";

export interface IBelonging extends Document {
  title: string;
  description: string;
  chipUid: string;
  owner: Types.ObjectId;
  isStolen: boolean;
  stolenAt: Date | null;
  stolenLocation: string;
  photoUrl: string;
}

const BelongingSchema = new Schema(
  {
    title: { type: String, required: true },
    description: { type: String, default: "" },
    chipUid: { type: String, required: true, unique: true, index: true },
    owner: { type: Schema.Types.ObjectId, ref: "User", required: true },

    isStolen: { type: Boolean, default: false },
    stolenAt: { type: Date, default: null },
    stolenLocation: { type: String, default: "" },

    photoUrl: { type: String, default: "" },
  },
  { timestamps: true },
);

export default mongoose.model<IBelonging>("Belonging", BelongingSchema);
