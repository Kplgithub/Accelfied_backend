import { Schema, model, type Types } from 'mongoose';

/** How a company reached Accelfied. */
export const COMPANY_SOURCES = ['invite', 'personal', 'direct', 'import', 'team'] as const;
export type CompanySource = (typeof COMPANY_SOURCES)[number];

/**
 * Someone who opened a personal link (www.accelfied.com/join?ref=...) then made an account.
 * The website reports it once, right after the account is made. One row per account.
 */
const personalLinkSignupSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    ref: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { versionKey: false },
);
personalLinkSignupSchema.index({ ref: 1 });
personalLinkSignupSchema.index({ at: -1 });

export interface PersonalLinkSignup {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  ref: string;
  at: Date;
}
export const PersonalLinkSignupModel = model('PersonalLinkSignup', personalLinkSignupSchema);

/**
 * One row per company for the admin All companies page: where it came from and each step
 * after that. Built from invites, personal links, imports, accounts, the activity log and
 * Verified checks; rebuilt for changed companies every few minutes. Nothing here is typed in.
 */
const companyJourneySchema = new Schema(
  {
    _id: { type: Schema.Types.ObjectId, ref: 'Company' },
    name: { type: String, required: true },
    nameLower: { type: String, required: true },
    slug: { type: String, default: '' },
    status: { type: String, required: true },
    badge: { type: Boolean, default: false },
    source: { type: String, enum: COMPANY_SOURCES, required: true },
    companyCreatedAt: { type: Date },
    link: {
      sentAt: { type: Date },
      sentBy: { type: String },
      emails: { type: Number },
      openedAt: { type: Date },
      opens: { type: Number },
      ref: { type: String },
      prepared: { type: Boolean },
      importedAt: { type: Date },
      importedBy: { type: String },
    },
    accountAt: { type: Date },
    listing: {
      approvedAt: { type: Date },
      approvedBy: { type: String },
      direct: { type: Boolean },
    },
    check: {
      status: { type: String },
      submittedAt: { type: Date },
      decidedAt: { type: Date },
      approvedBy: { type: String },
    },
    /** Admins who approved the listing or the Verified check. */
    approvers: { type: [String], default: [] },
    refreshedAt: { type: Date, required: true },
  },
  { versionKey: false, collection: 'company_journeys' },
);
companyJourneySchema.index({ companyCreatedAt: -1, _id: -1 });
companyJourneySchema.index({ source: 1, companyCreatedAt: -1 });
companyJourneySchema.index({ approvers: 1, companyCreatedAt: -1 });
companyJourneySchema.index({ badge: 1, companyCreatedAt: -1 });
companyJourneySchema.index({ 'check.status': 1, companyCreatedAt: -1 });
companyJourneySchema.index({ nameLower: 1 });

export interface CompanyJourney {
  _id: Types.ObjectId;
  name: string;
  nameLower: string;
  slug: string;
  status: string;
  badge: boolean;
  source: CompanySource;
  companyCreatedAt?: Date | null;
  link?: {
    sentAt?: Date | null;
    sentBy?: string;
    emails?: number;
    openedAt?: Date | null;
    opens?: number;
    ref?: string;
    prepared?: boolean;
    importedAt?: Date | null;
    importedBy?: string;
  };
  accountAt?: Date | null;
  listing?: { approvedAt?: Date | null; approvedBy?: string | null; direct?: boolean };
  check?: { status?: string; submittedAt?: Date | null; decidedAt?: Date | null; approvedBy?: string | null };
  approvers: string[];
  refreshedAt: Date;
}
export const CompanyJourneyModel = model('CompanyJourney', companyJourneySchema);
