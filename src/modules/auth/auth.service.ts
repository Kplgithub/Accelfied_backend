import { Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { conflict, HttpError, isDuplicateKey, notFound, unauthorized } from '../../lib/errors.js';
import { DUMMY_HASH, hashPassword, verifyPassword } from '../../lib/password.js';
import { hashToken, newToken } from '../../lib/tokens.js';
import { toUserDto, type UserDto } from './auth.dto.js';
import type { LoginBody, RegisterBody } from './auth.schemas.js';
import type { NotificationService } from '../notifications/notification.service.js';
import { EmailTokenModel } from './email-token.model.js';
import { PasswordResetModel, SessionModel } from './session.model.js';
import { UserModel, type User, type UserStatus } from './user.model.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_SHORT_MS = DAY_MS;
const SESSION_REMEMBER_MS = 30 * DAY_MS;
const RESET_TTL_MS = 60 * 60 * 1000;
const VERIFY_TTL_MS = 3 * DAY_MS;
/** A new confirmation email at most this often per account. */
const VERIFY_RESEND_SECONDS = 60;
/** Failed logins allowed per email inside the window before it is paused. */
const LOGIN_FAILURE_LIMIT = 10;
const LOGIN_FAILURE_WINDOW_SECONDS = 15 * 60;
/** Sessions are looked up on every signed-in request, so keep a short-lived copy in Redis. */
const SESSION_CACHE_SECONDS = 300;

export interface AuthContext {
  user: UserDto;
  tokenHash: string;
}

export interface IssuedSession {
  token: string;
  expiresAt: string;
  user: UserDto;
}

interface CachedSession {
  user: UserDto;
  expiresAt: number;
}

export class AuthService {
  /**
   * Runs after someone proves they own an account's email: a password set through an emailed
   * link, or a Google/LinkedIn sign-in linked to an existing account. Prepared company invites use it.
   */
  onAccountOpened?: (userId: Types.ObjectId) => Promise<void>;

  constructor(
    private readonly cache: Cache,
    private readonly notify: NotificationService,
    /** When set, new accounts confirm their email with a 6-digit code instead of a link. */
    private readonly codes?: { sendAfterSignup(user: Pick<User, '_id' | 'email' | 'firstName'>): Promise<void> },
  ) {}

  /** Without an email provider nobody can confirm an address, so no one is asked to. */
  private toDto(user: Parameters<typeof toUserDto>[0]) {
    const dto = toUserDto(user);
    return this.notify.delivers ? dto : { ...dto, emailVerified: true };
  }

  async register(body: RegisterBody, meta: SessionMeta): Promise<IssuedSession> {
    const passwordHash = await hashPassword(body.password);
    try {
      const user = await UserModel.create({
        email: body.email,
        passwordHash,
        firstName: body.firstName,
        lastName: body.lastName,
        accountType: body.accountType,
        lastLoginAt: new Date(),
      });
      const created = user.toObject<User>();
      if (this.codes) await this.codes.sendAfterSignup(created);
      else await this.sendVerification(created);
      return this.issueSession(created, false, meta);
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict('An account with this email already exists. Try logging in.');
      throw error;
    }
  }

  async login(body: LoginBody, meta: SessionMeta): Promise<IssuedSession> {
    const failureKey = `login-fail:${body.email}`;
    if ((await this.cache.get<number>(failureKey) ?? 0) >= LOGIN_FAILURE_LIMIT) {
      throw new HttpError(429, 'TOO_MANY_REQUESTS', 'Too many attempts. Please wait 15 minutes or reset your password.');
    }
    const user = await UserModel.findOne({ email: body.email }).lean<User>();
    const valid = await verifyPassword(body.password, user?.passwordHash || DUMMY_HASH);
    if (!user || !user.passwordHash || !valid) {
      await this.cache.incr(failureKey, LOGIN_FAILURE_WINDOW_SECONDS);
      throw unauthorized('Email or password is incorrect');
    }
    await this.cache.del(failureKey);
    if (user.status !== 'active') throw new HttpError(403, 'FORBIDDEN', 'This account has been suspended');
    await UserModel.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
    return this.issueSession(user, body.remember, meta);
  }

  async authenticate(token: string): Promise<AuthContext | null> {
    const tokenHash = hashToken(token);
    const key = sessionKey(tokenHash);
    const cached = await this.cache.get<CachedSession>(key);
    if (cached && cached.expiresAt > Date.now()) return { user: cached.user, tokenHash };

    const session = await SessionModel.findOne({ tokenHash, expiresAt: { $gt: new Date() } }, { userId: 1, expiresAt: 1 }).lean<{
      userId: Types.ObjectId;
      expiresAt: Date;
    }>();
    if (!session) return null;
    const user = await UserModel.findOne({ _id: session.userId, status: 'active' }).lean<User>();
    if (!user) return null;

    const dto = this.toDto(user);
    const ttl = Math.min(SESSION_CACHE_SECONDS, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000));
    if (ttl > 0) await this.cache.set(key, { user: dto, expiresAt: session.expiresAt.getTime() } satisfies CachedSession, ttl);
    return { user: dto, tokenHash };
  }

  async logout(tokenHash: string): Promise<void> {
    await SessionModel.deleteOne({ tokenHash });
    await this.cache.del(sessionKey(tokenHash));
  }

  /** Always succeeds, so the response never reveals whether an email has an account. */
  async forgotPassword(email: string): Promise<void> {
    const user = await UserModel.findOne({ email, status: 'active' }, { _id: 1, email: 1, firstName: 1 }).lean<User>();
    if (!user) return;
    const { token, hash } = newToken();
    await PasswordResetModel.deleteMany({ userId: user._id });
    await PasswordResetModel.create({ tokenHash: hash, userId: user._id, expiresAt: new Date(Date.now() + RESET_TTL_MS) });
    this.notify.passwordReset(user, token);
  }

  /** Emails a fresh confirmation link. Quietly does nothing if the email is already confirmed. */
  async resendVerification(userId: string): Promise<void> {
    if (!(await this.cache.incr(`verify-resend:${userId}`, VERIFY_RESEND_SECONDS) <= 1)) {
      throw new HttpError(429, 'TOO_MANY_REQUESTS', 'We just sent a link. Please wait a minute before asking again.');
    }
    const user = await UserModel.findById(userId, { email: 1, firstName: 1, emailVerifiedAt: 1 }).lean<User>();
    if (!user || user.emailVerifiedAt) return;
    await this.sendVerification(user);
  }

  /** Confirms the email the link was sent to. Returns the account's email. */
  async verifyEmail(token: string): Promise<{ email: string }> {
    const record = await EmailTokenModel.findOneAndDelete({
      tokenHash: hashToken(token),
      purpose: 'verify-email',
      expiresAt: { $gt: new Date() },
    }).lean<{ userId: Types.ObjectId; email: string }>();
    if (!record) throw new HttpError(400, 'INVALID_TOKEN', 'This link is invalid or has expired. Ask for a new one from your dashboard.');
    // Only confirms if the account still uses the email the link went to.
    const user = await UserModel.findOneAndUpdate(
      { _id: record.userId, email: record.email },
      { $set: { emailVerifiedAt: new Date() } },
      { projection: { email: 1 } },
    ).lean<{ email: string }>();
    if (!user) throw new HttpError(400, 'INVALID_TOKEN', 'This link no longer matches your account email.');
    await this.forgetSessions(record.userId);
    return { email: user.email };
  }

  private async sendVerification(user: Pick<User, '_id' | 'email' | 'firstName'>): Promise<void> {
    const { token, hash } = newToken();
    await EmailTokenModel.deleteMany({ userId: user._id, purpose: 'verify-email' });
    await EmailTokenModel.create({
      tokenHash: hash,
      purpose: 'verify-email',
      userId: user._id,
      email: user.email,
      expiresAt: new Date(Date.now() + VERIFY_TTL_MS),
    });
    this.notify.verifyEmail(user, token);
  }

  /** Drops cached sessions so the next request sees fresh account details. Sessions stay valid. */
  private async forgetSessions(userId: Types.ObjectId): Promise<void> {
    const sessions = await SessionModel.find({ userId, expiresAt: { $gt: new Date() } }, { tokenHash: 1 }).lean<Array<{ tokenHash: string }>>();
    if (sessions.length) await this.cache.del(...sessions.map((s) => sessionKey(s.tokenHash)));
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const reset = await PasswordResetModel.findOneAndDelete({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } }).lean<{
      userId: Types.ObjectId;
    }>();
    if (!reset) throw new HttpError(400, 'INVALID_TOKEN', 'This reset link is invalid or has expired. Please ask for a new one.');
    await UserModel.updateOne({ _id: reset.userId }, { $set: { passwordHash: await hashPassword(password) } });
    // The link was emailed to this address, so opening it proves the person reads that inbox.
    await UserModel.updateOne({ _id: reset.userId, emailVerifiedAt: null }, { $set: { emailVerifiedAt: new Date() } });
    await this.endAllSessions(reset.userId);
    await this.onAccountOpened?.(reset.userId).catch(() => undefined);
  }

  async changePassword(userId: string, currentPassword: string, password: string, keepTokenHash: string): Promise<void> {
    const user = await UserModel.findById(userId, { passwordHash: 1 }).lean<User>();
    if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Current password is incorrect');
    }
    await UserModel.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(password) } });
    await this.endAllSessions(user._id, keepTokenHash);
  }

  async updateProfile(userId: string, firstName: string, lastName: string, tokenHash: string): Promise<UserDto> {
    const user = await UserModel.findOneAndUpdate(
      { _id: userId },
      { $set: { firstName, lastName } },
      { returnDocument: 'after' },
    ).lean<User>();
    if (!user) throw unauthorized();
    await this.cache.del(sessionKey(tokenHash));
    return this.toDto(user);
  }

  /**
   * Signs in with an identity a provider has confirmed. Links to an existing
   * account with the same verified email, or creates a new one.
   */
  async signInWithIdentity(
    identity: { provider: string; subject: string; email: string; firstName: string; lastName: string },
    accountType: 'client' | 'provider',
    meta: SessionMeta,
  ): Promise<IssuedSession & { created: boolean }> {
    const email = identity.email.trim().toLowerCase();
    const link = { provider: identity.provider, subject: identity.subject };
    let user =
      (await UserModel.findOne({ 'identities.provider': link.provider, 'identities.subject': link.subject }).lean<User>()) ??
      (await UserModel.findOneAndUpdate(
        { email },
        { $addToSet: { identities: link }, $min: { emailVerifiedAt: new Date() } },
        { returnDocument: 'after' },
      ).lean<User>());
    let created = false;
    if (!user) {
      try {
        user = (
          await UserModel.create({
            email,
            firstName: identity.firstName || email.split('@')[0],
            lastName: identity.lastName || '-',
            accountType,
            identities: [link],
            // Google and LinkedIn only share emails they have confirmed.
            emailVerifiedAt: new Date(),
          })
        ).toObject<User>();
        created = true;
      } catch (error) {
        // Two first sign-ins racing for the same email: the other one won, so link to it.
        if (!isDuplicateKey(error)) throw error;
        user = await UserModel.findOneAndUpdate(
          { email },
          { $addToSet: { identities: link }, $min: { emailVerifiedAt: new Date() } },
          { returnDocument: 'after' },
        ).lean<User>();
        if (!user) throw error;
      }
    }
    if (user.status !== 'active') throw new HttpError(403, 'FORBIDDEN', 'This account has been suspended');
    await UserModel.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() }, $min: { emailVerifiedAt: new Date() } });
    if (!created) await this.onAccountOpened?.(user._id).catch(() => undefined);
    user = { ...user, emailVerifiedAt: user.emailVerifiedAt ?? new Date() };
    // Social sign-in keeps people signed in, like most sites do.
    return { ...(await this.issueSession(user, true, meta)), created };
  }

  /** Admin action. Suspending also signs the person out everywhere. */
  async setStatus(userId: string, status: UserStatus): Promise<void> {
    if (!Types.ObjectId.isValid(userId)) throw notFound('Account not found');
    const user = await UserModel.findByIdAndUpdate(userId, { $set: { status } }, { returnDocument: 'after', projection: { _id: 1 } }).lean<{ _id: Types.ObjectId }>();
    if (!user) throw notFound('Account not found');
    if (status === 'suspended') await this.endAllSessions(user._id);
  }

  private async issueSession(user: User, remember: boolean, meta: SessionMeta): Promise<IssuedSession> {
    const { token, hash } = newToken();
    const expiresAt = new Date(Date.now() + (remember ? SESSION_REMEMBER_MS : SESSION_SHORT_MS));
    await SessionModel.create({ tokenHash: hash, userId: user._id, expiresAt, userAgent: meta.userAgent.slice(0, 300), ipHash: meta.ipHash });
    return { token, expiresAt: expiresAt.toISOString(), user: this.toDto(user) };
  }

  private async endAllSessions(userId: Types.ObjectId, except?: string): Promise<void> {
    const filter = except ? { userId, tokenHash: { $ne: except } } : { userId };
    const sessions = await SessionModel.find(filter, { tokenHash: 1 }).lean<Array<{ _id: Types.ObjectId; tokenHash: string }>>();
    if (!sessions.length) return;
    await SessionModel.deleteMany({ _id: { $in: sessions.map((s) => s._id) } });
    await this.cache.del(...sessions.map((s) => sessionKey(s.tokenHash)));
  }
}

export interface SessionMeta {
  userAgent: string;
  ipHash: string;
}

function sessionKey(tokenHash: string): string {
  return `session:${tokenHash}`;
}
