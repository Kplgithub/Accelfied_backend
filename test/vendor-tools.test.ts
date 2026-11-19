import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { CompanyPageDayModel, CompanyStatDayModel } from '../src/modules/company-stats/company-stats.model.js';
import { istDay } from '../src/modules/blog-stats/blog-stats.service.js';
import { ADMIN_KEY, applicationPayload, asUser, postReview, reviewPayload, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
let services: Services;
const admin = { 'x-admin-key': ADMIN_KEY };
let owner: { authorization: string };
let client: { authorization: string };
let slug = '';
let companyId = '';
const reviewIds: string[] = [];

beforeAll(async () => {
  ({ app, services } = await setupApp());
  owner = await asUser(app, 'owner@fabrikam.example.com', 'provider');
  client = await asUser(app, 'buyer@adatum.example.com');
  const res = await app.inject({
    method: 'POST',
    url: '/v1/companies/applications',
    headers: owner,
    payload: applicationPayload({
      name: 'Fabrikam Apps',
      website: 'https://fabrikam.example.com',
      services: [
        { slug: 'mobile-app-development', percent: 92 },
        { slug: 'web-development', percent: 8 },
      ],
    }),
  });
  ({ id: companyId, slug } = res.json<{ id: string; slug: string }>());
  await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${companyId}`, headers: admin, payload: { status: 'published' } });
  // Three good mobile reviews, one low one, and one web review left pending.
  const payloads = [
    reviewPayload(slug, { email: 'a@contoso.example.com' }),
    reviewPayload(slug, { email: 'b@litware.example.com', overall: 4 }),
    reviewPayload(slug, { email: 'c@proseware.example.com' }),
    reviewPayload(slug, { email: 'd@wingtip.example.com', overall: 3 }),
  ];
  for (const payload of payloads) {
    const posted = await postReview(app, payload);
    const id = posted.json<{ id: string }>().id;
    reviewIds.push(id);
    await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${id}`, headers: admin, payload: { status: 'published', verified: true } });
  }
  const web = reviewPayload(slug, { email: 'e@adventure.example.com' });
  web.project.serviceSlug = 'web-development';
  web.project.title = 'Booking website';
  reviewIds.push((await postReview(app, web)).json<{ id: string }>().id);
});

afterAll(async () => {
  await teardown(app, services);
});

describe('vendor tools', () => {
  it('needs a signed-in owner', async () => {
    expect((await app.inject({ url: '/v1/me/company/workspace' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/v1/me/company/workspace', headers: client })).statusCode).toBe(404);
  });

  it('skips and restores recommended tasks', async () => {
    const skip = await app.inject({ method: 'PUT', url: '/v1/me/company/tasks/add-packages/skip', headers: owner });
    expect(skip.json().skippedTasks).toEqual(['add-packages']);
    await app.inject({ method: 'PUT', url: '/v1/me/company/tasks/add-packages/skip', headers: owner });
    expect((await app.inject({ url: '/v1/me/company/workspace', headers: owner })).json().skippedTasks).toEqual(['add-packages']);
    const undo = await app.inject({ method: 'DELETE', url: '/v1/me/company/tasks/add-packages/skip', headers: owner });
    expect(undo.json().skippedTasks).toEqual([]);
    expect((await app.inject({ method: 'PUT', url: '/v1/me/company/tasks/BAD KEY/skip', headers: owner })).statusCode).toBe(400);
  });

  it('works out certifications from real reviews and service share', async () => {
    const res = await app.inject({ url: '/v1/me/company/certifications', headers: owner });
    expect(res.statusCode).toBe(200);
    const items = res.json().items as Array<{ slug: string; earned: boolean; qualifyingReviews: number; shareMet: boolean }>;
    const mobile = items.find((item) => item.slug === 'mobile-app-development')!;
    const web = items.find((item) => item.slug === 'web-development')!;
    expect(mobile).toMatchObject({ qualifyingReviews: 3, shareMet: true, earned: true });
    expect(web).toMatchObject({ qualifyingReviews: 0, shareMet: false, earned: false });
  });

  it('lists projects with counts, filters and search', async () => {
    const all = (await app.inject({ url: '/v1/me/company/projects', headers: owner })).json();
    expect(all.counts).toMatchObject({ published: 4, pending: 1, portfolio: 0 });
    expect(all.total).toBe(5);
    const pending = (await app.inject({ url: '/v1/me/company/projects?status=pending', headers: owner })).json();
    expect(pending.items.map((item: { project: { title: string } }) => item.project.title)).toEqual(['Booking website']);
    const search = (await app.inject({ url: '/v1/me/company/projects?q=booking', headers: owner })).json();
    expect(search.total).toBe(1);
    const web = (await app.inject({ url: '/v1/me/company/projects?service=web-development', headers: owner })).json();
    expect(web.total).toBe(1);
    const rated = (await app.inject({ url: '/v1/me/company/projects?sort=rating&status=published', headers: owner })).json();
    expect(rated.items.at(-1).rating).toBe(3);
    // Someone else's project is not visible.
    const otherOwner = await asUser(app, 'other@tailspin.example.com', 'provider');
    expect((await app.inject({ url: `/v1/me/company/projects/${reviewIds[0]}`, headers: otherOwner })).statusCode).toBe(404);
  });

  it('features one published review and shows it on the public profile', async () => {
    const pendingId = reviewIds[4]!;
    expect((await app.inject({ method: 'PUT', url: '/v1/me/company/featured-review', headers: owner, payload: { reviewId: pendingId } })).statusCode).toBe(400);
    const set = await app.inject({ method: 'PUT', url: '/v1/me/company/featured-review', headers: owner, payload: { reviewId: reviewIds[1] } });
    expect(set.json().featuredReviewId).toBe(reviewIds[1]);
    const detail = (await app.inject({ url: `/v1/me/company/projects/${reviewIds[1]}`, headers: owner })).json();
    expect(detail.featured).toBe(true);
    expect(detail.review.content.results).toContain('repeat customers');
    const extras = (await app.inject({ url: `/v1/companies/${slug}/extras` })).json();
    expect(extras.featuredReview.id).toBe(reviewIds[1]);
    expect(extras.featuredReview.reviewer).not.toHaveProperty('email');
    expect(extras.certifications).toEqual([{ slug: 'mobile-app-development', name: expect.any(String) }]);
    await app.inject({ method: 'PUT', url: '/v1/me/company/featured-review', headers: owner, payload: { reviewId: null } });
    expect((await app.inject({ url: `/v1/companies/${slug}/extras` })).json().featuredReview).toBeNull();
  });

  it('saves the team story', async () => {
    const res = await app.inject({ method: 'PUT', url: '/v1/me/company/story', headers: owner, payload: { story: 'We started in Jaipur.\n\n\n\nNow 40 people.  ' } });
    expect(res.json().story).toBe('We started in Jaipur.\n\nNow 40 people.');
    expect((await app.inject({ url: `/v1/companies/${slug}/extras` })).json().story).toBe('We started in Jaipur.\n\nNow 40 people.');
    expect((await app.inject({ method: 'PUT', url: '/v1/me/company/story', headers: owner, payload: { story: 'x'.repeat(2001) } })).statusCode).toBe(400);
  });

  it('turns a project into a portfolio item once', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/me/company/projects/${reviewIds[0]}/portfolio`,
      headers: owner,
      payload: { description: 'Loyalty wallet for 120 stores.', url: 'https://contoso.example.com' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().portfolioItem).toMatchObject({ title: 'Customer loyalty app', serviceSlug: 'mobile-app-development' });
    const again = await app.inject({ method: 'POST', url: `/v1/me/company/projects/${reviewIds[0]}/portfolio`, headers: owner, payload: {} });
    expect(again.statusCode).toBe(409);
    const list = (await app.inject({ url: '/v1/me/company/projects', headers: owner })).json();
    expect(list.counts.portfolio).toBe(1);
    expect(list.items.find((item: { id: string }) => item.id === reviewIds[0]).portfolioItemId).toBeTruthy();
  });

  it('reports performance with the period before and a page filter', async () => {
    const today = istDay();
    const longAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 40 * 86_400_000).toISOString().slice(0, 10);
    await CompanyStatDayModel.insertMany([
      { companyId, day: today, impressions: 30, views: 6, websiteClicks: 2 },
      { companyId, day: longAgo, impressions: 10, views: 3, websiteClicks: 1 },
    ]);
    await CompanyPageDayModel.insertMany([
      { companyId, day: today, page: '/agencies/mobile-app-development', impressions: 20, positionSum: 60, views: 4 },
      { companyId, day: today, page: '/', impressions: 10, positionSum: 10, views: 2 },
    ]);
    const res = (await app.inject({ url: '/v1/me/company/performance?days=30', headers: owner })).json();
    expect(res.totals).toMatchObject({ impressions: 30, views: 6, websiteClicks: 2 });
    expect(res.previous).toMatchObject({ impressions: 10, views: 3, websiteClicks: 1 });
    expect(res.series).toHaveLength(30);
    expect(res.pages[0]).toMatchObject({ page: '/agencies/mobile-app-development', avgPosition: 3 });
    expect(res.pageOptions).toContain('/');
    const one = (await app.inject({ url: '/v1/me/company/performance?days=7&page=/agencies/mobile-app-development', headers: owner })).json();
    expect(one.totals).toMatchObject({ impressions: 20, views: 4, websiteClicks: null, leads: null });
    expect((await app.inject({ url: '/v1/me/company/performance?days=12', headers: owner })).statusCode).toBe(400);
  });

  it('saves the person’s own profile', async () => {
    expect((await app.inject({ url: '/v1/me/profile', headers: client })).json().profile).toMatchObject({ jobTitle: '', bio: '' });
    const bad = await app.inject({ method: 'PUT', url: '/v1/me/profile', headers: client, payload: { linkedinUrl: 'https://example.com/me' } });
    expect(bad.statusCode).toBe(400);
    const saved = await app.inject({
      method: 'PUT',
      url: '/v1/me/profile',
      headers: client,
      payload: { jobTitle: 'Founder', linkedinUrl: 'https://www.linkedin.com/in/someone', industry: 'Education', bio: 'Builds schools.' },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().profile).toMatchObject({ jobTitle: 'Founder', industry: 'Education', xUrl: '' });
  });
});
