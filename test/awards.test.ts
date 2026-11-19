import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_KEY, applicationPayload, postApplication, postReview, reviewPayload, setupApp, teardown } from './helpers.js';
import { awardYear } from '../src/modules/awards/award.service.js';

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
  expect((await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } })).statusCode).toBe(204);
  return slug;
}

async function review(slug: string, overall: number, n: number) {
  for (let i = 0; i < n; i++) {
    const res = await postReview(app, reviewPayload(slug, { overall, email: `client${i}@${slug}.example.com` }));
    expect(res.statusCode).toBe(201);
    const { id } = res.json<{ id: string }>();
    expect((await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${id}`, headers: admin, payload: { status: 'published' } })).statusCode).toBe(204);
  }
}

interface Award { service: string; scope: string; city: string; countryCode: string; rank: number; year: number }
const awardsOf = async (slug: string) => (await app.inject({ url: `/v1/awards/${slug}` })).json<{ items: Award[] }>().items;

describe('top company awards', () => {
  it('awards only companies with enough strong published reviews, ranked per service and place', async () => {
    const jaipur = { city: 'Jaipur', region: '', country: 'India', countryCode: 'IN' };
    const strong = await publish({ name: 'Amber Fort Digital', website: 'https://amberfort.example.com', headquarters: jaipur, otherLocations: [], services: [{ slug: 'web-development', percent: 80 }, { slug: 'seo', percent: 20 }] });
    const stronger = await publish({ name: 'Hawa Mahal Labs', website: 'https://hawamahal.example.com', headquarters: { ...jaipur, city: ' jaipur ' }, otherLocations: [], services: [{ slug: 'web-development', percent: 100 }] });
    const few = await publish({ name: 'Nahargarh Apps', website: 'https://nahargarh.example.com', headquarters: jaipur, otherLocations: [], services: [{ slug: 'web-development', percent: 100 }] });
    const low = await publish({ name: 'Jal Mahal Works', website: 'https://jalmahal.example.com', headquarters: jaipur, otherLocations: [], services: [{ slug: 'web-development', percent: 100 }] });

    await review(strong, 5, 5);
    await review(stronger, 5, 7);
    await review(few, 5, 4); // under the review minimum
    await review(low, 4, 6); // average under 4.5

    const top = await awardsOf(stronger);
    expect(top).toEqual([
      { service: 'web-development', serviceName: expect.any(String), scope: 'country', city: '', countryCode: 'IN', rank: 1, year: awardYear() },
      { service: 'web-development', serviceName: expect.any(String), scope: 'city', city: 'jaipur', countryCode: 'IN', rank: 1, year: awardYear() },
    ]);
    const second = await awardsOf(strong);
    expect(second.filter((a) => a.service === 'web-development').map((a) => [a.scope, a.rank])).toEqual([['country', 2], ['city', 2]]);
    // 20% of its work is enough for an SEO award.
    expect(second.some((a) => a.service === 'seo' && a.rank === 1)).toBe(true);
    expect(await awardsOf(few)).toEqual([]);
    expect(await awardsOf(low)).toEqual([]);
    expect(await awardsOf('no-such-company')).toEqual([]);
  });
});
