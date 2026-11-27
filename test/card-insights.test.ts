import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_KEY, applicationPayload, postApplication, postReview, reviewPayload, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
const admin = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'owner@example.com' };

interface Insight {
  quote: { text: string; author: string } | null;
  topService: { name: string; reviews: number } | null;
  industries: { count: number; names: string[] };
  costRating: number | null;
  clientLocations: { count: number; names: string[] };
}

async function company(name: string, host: string, extra: Record<string, unknown> = {}, publish = true) {
  const created = await postApplication(
    app,
    applicationPayload({ name, website: `https://${host}.example.com`, contactEmail: `hi@${host}.example.com`, applicant: { name: 'Owner', email: `owner@${host}.example.com` }, ...extra }),
  );
  expect(created.statusCode).toBe(201);
  const { id, slug } = created.json<{ id: string; slug: string }>();
  if (publish) {
    const res = await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
    expect(res.statusCode).toBe(204);
  }
  return { id, slug };
}

async function review(slug: string, payload: ReturnType<typeof reviewPayload>, publish = true) {
  const created = await postReview(app, payload);
  expect(created.statusCode).toBe(201);
  if (publish) {
    const res = await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${created.json<{ id: string }>().id}`, headers: admin, payload: { status: 'published' } });
    expect(res.statusCode).toBe(204);
  }
}

async function insights(ids: string[]) {
  const res = await app.inject({ url: `/v1/companies/card-insights?ids=${ids.join(',')}` });
  expect(res.statusCode).toBe(200);
  return res.json<{ items: Record<string, Insight> }>().items;
}

let reviewed: { id: string; slug: string };
let fresh: { id: string; slug: string };
let hidden: { id: string; slug: string };

beforeAll(async () => {
  ({ app } = await setupApp());
  reviewed = await company('Quillbyte Labs', 'quillbyte');
  fresh = await company('Tidesoft Studio', 'tidesoft');
  hidden = await company('Hidden Draft Co', 'hiddendraft', {}, false);

  const first = reviewPayload(reviewed.slug, { email: 'a@contoso.example.com', overall: 5 });
  await review(reviewed.slug, first);
  const second = reviewPayload(reviewed.slug, { email: 'b@fabrikam.example.com', overall: 4 });
  second.reviewer = { ...second.reviewer, location: 'Pune, India', anonymous: true, industry: 'Education', jobTitle: 'CTO' };
  second.content = { ...second.content, results: 'Bookings  went up by 40% in the first quarter after launch.' };
  await review(reviewed.slug, second);
  // Waiting for moderation: must not show anywhere.
  const pending = reviewPayload(reviewed.slug, { email: 'c@northwind.example.com', overall: 1 });
  pending.reviewer = { ...pending.reviewer, location: 'Delhi, India' };
  pending.content = { ...pending.content, results: 'This pending text must never appear on a card.' };
  await review(reviewed.slug, pending, false);
});

afterAll(async () => {
  await teardown(app);
});

describe('company card insights', () => {
  it('builds highlights only from published reviews', async () => {
    const items = await insights([reviewed.id]);
    const insight = items[reviewed.id]!;
    // Newest published review, spaces tidied, anonymous reviewer named by role and industry only.
    expect(insight.quote).toEqual({ text: 'Bookings went up by 40% in the first quarter after launch.', author: 'CTO, Education company' });
    expect(insight.topService).toEqual({ name: expect.any(String), reviews: 2 });
    expect(insight.clientLocations).toEqual({ count: 2, names: ['Mumbai, India', 'Pune, India'] });
    expect(insight.costRating).toBe(4);
    expect(JSON.stringify(insight)).not.toContain('pending text');
    expect(JSON.stringify(insight)).not.toContain('Delhi');
  });

  it('returns empty highlights for a company without reviews and skips unpublished ones', async () => {
    const items = await insights([fresh.id, hidden.id]);
    expect(items[fresh.id]).toEqual({
      quote: null,
      topService: null,
      industries: expect.objectContaining({ count: expect.any(Number) }),
      costRating: null,
      clientLocations: { count: 0, names: [] },
    });
    expect(items[hidden.id]).toBeUndefined();
  });

  it('rejects bad ids and too many ids', async () => {
    expect((await app.inject({ url: '/v1/companies/card-insights?ids=not-an-id' })).statusCode).toBe(400);
    const many = Array.from({ length: 61 }, (_, i) => i.toString(16).padStart(24, '0')).join(',');
    expect((await app.inject({ url: `/v1/companies/card-insights?ids=${many}` })).statusCode).toBe(400);
  });

  it('does not clash with company profile urls', async () => {
    const res = await app.inject({ url: `/v1/companies/${reviewed.slug}` });
    expect(res.statusCode).toBe(200);
  });
});
