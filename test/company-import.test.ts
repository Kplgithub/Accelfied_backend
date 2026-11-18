import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_KEY, applicationPayload, asUser, postApplication, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
const admin = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'ops@accelfied.test' };

beforeAll(async () => {
  ({ app } = await setupApp({ rateLimit: false }));
});

afterAll(async () => {
  await teardown(app);
});

function row(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Marwar Pixel Works',
    tagline: 'Web and mobile apps for growing businesses',
    description:
      'Marwar Pixel Works is a Jaipur studio that designs and builds websites, ecommerce stores and mobile apps for small and mid-size businesses across India.',
    website: 'https://www.marwarpixel.example.com/',
    logoUrl: 'https://www.marwarpixel.example.com/logo.png',
    foundedYear: 2016,
    teamSize: '10-49',
    hourlyRate: '<25',
    minProjectSize: 1000,
    headquarters: { city: 'Jaipur', region: 'Rajasthan', country: 'India', countryCode: 'IN' },
    services: [
      { slug: 'web-development', percent: 60 },
      { slug: 'mobile-app-development', percent: 40 },
    ],
    industries: ['Retail', 'Education'],
    contactEmail: 'hello@marwarpixel.example.com',
    socials: { linkedin: 'https://www.linkedin.com/company/marwar-pixel' },
    estimated: ['hourlyRate', 'minProjectSize'],
    sources: ['https://www.marwarpixel.example.com/about'],
    ...overrides,
  };
}

describe('admin bulk company import', () => {
  it('needs the admin key', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/admin/company-imports/preview', payload: { companies: [row()] } });
    expect(res.statusCode).toBe(401);
  });

  it('previews without saving, then imports unclaimed published listings with no rating, skipping duplicates and bad lines', async () => {
    // Already listed through the normal form (non-www address) and published.
    const existing = await postApplication(app, applicationPayload({ name: 'Already Here', website: 'https://already.example.com' }));
    expect(existing.statusCode).toBe(201);

    const companies = [
      row(),
      row({ name: 'Already Here Again', website: 'https://www.already.example.com' }),
      row({ name: 'Marwar Copy', website: 'http://marwarpixel.example.com' }),
      row({ name: 'Bad Services', website: 'https://bad.example.com', services: [{ slug: 'no-such-service', percent: 100 }] }),
      row({ name: 'Short', website: 'https://short.example.com', description: 'Too short' }),
      { name: 'Missing everything' },
    ];

    const preview = await app.inject({ method: 'POST', url: '/v1/admin/company-imports/preview', headers: admin, payload: { companies } });
    expect(preview.statusCode).toBe(200);
    const plan = preview.json<{ created: number; skipped: number; lines: Array<{ line: number; result: string; message: string }> }>();
    expect(plan.created).toBe(1);
    expect(plan.lines.map((line) => line.result)).toEqual(['ready', 'duplicate', 'duplicate', 'invalid', 'invalid', 'invalid']);
    expect(plan.lines[1]!.message).toContain('profile: already-here');
    expect(plan.lines[2]!.message).toContain('line 1');
    expect(plan.lines[3]!.message).toContain('no-such-service');
    expect(plan.lines[4]!.message).toContain('description');

    // Nothing saved by the preview.
    const before = await app.inject({ method: 'GET', url: '/v1/companies/marwar-pixel-works' });
    expect(before.statusCode).toBe(404);

    const res = await app.inject({ method: 'POST', url: '/v1/admin/company-imports', headers: admin, payload: { companies } });
    expect(res.statusCode).toBe(201);
    const summary = res.json<{ id: string; created: number; skipped: number; lines: Array<{ result: string; slug: string }> }>();
    expect(summary.created).toBe(1);
    expect(summary.skipped).toBe(5);
    expect(summary.lines[0]!.slug).toBe('marwar-pixel-works');

    const profile = await app.inject({ method: 'GET', url: '/v1/companies/marwar-pixel-works' });
    expect(profile.statusCode).toBe(200);
    const company = profile.json<Record<string, any>>();
    const data = company.company ?? company;
    expect(data.website).toBe('https://www.marwarpixel.example.com');
    expect(data.rating.count).toBe(0);
    expect(data.rating.average).toBe(0);
    expect(data.verified).toBe(false);

    // Shows up in the directory for its service and city.
    const list = await app.inject({ method: 'GET', url: '/v1/companies?service=web-development&country=IN&city=Jaipur' });
    expect(list.json<{ items: Array<{ slug: string }> }>().items.map((item) => item.slug)).toContain('marwar-pixel-works');

    // The import run is kept with the estimated fields and sources.
    const runs = await app.inject({ method: 'GET', url: '/v1/admin/company-imports', headers: admin });
    expect(runs.json<{ total: number }>().total).toBe(1);
    const detail = await app.inject({ method: 'GET', url: `/v1/admin/company-imports/${summary.id}`, headers: admin });
    const lines = detail.json<{ actor: string; lines: Array<{ estimated: string[]; sources: string[] }> }>();
    expect(lines.actor).toBe('ops@accelfied.test');
    expect(lines.lines[0]!.estimated).toEqual(['hourlyRate', 'minProjectSize']);
    expect(lines.lines[0]!.sources).toEqual(['https://www.marwarpixel.example.com/about']);

    // Importing the same file again adds nothing.
    const again = await app.inject({ method: 'POST', url: '/v1/admin/company-imports', headers: admin, payload: { companies: [row()] } });
    expect(again.json<{ created: number }>().created).toBe(0);
  });

  it('lets the real owner claim an imported listing with their work email', async () => {
    const headers = await asUser(app, 'founder@marwarpixel.example.com', 'provider');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/companies/marwar-pixel-works/claims',
      headers,
      payload: { workEmail: 'founder@marwarpixel.example.com', jobTitle: 'Founder', confirm: true },
    });
    expect(res.statusCode, res.body).toBe(201);
  });

  it('can keep imported listings pending for review', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/admin/company-imports',
      headers: admin,
      payload: { publish: false, companies: [row({ name: 'Hawa Mahal Digital', website: 'https://hawamahal.example.com' })] },
    });
    expect(res.json<{ created: number }>().created).toBe(1);
    const profile = await app.inject({ method: 'GET', url: '/v1/companies/hawa-mahal-digital' });
    expect(profile.statusCode).toBe(404);
  });
});
