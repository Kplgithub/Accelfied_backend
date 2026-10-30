import { Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { conflict, HttpError, isDuplicateKey, notFound, unauthorized } from '../../lib/errors.js';
import type { Mailer } from '../../lib/mailer.js';
import { DUMMY_HASH, hashPassword, verifyPassword } from '../../lib/password.js';
import { hashToken, newToken } from '../../lib/tokens.js';
import { toUserDto, type UserDto } from './auth.dto.js';
import type { LoginBody, RegisterBody } from './auth.schemas.js';
import { PasswordResetModel, SessionModel } from './session.model.js';
import { UserModel, type User, type UserStatus } from './user.model.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_SHORT_MS = DAY_MS;
const SESSION_REMEMBER_MS = 30 * DAY_MS;
const RESET_TTL_MS = 60 * 60 * 1000;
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
  constructor(
    private readonly cache: Cache,
    private readonly mailer: Mailer,
    private readonly websiteUrl: string,
  ) {}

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
      return this.issueSession(user.toObject<User>(), false, meta);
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

    const dto = toUserDto(user);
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
    const link = `${this.websiteUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await this.mailer.send({
      to: user.email,
      subject: 'Reset your Accelfied password',
      text: `Hi ${user.firstName},\n\nUse this link to set a new password. It works for one hour.\n\n${link}\n\nIf you did not ask for this, you can ignore this email.`,
    });
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const reset = await PasswordResetModel.findOneAndDelete({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } }).lean<{
      userId: Types.ObjectId;
    }>();
    if (!reset) throw new HttpError(400, 'INVALID_TOKEN', 'This reset link is invalid or has expired. Please ask for a new one.');
    await UserModel.updateOne({ _id: reset.userId }, { $set: { passwordHash: await hashPassword(password) } });
    await this.endAllSessions(reset.userId);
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
    return toUserDto(user);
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
      (await UserModel.findOneAndUpdate({ email }, { $addToSet: { identities: link } }, { returnDocument: 'after' }).lean<User>());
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
          })
        ).toObject<User>();
        created = true;
      } catch (error) {
        // Two first sign-ins racing for the same email: the other one won, so link to it.
        if (!isDuplicateKey(error)) throw error;
        user = await UserModel.findOneAndUpdate({ email }, { $addToSet: { identities: link } }, { returnDocument: 'after' }).lean<User>();
        if (!user) throw error;
      }
    }
    if (user.status !== 'active') throw new HttpError(403, 'FORBIDDEN', 'This account has been suspended');
    await UserModel.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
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
    return { token, expiresAt: expiresAt.toISOString(), user: toUserDto(user) };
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
