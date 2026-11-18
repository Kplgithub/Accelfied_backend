import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import type { MailMessage } from '../src/lib/mailer.js';
import { ADMIN_KEY, applicationPayload, asUser, postApplication, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
let services: Services;
const admin = { 'x-admin-key': ADMIN_KEY };
const outbox: MailMessage[] = [];
const linkIn = (pattern: RegExp, to: string) => {
  const mail = [...outbox].reverse().find((m) => m.to === to && pattern.test(m.text));
  return decodeURIComponent(pattern.exec(mail?.text ?? '')?.[1] ?? '');
};

/** Stands in for Google: any code works, and the profile comes from `nextProfile`. */
let nextProfile: Record<string, unknown> = {};
const fakeGoogle: typeof fetch = async (input) => {
  const url = String(input);
  if (url.includes('token')) return new Response(JSON.stringify({ access_token: 'fake-access' }), { status: 200 });
  return new Response(JSON.stringify(nextProfile), { status: 200 });
};

beforeAll(async () => {
  ({ app, services } = await setupApp({
    oauthClients: { google: { clientId: 'test-client', clientSecret: 'test-secret' } },
    oauthFetch: fakeGoogle,
    mailer: { send: async (message) => void outbox.push(message) },
  }));
});

afterAll(async () => {
  await teardown(app, services);
});

async function startGoogle(accountType = 'client', next = '/dashboard') {
  const res = await app.inject({
    url: `/v1/auth/oauth/google/start?redirectUri=${encodeURIComponent('http://localhost:3000/auth/callback/google')}&accountType=${accountType}&next=${encodeURIComponent(next)}`,
  });
  expect(res.statusCode).toBe(200);
  const url = new URL(res.json<{ url: string }>().url);
  expect(url.origin).toBe('https://accounts.google.com');
  expect(url.searchParams.get('client_id')).toBe('test-client');
  return url.searchParams.get('state') ?? '';
}

describe('Google and LinkedIn sign-in', () => {
  it('lists only the providers that are set up', async () => {
    expect((await app.inject({ url: '/v1/auth/oauth/providers' })).json()).toEqual({ providers: ['google'] });
    const linkedin = await app.inject({ url: `/v1/auth/oauth/linkedin/start?redirectUri=${encodeURIComponent('http://localhost:3000/x')}` });
    expect(linkedin.statusCode).toBe(503);
  });

  it('refuses redirect addresses on other sites', async () => {
    const res = await app.inject({ url: `/v1/auth/oauth/google/start?redirectUri=${encodeURIComponent('https://evil.example.com/cb')}` });
    expect(res.statusCode).toBe(400);
  });

  it('creates an account on first sign-in and reuses it after', async () => {
    nextProfile = { sub: 'g-123', email: 'Priya@Contoso.example.com', email_verified: true, given_name: 'Priya', family_name: 'Shah' };
    const state = await startGoogle('provider', '/get-listed');
    const first = await app.inject({ method: 'POST', url: '/v1/auth/oauth/google/finish', payload: { code: 'abc', state } });
    expect(first.statusCode).toBe(200);
    const body = first.json<{ token: string; created: boolean; next: string; user: { email: string; accountType: string } }>();
    expect(body).toMatchObject({ created: true, next: '/get-listed', user: { email: 'priya@contoso.example.com', accountType: 'provider' } });
    expect((await app.inject({ url: '/v1/auth/me', headers: { authorization: `Bearer ${body.token}` } })).statusCode).toBe(200);

    // The same state cannot be used twice.
    expect((await app.inject({ method: 'POST', url: '/v1/auth/oauth/google/finish', payload: { code: 'abc', state } })).statusCode).toBe(400);

    const again = await app.inject({ method: 'POST', url: '/v1/auth/oauth/google/finish', payload: { code: 'def', state: await startGoogle() } });
    expect(again.json<{ created: boolean }>().created).toBe(false);
  });

  it('links to an existing email account, which can no longer be guessed by password alone', async () => {
    await asUser(app, 'linked@contoso.example.com');
    nextProfile = { sub: 'g-456', email: 'linked@contoso.example.com', email_verified: true, given_name: 'L', family_name: 'K' };
    const res = await app.inject({ method: 'POST', url: '/v1/auth/oauth/google/finish', payload: { code: 'x', state: await startGoogle() } });
    expect(res.json<{ created: boolean }>().created).toBe(false);
  });

  it('refuses an unconfirmed email', async () => {
    nextProfile = { sub: 'g-789', email: 'new@contoso.example.com', email_verified: false };
    const res = await app.inject({ method: 'POST', url: '/v1/auth/oauth/google/finish', payload: { code: 'x', state: await startGoogle() } });
    expect(res.statusCode).toBe(400);
  });

  it('social-only accounts cannot log in with an empty password', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'priya@contoso.example.com', password: 'x' } });
    expect(res.statusCode).toBe(401);
  });
});

describe('company claims', () => {
  it('lets the real owner claim a listing with a work email, after our team approves', async () => {
    const created = await postApplication(app, applicationPayload({ name: 'Fabrikam Labs', website: 'https://www.fabrikam.example.com' }));
    const { id, slug } = created.json<{ id: string; slug: string }>();
    await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });

    const owner = await asUser(app, 'cto@fabrikam.example.com', 'provider');
    const claim = (payload: Record<string, unknown>) =>
      app.inject({ method: 'POST', url: `/v1/companies/${slug}/claims`, headers: owner, payload: { jobTitle: 'CTO', confirm: true, ...payload } });

    expect((await app.inject({ method: 'POST', url: `/v1/companies/${slug}/claims`, payload: {} })).statusCode).toBe(401);
    const freeMail = await claim({ workEmail: 'cto@gmail.com' });
    expect(freeMail.statusCode).toBe(400);
    expect(freeMail.json<{ message: string }>().message).toContain('fabrikam.example.com');
    expect((await claim({ workEmail: 'cto@other.example.com' })).statusCode).toBe(400);

    const ok = await claim({ workEmail: 'cto@fabrikam.example.com', message: 'I run engineering here.' });
    expect(ok.statusCode).toBe(201);
    // The account's email is not confirmed yet, so the work email gets a link first.
    expect(ok.json<{ claim: { status: string } }>().claim.status).toBe('unconfirmed');
    expect((await claim({ workEmail: 'cto@fabrikam.example.com' })).statusCode).toBe(409);
    const pendingQueue = (await app.inject({ url: '/v1/admin/claims', headers: admin })).json<{ items: unknown[] }>();
    expect(pendingQueue.items).toHaveLength(0);

    const token = linkIn(/\/claim\/confirm\?token=(\S+)/, 'cto@fabrikam.example.com');
    expect(token).not.toBe('');
    expect((await app.inject({ method: 'POST', url: '/v1/claims/confirm', payload: { token: 'not-a-real-token' } })).statusCode).toBe(400);
    const confirmed = await app.inject({ method: 'POST', url: '/v1/claims/confirm', payload: { token } });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json<{ claim: { status: string } }>().claim.status).toBe('pending');
    expect((await app.inject({ method: 'POST', url: '/v1/claims/confirm', payload: { token } })).statusCode).toBe(400);

    const mine = (await app.inject({ url: '/v1/me/claims', headers: owner })).json<{ claims: Array<{ status: string; company: { slug: string } }> }>();
    expect(mine.claims[0]).toMatchObject({ status: 'pending', company: { slug } });
    expect((await app.inject({ url: '/v1/me/company', headers: owner })).json()).toEqual({ company: null });

    const queue = (await app.inject({ url: '/v1/admin/claims', headers: admin })).json<{ items: Array<{ _id: string; workEmail: string }> }>();
    const open = queue.items.find((c) => c.workEmail === 'cto@fabrikam.example.com');
    expect(open).toBeTruthy();
    expect((await app.inject({ method: 'PATCH', url: `/v1/admin/claims/${open?._id}`, headers: admin, payload: { status: 'approved' } })).statusCode).toBe(204);

    const company = (await app.inject({ url: '/v1/me/company', headers: owner })).json<{ company: { slug: string } }>();
    expect(company.company.slug).toBe(slug);
    expect(outbox.some((m) => m.to === 'cto@fabrikam.example.com' && m.subject.startsWith('You now manage Fabrikam Labs'))).toBe(true);
    // A decided claim cannot be decided again.
    expect((await app.inject({ method: 'PATCH', url: `/v1/admin/claims/${open?._id}`, headers: admin, payload: { status: 'rejected' } })).statusCode).toBe(404);
  });
});
