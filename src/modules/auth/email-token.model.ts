import { Schema, model, type Types } from 'mongoose';

export const EMAIL_TOKEN_PURPOSES = ['verify-email', 'claim'] as const;
export type EmailTokenPurpose = (typeof EMAIL_TOKEN_PURPOSES)[number];

/**
 * One-time links sent by email to prove someone can read an inbox: confirming
 * a new account's email, or the work email on a company claim. Only the hash
 * of the token is stored.
 */
const emailTokenSchema = new Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    purpose: { type: String, enum: EMAIL_TOKEN_PURPOSES, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    /** What the link confirms when it is not the account itself, e.g. a claim id. */
    refId: { type: Schema.Types.ObjectId },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
emailTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
emailTokenSchema.index({ userId: 1, purpose: 1 });

export interface EmailToken {
  _id: Types.ObjectId;
  tokenHash: string;
  purpose: EmailTokenPurpose;
  userId: Types.ObjectId;
  email: string;
  refId?: Types.ObjectId | null;
  expiresAt: Date;
  createdAt: Date;
}
export const EmailTokenModel = model('EmailToken', emailTokenSchema);
