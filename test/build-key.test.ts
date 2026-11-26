import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { setupApp, teardown } from './helpers.js';

const SECRET = 'build-secret-0123456789abcdef';
let app: FastifyInstance;

beforeAll(async () => {
  ({ app } = await setupApp({ rateLimit: true, revalidateSecret: SECRET }));
});

afterAll(async () => {
  await teardown(app);
});

async function burst(count: number, headers: Record<string, string> = {}, method: 'GET' | 'POST' = 'GET', remoteAddress = '10.0.0.1', url = '/v1/categories') {
  const codes: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const res = await app.inject({ method, url, headers, remoteAddress });
    codes.push(res.statusCode);
  }
  return codes;
}

it('lets the website build read past the global limit with the shared secret', async () => {
  const codes = await burst(320, { 'x-build-key': SECRET }, 'GET', '10.0.0.1');
  expect(codes.every((code) => code === 200)).toBe(true);
});

it('still limits visitors without the secret or with a wrong one', async () => {
  const plain = await burst(301, {}, 'GET', '10.0.0.2');
  expect(plain.slice(0, 300).every((code) => code === 200)).toBe(true);
  expect(plain[300]).toBe(429);

  const wrong = await burst(301, { 'x-build-key': 'build-secret-0123456789abcdeX' }, 'GET', '10.0.0.3');
  expect(wrong[300]).toBe(429);
});

it('never exempts writes, even with the secret', async () => {
  // /v1/track allows 120 events a minute per address.
  const codes = await burst(121, { 'x-build-key': SECRET }, 'POST', '10.0.0.4', '/v1/track');
  expect(codes[120]).toBe(429);
});
