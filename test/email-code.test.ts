import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import type { MailMessage } from '../src/lib/mailer.js';
import { EmailCodeModel } from '../src/modules/email-code/email-code.model.js';
import { setupApp, teardown } from './helpers.js';

const outbox: MailMessage[] = [];
const codeIn = (message: MailMessage | undefined) => /\b(\d{6})\b/.exec(message?.subject ?? '')?.[1] ?? '';
const lastTo = (email: string) => outbox.filter((m) => m.to === email).at(-1);

async function signUp(app: FastifyInstance, email: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    payload: { firstName: 'Kavya', lastName: 'Rao', email, password: 'passw0rd-strong', accountType: 'provider' },
  });
  expect(res.statusCode).toBe(201);
  return { authorization: `Bearer ${res.json<{ token: string }>().token}` };
}

describe('email code after signup', () => {
  let app: FastifyInstance;
  let services: Services;
  beforeAll(async () => {
    ({ app, services } = await setupApp({ redisUrl: 'redis://127.0.0.1:6379', mailer: { send: async (message) => void outbox.push(message) } }));
  });
  afterAll(async () => {
    await teardown(app, services);
  });

  it('emails a 6-digit code on signup instead of a link, and the code confirms the email', async () => {
    const email = 'kavya@northwind.example.com';
    const headers = await signUp(app, email);
    const mail = lastTo(email);
    expect(mail?.subject).toMatch(/^\d{6} is your Accelfied code$/);
    expect(mail?.text).not.toMatch(/verify-email\?token=/);
    expect((await app.inject({ url: '/v1/auth/me', headers })).json()).toMatchObject({ user: { emailVerified: false } });

    const code = codeIn(mail);
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    const bad = await app.inject({ method: 'POST', url: '/v1/auth/email-code/verify', headers, payload: { code: wrong } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ error: 'INVALID_CODE' });
    expect((await app.inject({ method: 'POST', url: '/v1/auth/email-code/verify', payload: { code } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/email-code/verify', headers, payload: { code } })).statusCode).toBe(204);
    expect((await app.inject({ url: '/v1/auth/me', headers })).json()).toMatchObject({ user: { emailVerified: true } });
    expect(await EmailCodeModel.countDocuments({})).toBe(0);
    // Asking again once confirmed sends nothing.
    const again = await app.inject({ method: 'POST', url: '/v1/auth/email-code', headers });
    expect(again.json()).toMatchObject({ sent: false, alreadyConfirmed: true });
  });

  it('a new code replaces the old one, at most once a minute', async () => {
    const email = 'arav@contoso.example.com';
    const headers = await signUp(app, email);
    const first = codeIn(lastTo(email));
    // Right after signup the minute has not passed.
    expect((await app.inject({ method: 'POST', url: '/v1/auth/email-code', headers })).statusCode).toBe(429);
    await services.cache.del(`email-code:send:${(await app.inject({ url: '/v1/auth/me', headers })).json<{ user: { id: string } }>().user.id}`);
    const resent = await app.inject({ method: 'POST', url: '/v1/auth/email-code', headers });
    expect(resent.json()).toMatchObject({ sent: true, email, expiresInMinutes: 10 });
    const second = codeIn(lastTo(email));
    if (first !== second) {
      expect((await app.inject({ method: 'POST', url: '/v1/auth/email-code/verify', headers, payload: { code: first } })).statusCode).toBe(400);
    }
    expect((await app.inject({ method: 'POST', url: '/v1/auth/email-code/verify', headers, payload: { code: second } })).statusCode).toBe(204);
  });

  it('stops a code after 5 wrong tries', async () => {
    const email = 'ishaan@fabrikam.example.com';
    const headers = await signUp(app, email);
    const code = codeIn(lastTo(email));
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      expect((await app.inject({ method: 'POST', url: '/v1/auth/email-code/verify', headers, payload: { code: wrong } })).json()).toMatchObject({ error: 'INVALID_CODE' });
    }
    const locked = await app.inject({ method: 'POST', url: '/v1/auth/email-code/verify', headers, payload: { code } });
    expect(locked.json()).toMatchObject({ error: 'CODE_EXPIRED' });
  });

  it('refuses the test code while TEST_OTP is off', async () => {
    const headers = await signUp(app, 'tara@tailspin.example.com');
    const code = codeIn(lastTo('tara@tailspin.example.com'));
    if (code !== '123456') {
      expect((await app.inject({ method: 'POST', url: '/v1/auth/email-code/verify', headers, payload: { code: '123456' } })).statusCode).toBe(400);
    }
  });
});

describe('email code with TEST_OTP on', () => {
  let app: FastifyInstance;
  let services: Services;
  beforeAll(async () => {
    ({ app, services } = await setupApp({ testOtp: '123456', mailer: { send: async (message) => void outbox.push(message) } }));
  });
  afterAll(async () => {
    await teardown(app, services);
  });

  it('accepts 123456 as well as the emailed code', async () => {
    const headers = await signUp(app, 'rohan@adatum.example.com');
    expect((await app.inject({ method: 'POST', url: '/v1/auth/email-code/verify', headers, payload: { code: '123456' } })).statusCode).toBe(204);
    expect((await app.inject({ url: '/v1/auth/me', headers })).json()).toMatchObject({ user: { emailVerified: true } });
  });
});
