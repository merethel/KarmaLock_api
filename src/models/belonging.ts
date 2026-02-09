import mongoose, { Document, ObjectId, Schema } from "mongoose";

export interface IBelonging extends Document {
  title: string;
  description: string;
  chipUid: string;
  owner: ObjectId;
  isStolen: boolean;
  stolenDate?: Date;
  stolenLocation?: string;
  photoUrl?: string;
}

const BelongingSchema: Schema = new Schema({
  title: { type: String, required: true },
  description: { type: String},
  chipUid: { type: String, required: true, unique: true },
  owner: { type: Schema.Types.ObjectId, ref: "User", required: true },
  isStolen: { type: Boolean, default: false },
  stolenDate: { type: Date },
  stolenLocation: { type: String },
  photoUrl: { type: String }
})

export default mongoose.model<IBelonging>("Belonging", BelongingSchema);