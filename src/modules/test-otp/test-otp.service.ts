import { timingSafeEqual } from 'node:crypto';
import { Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { hashPassword } from '../../lib/password.js';
import { EmailTokenModel } from '../auth/email-token.model.js';
import { PasswordResetModel, SessionModel } from '../auth/session.model.js';
import { UserModel } from '../auth/user.model.js';
import { ClaimModel } from '../claims/claim.model.js';

/**
 * Testing switch for while no email provider is set up. When TEST_OTP holds a
 * 6-digit code, every step that waits on an emailed link also accepts that code
 * typed on screen. Anyone who knows the code can reset any password, so it must
 * be removed (unset TEST_OTP) before real users arrive.
 */
export class TestOtpService {
  private readonly code: Buffer | null;

  constructor(
    private readonly cache: Cache,
    code: string | undefined,
  ) {
    this.code = code && /^\d{6}$/.test(code) ? Buffer.from(code) : null;
  }

  get enabled(): boolean {
    return this.code !== null;
  }

  /** New password with the code, after the person asked for a reset on the forgot-password page. */
  async resetPassword(email: string, code: string, password: string): Promise<void> {
    this.check(code);
    const user = await UserModel.findOne({ email, status: 'active' }, { _id: 1 }).lean<{ _id: Types.ObjectId }>();
    const reset = user
      ? await PasswordResetModel.findOneAndDelete({ userId: user._id, expiresAt: { $gt: new Date() } }).lean<{ userId: Types.ObjectId }>()
      : null;
    if (!user || !reset) throw new HttpError(400, 'INVALID_TOKEN', 'This code has expired. Please ask for a new one.');
    await UserModel.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(password) } });
    // Same as a reset by link: every device is signed out.
    const sessions = await SessionModel.find({ userId: user._id }, { tokenHash: 1 }).lean<Array<{ tokenHash: string }>>();
    if (sessions.length) {
      await SessionModel.deleteMany({ userId: user._id });
      await this.cache.del(...sessions.map((s) => sessionKey(s.tokenHash)));
    }
  }

  /** Confirms the signed-in account's email. */
  async verifyEmail(userId: string, code: string): Promise<void> {
    this.check(code);
    const id = new Types.ObjectId(userId);
    await UserModel.updateOne({ _id: id }, { $min: { emailVerifiedAt: new Date() } });
    await EmailTokenModel.deleteMany({ userId: id, purpose: 'verify-email' });
    await this.forgetSessions(id);
  }

  /** Confirms the work email on one of the signed-in account's claims; the claim then goes to our team. */
  async confirmClaim(userId: string, claimId: string, code: string): Promise<void> {
    this.check(code);
    if (!Types.ObjectId.isValid(claimId)) throw notFound('Claim not found');
    const claim = await ClaimModel.findOneAndUpdate(
      { _id: claimId, userId: new Types.ObjectId(userId), status: 'unconfirmed' },
      { $set: { status: 'pending', emailConfirmedAt: new Date() } },
      { projection: { _id: 1 } },
    ).lean<{ _id: Types.ObjectId }>();
    if (!claim) throw new HttpError(400, 'INVALID_TOKEN', 'This claim was already confirmed or closed.');
    await EmailTokenModel.deleteMany({ purpose: 'claim', refId: claim._id });
  }

  private check(code: string): void {
    if (!this.code) throw notFound('Route not found');
    const typed = Buffer.from(code.trim());
    if (typed.length !== this.code.length || !timingSafeEqual(typed, this.code)) {
      throw new HttpError(400, 'INVALID_CODE', 'That code is not right. Check it and try again.');
    }
  }

  /** Drops cached sessions so the next request sees the confirmed email. */
  private async forgetSessions(userId: Types.ObjectId): Promise<void> {
    const sessions = await SessionModel.find({ userId, expiresAt: { $gt: new Date() } }, { tokenHash: 1 }).lean<Array<{ tokenHash: string }>>();
    if (sessions.length) await this.cache.del(...sessions.map((s) => sessionKey(s.tokenHash)));
  }
}

function sessionKey(tokenHash: string): string {
  return `session:${tokenHash}`;
}
