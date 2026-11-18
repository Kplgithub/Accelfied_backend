import { Schema, model, type Types } from 'mongoose';

export const ACCOUNT_TYPES = ['client', 'provider'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const USER_STATUSES = ['active', 'suspended'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    /** Empty for accounts that only sign in with Google or LinkedIn. */
    passwordHash: { type: String, default: '' },
    /** External sign-in accounts linked to this user. */
    identities: {
      type: [{ _id: false, provider: { type: String, required: true }, subject: { type: String, required: true } }],
      default: [],
    },
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    /** What the person joined for: hiring a partner, or getting their company listed. */
    accountType: { type: String, enum: ACCOUNT_TYPES, required: true },
    status: { type: String, enum: USER_STATUSES, default: 'active' },
    /** Set once the person opened the link we emailed, or signed in with Google or LinkedIn. */
    emailVerifiedAt: { type: Date },
    lastLoginAt: { type: Date },
  },
  { timestamps: true },
);
userSchema.index(
  { 'identities.provider': 1, 'identities.subject': 1 },
  { unique: true, partialFilterExpression: { 'identities.subject': { $exists: true } } },
);

// Admin search, charts and reports.
userSchema.index({ createdAt: -1 });
userSchema.index({ status: 1, createdAt: -1 });

export interface User {
  _id: Types.ObjectId;
  email: string;
  passwordHash: string;
  identities: Array<{ provider: string; subject: string }>;
  firstName: string;
  lastName: string;
  accountType: AccountType;
  status: UserStatus;
  emailVerifiedAt?: Date | null;
  lastLoginAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
export const UserModel = model('User', userSchema);
