import { Schema, model, type Types } from 'mongoose';

/**
 * The 6-digit code that confirms a new account's email. One live code per
 * account: asking again replaces it. Only a hash of the code is stored, and
 * MongoDB removes the row once it expires.
 */
const emailCodeSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    /** The address the code went to; the code only confirms that address. */
    email: { type: String, required: true, lowercase: true, trim: true },
    codeHash: { type: String, required: true },
    /** Wrong tries on this code. It stops working after MAX_ATTEMPTS. */
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
emailCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export interface EmailCode {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  email: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
}
export const EmailCodeModel = model('EmailCode', emailCodeSchema);
