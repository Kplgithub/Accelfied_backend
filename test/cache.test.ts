import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { ADMIN_KEY, applicationPayload, reviewPayload, setupApp, teardown } from './helpers.js';

/** Runs with Redis to prove cached reads refresh as soon as moderation changes data. */
let app: FastifyInstance;
let services: Services;
const admin = { 'x-admin-key': ADMIN_KEY };

beforeAll(async () => {
  ({ app, services } = await setupApp({ redisUrl: process.env.REDIS_URL_TEST ?? 'redis://127.0.0.1:6379/15' }));
});

afterAll(async () => {
  await teardown(app, services);
});

it('refreshes cached lists, facets, stats and profiles after moderation', async () => {
  // Warm every cache while the directory is empty.
  expect((await app.inject({ url: '/v1/companies?service=web-development' })).json<{ total: number }>().total).toBe(0);
  expect((await app.inject({ url: '/v1/companies/facets/countries?service=web-development' })).json<{ countries: unknown[] }>().countries).toEqual([]);
  expect((await app.inject({ url: '/v1/stats' })).json()).toEqual({ companies: 0, reviews: 0 });

  const created = await app.inject({ method: 'POST', url: '/v1/companies/applications', payload: applicationPayload() });
  const { id, slug } = created.json<{ id: string; slug: string }>();
  await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });

  expect((await app.inject({ url: '/v1/companies?service=web-development' })).json<{ total: number }>().total).toBe(1);
  const facets = (await app.inject({ url: '/v1/companies/facets/countries?service=web-development' })).json<{ countries: Array<{ countryCode: string }> }>();
  expect(facets.countries.map((c) => c.countryCode).sort()).toEqual(['GB', 'IN']);
  expect((await app.inject({ url: '/v1/stats' })).json()).toEqual({ companies: 1, reviews: 0 });

  // Warm the profile, then publish a review.
  expect((await app.inject({ url: `/v1/companies/${slug}` })).json<{ rating: { count: number } }>().rating.count).toBe(0);
  const review = await app.inject({ method: 'POST', url: '/v1/reviews', payload: reviewPayload(slug, { overall: 4 }) });
  await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${review.json<{ id: string }>().id}`, headers: admin, payload: { status: 'published' } });

  expect((await app.inject({ url: `/v1/companies/${slug}` })).json<{ rating: { count: number; average: number } }>().rating).toMatchObject({ count: 1, average: 4 });
  expect((await app.inject({ url: `/v1/companies/${slug}/reviews` })).json<{ total: number }>().total).toBe(1);
  expect((await app.inject({ url: '/v1/stats' })).json()).toEqual({ companies: 1, reviews: 1 });
});
