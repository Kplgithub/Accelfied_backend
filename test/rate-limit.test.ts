import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { applicationPayload, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;

beforeAll(async () => {
  ({ app } = await setupApp({ rateLimit: true }));
});

afterAll(async () => {
  await teardown(app);
});

it('limits repeated listing applications from one address', async () => {
  const codes: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/companies/applications',
      payload: applicationPayload({ name: `Burst ${i}`, website: `https://burst${i}.example.com` }),
    });
    codes.push(res.statusCode);
  }
  expect(codes.slice(0, 5).every((code) => code === 201)).toBe(true);
  expect(codes[5]).toBe(429);
});
