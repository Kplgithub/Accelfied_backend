import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { ADMIN_KEY, applicationPayload, asUser, postApplication, setupApp, teardown } from './helpers.js';

describe('test OTP switched on (TEST_OTP=123456, no email provider)', () => {
  let app: FastifyInstance;
  let services: Services;
  beforeAll(async () => {
    ({ app, services } = await setupApp({ testOtp: '123456' }));
  });
  afterAll(async () => {
    await teardown(app, services);
  });

  it('reports that it is on', async () => {
    expect((await app.inject({ url: '/v1/test-otp' })).json()).toEqual({ enabled: true });
  });

  it('asks new accounts to confirm their email, and 123456 confirms it', async () => {
    const headers = await asUser(app, 'meera@contoso.example.com');
    expect((await app.inject({ url: '/v1/auth/me', headers })).json()).toMatchObject({ user: { emailVerified: false } });
    const wrong = await app.inject({ method: 'POST', url: '/v1/auth/verify-email/code', headers, payload: { code: '654321' } });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json()).toMatchObject({ error: 'INVALID_CODE' });
    expect((await app.inject({ method: 'POST', url: '/v1/auth/verify-email/code', payload: { code: '123456' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/verify-email/code', headers, payload: { code: '123456' } })).statusCode).toBe(204);
    expect((await app.inject({ url: '/v1/auth/me', headers })).json()).toMatchObject({ user: { emailVerified: true } });
  });

  it('resets a password with 123456 after a reset was asked for', async () => {
    const email = 'ravi@fabrikam.example.com';
    const headers = await asUser(app, email);
    const reset = (code: string, password = 'newpassw0rd') =>
      app.inject({ method: 'POST', url: '/v1/auth/reset-password/code', payload: { email, code, password } });

    // No reset asked for yet.
    expect((await reset('123456')).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/forgot-password', payload: { email } })).statusCode).toBe(204);
    expect((await reset('111111')).json()).toMatchObject({ error: 'INVALID_CODE' });
    expect((await reset('123456', 'short')).statusCode).toBe(400);
    expect((await reset('123456')).statusCode).toBe(204);
    // Used once only, and every device is signed out.
    expect((await reset('123456')).statusCode).toBe(400);
    expect((await app.inject({ url: '/v1/auth/me', headers })).statusCode).toBe(401);
    const login = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password: 'newpassw0rd' } });
    expect(login.statusCode).toBe(200);
    // Unknown emails get the same answer as an expired code.
    expect((await app.inject({ method: 'POST', url: '/v1/auth/reset-password/code', payload: { email: 'nobody@example.com', code: '123456', password: 'newpassw0rd' } })).statusCode).toBe(400);
  });

  it('confirms a company claim with 123456, then it waits for our team', async () => {
    const created = await postApplication(app, applicationPayload({ name: 'Tailspin Labs', website: 'https://tailspin.example.com' }));
    expect(created.statusCode).toBe(201);
    const { id, slug } = created.json<{ id: string; slug: string }>();
    await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: { 'x-admin-key': ADMIN_KEY }, payload: { status: 'published' } });

    const claimant = await asUser(app, 'neha@tailspin.example.com', 'provider');
    const other = await asUser(app, 'arjun@tailspin.example.com', 'provider');
    const res = await app.inject({ method: 'POST', url: `/v1/companies/${slug}/claims`, headers: claimant, payload: { workEmail: 'neha@tailspin.example.com', jobTitle: 'CEO', confirm: true } });
    expect(res.statusCode).toBe(201);
    const claim = res.json<{ claim: { id: string; status: string } }>().claim;
    expect(claim.status).toBe('unconfirmed');

    const confirm = (headers: { authorization: string }, code: string) =>
      app.inject({ method: 'POST', url: `/v1/claims/${claim.id}/confirm/code`, headers, payload: { code } });
    expect((await confirm(claimant, '000000')).statusCode).toBe(400);
    // Someone else's claim cannot be confirmed.
    expect((await confirm(other, '123456')).statusCode).toBe(400);
    expect((await confirm(claimant, '123456')).statusCode).toBe(204);
    expect((await confirm(claimant, '123456')).statusCode).toBe(400);
    const mine = (await app.inject({ url: '/v1/me/claims', headers: claimant })).json<{ claims: Array<{ status: string }> }>();
    expect(mine.claims[0]?.status).toBe('pending');
  });
});

describe('test OTP switched off (TEST_OTP unset)', () => {
  let app: FastifyInstance;
  let services: Services;
  beforeAll(async () => {
    ({ app, services } = await setupApp());
  });
  afterAll(async () => {
    await teardown(app, services);
  });

  it('accepts no code anywhere and keeps the no-email behaviour', async () => {
    expect((await app.inject({ url: '/v1/test-otp' })).json()).toEqual({ enabled: false });
    const email = 'kiran@contoso.example.com';
    const headers = await asUser(app, email);
    expect((await app.inject({ url: '/v1/auth/me', headers })).json()).toMatchObject({ user: { emailVerified: true } });
    await app.inject({ method: 'POST', url: '/v1/auth/forgot-password', payload: { email } });
    expect((await app.inject({ method: 'POST', url: '/v1/auth/reset-password/code', payload: { email, code: '123456', password: 'newpassw0rd' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/verify-email/code', headers, payload: { code: '123456' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/v1/claims/000000000000000000000000/confirm/code', headers, payload: { code: '123456' } })).statusCode).toBe(404);
  });
});
