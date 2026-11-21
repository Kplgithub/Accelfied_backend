import { Schema, model, type Types } from 'mongoose';

/**
 * queued: saved, first email not out yet (also while email sending is off).
 * sent: at least one email went out; more follow-ups may be due.
 * joined: an account now exists for this email, or the linked listing was claimed.
 * unsubscribed: the company asked for no more emails.
 * stopped: an admin stopped the follow-ups.
 */
export const COMPANY_INVITE_STATUSES = ['queued', 'sent', 'joined', 'unsubscribed', 'stopped'] as const;
export type CompanyInviteStatus = (typeof COMPANY_INVITE_STATUSES)[number];

/** An admin invited a company, by email, to join Accelfied (or claim the listing we already made for it). */
const companyInviteSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, unique: true },
    companyName: { type: String, required: true, trim: true },
    contactName: { type: String, default: '', trim: true },
    website: { type: String, default: '' },
    /** An unclaimed listing for this company, when there is one: the email then asks them to claim it. */
    companyId: { type: Schema.Types.ObjectId, ref: 'Company' },
    companySlug: { type: String, default: '' },
    status: { type: String, enum: COMPANY_INVITE_STATUSES, default: 'queued', index: true },
    /** Emails sent so far: 1 is the invite, 2 and 3 are follow-ups. */
    sendCount: { type: Number, default: 0 },
    /** How many emails in total this invite may send (1 = no follow-ups). */
    maxSends: { type: Number, default: 3, min: 1, max: 3 },
    lastSentAt: { type: Date },
    /** When the next email is due. Unset once nothing more will be sent. */
    nextSendAt: { type: Date },
    joinedAt: { type: Date },
    /** Goes in the unsubscribe link. Not a secret beyond that. */
    unsubscribeToken: { type: String, required: true, unique: true },
    invitedBy: { type: String, default: '' },
    /** Clicks on the links in our emails (link checkers left out). */
    clickCount: { type: Number, default: 0 },
    firstClickedAt: { type: Date },
    lastClickedAt: { type: Date },
    /** Which link and which email (1 to 3) the latest click came from. */
    lastClickedLink: { type: String },
    lastClickedStep: { type: Number },
    /** City from the invite list, used for the prepared profile when the website does not name one. */
    city: { type: String, default: '', trim: true },
    /** Publish a profile and make an account before the first email, and send a set-password link. */
    prepareProfile: { type: Boolean, default: false },
    /** The account made for the company. It has no password until the company opens the set-password link. */
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    /** The profile we published for the company. */
    preparedCompanyId: { type: Schema.Types.ObjectId, ref: 'Company' },
    preparedSlug: { type: String, default: '' },
    /** When the company set its password (or signed in with Google or LinkedIn) and took over the profile. */
    activatedAt: { type: Date },
    /** Emails the company sent back (latest 10), from Brevo inbound parsing. */
    replies: {
      type: [{ _id: false, from: String, name: String, subject: String, text: String, receivedAt: Date }],
      default: undefined,
    },
    replyCount: { type: Number, default: 0 },
    firstRepliedAt: { type: Date },
    lastRepliedAt: { type: Date },
  },
  { timestamps: true },
);
companyInviteSchema.index({ nextSendAt: 1 }, { partialFilterExpression: { nextSendAt: { $type: 'date' } } });
companyInviteSchema.index({ status: 1, createdAt: -1 });
companyInviteSchema.index({ createdAt: -1 });
companyInviteSchema.index({ userId: 1 }, { partialFilterExpression: { userId: { $exists: true } } });
companyInviteSchema.index({ firstRepliedAt: -1 }, { partialFilterExpression: { firstRepliedAt: { $type: 'date' } } });
companyInviteSchema.index({ firstClickedAt: -1 }, { partialFilterExpression: { firstClickedAt: { $type: 'date' } } });

export interface CompanyInvite {
  _id: Types.ObjectId;
  email: string;
  companyName: string;
  contactName: string;
  website: string;
  companyId?: Types.ObjectId | null;
  companySlug: string;
  status: CompanyInviteStatus;
  sendCount: number;
  maxSends: number;
  lastSentAt?: Date | null;
  nextSendAt?: Date | null;
  joinedAt?: Date | null;
  unsubscribeToken: string;
  invitedBy: string;
  clickCount?: number;
  firstClickedAt?: Date | null;
  lastClickedAt?: Date | null;
  lastClickedLink?: string;
  lastClickedStep?: number;
  city?: string;
  prepareProfile?: boolean;
  userId?: Types.ObjectId | null;
  preparedCompanyId?: Types.ObjectId | null;
  preparedSlug?: string;
  activatedAt?: Date | null;
  replies?: Array<{ from: string; name: string; subject: string; text: string; receivedAt: Date }>;
  replyCount?: number;
  firstRepliedAt?: Date | null;
  lastRepliedAt?: Date | null;
  createdAt: Date;
}
export const CompanyInviteModel = model('CompanyInvite', companyInviteSchema);
