import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_KEY, applicationPayload, asUser, postApplication, postReview, reviewPayload, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
const admin = { 'x-admin-key': ADMIN_KEY };

beforeAll(async () => {
  ({ app } = await setupApp());
});

afterAll(async () => {
  await teardown(app);
});

async function publishedCompany(overrides: Record<string, unknown> = {}) {
  const created = await postApplication(app, applicationPayload(overrides));
  expect(created.statusCode).toBe(201);
  const { id, slug } = created.json<{ id: string; slug: string }>();
  const published = await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published', verified: true } });
  expect(published.statusCode).toBe(204);
  return { id, slug };
}

describe('categories', () => {
  it('lists services grouped in taxonomy order', async () => {
    const res = await app.inject({ url: '/v1/categories' });
    expect(res.statusCode).toBe(200);
    const { groups } = res.json<{ groups: Array<{ slug: string; services: unknown[] }> }>();
    expect(groups.map((g) => g.slug)).toEqual(['development', 'design-production', 'marketing', 'advertising', 'business-services', 'it-services']);
    expect(groups[0]?.services.length).toBeGreaterThan(5);
  });

  it('returns 404 for an unknown service', async () => {
    const res = await app.inject({ url: '/v1/categories/not-a-service' });
    expect(res.statusCode).toBe(404);
  });
});

describe('company listing lifecycle', () => {
  it('puts an approved listing live without the Verified badge, and lists verified companies first', async () => {
    const created = await postApplication(app, applicationPayload({ name: 'Approval Default Studio', website: 'https://approval-default.example.com' }));
    const { id, slug } = created.json<{ id: string; slug: string }>();
    await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
    const profile = await app.inject({ url: `/v1/companies/${slug}` });
    expect(profile.json<{ verified: boolean }>().verified).toBe(false);

    const paid = await publishedCompany({ name: 'Paid Verified Studio', website: 'https://paid-verified.example.com' });
    const list = await app.inject({ url: '/v1/companies?sort=recommended&limit=50' });
    const items = list.json<{ items: Array<{ slug: string; verified: boolean }> }>().items;
    const firstUnverified = items.findIndex((item) => !item.verified);
    expect(items.findIndex((item) => item.slug === paid.slug)).toBeLessThan(firstUnverified);
    expect(items.slice(firstUnverified).every((item) => !item.verified)).toBe(true);
  });

  it('keeps applications hidden until an admin publishes them', async () => {
    const created = await postApplication(app, applicationPayload({ name: 'Hidden Labs', website: 'https://hidden.example.com' }));
    expect(created.statusCode).toBe(201);
    const { slug, status } = created.json<{ slug: string; status: string }>();
    expect(status).toBe('pending');
    expect((await app.inject({ url: `/v1/companies/${slug}` })).statusCode).toBe(404);
    const list = await app.inject({ url: '/v1/companies?q=Hidden' });
    expect(list.json<{ total: number }>().total).toBe(0);
  });

  it('rejects a second application for the same website', async () => {
    await postApplication(app, applicationPayload({ website: 'https://dupe.example.com' }));
    const again = await postApplication(app, applicationPayload({ name: 'Other Name', website: 'https://DUPE.example.com/' }));
    expect(again.statusCode).toBe(409);
  });

  it('validates that service focus adds up to 100%', async () => {
    const res = await postApplication(app, applicationPayload({ website: 'https://sum.example.com', services: [{ slug: 'web-development', percent: 50 }] }));
    expect(res.statusCode).toBe(400);
    expect(res.json<{ issues: Array<{ path: string }> }>().issues[0]?.path).toBe('services');
  });

  it('drops submissions that fill the honeypot', async () => {
    const res = await postApplication(app, applicationPayload({ website: 'https://bot.example.com', companyFax: 'spam' }));
    expect(res.statusCode).toBe(400);
  });

  it('never exposes contact or applicant details publicly', async () => {
    const { slug } = await publishedCompany({ name: 'Private Fields Co', website: 'https://private.example.com' });
    const res = await app.inject({ url: `/v1/companies/${slug}` });
    expect(res.statusCode).toBe(200);
    const body = res.json<Record<string, unknown>>();
    expect(body).not.toHaveProperty('contact');
    expect(body).not.toHaveProperty('applicant');
    expect(body.rating).toMatchObject({ average: 0, count: 0 });
  });
});

describe('reviews and ratings', () => {
  it('only counts published reviews in the rating', async () => {
    const { id: companyId, slug } = await publishedCompany({ name: 'Rated Works', website: 'https://rated.example.com' });

    const first = await postReview(app, reviewPayload(slug, { overall: 5 }));
    expect(first.statusCode).toBe(201);
    const second = await postReview(app, reviewPayload(slug, { overall: 4, email: 'meera@fabrikam.example.com' }));
    expect(second.statusCode).toBe(201);

    // Pending reviews do not change anything public.
    let profile = (await app.inject({ url: `/v1/companies/${slug}` })).json<{ rating: { count: number } }>();
    expect(profile.rating.count).toBe(0);

    await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${first.json<{ id: string }>().id}`, headers: admin, payload: { status: 'published', verified: true } });
    await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${second.json<{ id: string }>().id}`, headers: admin, payload: { status: 'published' } });

    profile = (await app.inject({ url: `/v1/companies/${slug}` })).json();
    expect(profile.rating).toMatchObject({ average: 4.5, count: 2, distribution: { 4: 1, 5: 1 } });

    const recent = (await app.inject({ url: '/v1/reviews/recent?limit=5' })).json<{ items: Array<{ company: { slug: string }; reviewer: Record<string, unknown> }> }>();
    expect(recent.items.length).toBeGreaterThanOrEqual(2);
    expect(recent.items[0]?.company.slug).toBe(slug);
    expect(recent.items[0]?.reviewer).not.toHaveProperty('email');

    const reviews = await app.inject({ url: `/v1/companies/${slug}/reviews?sort=highest` });
    const page = reviews.json<{ total: number; items: Array<{ ratings: { overall: number }; reviewer: Record<string, unknown> }> }>();
    expect(page.total).toBe(2);
    expect(page.items[0]?.ratings.overall).toBe(5);
    expect(page.items[0]?.reviewer).not.toHaveProperty('email');

    // Rejecting a review removes it from the rating again.
    await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${second.json<{ id: string }>().id}`, headers: admin, payload: { status: 'rejected' } });
    profile = (await app.inject({ url: `/v1/companies/${slug}` })).json();
    expect(profile.rating).toMatchObject({ average: 5, count: 1 });
    expect(companyId).toBeTruthy();
  });

  it('allows one review per reviewer per company', async () => {
    const { slug } = await publishedCompany({ name: 'Once Only', website: 'https://once.example.com' });
    expect((await postReview(app, reviewPayload(slug))).statusCode).toBe(201);
    expect((await postReview(app, reviewPayload(slug))).statusCode).toBe(409);
  });

  it('hides the reviewer name when they ask to stay anonymous', async () => {
    const { slug } = await publishedCompany({ name: 'Quiet Co', website: 'https://quiet.example.com' });
    const payload = reviewPayload(slug);
    payload.reviewer.anonymous = true;
    const created = await postReview(app, payload);
    await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${created.json<{ id: string }>().id}`, headers: admin, payload: { status: 'published' } });
    const page = (await app.inject({ url: `/v1/companies/${slug}/reviews` })).json<{ items: Array<{ reviewer: { name: string | null; companyName: string | null } }> }>();
    expect(page.items[0]?.reviewer).toMatchObject({ name: null, companyName: null });
  });
});

describe('directory filters', () => {
  it('filters by service, country, budget and sorts by rating', async () => {
    await publishedCompany({
      name: 'Delhi Design House',
      website: 'https://ddh.example.com',
      headquarters: { city: 'New Delhi', country: 'India', countryCode: 'IN' },
      otherLocations: [],
      services: [{ slug: 'ux-ui-design', percent: 100 }],
      minProjectSize: 5000,
    });
    await publishedCompany({
      name: 'Berlin Pixel',
      website: 'https://berlinpixel.example.com',
      headquarters: { city: 'Berlin', country: 'Germany', countryCode: 'DE' },
      otherLocations: [],
      services: [{ slug: 'ux-ui-design', percent: 100 }],
      minProjectSize: 250000,
    });

    const all = (await app.inject({ url: '/v1/companies?service=ux-ui-design' })).json<{ total: number }>();
    expect(all.total).toBe(2);

    const india = (await app.inject({ url: '/v1/companies?service=ux-ui-design&country=in' })).json<{ items: Array<{ name: string }> }>();
    expect(india.items.map((c) => c.name)).toEqual(['Delhi Design House']);

    const small = (await app.inject({ url: '/v1/companies?service=ux-ui-design&budget=10000-49999' })).json<{ items: Array<{ name: string }> }>();
    expect(small.items.map((c) => c.name)).toEqual(['Delhi Design House']);

    const city = (await app.inject({ url: '/v1/companies?service=ux-ui-design&city=berlin' })).json<{ items: Array<{ name: string }> }>();
    expect(city.items.map((c) => c.name)).toEqual(['Berlin Pixel']);

    const facets = (await app.inject({ url: '/v1/companies/facets/countries?service=ux-ui-design' })).json<{ countries: Array<{ countryCode: string; count: number }> }>();
    expect(facets.countries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ countryCode: 'IN', count: 1 }),
        expect.objectContaining({ countryCode: 'DE', count: 1 }),
      ]),
    );
  });

  it('caps page size', async () => {
    expect((await app.inject({ url: '/v1/companies?limit=500' })).statusCode).toBe(400);
  });
});

describe('quote requests', () => {
  it('accepts a quote request for a published company', async () => {
    const { slug } = await publishedCompany({ name: 'Quote Me', website: 'https://quote.example.com' });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/leads',
      headers: await asUser(app, 'priya@litware.example.com'),
      payload: {
        companySlug: slug,
        serviceSlug: 'web-development',
        budget: '10000-49999',
        timeline: '1-3-months',
        description: 'We need a marketing site with a blog and a lead form for our new product line.',
        contact: { name: 'Priya Shah', email: 'priya@litware.example.com', companyName: 'Litware' },
      },
    });
    expect(res.statusCode).toBe(201);
    const leads = await app.inject({ url: '/v1/admin/leads', headers: admin });
    expect(leads.json<{ total: number }>().total).toBe(1);
  });
});

describe('admin auth', () => {
  it('rejects requests without the admin key', async () => {
    expect((await app.inject({ url: '/v1/admin/reviews' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/v1/admin/reviews', headers: { 'x-admin-key': 'wrong' } })).statusCode).toBe(401);
  });
});

describe('repeat reviews', () => {
  it('blocks Gmail dot and plus aliases and a second email from the same account', async () => {
    const { slug } = await publishedCompany({ name: 'Alias Guard', website: 'https://aliasguard.example.com' });
    const user = await asUser(app, 'priya.shah@gmail.com');
    const send = (headers: Record<string, string>) => app.inject({ method: 'POST', url: '/v1/reviews', headers, payload: reviewPayload(slug) });
    expect((await send(user)).statusCode).toBe(201);
    const alias = await asUser(app, 'priyashah+work@gmail.com');
    expect((await send(alias)).statusCode).toBe(409);
    const dotted = await asUser(app, 'p.riya.shah@googlemail.com');
    expect((await send(dotted)).statusCode).toBe(409);
    expect((await send(user)).statusCode).toBe(409);
  });
});

describe('review status for a signed-in client', () => {
  it('tells the website whether the client already reviewed a company', async () => {
    const { slug } = await publishedCompany({ name: 'Status Check', website: 'https://statuscheck.example.com' });
    const user = await asUser(app, 'status.client@fabrikam.example.com');
    const status = async () => (await app.inject({ url: `/v1/me/reviews/status/${slug}`, headers: user })).json<{ reviewed: boolean }>().reviewed;
    expect(await status()).toBe(false);
    expect((await app.inject({ method: 'POST', url: '/v1/reviews', headers: user, payload: reviewPayload(slug) })).statusCode).toBe(201);
    expect(await status()).toBe(true);
  });
});

describe('editing your own review', () => {
  it('lets the author edit, sends it back to the team, and blocks other accounts', async () => {
    const { slug } = await publishedCompany({ name: 'Edit Me', website: 'https://editme.example.com' });
    const author = await asUser(app, 'editor.client@fabrikam.example.com');
    const created = await app.inject({ method: 'POST', url: '/v1/reviews', headers: author, payload: reviewPayload(slug) });
    const { id } = created.json<{ id: string }>();
    await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${id}`, headers: admin, payload: { status: 'published' } });
    const before = (await app.inject({ url: `/v1/companies/${slug}` })).json<{ rating: { count: number } }>();
    expect(before.rating.count).toBe(1);

    const edited = reviewPayload(slug);
    edited.content.results = 'After the edit: delivery was on time and the numbers held up well over three months.';
    const put = await app.inject({ method: 'PUT', url: `/v1/me/reviews/${id}`, headers: author, payload: edited });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ status: 'pending' });
    const after = (await app.inject({ url: `/v1/companies/${slug}` })).json<{ rating: { count: number } }>();
    expect(after.rating.count).toBe(0);
    const own = (await app.inject({ url: `/v1/me/reviews/${id}`, headers: author })).json<{ content: { results: string } }>();
    expect(own.content.results).toContain('After the edit');

    const other = await asUser(app, 'someone.else@fabrikam.example.com');
    expect((await app.inject({ method: 'PUT', url: `/v1/me/reviews/${id}`, headers: other, payload: edited })).statusCode).toBe(404);
    expect((await app.inject({ url: `/v1/me/reviews/${id}`, headers: other })).statusCode).toBe(404);
  });
});
