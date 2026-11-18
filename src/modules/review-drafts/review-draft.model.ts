import { Schema, model, type Types } from 'mongoose';

/** Drafts disappear this long after the last save. */
export const DRAFT_TTL_SECONDS = 60 * 60 * 24 * 60;

/**
 * A half-written review, saved with "Save & exit" so the reviewer can finish
 * later on any device. The answers are checked only when the review is sent.
 */
const reviewDraftSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    companySlug: { type: String, required: true },
    step: { type: Number, default: 0, min: 0, max: 50 },
    answers: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, minimize: false },
);

reviewDraftSchema.index({ userId: 1, companySlug: 1 }, { unique: true });
reviewDraftSchema.index({ updatedAt: 1 }, { expireAfterSeconds: DRAFT_TTL_SECONDS });

export interface ReviewDraft {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  companySlug: string;
  step: number;
  answers: Record<string, string | number | boolean>;
  updatedAt: Date;
}

export const ReviewDraftModel = model('ReviewDraft', reviewDraftSchema);
