import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pickAcrossGroups } from '../src/modules/home-categories/home-categories.service.js';
import { ADMIN_KEY, applicationPayload, postApplication, postReview, reviewPayload, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
const admin = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'owner@example.com' };

interface TopCategories {
  heading: string;
  categories: Array<{ service: string; name: string; companies: Array<{ slug: string; rating: { average: number; count: number } }> }>;
}

let seq = 0;
async function company(name: string, services: string[], publish = true) {
  const host = `co${++seq}`;
  const created = await postApplication(
    app,
    applicationPayload({
      name,
      services: services.map((slug, index) => ({ slug, percent: index === 0 ? 100 - (services.length - 1) * 10 : 10 })),
      website: `https://${host}.example.com`,
      contactEmail: `hi@${host}.example.com`,
      applicant: { name: 'Owner', email: `owner@${host}.example.com` },
    }),
  );
  expect(created.statusCode).toBe(201);
  const { id, slug } = created.json<{ id: string; slug: string }>();
  if (publish) {
    const res = await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
    expect(res.statusCode).toBe(204);
  }
  return slug;
}

async function review(slug: string, email: string, overall: number) {
  const created = await postReview(app, reviewPayload(slug, { email, overall }));
  expect(created.statusCode).toBe(201);
  const res = await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${created.json<{ id: string }>().id}`, headers: admin, payload: { status: 'published' } });
  expect(res.statusCode).toBe(204);
}

async function topCategories() {
  const res = await app.inject({ url: '/v1/home/top-categories' });
  expect(res.statusCode).toBe(200);
  return res.json<TopCategories>();
}

const slugs = (data: TopCategories, service: string) => data.categories.find((entry) => entry.service === service)?.companies.map((item) => item.slug);

let webRated: string;
let mobileOnly: string;
let shopA: string;
let hidden: string;

beforeAll(async () => {
  ({ app } = await setupApp());
  await company('Saffron Pixel Works', ['web-development']);
  await company('Lotus Byte Labs', ['web-development']);
  webRated = await company('Banyan Code House', ['web-development']);
  hidden = await company('Hidden Draft Co', ['web-development', 'seo'], false);
  mobileOnly = await company('Neem Tree Apps', ['mobile-app-development']);
  shopA = await company('Cartwheel Commerce', ['ecommerce-development']);
  await company('Basket Lane Studio', ['ecommerce-development']);
  await company('Marigold Search', ['seo']);
  await company('Peacock Rank', ['seo']);
  await company('Tulsi Growth', ['seo', 'ppc']);
  await company('Jasmine Pixels', ['ux-ui-design']);
  await company('Kesar Studio', ['ux-ui-design']);
  await company('Mango Frame', ['ux-ui-design']);
  // Only two live companies: too few for a tab of its own.
  await company('Lone Click Ads', ['ppc']);
  await review(webRated, 'a@contoso.example.com', 5);
  await review(webRated, 'b@fabrikam.example.com', 4);
});

afterAll(async () => {
  await teardown(app);
});

describe('home top categories', () => {
  it('fills tabs from services with enough live companies, reviewed companies first', async () => {
    const data = await topCategories();
    const services = data.categories.map((entry) => entry.service);
    expect(services).toEqual(expect.arrayContaining(['web-development', 'seo', 'ux-ui-design']));
    // Fewer than three live companies: left out.
    expect(services).not.toContain('ppc');
    expect(services).not.toContain('ecommerce-development');
    // The only service with reviews leads, and its reviewed company comes first with real figures.
    expect(services[0]).toBe('web-development');
    const web = data.categories[0]!;
    expect(web.companies).toHaveLength(3);
    expect(web.companies[0]).toMatchObject({ slug: webRated, rating: { average: 4.5, count: 2 } });
    expect(web.companies.slice(1).every((item) => item.rating.count === 0)).toBe(true);
    // Never a company that is not live.
    expect(data.categories.flatMap((entry) => entry.companies.map((item) => item.slug))).not.toContain(hidden);
  });

  it('keeps the team picks first and drops pinned companies that do not offer that service', async () => {
    const saved = await app.inject({
      method: 'PUT',
      url: '/v1/admin/home-showcase',
      headers: admin,
      payload: {
        topRated: { enabled: true, heading: 'Leaders', categories: [{ service: 'ecommerce-development', label: 'Ecommerce', companies: [mobileOnly, shopA] }] },
      },
    });
    expect(saved.statusCode).toBe(204);
    const data = await topCategories();
    expect(data.heading).toBe('Leaders');
    expect(data.categories[0]).toMatchObject({ service: 'ecommerce-development', name: 'Ecommerce' });
    // The mobile-only company is not an ecommerce company, so it is not shown there.
    expect(slugs(data, 'ecommerce-development')?.[0]).toBe(shopA);
    expect(slugs(data, 'ecommerce-development')).not.toContain(mobileOnly);
    expect(slugs(data, 'ecommerce-development')).toHaveLength(2);
    expect(data.categories.length).toBeGreaterThan(1);
  });

  it('shows nothing when the section is switched off', async () => {
    const saved = await app.inject({ method: 'PUT', url: '/v1/admin/home-showcase', headers: admin, payload: { topRated: { enabled: false, categories: [] } } });
    expect(saved.statusCode).toBe(204);
    expect((await topCategories()).categories).toEqual([]);
  });
});

describe('pickAcrossGroups', () => {
  it('takes turns between groups and stops at the limit', () => {
    const c = (name: string, group: string, reviewed = 0, popular = false) => ({ name, group, reviewed, popular });
    const picked = pickAcrossGroups([c('web', 'dev', 3), c('app', 'dev', 1), c('seo', 'mkt'), c('ppc', 'mkt', 0, true), c('ux', 'design')], ['dev', 'design', 'mkt'], 4);
    expect(picked.map((item) => item.name)).toEqual(['web', 'ux', 'ppc', 'app']);
    expect(pickAcrossGroups([c('web', 'dev')], ['dev'], 0)).toEqual([]);
  });
});
