import mongoose, { Schema, Document } from "mongoose";

export interface ISavedBillAccount extends Document {
  name: string;
  nameLower: string;
  numbers: string[];
  createdAt: Date;
  updatedAt: Date;
}

const SavedBillAccountSchema: Schema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    nameLower: { type: String, required: true, unique: true, lowercase: true, trim: true },
    numbers: [{ type: String, trim: true }],
  },
  { timestamps: true }
);

export default mongoose.model<ISavedBillAccount>("SavedBillAccount", SavedBillAccountSchema);
