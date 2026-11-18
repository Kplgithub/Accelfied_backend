import { Schema, model, type Types } from 'mongoose';
import { PROJECT_BUDGETS, TEAM_SIZES } from '../shared/constants.js';

export const REVIEW_STATUSES = ['pending', 'published', 'rejected'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

const score = { type: Number, required: true, min: 1, max: 5 };

const reviewSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    /** The signed-in account that wrote the review. */
    authorUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewer: {
      name: { type: String, required: true },
      email: { type: String, required: true, lowercase: true, trim: true },
      jobTitle: { type: String, required: true },
      companyName: { type: String, required: true },
      industry: { type: String, default: '' },
      companySize: { type: String, enum: TEAM_SIZES, required: true },
      location: { type: String, default: '' },
      /** When true, only the job title and industry are shown publicly. */
      anonymous: { type: Boolean, default: false },
    },
    project: {
      title: { type: String, required: true },
      serviceSlug: { type: String, required: true },
      serviceName: { type: String, required: true },
      budget: { type: String, enum: PROJECT_BUDGETS, required: true },
      startedOn: { type: Date, required: true },
      endedOn: { type: Date },
      ongoing: { type: Boolean, default: false },
    },
    ratings: {
      overall: score,
      quality: score,
      schedule: score,
      cost: score,
      willingToRefer: score,
    },
    content: {
      background: { type: String, required: true },
      challenge: { type: String, required: true },
      solution: { type: String, required: true },
      results: { type: String, required: true },
    },
    status: { type: String, enum: REVIEW_STATUSES, default: 'pending' },
    /** Set by a moderator once the reviewer's identity and project were confirmed. */
    verified: { type: Boolean, default: false },
    moderationNote: { type: String, default: '' },
    /** The company emailed this reviewer an invite from its dashboard. Helps moderators. */
    invited: { type: Boolean, default: false },
    publishedAt: { type: Date },
    ipHash: { type: String, default: '' },
  },
  { timestamps: true },
);

// Profile pages: newest published reviews for one company.
reviewSchema.index({ companyId: 1, status: 1, publishedAt: -1, _id: -1 });
reviewSchema.index({ companyId: 1, status: 1, 'ratings.overall': -1, publishedAt: -1 });
// "My reviews" in the account dashboard.
reviewSchema.index({ authorUserId: 1, createdAt: -1 });
// A company's own dashboard lists its reviews in every status.
reviewSchema.index({ companyId: 1, createdAt: -1 });
// Moderation queue.
reviewSchema.index({ status: 1, createdAt: 1 });
// Admin charts and reports read by creation date.
reviewSchema.index({ createdAt: -1 });
// One review per reviewer email per company.
reviewSchema.index(
  { companyId: 1, 'reviewer.email': 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['pending', 'published'] } } },
);

export interface Review {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  authorUserId?: Types.ObjectId | null;
  reviewer: {
    name: string;
    email: string;
    jobTitle: string;
    companyName: string;
    industry: string;
    companySize: string;
    location: string;
    anonymous: boolean;
  };
  project: {
    title: string;
    serviceSlug: string;
    serviceName: string;
    budget: string;
    startedOn: Date;
    endedOn?: Date | null;
    ongoing: boolean;
  };
  ratings: { overall: number; quality: number; schedule: number; cost: number; willingToRefer: number };
  content: { background: string; challenge: string; solution: string; results: string };
  status: ReviewStatus;
  verified: boolean;
  moderationNote: string;
  invited?: boolean;
  publishedAt?: Date | null;
  ipHash: string;
  createdAt: Date;
  updatedAt: Date;
}
export const ReviewModel = model('Review', reviewSchema);
