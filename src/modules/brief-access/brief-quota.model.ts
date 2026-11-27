import { Schema, model, type Types } from 'mongoose';

/**
 * How many of its free project briefs a company has received. One small document per company,
 * so taking a free place is a single atomic update even with many briefs arriving at once.
 */
const briefQuotaSchema = new Schema(
  {
    _id: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    used: { type: Number, default: 0 },
  },
  { timestamps: true, versionKey: false },
);

export interface BriefQuota {
  _id: Types.ObjectId;
  used: number;
}
export const BriefQuotaModel = model('BriefQuota', briefQuotaSchema);
