import { Schema, model, type Types } from 'mongoose';

/**
 * Owner-only dashboard state for one company, kept beside the listing so the
 * company model stays as it is: skipped tasks, the pinned review, the team
 * story and which portfolio item came from which reviewed project.
 */
const companyWorkspaceSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, unique: true },
    skippedTasks: { type: [String], default: [] },
    featuredReviewId: { type: Schema.Types.ObjectId, ref: 'Review', default: null },
    story: { type: String, default: '' },
    portfolioLinks: {
      type: [{ _id: false, reviewId: { type: Schema.Types.ObjectId, required: true }, itemId: { type: Schema.Types.ObjectId, required: true } }],
      default: [],
    },
  },
  { timestamps: true },
);

export interface CompanyWorkspace {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  skippedTasks: string[];
  featuredReviewId: Types.ObjectId | null;
  story: string;
  portfolioLinks: Array<{ reviewId: Types.ObjectId; itemId: Types.ObjectId }>;
}

export const CompanyWorkspaceModel = model('CompanyWorkspace', companyWorkspaceSchema, 'companyworkspaces');

/** The person's own profile details, beside the login account. One per user. */
const userProfileSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    avatarUrl: { type: String, default: '' },
    jobTitle: { type: String, default: '' },
    companyName: { type: String, default: '' },
    contactEmail: { type: String, default: '' },
    phone: { type: String, default: '' },
    linkedinUrl: { type: String, default: '' },
    xUrl: { type: String, default: '' },
    location: { type: String, default: '' },
    industry: { type: String, default: '' },
    headline: { type: String, default: '' },
    bio: { type: String, default: '' },
  },
  { timestamps: true },
);

export interface UserProfile {
  avatarUrl: string;
  jobTitle: string;
  companyName: string;
  contactEmail: string;
  phone: string;
  linkedinUrl: string;
  xUrl: string;
  location: string;
  industry: string;
  headline: string;
  bio: string;
}

export const UserProfileModel = model('UserProfile', userProfileSchema, 'userprofiles');
