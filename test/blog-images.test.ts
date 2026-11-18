import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { ADMIN_KEY, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
let services: Services;
const admin = { 'x-admin-key': ADMIN_KEY };

beforeAll(async () => {
  ({ app, services } = await setupApp({ rateLimit: false }));
});

afterAll(async () => {
  await teardown(app, services);
});

// A real 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const upload = (payload: Record<string, unknown>, headers: Record<string, string> = admin) =>
  app.inject({ method: 'POST', url: '/v1/admin/blog-images', headers, payload });

describe('blog images', () => {
  it('stores an image from the admin and serves it publicly with a permanent cache', async () => {
    expect((await upload({ name: 'cover', contentType: 'image/png', base64: PNG.toString('base64') }, {})).statusCode).toBe(401);

    const res = await upload({ name: 'Jaipur-Cover', contentType: 'image/png', base64: PNG.toString('base64') });
    expect(res.statusCode).toBe(201);
    const { name, url, bytes } = res.json<{ name: string; url: string; bytes: number }>();
    expect(name).toMatch(/^jaipur-cover-[0-9a-f]{10}\.png$/);
    expect(url.endsWith(`/blog-images/${name}`)).toBe(true);
    expect(bytes).toBe(PNG.length);

    // Same bytes again: same name, no duplicate.
    expect((await upload({ name: 'jaipur-cover', contentType: 'image/png', base64: PNG.toString('base64') })).json().name).toBe(name);

    const image = await app.inject({ url: `/v1/blog-images/${name}` });
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.headers['cache-control']).toContain('immutable');
    expect(image.rawPayload.equals(PNG)).toBe(true);
  });

  it('refuses files that are not the image type they claim, and unknown names', async () => {
    expect((await upload({ name: 'fake', contentType: 'image/png', base64: Buffer.from('<svg></svg>').toString('base64') })).statusCode).toBe(400);
    expect((await upload({ name: 'Bad Name!', contentType: 'image/png', base64: PNG.toString('base64') })).statusCode).toBe(400);
    expect((await app.inject({ url: '/v1/blog-images/missing-0000000000.png' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/v1/blog-images/..%2Fetc.png' })).statusCode).toBe(400);
  });
});
