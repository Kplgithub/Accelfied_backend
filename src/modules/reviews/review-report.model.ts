import { Schema, model, type Types } from 'mongoose';

export const REPORT_REASONS = ['not-a-client', 'wrong-company', 'offensive', 'private-information', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_STATUSES = ['open', 'upheld', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

const reportSchema = new Schema(
  {
    reviewId: { type: Schema.Types.ObjectId, ref: 'Review', required: true },
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    reporterUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reporterEmail: { type: String, required: true },
    /** True when the person reporting manages the reviewed company. */
    byCompanyOwner: { type: Boolean, default: false },
    reason: { type: String, enum: REPORT_REASONS, required: true },
    details: { type: String, default: '' },
    status: { type: String, enum: REPORT_STATUSES, default: 'open' },
    reviewNote: { type: String, default: '' },
    decidedAt: { type: Date },
  },
  { timestamps: true },
);
reportSchema.index({ reviewId: 1, reporterUserId: 1 }, { unique: true, partialFilterExpression: { status: 'open' } });
reportSchema.index({ status: 1, createdAt: 1 });

export interface ReviewReport {
  _id: Types.ObjectId;
  reviewId: Types.ObjectId;
  companyId: Types.ObjectId;
  reporterUserId: Types.ObjectId;
  reporterEmail: string;
  byCompanyOwner: boolean;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  reviewNote: string;
  decidedAt?: Date | null;
  createdAt: Date;
}

export const ReviewReportModel = model('ReviewReport', reportSchema);
