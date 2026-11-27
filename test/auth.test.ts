import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MailMessage } from '../src/lib/mailer.js';
import { ADMIN_KEY, applicationPayload, asUser, postApplication, reviewPayload, setupApp, teardown } from './helpers.js';
import type { Services } from '../src/app.js';

let app: FastifyInstance;
let services: Services;
const outbox: MailMessage[] = [];
const admin = { 'x-admin-key': ADMIN_KEY };

beforeAll(async () => {
  ({ app, services } = await setupApp({
    redisUrl: process.env.REDIS_URL_TEST ?? 'redis://127.0.0.1:6379/15',
    mailer: { send: async (message) => void outbox.push(message) },
  }));
});

afterAll(async () => {
  await teardown(app, services);
});

const join = (email: string, accountType = 'client', password = 'passw0rd-strong') =>
  app.inject({ method: 'POST', url: '/v1/auth/register', payload: { firstName: 'Neha', lastName: 'Kapoor', email, password, accountType } });
const login = (email: string, password: string, remember = false) =>
  app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password, remember } });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

describe('joining and logging in', () => {
  it('creates an account and a working session', async () => {
    const res = await join('Neha@Tailspin.example.com');
    expect(res.statusCode).toBe(201);
    const body = res.json<{ token: string; user: Record<string, unknown> }>();
    expect(body.user).toMatchObject({ email: 'neha@tailspin.example.com', accountType: 'client', firstName: 'Neha' });
    expect(body.user).not.toHaveProperty('passwordHash');
    const me = await app.inject({ url: '/v1/auth/me', headers: bearer(body.token) });
    expect(me.json<{ user: { email: string } }>().user.email).toBe('neha@tailspin.example.com');
  });

  it('refuses a second account for the same email', async () => {
    expect((await join('neha@tailspin.example.com')).statusCode).toBe(409);
  });

  it('asks for a stronger password', async () => {
    const res = await join('weak@tailspin.example.com', 'client', 'short');
    expect(res.statusCode).toBe(400);
    expect(res.json<{ issues: Array<{ path: string }> }>().issues[0]?.path).toBe('password');
  });

  it('logs in with the right password only', async () => {
    expect((await login('neha@tailspin.example.com', 'wrong-pass1')).statusCode).toBe(401);
    expect((await login('nobody@tailspin.example.com', 'passw0rd-strong')).statusCode).toBe(401);
    const ok = await login('NEHA@tailspin.example.com', 'passw0rd-strong', true);
    expect(ok.statusCode).toBe(200);
    const { expiresAt } = ok.json<{ expiresAt: string }>();
    // "Stay logged in" keeps the session for 30 days.
    expect(new Date(expiresAt).getTime() - Date.now()).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
  });

  it('ends the session on logout', async () => {
    const { token } = (await login('neha@tailspin.example.com', 'passw0rd-strong')).json<{ token: string }>();
    expect((await app.inject({ url: '/v1/auth/me', headers: bearer(token) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/logout', headers: bearer(token) })).statusCode).toBe(204);
    expect((await app.inject({ url: '/v1/auth/me', headers: bearer(token) })).statusCode).toBe(401);
  });

  it('pauses logins for an email after repeated failures', async () => {
    await join('locked@tailspin.example.com');
    for (let i = 0; i < 10; i += 1) await login('locked@tailspin.example.com', `wrong-${i}aa`);
    expect((await login('locked@tailspin.example.com', 'passw0rd-strong')).statusCode).toBe(429);
  });
});

describe('password reset', () => {
  it('emails a one-time link that sets a new password and ends old sessions', async () => {
    const { token: oldSession } = (await join('reset@tailspin.example.com')).json<{ token: string }>();
    const unknown = await app.inject({ method: 'POST', url: '/v1/auth/forgot-password', payload: { email: 'ghost@tailspin.example.com' } });
    expect(unknown.statusCode).toBe(204);
    const resets = () => outbox.filter((m) => m.subject === 'Reset your Accelfied password');
    expect(resets()).toHaveLength(0);

    await app.inject({ method: 'POST', url: '/v1/auth/forgot-password', payload: { email: 'reset@tailspin.example.com' } });
    expect(resets()).toHaveLength(1);
    const link = /https:\/\/accelfied\.test\/reset-password\?token=(\S+)/.exec(resets()[0]?.text ?? '');
    expect(link).not.toBeNull();
    const resetToken = decodeURIComponent(link?.[1] ?? '');

    const reset = await app.inject({ method: 'POST', url: '/v1/auth/reset-password', payload: { token: resetToken, password: 'n3w-password' } });
    expect(reset.statusCode).toBe(204);
    const reused = await app.inject({ method: 'POST', url: '/v1/auth/reset-password', payload: { token: resetToken, password: 'an0ther-one' } });
    expect(reused.statusCode).toBe(400);

    expect((await app.inject({ url: '/v1/auth/me', headers: bearer(oldSession) })).statusCode).toBe(401);
    expect((await login('reset@tailspin.example.com', 'passw0rd-strong')).statusCode).toBe(401);
    expect((await login('reset@tailspin.example.com', 'n3w-password')).statusCode).toBe(200);
  });

  it('changes the password from inside the account', async () => {
    const { token } = (await join('change@tailspin.example.com')).json<{ token: string }>();
    const wrong = await app.inject({
      method: 'POST',
      url: '/v1/auth/change-password',
      headers: bearer(token),
      payload: { currentPassword: 'nope', password: 'chang3d-pass' },
    });
    expect(wrong.statusCode).toBe(400);
    const ok = await app.inject({
      method: 'POST',
      url: '/v1/auth/change-password',
      headers: bearer(token),
      payload: { currentPassword: 'passw0rd-strong', password: 'chang3d-pass' },
    });
    expect(ok.statusCode).toBe(204);
    // The session that made the change stays signed in.
    expect((await app.inject({ url: '/v1/auth/me', headers: bearer(token) })).statusCode).toBe(200);
    expect((await login('change@tailspin.example.com', 'chang3d-pass')).statusCode).toBe(200);
  });
});

describe('signed-in actions', () => {
  it('requires an account to list a company, review or ask for a quote', async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/companies/applications', payload: applicationPayload() })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/reviews', payload: reviewPayload('any') })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/leads', payload: {} })).statusCode).toBe(401);
    expect((await app.inject({ url: '/v1/me/company', headers: { authorization: 'Bearer not-a-real-token' } })).statusCode).toBe(401);
  });

  it('gives a company owner their dashboard data', async () => {
    const owner = await asUser(app, 'founder@woodgrove.example.com', 'provider');
    expect((await app.inject({ url: '/v1/me/company', headers: owner })).json()).toEqual({ company: null });

    const applied = await app.inject({
      method: 'POST',
      url: '/v1/companies/applications',
      headers: owner,
      payload: applicationPayload({ name: 'Woodgrove Labs', website: 'https://woodgrove.example.com' }),
    });
    expect(applied.statusCode).toBe(201);
    const { id, slug } = applied.json<{ id: string; slug: string }>();

    const second = await app.inject({
      method: 'POST',
      url: '/v1/companies/applications',
      headers: owner,
      payload: applicationPayload({ name: 'Woodgrove Two', website: 'https://woodgrove2.example.com' }),
    });
    expect(second.statusCode).toBe(409);

    const pending = (await app.inject({ url: '/v1/me/company', headers: owner })).json<{ company: Record<string, unknown> }>();
    expect(pending.company).toMatchObject({ slug, status: 'pending', contact: { email: 'hello@northwind.example.com' } });

    await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });

    const updated = await app.inject({
      method: 'PATCH',
      url: '/v1/me/company',
      headers: owner,
      payload: {
        tagline: 'Commerce engineering',
        description: 'Woodgrove Labs builds commerce platforms for retail brands, from storefronts to warehouse integrations and analytics.',
        logoUrl: '',
        contactEmail: 'sales@woodgrove.example.com',
        contactPhone: '+91 98765 43210',
        clients: ['Contoso Retail'],
      },
    });
    expect(updated.statusCode).toBe(200);
    const profile = (await app.inject({ url: `/v1/companies/${slug}` })).json<{ tagline: string; clients: string[] }>();
    expect(profile).toMatchObject({ tagline: 'Commerce engineering', clients: ['Contoso Retail'] });

    const added = await app.inject({
      method: 'POST',
      url: '/v1/me/company/portfolio',
      headers: owner,
      payload: { title: 'Storefront rebuild', serviceSlug: 'ecommerce-development' },
    });
    expect(added.statusCode).toBe(201);
    const itemId = added.json<{ company: { portfolio: Array<{ id: string }> } }>().company.portfolio[0]?.id;
    const removed = await app.inject({ method: 'DELETE', url: `/v1/me/company/portfolio/${itemId}`, headers: owner });
    expect(removed.json<{ company: { portfolio: unknown[] } }>().company.portfolio).toHaveLength(0);

    // A client asks for a quote and writes a review; both show up on each side.
    const client = await asUser(app, 'buyer@fabrikam.example.com');
    const lead = await app.inject({
      method: 'POST',
      url: '/v1/leads',
      headers: client,
      payload: {
        companySlug: slug,
        serviceSlug: 'web-development',
        budget: '10000-49999',
        timeline: '1-3-months',
        description: 'We need a new storefront with a loyalty programme and a faster checkout.',
        contact: { name: 'Arjun Nair', companyName: 'Fabrikam' },
      },
    });
    expect(lead.statusCode).toBe(201);
    const review = await app.inject({ method: 'POST', url: '/v1/reviews', headers: client, payload: reviewPayload(slug) });
    expect(review.statusCode).toBe(201);

    const leads = (await app.inject({ url: '/v1/me/company/leads', headers: owner })).json<{ items: Array<{ contact: { email: string } }> }>();
    // A free company does not see the client's email; it replies in Messages.
    expect(leads.items[0]?.contact.email).toBe('');
    expect((leads.items[0] as { contactHidden?: boolean } | undefined)?.contactHidden).toBe(true);
    const ownerReviews = (await app.inject({ url: '/v1/me/company/reviews', headers: owner })).json<{ items: Array<{ status: string }> }>();
    expect(ownerReviews.items.map((r) => r.status)).toEqual(['pending']);

    const myLeads = (await app.inject({ url: '/v1/me/leads', headers: client })).json<{ items: Array<{ company: { slug: string } }> }>();
    expect(myLeads.items[0]?.company.slug).toBe(slug);
    const myReviews = (await app.inject({ url: '/v1/me/reviews', headers: client })).json<{ items: Array<{ status: string; company: { slug: string } }> }>();
    expect(myReviews.items[0]).toMatchObject({ status: 'pending', company: { slug } });

    // Owners cannot review their own company.
    const self = await app.inject({ method: 'POST', url: '/v1/reviews', headers: owner, payload: reviewPayload(slug) });
    expect(self.statusCode).toBe(403);
    // Other accounts never see this company's dashboard data.
    expect((await app.inject({ url: '/v1/me/company/leads', headers: client })).statusCode).toBe(404);
  });

  it('stores the account email on quotes, not one typed in the form', async () => {
    const client = await asUser(app, 'real@litware.example.com');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/leads',
      headers: client,
      payload: {
        serviceSlug: 'web-development',
        budget: '10000-49999',
        timeline: '1-3-months',
        description: 'Looking for a partner to rebuild our booking website and admin tools.',
        contact: { name: 'Kavya Iyer', email: 'someone-else@example.com' },
      },
    });
    expect(res.statusCode).toBe(201);
    const mine = (await app.inject({ url: '/v1/me/leads', headers: client })).json<{ items: Array<{ contact: { email: string } }> }>();
    expect(mine.items[0]?.contact.email).toBe('real@litware.example.com');
  });
});
