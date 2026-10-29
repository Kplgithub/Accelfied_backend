import { Schema, model } from 'mongoose';
import { HttpError } from '../../lib/errors.js';
import { hashToken, newToken } from '../../lib/tokens.js';
import type { AccountType } from './user.model.js';

export const OAUTH_PROVIDERS = ['google', 'linkedin'] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

interface ProviderEndpoints {
  authorize: string;
  token: string;
  userinfo: string;
  scope: string;
}

/** Both providers speak OpenID Connect, so one flow covers them. */
const ENDPOINTS: Record<OAuthProvider, ProviderEndpoints> = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    userinfo: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid email profile',
  },
  linkedin: {
    authorize: 'https://www.linkedin.com/oauth/v2/authorization',
    token: 'https://www.linkedin.com/oauth/v2/accessToken',
    userinfo: 'https://api.linkedin.com/v2/userinfo',
    scope: 'openid email profile',
  },
};

const STATE_TTL_MS = 10 * 60 * 1000;

const oauthStateSchema = new Schema(
  {
    stateHash: { type: String, required: true, unique: true },
    provider: { type: String, enum: OAUTH_PROVIDERS, required: true },
    redirectUri: { type: String, required: true },
    accountType: { type: String, required: true },
    next: { type: String, default: '' },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);
oauthStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const OAuthStateModel = model('OAuthState', oauthStateSchema);

export interface VerifiedIdentity {
  provider: OAuthProvider;
  subject: string;
  email: string;
  firstName: string;
  lastName: string;
}

/**
 * Google and LinkedIn sign-in. The website sends the visitor to `start`'s
 * URL and hands the returned `code` and `state` to `finish`.
 */
export class OAuthService {
  constructor(
    private readonly clients: Partial<Record<OAuthProvider, OAuthClient>>,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  enabled(): OAuthProvider[] {
    return OAUTH_PROVIDERS.filter((provider) => this.clients[provider]);
  }

  async start(provider: OAuthProvider, redirectUri: string, accountType: AccountType, next: string): Promise<{ url: string }> {
    const client = this.client(provider);
    const { token: state, hash } = newToken();
    await OAuthStateModel.create({ stateHash: hash, provider, redirectUri, accountType, next, expiresAt: new Date(Date.now() + STATE_TTL_MS) });
    const url = new URL(ENDPOINTS[provider].authorize);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: client.clientId,
      redirect_uri: redirectUri,
      scope: ENDPOINTS[provider].scope,
      state,
      ...(provider === 'google' ? { prompt: 'select_account' } : {}),
    }).toString();
    return { url: url.toString() };
  }

  async finish(
    provider: OAuthProvider,
    code: string,
    state: string,
  ): Promise<{ identity: VerifiedIdentity; accountType: AccountType; next: string }> {
    const client = this.client(provider);
    // Each state works once, for the provider that issued it.
    const saved = await OAuthStateModel.findOneAndDelete({ stateHash: hashToken(state), provider, expiresAt: { $gt: new Date() } }).lean<{
      redirectUri: string;
      accountType: AccountType;
      next: string;
    }>();
    if (!saved) throw new HttpError(400, 'INVALID_STATE', 'This sign-in link has expired. Please try again.');

    const tokenRes = await this.fetchImpl(ENDPOINTS[provider].token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: saved.redirectUri,
        client_id: client.clientId,
        client_secret: client.clientSecret,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const tokens = (await tokenRes.json().catch(() => null)) as { access_token?: string } | null;
    if (!tokenRes.ok || !tokens?.access_token) throw new HttpError(400, 'OAUTH_FAILED', 'We could not sign you in. Please try again.');

    const infoRes = await this.fetchImpl(ENDPOINTS[provider].userinfo, {
      headers: { authorization: `Bearer ${tokens.access_token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    const info = (await infoRes.json().catch(() => null)) as {
      sub?: string;
      email?: string;
      email_verified?: boolean | string;
      given_name?: string;
      family_name?: string;
    } | null;
    if (!infoRes.ok || !info?.sub || !info.email) throw new HttpError(400, 'OAUTH_FAILED', 'We could not read your profile. Please try again.');
    // Only a confirmed email may be linked to an existing account.
    if (info.email_verified !== true && info.email_verified !== 'true') {
      throw new HttpError(400, 'EMAIL_NOT_VERIFIED', 'Please confirm your email with the provider first, or join with email and password.');
    }

    return {
      identity: {
        provider,
        subject: info.sub,
        email: info.email,
        firstName: (info.given_name ?? '').slice(0, 60),
        lastName: (info.family_name ?? '').slice(0, 60),
      },
      accountType: saved.accountType,
      next: saved.next,
    };
  }

  private client(provider: OAuthProvider): OAuthClient {
    const client = this.clients[provider];
    if (!client) throw new HttpError(503, 'PROVIDER_DISABLED', `${provider === 'google' ? 'Google' : 'LinkedIn'} sign-in is not set up yet.`);
    return client;
  }
}
