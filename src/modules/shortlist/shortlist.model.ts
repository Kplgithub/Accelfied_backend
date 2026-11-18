import { Schema, model, type Types } from 'mongoose';

/** A company a person saved to compare later. */
const shortlistSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
shortlistSchema.index({ userId: 1, companyId: 1 }, { unique: true });
shortlistSchema.index({ userId: 1, createdAt: -1 });

export interface ShortlistEntry {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  companyId: Types.ObjectId;
  createdAt: Date;
}
export const ShortlistModel = model('ShortlistEntry', shortlistSchema);
