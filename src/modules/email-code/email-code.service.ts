import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { HttpError } from '../../lib/errors.js';
import type { Mailer } from '../../lib/mailer.js';
import { EmailTokenModel } from '../auth/email-token.model.js';
import { SessionModel } from '../auth/session.model.js';
import { UserModel } from '../auth/user.model.js';
import { renderEmail } from '../notifications/email-layout.js';
import { EmailCodeModel } from './email-code.model.js';

const CODE_TTL_MINUTES = 10;
/** Wrong tries before a code stops working and a new one is needed. */
const MAX_ATTEMPTS = 5;
/** One new code per minute, and at most this many an hour, per account. */
const RESEND_SECONDS = 60;
const HOURLY_LIMIT = 8;

export interface CodeSent {
  email: string;
  expiresInMinutes: number;
}

/**
 * Confirms a new account's email with a 6-digit code sent by email, typed on
 * the website right after signing up. When TEST_OTP is set, that code is
 * accepted too (testing only).
 */
export class EmailCodeService {
  private readonly testCode: Buffer | null;

  constructor(
    private readonly cache: Cache,
    private readonly mailer: Mailer,
    private readonly websiteUrl: string,
    testCode?: string,
  ) {
    this.testCode = testCode && /^\d{6}$/.test(testCode) ? Buffer.from(testCode) : null;
  }

  /** Emails a fresh code to the account. Returns null when the email is already confirmed. */
  async send(userId: string): Promise<CodeSent | null> {
    if (!Types.ObjectId.isValid(userId)) return null;
    const user = await UserModel.findById(userId, { email: 1, firstName: 1, emailVerifiedAt: 1 }).lean<{
      _id: Types.ObjectId;
      email: string;
      firstName?: string;
      emailVerifiedAt?: Date | null;
    }>();
    if (!user || user.emailVerifiedAt) return null;
    if ((await this.cache.incr(`email-code:send:${userId}`, RESEND_SECONDS)) > 1) {
      throw new HttpError(429, 'TOO_MANY_REQUESTS', 'We just sent a code. Please wait a minute before asking for a new one.');
    }
    if ((await this.cache.incr(`email-code:hour:${userId}`, 3600)) > HOURLY_LIMIT) {
      throw new HttpError(429, 'TOO_MANY_REQUESTS', 'Too many codes asked for. Please try again in an hour.');
    }
    return this.issue(user);
  }

  /** Sends the first code right after signup. Never throws, so a mail problem cannot break signing up. */
  async sendAfterSignup(user: { _id: Types.ObjectId; email: string; firstName?: string }): Promise<void> {
    try {
      await this.cache.incr(`email-code:send:${String(user._id)}`, RESEND_SECONDS);
      await this.cache.incr(`email-code:hour:${String(user._id)}`, 3600);
      await this.issue(user);
    } catch {
      // The person can ask for a new code on the next screen.
    }
  }

  /** Checks the code and confirms the email. */
  async verify(userId: string, code: string): Promise<void> {
    const id = new Types.ObjectId(userId);
    const user = await UserModel.findById(id, { email: 1, emailVerifiedAt: 1 }).lean<{ email: string; emailVerifiedAt?: Date | null }>();
    if (!user) throw new HttpError(400, 'INVALID_CODE', 'That code is not right. Check it and try again.');
    if (user.emailVerifiedAt) return;

    if (!this.isTestCode(code)) {
      const record = await EmailCodeModel.findOne({ userId: id, expiresAt: { $gt: new Date() } }).lean<{
        _id: Types.ObjectId;
        email: string;
        codeHash: string;
        attempts: number;
      }>();
      if (!record || record.email !== user.email) {
        throw new HttpError(400, 'CODE_EXPIRED', 'This code has expired. Ask for a new one.');
      }
      if (record.attempts >= MAX_ATTEMPTS) {
        await EmailCodeModel.deleteOne({ _id: record._id });
        throw new HttpError(400, 'CODE_EXPIRED', 'Too many wrong tries. Ask for a new code.');
      }
      if (!sameHash(record.codeHash, hashCode(userId, code))) {
        // Counted atomically, so parallel guesses cannot get past the limit.
        await EmailCodeModel.updateOne({ _id: record._id }, { $inc: { attempts: 1 } });
        throw new HttpError(400, 'INVALID_CODE', 'That code is not right. Check it and try again.');
      }
    }

    // Only confirms the address the account still uses.
    await UserModel.updateOne({ _id: id, email: user.email }, { $min: { emailVerifiedAt: new Date() } });
    await Promise.all([EmailCodeModel.deleteMany({ userId: id }), EmailTokenModel.deleteMany({ userId: id, purpose: 'verify-email' })]);
    await this.forgetSessions(id);
  }

  private async issue(user: { _id: Types.ObjectId; email: string; firstName?: string }): Promise<CodeSent> {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await EmailCodeModel.updateOne(
      { userId: user._id },
      {
        $set: {
          email: user.email,
          codeHash: hashCode(String(user._id), code),
          attempts: 0,
          expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60_000),
        },
      },
      { upsert: true },
    );
    const base = this.websiteUrl.replace(/\/+$/, '');
    this.mailer
      .send(
        renderEmail(
          {
            to: user.email,
            subject: `${code} is your Accelfied code`,
            heading: 'Confirm your email address',
            paragraphs: [
              user.firstName ? `Hi ${user.firstName},` : 'Hello,',
              'Enter this code on Accelfied to confirm your email address:',
              code,
              `The code works for ${CODE_TTL_MINUTES} minutes. Never share it with anyone.`,
            ],
            footnote: 'If you did not create an Accelfied account, you can ignore this email.',
          },
          `${base}/email-logo.png`,
        ),
      )
      .catch(() => undefined);
    return { email: user.email, expiresInMinutes: CODE_TTL_MINUTES };
  }

  private isTestCode(code: string): boolean {
    if (!this.testCode) return false;
    const typed = Buffer.from(code.trim());
    return typed.length === this.testCode.length && timingSafeEqual(typed, this.testCode);
  }

  /** Drops cached sessions so the next request sees the confirmed email. */
  private async forgetSessions(userId: Types.ObjectId): Promise<void> {
    const sessions = await SessionModel.find({ userId, expiresAt: { $gt: new Date() } }, { tokenHash: 1 }).lean<Array<{ tokenHash: string }>>();
    if (sessions.length) await this.cache.del(...sessions.map((s) => `session:${s.tokenHash}`));
  }
}

function hashCode(userId: string, code: string): string {
  return createHash('sha256').update(`${userId}:${code.trim()}`).digest('hex');
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}
