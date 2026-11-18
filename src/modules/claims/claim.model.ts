import { Schema, model, type Types } from 'mongoose';

/**
 * `unconfirmed`: waiting for the claimant to open the link sent to their work email.
 * `pending`: work email confirmed, waiting for our team.
 */
export const CLAIM_STATUSES = ['unconfirmed', 'pending', 'approved', 'rejected'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

const claimSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** The claimant's work email; its domain matches the company website. */
    workEmail: { type: String, required: true, lowercase: true, trim: true },
    fullName: { type: String, required: true },
    jobTitle: { type: String, required: true },
    phone: { type: String, default: '' },
    message: { type: String, default: '' },
    status: { type: String, enum: CLAIM_STATUSES, default: 'pending' },
    reviewNote: { type: String, default: '' },
    /** When the claimant opened the link sent to their work email. */
    emailConfirmedAt: { type: Date },
    decidedAt: { type: Date },
  },
  { timestamps: true },
);

// One open claim per person per company.
claimSchema.index({ companyId: 1, userId: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });
claimSchema.index(
  { companyId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { status: 'unconfirmed' }, name: 'companyId_1_userId_1_unconfirmed' },
);
claimSchema.index({ status: 1, createdAt: 1 });
claimSchema.index({ userId: 1, createdAt: -1 });

export interface Claim {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  userId: Types.ObjectId;
  workEmail: string;
  fullName: string;
  jobTitle: string;
  phone: string;
  message: string;
  status: ClaimStatus;
  reviewNote: string;
  emailConfirmedAt?: Date | null;
  decidedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
export const ClaimModel = model('CompanyClaim', claimSchema);
