import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_KEY, applicationPayload, postApplication, postReview, reviewPayload, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
const admin = { 'x-admin-key': ADMIN_KEY };

beforeAll(async () => {
  ({ app } = await setupApp({ rateLimit: false }));
});

afterAll(async () => {
  await teardown(app);
});

async function publish(overrides: Record<string, unknown>) {
  const created = await postApplication(app, applicationPayload(overrides));
  expect(created.statusCode).toBe(201);
  const { id, slug } = created.json<{ id: string; slug: string }>();
  const res = await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
  expect(res.statusCode).toBe(204);
  return { id, slug };
}

interface StatePlace {
  service: string;
  state: string;
  stateSlug: string;
  companies: number;
  reviews: number;
  rating: number;
}

describe('state pages for India', () => {
  it('counts each company once per state, by known city or by region, with ratings only from published reviews', async () => {
    const jaipur = await publish({
      name: 'Pink City Web',
      website: 'https://pinkcity.example.com',
      headquarters: { city: ' jaipur ', region: '', country: 'India', countryCode: 'IN' },
      // A second office in the same state counts once.
      otherLocations: [{ city: 'Udaipur', country: 'India', countryCode: 'IN' }],
      services: [{ slug: 'web-development', percent: 100 }],
    });
    // Unknown town, but the region names the state.
    await publish({
      name: 'Desert Code Works',
      website: 'https://desertcode.example.com',
      headquarters: { city: 'Small Town', region: 'Rajasthan', country: 'India', countryCode: 'IN' },
      otherLocations: [{ city: 'Bangalore', country: 'India', countryCode: 'IN' }],
      services: [{ slug: 'web-development', percent: 100 }],
    });
    // Neither city nor region is known: no state.
    await publish({
      name: 'Nowhere Labs',
      website: 'https://nowhere.example.com',
      headquarters: { city: 'Atlantis', region: '', country: 'India', countryCode: 'IN' },
      otherLocations: [],
      services: [{ slug: 'web-development', percent: 100 }],
    });
    // Not published: never counted.
    await postApplication(
      app,
      applicationPayload({
        name: 'Hidden Jaipur Studio',
        website: 'https://hiddenjaipur.example.com',
        headquarters: { city: 'Jaipur', region: '', country: 'India', countryCode: 'IN' },
        otherLocations: [],
        services: [{ slug: 'web-development', percent: 100 }],
      }),
    );

    const review = await postReview(app, reviewPayload(jaipur.slug, { overall: 4 }));
    const { id: reviewId } = review.json<{ id: string }>();
    expect((await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${reviewId}`, headers: admin, payload: { status: 'published' } })).statusCode).toBe(204);

    const res = await app.inject({ url: '/v1/seo/states' });
    expect(res.statusCode).toBe(200);
    const { items, states } = res.json<{ items: StatePlace[]; states: Array<{ slug: string; name: string; cities: string[] }> }>();
    expect(states.find((s) => s.slug === 'rajasthan')?.cities).toContain('Jaipur');
    const find = (slug: string) => items.find((p) => p.service === 'web-development' && p.stateSlug === slug);
    expect(find('rajasthan')).toMatchObject({ state: 'Rajasthan', companies: 2, reviews: 1, rating: 4 });
    expect(find('karnataka')).toMatchObject({ state: 'Karnataka', companies: 1, reviews: 0, rating: 0 });
    expect(items.some((p) => p.companies === 0)).toBe(false);
  });

  it('lists the companies of a state for a service, and 404s an unknown state', async () => {
    const res = await app.inject({ url: '/v1/seo/states/rajasthan/companies?service=web-development&limit=10' });
    expect(res.statusCode).toBe(200);
    const page = res.json<{ items: Array<{ slug: string }>; total: number }>();
    expect(page.total).toBe(2);
    expect(page.items.map((c) => c.slug).sort()).toEqual(['desert-code-works', 'pink-city-web']);

    const none = await app.inject({ url: '/v1/seo/states/rajasthan/companies?service=seo' });
    expect(none.json<{ total: number }>().total).toBe(0);
    expect((await app.inject({ url: '/v1/seo/states/atlantis/companies?service=web-development' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/v1/seo/states/rajasthan/companies' })).statusCode).toBe(400);
  });
});
