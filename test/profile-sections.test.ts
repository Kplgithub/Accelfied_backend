import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { objectivesFrom } from '../src/modules/project-briefs/project-brief.service.js';
import { ADMIN_KEY, applicationPayload, asUser, postReview, reviewPayload, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
let services: Services;
const admin = { 'x-admin-key': ADMIN_KEY };
let owner: { authorization: string };
let client: { authorization: string };
let slug = '';
const others: string[] = [];

const pkg = {
  title: 'Mobile app build',
  serviceSlug: 'mobile-app-development',
  description: 'From idea to app store.',
  tiers: [
    { price: 4000, duration: '4 weeks', summary: 'One platform' },
    { price: 7000, duration: '8 weeks', summary: 'iOS and Android' },
    { price: 12000, duration: '12 weeks', summary: 'Apps plus admin panel' },
  ],
  features: [
    { label: 'Native app', values: ['yes', 'yes', 'yes'] },
    { label: 'Payment gateway', values: ['', 'yes', 'yes'] },
    { label: 'Support', values: ['1 month', '2 months', '3 months'] },
  ],
};

async function listCompany(headers: { authorization: string }, overrides: Record<string, unknown>) {
  const res = await app.inject({ method: 'POST', url: '/v1/companies/applications', headers, payload: applicationPayload(overrides) });
  const { id, slug: created } = res.json<{ id: string; slug: string }>();
  await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
  return created;
}

beforeAll(async () => {
  ({ app, services } = await setupApp());
  owner = await asUser(app, 'owner@fabrikam.example.com', 'provider');
  client = await asUser(app, 'buyer@adatum.example.com');
  slug = await listCompany(owner, { name: 'Fabrikam Apps', website: 'https://fabrikam.example.com' });
  for (const [index, name] of ['Litware Labs', 'Proseware', 'Wingtip Digital'].entries()) {
    const headers = await asUser(app, `owner${index}@others.example.com`, 'provider');
    others.push(await listCompany(headers, { name, website: `https://${name.toLowerCase().replace(/\s/g, '')}.example.com` }));
  }
});

afterAll(async () => {
  await teardown(app, services);
});

describe('edit profile sections', () => {
  it('needs a signed-in owner', async () => {
    expect((await app.inject({ url: '/v1/me/company/details' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/v1/me/company/details', headers: client })).statusCode).toBe(404);
  });

  it('updates basics, services, industries and locations on the listing', async () => {
    const basics = await app.inject({
      method: 'PUT',
      url: '/v1/me/company/basics',
      headers: owner,
      payload: { teamSize: '10-49', hourlyRate: '<25', minProjectSize: 1000, foundedYear: 2020 },
    });
    expect(basics.statusCode).toBe(200);
    expect(basics.json().company).toMatchObject({ teamSize: '10-49', hourlyRate: '<25', minProjectSize: 1000, foundedYear: 2020 });

    const badSum = await app.inject({
      method: 'PUT',
      url: '/v1/me/company/services',
      headers: owner,
      payload: { services: [{ slug: 'web-development', percent: 50 }] },
    });
    expect(badSum.statusCode).toBe(400);
    const services = await app.inject({
      method: 'PUT',
      url: '/v1/me/company/services',
      headers: owner,
      payload: { services: [{ slug: 'web-development', percent: 30 }, { slug: 'mobile-app-development', percent: 70 }] },
    });
    expect(services.statusCode).toBe(200);
    expect(services.json().company.services.map((s: { slug: string }) => s.slug)).toEqual(['mobile-app-development', 'web-development']);

    const industries = await app.inject({ method: 'PUT', url: '/v1/me/company/industries', headers: owner, payload: { industries: ['Retail', 'Gaming'] } });
    expect(industries.json().company.industries).toEqual(['Retail', 'Gaming']);

    const locations = await app.inject({
      method: 'PUT',
      url: '/v1/me/company/locations',
      headers: owner,
      payload: {
        headquarters: { city: 'Jaipur', region: 'Rajasthan', country: 'India', countryCode: 'IN' },
        otherLocations: [{ city: 'Dubai', country: 'United Arab Emirates', countryCode: 'AE' }],
      },
    });
    expect(locations.statusCode).toBe(200);
    // The directory finds the company under its new country.
    const inUae = await app.inject({ url: '/v1/companies?service=mobile-app-development&country=AE' });
    expect(inUae.json<{ items: Array<{ slug: string }> }>().items.map((c) => c.slug)).toContain(slug);
    const inUk = await app.inject({ url: '/v1/companies?service=mobile-app-development&country=GB' });
    expect(inUk.json<{ items: Array<{ slug: string }> }>().items.map((c) => c.slug)).not.toContain(slug);
  });

  it('saves client focus, awards and packages and shows them publicly', async () => {
    expect((await app.inject({ method: 'PUT', url: '/v1/me/company/client-focus', headers: owner, payload: { small: 50, midmarket: 20, enterprise: 10 } })).statusCode).toBe(400);
    const focus = await app.inject({ method: 'PUT', url: '/v1/me/company/client-focus', headers: owner, payload: { small: 60, midmarket: 30, enterprise: 10 } });
    expect(focus.json().details.clientFocus).toEqual({ small: 60, midmarket: 30, enterprise: 10 });

    const award = await app.inject({ method: 'POST', url: '/v1/me/company/awards', headers: owner, payload: { title: 'Best app studio 2025', url: 'https://awards.example.com/2025', year: 2025 } });
    expect(award.statusCode).toBe(201);
    const awardId = award.json().details.awards[0].id as string;

    const wrongService = await app.inject({ method: 'POST', url: '/v1/me/company/packages', headers: owner, payload: { ...pkg, serviceSlug: 'seo' } });
    expect(wrongService.statusCode).toBe(400);
    const badOrder = await app.inject({
      method: 'POST',
      url: '/v1/me/company/packages',
      headers: owner,
      payload: { ...pkg, tiers: [pkg.tiers[2], pkg.tiers[1], pkg.tiers[0]] },
    });
    expect(badOrder.statusCode).toBe(400);
    const created = await app.inject({ method: 'POST', url: '/v1/me/company/packages', headers: owner, payload: pkg });
    expect(created.statusCode).toBe(201);
    const pack = created.json().details.packages[0];
    expect(pack.tiers.map((t: { name: string }) => t.name)).toEqual(['Starter', 'Growth', 'Scale']);
    expect(pack.serviceName).toBeTruthy();

    const hidden = await app.inject({ method: 'POST', url: '/v1/me/company/packages', headers: owner, payload: { ...pkg, title: 'Hidden one', status: 'hidden' } });
    expect(hidden.json().details.packages).toHaveLength(2);

    const edited = await app.inject({ method: 'PUT', url: `/v1/me/company/packages/${pack.id}`, headers: owner, payload: { ...pkg, title: 'App launch package' } });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json().details.packages[0].title).toBe('App launch package');

    const pub = await app.inject({ url: `/v1/companies/${slug}/details` });
    expect(pub.statusCode).toBe(200);
    const body = pub.json();
    expect(body.packages.map((p: { title: string }) => p.title)).toEqual(['App launch package']);
    expect(body.awards[0]).toMatchObject({ title: 'Best app studio 2025', year: 2025 });
    expect(body.clientFocus.small).toBe(60);
    expect(body.pricing).toEqual({ reviewBudgets: [], mostCommonBudget: null });

    await app.inject({ method: 'DELETE', url: `/v1/me/company/awards/${awardId}`, headers: owner });
    const after = await app.inject({ url: `/v1/companies/${slug}/details` });
    expect(after.json().awards).toEqual([]);
    expect((await app.inject({ url: '/v1/companies/no-such-company/details' })).statusCode).toBe(404);
  });

  it('builds the pricing snapshot from published reviews only', async () => {
    const review = await postReview(app, reviewPayload(slug, { email: 'cto@adventure.example.com' }));
    await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${review.json<{ id: string }>().id}`, headers: admin, payload: { status: 'published' } });
    const pub = await app.inject({ url: `/v1/companies/${slug}/details` });
    expect(pub.json().pricing).toEqual({ reviewBudgets: [{ budget: '50000-199999', count: 1 }], mostCommonBudget: '50000-199999' });
  });
});

describe('project briefs', () => {
  it('writes a draft brief from the answers', () => {
    expect(objectivesFrom('We need a dating app. It must have chat and video calls! Launch in India first.')).toEqual([
      'We need a dating app.',
      'It must have chat and video calls!',
      'Launch in India first.',
    ]);
  });

  it('creates, edits and sends a brief to matching companies, then compares them', async () => {
    const bad = await app.inject({ method: 'POST', url: '/v1/me/briefs', headers: client, payload: { serviceSlug: 'mobile-app-development', goal: 'short', budget: '<10000', timeline: 'asap' } });
    expect(bad.statusCode).toBe(400);
    const created = await app.inject({
      method: 'POST',
      url: '/v1/me/briefs',
      headers: client,
      payload: {
        serviceSlug: 'mobile-app-development',
        goal: 'We want a dating app for India. It needs chat, matching and video calls.',
        locationPreference: 'countries',
        countries: ['IN'],
        website: 'adatum.example.com',
        companyName: 'Adatum',
        about: 'We run local events for young professionals.',
        employees: '1-9',
        budget: '10000-49999',
        timeline: '1-3-months',
      },
    });
    expect(created.statusCode).toBe(201);
    const brief = created.json().brief;
    expect(brief.website).toBe('https://adatum.example.com');
    expect(brief.introduction).toContain('We are Adatum');
    expect(brief.objectives).toHaveLength(2);
    expect(brief.questions.length).toBeGreaterThan(2);

    const otherClient = await asUser(app, 'someone@else.example.com');
    expect((await app.inject({ url: `/v1/me/briefs/${brief.id}`, headers: otherClient })).statusCode).toBe(404);

    const edit = await app.inject({
      method: 'PUT',
      url: `/v1/me/briefs/${brief.id}`,
      headers: client,
      payload: { ...brief, additionalRequirements: 'Must support Hindi.', questions: [...brief.questions, 'Do you sign an NDA?'] },
    });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().brief.additionalRequirements).toBe('Must support Hindi.');

    const before = await app.inject({ url: `/v1/me/briefs/${brief.id}`, headers: client });
    expect(before.json().providers).toEqual([]);
    expect(before.json().suggestions.length).toBeGreaterThan(0);

    const sent = await app.inject({ method: 'POST', url: `/v1/me/briefs/${brief.id}/send`, headers: client, payload: { contactName: 'Priya Shah' } });
    expect(sent.statusCode).toBe(200);
    expect(sent.json().sent).toBe(4);

    const view = await app.inject({ url: `/v1/me/briefs/${brief.id}`, headers: client });
    const providers = view.json().providers as Array<{ company: { slug: string }; estimate: unknown; conversationId: string | null; budgetFit: string }>;
    expect(providers).toHaveLength(4);
    const fabrikam = providers.find((p) => p.company.slug === slug);
    expect(fabrikam?.estimate).toEqual({ from: 4000, to: 12000 });
    expect(fabrikam?.budgetFit).toBe('fits');
    expect(fabrikam?.conversationId).toBeTruthy();
    expect(view.json().brief.status).toBe('sent');

    // Each company got the brief as a lead in its dashboard.
    const leads = await app.inject({ url: '/v1/me/company/leads', headers: owner });
    expect(leads.json().items[0].description).toContain('Must support Hindi.');

    const again = await app.inject({ method: 'POST', url: `/v1/me/briefs/${brief.id}/send`, headers: client, payload: { contactName: 'Priya Shah' } });
    expect(again.statusCode).toBe(400);
    expect((await app.inject({ url: '/v1/me/briefs', headers: client })).json().items).toHaveLength(1);
  });
});

describe('review drafts', () => {
  it('saves, resumes and deletes a draft per company', async () => {
    expect((await app.inject({ url: `/v1/me/review-drafts/${slug}` })).statusCode).toBe(401);
    const empty = await app.inject({ url: `/v1/me/review-drafts/${slug}`, headers: client });
    expect(empty.json().draft).toBeNull();
    const saved = await app.inject({
      method: 'PUT',
      url: `/v1/me/review-drafts/${slug}`,
      headers: client,
      payload: { step: 3, answers: { 'reviewer.jobTitle': 'Founder', 'ratings.overall': 5, 'project.ongoing': true } },
    });
    expect(saved.statusCode).toBe(200);
    const resumed = await app.inject({ url: `/v1/me/review-drafts/${slug}`, headers: client });
    expect(resumed.json().draft).toMatchObject({ step: 3, answers: { 'reviewer.jobTitle': 'Founder', 'ratings.overall': 5 } });
    const bad = await app.inject({ method: 'PUT', url: `/v1/me/review-drafts/${slug}`, headers: client, payload: { step: 1, answers: { $where: 'x' } } });
    expect(bad.statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: `/v1/me/review-drafts/${slug}`, headers: client })).statusCode).toBe(204);
    expect((await app.inject({ url: `/v1/me/review-drafts/${slug}`, headers: client })).json().draft).toBeNull();
  });
});
