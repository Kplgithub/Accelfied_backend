import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_KEY, applicationPayload, postApplication, postReview, reviewPayload, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
const admin = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'owner@example.com' };

interface Showcase {
  topRated: { heading: string; categories: Array<{ service: string; name: string; companies: Array<{ slug: string; rating: { average: number; count: number } }> }> };
  clientLogos: { heading: string; logos: Array<{ name: string; imageUrl: string; href: string }> };
}

async function company(name: string, host: string, services: Array<{ slug: string; percent: number }>, publish = true) {
  const created = await postApplication(
    app,
    applicationPayload({ name, services, website: `https://${host}.example.com`, contactEmail: `hi@${host}.example.com`, applicant: { name: 'Owner', email: `owner@${host}.example.com` } }),
  );
  expect(created.statusCode).toBe(201);
  const { id, slug } = created.json<{ id: string; slug: string }>();
  if (publish) {
    const res = await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
    expect(res.statusCode).toBe(204);
  }
  return slug;
}

async function review(slug: string, email: string, overall: number, publish = true) {
  const created = await postReview(app, reviewPayload(slug, { email, overall }));
  expect(created.statusCode).toBe(201);
  if (publish) {
    const res = await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${created.json<{ id: string }>().id}`, headers: admin, payload: { status: 'published' } });
    expect(res.statusCode).toBe(204);
  }
}

async function showcase() {
  const res = await app.inject({ url: '/v1/home/showcase' });
  expect(res.statusCode).toBe(200);
  return res.json<Showcase>();
}

async function save(payload: Record<string, unknown>) {
  return app.inject({ method: 'PUT', url: '/v1/admin/home-showcase', headers: admin, payload });
}

let rated: string;
let pendingOnly: string;
let unrated: string;
let hidden: string;

beforeAll(async () => {
  ({ app } = await setupApp());
  rated = await company('Saffron Pixel Works', 'saffronpixel', [{ slug: 'web-development', percent: 100 }]);
  pendingOnly = await company('Lotus Byte Labs', 'lotusbyte', [{ slug: 'web-development', percent: 100 }]);
  unrated = await company('Neem Tree Apps', 'neemtree', [{ slug: 'mobile-app-development', percent: 100 }]);
  hidden = await company('Hidden Draft Co', 'hiddendraft', [{ slug: 'web-development', percent: 100 }], false);
  await review(rated, 'a@contoso.example.com', 5);
  await review(rated, 'b@fabrikam.example.com', 4);
  // A review still waiting for moderation must not count anywhere.
  await review(pendingOnly, 'c@contoso.example.com', 5, false);
});

afterAll(async () => {
  await teardown(app);
});

describe('home showcase', () => {
  it('picks rated companies in popular services when the admin has chosen nothing', async () => {
    const data = await showcase();
    const web = data.topRated.categories.find((entry) => entry.service === 'web-development');
    expect(web?.companies.map((item) => item.slug)).toEqual([rated]);
    // Ratings come from published reviews only.
    expect(web?.companies[0]?.rating).toEqual({ average: 4.5, count: 2 });
    // Services whose companies have no published reviews are left out.
    expect(data.topRated.categories.some((entry) => entry.service === 'mobile-app-development')).toBe(false);
    expect(data.clientLogos.logos).toEqual([]);
  });

  it('shows the categories, labels and pinned companies the admin chose, in order', async () => {
    const res = await save({
      topRated: {
        heading: 'Top rated this month',
        categories: [
          { service: 'mobile-app-development', label: 'Apps', companies: [unrated] },
          { service: 'web-development', companies: [] },
        ],
      },
    });
    expect(res.statusCode).toBe(204);
    const data = await showcase();
    expect(data.topRated.heading).toBe('Top rated this month');
    expect(data.topRated.categories.map((entry) => [entry.service, entry.name])).toEqual([
      ['mobile-app-development', 'Apps'],
      ['web-development', 'Web Development'],
    ]);
    // A pinned company without reviews still shows a real zero, never a made-up score.
    expect(data.topRated.categories[0]?.companies[0]).toMatchObject({ slug: unrated, rating: { average: 0, count: 0 } });

    const view = await app.inject({ url: '/v1/admin/home-showcase', headers: admin });
    expect(view.json()).toMatchObject({ settings: { topRated: { heading: 'Top rated this month' } }, companies: [{ slug: unrated, name: 'Neem Tree Apps', status: 'published' }] });
  });

  it('refuses unknown services, duplicate tabs and companies that are not live', async () => {
    expect((await save({ topRated: { categories: [{ service: 'no-such-service' }] } })).statusCode).toBe(400);
    expect((await save({ topRated: { categories: [{ service: 'web-development' }, { service: 'web-development' }] } })).statusCode).toBe(400);
    const res = await save({ topRated: { categories: [{ service: 'web-development', companies: [hidden] }] } });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain(hidden);
  });

  it('hides the section when switched off', async () => {
    expect((await save({ topRated: { enabled: false, categories: [{ service: 'web-development' }] } })).statusCode).toBe(204);
    expect((await showcase()).topRated.categories).toEqual([]);
  });

  it('uploads client logos as WebP and shows them only while enabled', async () => {
    const png = await sharp({ create: { width: 600, height: 200, channels: 4, background: { r: 23, g: 49, b: 59, alpha: 1 } } }).png().toBuffer();
    const upload = await app.inject({ method: 'POST', url: '/v1/admin/home-showcase/logos', headers: admin, payload: { contentType: 'image/png', base64: png.toString('base64') } });
    expect(upload.statusCode).toBe(201);
    const { url } = upload.json<{ url: string }>();
    expect(url).toMatch(/\.webp$/);

    const logos = [{ name: 'Contoso Retail', imageUrl: url, href: 'https://contoso.example.com' }];
    expect((await save({ clientLogos: { heading: 'Hiring through Accelfied', logos } })).statusCode).toBe(204);
    expect((await showcase()).clientLogos).toEqual({ heading: 'Hiring through Accelfied', logos });

    expect((await save({ clientLogos: { enabled: false, logos } })).statusCode).toBe(204);
    expect((await showcase()).clientLogos.logos).toEqual([]);
  });

  it('rejects bad logos and needs the admin key', async () => {
    const bad = await app.inject({ method: 'POST', url: '/v1/admin/home-showcase/logos', headers: admin, payload: { contentType: 'image/png', base64: Buffer.from('not an image').toString('base64') } });
    expect(bad.statusCode).toBe(400);
    expect((await save({ clientLogos: { logos: [{ name: 'X', imageUrl: 'javascript:alert(1)' }] } })).statusCode).toBe(400);
    expect((await app.inject({ url: '/v1/admin/home-showcase' })).statusCode).toBe(401);
  });
});
