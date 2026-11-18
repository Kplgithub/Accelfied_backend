import { Schema, model, type Types } from 'mongoose';

export const INVITE_STATUSES = ['sent', 'reviewed'] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

/** A company asked a past client, by email, to review it. */
const reviewInviteSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    note: { type: String, default: '' },
    /** Hash of the token in the emailed link. Replaced on every resend. */
    tokenHash: { type: String, required: true, unique: true },
    status: { type: String, enum: INVITE_STATUSES, default: 'sent' },
    sentAt: { type: Date, required: true },
    sendCount: { type: Number, default: 0 },
    reviewId: { type: Schema.Types.ObjectId, ref: 'Review' },
  },
  { timestamps: true },
);
reviewInviteSchema.index({ companyId: 1, email: 1 }, { unique: true });
reviewInviteSchema.index({ companyId: 1, sentAt: -1 });

export interface ReviewInvite {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  email: string;
  name: string;
  note: string;
  tokenHash: string;
  status: InviteStatus;
  sentAt: Date;
  sendCount: number;
  reviewId?: Types.ObjectId | null;
  createdAt: Date;
}
export const ReviewInviteModel = model('ReviewInvite', reviewInviteSchema);
