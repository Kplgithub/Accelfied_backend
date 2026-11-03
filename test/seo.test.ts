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

interface Place {
  service: string;
  countryCode: string;
  city: string;
  citySlug: string;
  companies: number;
  reviews: number;
  rating: number;
}

describe('service places for location pages', () => {
  it('counts published companies per service, country and city, with ratings only from published reviews', async () => {
    const pune = await publish({
      name: 'Pune Pixel Works',
      website: 'https://punepixel.example.com',
      headquarters: { city: 'Pune', country: 'India', countryCode: 'IN' },
      otherLocations: [{ city: ' pune ', country: 'India', countryCode: 'IN' }],
      services: [{ slug: 'ux-ui-design', percent: 100 }],
    });
    await publish({
      name: 'Mumbai Mobile Lab',
      website: 'https://mumbaimobile.example.com',
      headquarters: { city: 'Mumbai', country: 'India', countryCode: 'IN' },
      otherLocations: [{ city: 'Pune', country: 'India', countryCode: 'IN' }],
      services: [{ slug: 'ux-ui-design', percent: 100 }],
    });
    // Not published, so never counted.
    await postApplication(
      app,
      applicationPayload({
        name: 'Hidden Studio',
        website: 'https://hidden.example.com',
        headquarters: { city: 'Pune', country: 'India', countryCode: 'IN' },
        otherLocations: [],
        services: [{ slug: 'ux-ui-design', percent: 100 }],
      }),
    );

    const review = await postReview(app, reviewPayload(pune.slug, { overall: 4 }));
    expect(review.statusCode).toBe(201);
    const { id: reviewId } = review.json<{ id: string }>();
    expect((await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${reviewId}`, headers: admin, payload: { status: 'published' } })).statusCode).toBe(204);

    const res = await app.inject({ url: '/v1/seo/places' });
    expect(res.statusCode).toBe(200);
    const { items } = res.json<{ items: Place[] }>();
    const find = (city: string) => items.find((p) => p.service === 'ux-ui-design' && p.countryCode === 'IN' && p.city.toLowerCase() === city);

    const country = find('');
    expect(country).toMatchObject({ companies: 2, reviews: 1, rating: 4, citySlug: '' });
    // Two offices in Pune count once; the Mumbai company's Pune office counts too.
    expect(find('pune')).toMatchObject({ citySlug: 'pune', companies: 2, reviews: 1, rating: 4 });
    expect(find('mumbai')).toMatchObject({ citySlug: 'mumbai', companies: 1, reviews: 0, rating: 0 });
    expect(items.some((p) => p.companies === 0)).toBe(false);
  });
});

describe('profile sitemap pages', () => {
  it('lists only published profiles with the total for splitting into files', async () => {
    const res = await app.inject({ url: '/v1/seo/sitemap/companies?page=0' });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ items: Array<{ slug: string; updatedAt: string }>; total: number; pageSize: number }>();
    expect(body.total).toBe(2);
    expect(body.items.map((i) => i.slug).sort()).toEqual(['mumbai-mobile-lab', 'pune-pixel-works']);
    expect(body.pageSize).toBe(40_000);
    expect((await app.inject({ url: '/v1/seo/sitemap/companies?page=1' })).json<{ items: unknown[] }>().items).toEqual([]);
    expect((await app.inject({ url: '/v1/seo/sitemap/companies?page=-1' })).statusCode).toBe(400);
  });
});
