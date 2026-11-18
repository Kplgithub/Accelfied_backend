import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { ADMIN_KEY, applicationPayload, asUser, postReview, reviewPayload, setupApp, teardown } from './helpers.js';

const admin = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'boss@accelfied.example.com' };
let app: FastifyInstance;
let services: Services;
let companyId: string;
let slug: string;

beforeAll(async () => {
  ({ app, services } = await setupApp());
  const headers = await asUser(app, 'owner@acme.example.com', 'provider');
  const created = await app.inject({ method: 'POST', url: '/v1/companies/applications', headers, payload: applicationPayload({ name: 'Acme Apps', website: 'https://acme.example.com' }) });
  ({ id: companyId, slug } = created.json());
  await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${companyId}`, headers: admin, payload: { status: 'published' } });
  await postReview(app, reviewPayload(slug));
});

afterAll(async () => {
  await teardown(app, services);
});

describe('Admin console', () => {
  it('rejects calls without the admin key', async () => {
    for (const url of ['/v1/admin/team', '/v1/admin/users', '/v1/admin/analytics', '/v1/admin/export/users', '/v1/admin/blog']) {
      expect((await app.inject({ url })).statusCode).toBe(401);
    }
  });

  it('manages team members and logs who changed what', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/v1/admin/team',
      headers: admin,
      payload: { email: 'Mod@Accelfied.example.com', name: 'Mona Moderator', role: 'moderator', permissions: ['listings', 'reviews', 'reviews'] },
    });
    expect(created.statusCode).toBe(201);
    const { id } = created.json();
    expect((await app.inject({ method: 'POST', url: '/v1/admin/team', headers: admin, payload: { email: 'mod@accelfied.example.com', name: 'Again', role: 'editor', permissions: [] } })).statusCode).toBe(409);

    const lookup = (await app.inject({ url: '/v1/admin/team/lookup?email=mod@accelfied.example.com', headers: admin })).json();
    expect(lookup.member).toMatchObject({ name: 'Mona Moderator', permissions: ['listings', 'reviews'], status: 'active' });

    await app.inject({ method: 'PATCH', url: `/v1/admin/team/${id}`, headers: admin, payload: { status: 'disabled' } });
    expect((await app.inject({ url: '/v1/admin/team/lookup?email=mod@accelfied.example.com', headers: admin })).json().member).toBeNull();

    const log = (await app.inject({ url: '/v1/admin/activity?actor=boss@accelfied.example.com', headers: admin })).json();
    expect(log.items.map((item: { route: string; method: string }) => `${item.method} ${item.route}`)).toEqual(
      expect.arrayContaining(['POST /v1/admin/team', 'PATCH /v1/admin/team/:id', 'PATCH /v1/admin/companies/:id']),
    );
    const patch = log.items.find((item: { route: string }) => item.route === '/v1/admin/team/:id');
    expect(patch).toMatchObject({ targetId: id, detail: { status: 'disabled' } });
  });

  it('finds people and companies, and suspending signs a person out', async () => {
    const users = (await app.inject({ url: '/v1/admin/users?q=owner@acme', headers: admin })).json();
    expect(users.items).toHaveLength(1);
    expect(users.items[0]).not.toHaveProperty('passwordHash');
    expect(users.items[0].signIn).toEqual(['email']);
    const userId = users.items[0]._id;

    const detail = (await app.inject({ url: `/v1/admin/users/${userId}`, headers: admin })).json();
    expect(detail.company).toMatchObject({ slug, status: 'published' });
    expect(detail.activeSessions).toBe(1);

    const owner = await asUser(app, 'owner@acme.example.com', 'provider');
    expect((await app.inject({ url: '/v1/auth/me', headers: owner })).statusCode).toBe(200);
    await app.inject({ method: 'PATCH', url: `/v1/admin/users/${userId}`, headers: admin, payload: { status: 'suspended' } });
    expect((await app.inject({ url: '/v1/auth/me', headers: owner })).statusCode).toBe(401);
    await app.inject({ method: 'PATCH', url: `/v1/admin/users/${userId}`, headers: admin, payload: { status: 'active' } });

    const companies = (await app.inject({ url: '/v1/admin/companies/search?q=acme', headers: admin })).json();
    expect(companies.items.map((c: { slug: string }) => c.slug)).toEqual([slug]);
    const company = (await app.inject({ url: `/v1/admin/companies/${companyId}`, headers: admin })).json();
    expect(company.owner.email).toBe('owner@acme.example.com');
    expect(company.reviews).toHaveLength(1);
    expect(company.activity[0]).toMatchObject({ route: '/v1/admin/companies/:id', detail: { status: 'published' } });
  });

  it('charts activity by IST day and month', async () => {
    const daily = (await app.inject({ url: '/v1/admin/analytics?days=30', headers: admin })).json();
    expect(daily.grain).toBe('day');
    const users = daily.series.find((s: { key: string }) => s.key === 'users');
    expect(users.points).toHaveLength(30);
    expect(users.total).toBeGreaterThanOrEqual(2);
    expect(daily.series.find((s: { key: string }) => s.key === 'reviews').total).toBe(1);
    const yearly = (await app.inject({ url: '/v1/admin/analytics?days=365', headers: admin })).json();
    expect(yearly.grain).toBe('month');
    expect(yearly.series[0].points).toHaveLength(13);
  });

  it('exports reports page by page', async () => {
    const first = (await app.inject({ url: '/v1/admin/export/users?limit=1', headers: admin })).json();
    expect(first.columns[0]).toEqual({ key: 'createdAt', label: 'Joined' });
    expect(first.rows).toHaveLength(1);
    expect(first.rows[0]).not.toHaveProperty('passwordHash');
    expect(first.next).toBeTruthy();
    const second = (await app.inject({ url: `/v1/admin/export/users?limit=1&after=${first.next}`, headers: admin })).json();
    expect(second.rows[0].email).not.toBe(first.rows[0].email);
    const reviews = (await app.inject({ url: '/v1/admin/export/reviews', headers: admin })).json();
    expect(reviews.rows[0]).toMatchObject({ company: 'Acme Apps', overall: 5 });
    const future = (await app.inject({ url: '/v1/admin/export/reviews?from=2099-01-01', headers: admin })).json();
    expect(future.rows).toHaveLength(0);
  });

  it('writes blog posts: articles, company features and interviews', async () => {
    const draft = await app.inject({
      method: 'POST',
      url: '/v1/admin/blog',
      headers: admin,
      payload: { title: 'How Acme Apps shipped a loyalty app', kind: 'company-feature', companySlug: slug, excerpt: 'A look inside.', body: 'Word '.repeat(450), status: 'draft' },
    });
    expect(draft.statusCode).toBe(201);
    const { id, slug: postSlug } = draft.json();
    expect(postSlug).toBe('how-acme-apps-shipped-a-loyalty-app');
    expect((await app.inject({ url: `/v1/blog/${postSlug}` })).statusCode).toBe(404);

    const bad = await app.inject({ method: 'POST', url: '/v1/admin/blog', headers: admin, payload: { title: 'Interview without a person', kind: 'interview', companySlug: slug } });
    expect(bad.statusCode).toBe(400);
    const noCompany = await app.inject({ method: 'POST', url: '/v1/admin/blog', headers: admin, payload: { title: 'Feature without company', kind: 'company-feature' } });
    expect(noCompany.statusCode).toBe(400);

    await app.inject({
      method: 'PATCH',
      url: `/v1/admin/blog/${id}`,
      headers: admin,
      payload: { title: 'How Acme Apps shipped a loyalty app', kind: 'company-feature', companySlug: slug, excerpt: 'A look inside.', body: 'Word '.repeat(450), status: 'published' },
    });
    const post = (await app.inject({ url: `/v1/blog/${postSlug}` })).json();
    expect(post).toMatchObject({ kind: 'company-feature', readMinutes: 2, company: { slug, name: 'Acme Apps' } });
    const forCompany = (await app.inject({ url: `/v1/blog?company=${slug}` })).json();
    expect(forCompany.items.map((item: { slug: string }) => item.slug)).toEqual([postSlug]);
    expect(forCompany.items[0]).not.toHaveProperty('body');

    const second = await app.inject({ method: 'POST', url: '/v1/admin/blog', headers: admin, payload: { title: 'How Acme Apps shipped a loyalty app', kind: 'article', status: 'published' } });
    expect(second.json().slug).toBe('how-acme-apps-shipped-a-loyalty-app-2');
    expect((await app.inject({ url: '/v1/blog?kind=article' })).json().total).toBe(1);

    // Editing an article (no company) must work.
    const edited = await app.inject({
      method: 'PATCH',
      url: `/v1/admin/blog/${second.json().id}`,
      headers: admin,
      payload: { title: 'An edited article title', kind: 'article', body: 'New body', status: 'published' },
    });
    expect(edited.statusCode).toBe(200);
    expect((await app.inject({ url: `/v1/blog/${second.json().slug}` })).json()).toMatchObject({ title: 'An edited article title', body: 'New body' });

    await app.inject({ method: 'DELETE', url: `/v1/admin/blog/${id}`, headers: admin });
    expect((await app.inject({ url: `/v1/blog/${postSlug}` })).statusCode).toBe(404);
  });
});

describe('Site settings, featured companies, services and review reports', () => {
  it('saves site settings and features only live companies', async () => {
    expect((await app.inject({ url: '/v1/site' })).json().announcement.active).toBe(false);
    const saved = await app.inject({
      method: 'PUT',
      url: '/v1/admin/settings/site',
      headers: admin,
      payload: { announcement: { active: true, text: 'Get Verified this month', linkLabel: 'See plan', href: '/get-verified' }, contact: { email: 'hello@accelfied.example.com' } },
    });
    expect(saved.statusCode).toBe(204);
    const site = (await app.inject({ url: '/v1/site' })).json();
    expect(site.announcement).toMatchObject({ active: true, href: '/get-verified' });
    expect(site.seo.home).toEqual({ title: '', description: '' });
    expect((await app.inject({ method: 'PUT', url: '/v1/admin/settings/site', headers: admin, payload: { announcement: { href: 'javascript:alert(1)' } } })).statusCode).toBe(400);

    expect((await app.inject({ method: 'PUT', url: '/v1/admin/featured', headers: admin, payload: { slugs: ['no-such-company'] } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/v1/admin/featured', headers: admin, payload: { slugs: [slug, slug] } })).statusCode).toBe(204);
    expect((await app.inject({ url: '/v1/companies/featured' })).json().items.map((c: { slug: string }) => c.slug)).toEqual([slug]);
    expect((await app.inject({ url: '/v1/admin/settings/billing', headers: admin })).json()).toMatchObject({ enabled: false, mode: 'off', plan: { total: 5_900, currency: 'USD' } });
  });

  it('adds, renames and hides services', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/v1/admin/categories',
      headers: admin,
      payload: { slug: 'drone-mapping', name: 'Drone Mapping', group: 'IT Services', groupSlug: 'it-services', description: 'Aerial surveys.' },
    });
    expect(created.statusCode).toBe(201);
    expect((await app.inject({ url: '/v1/categories/drone-mapping' })).statusCode).toBe(200);
    await app.inject({ method: 'PATCH', url: '/v1/admin/categories/drone-mapping', headers: admin, payload: { active: false } });
    expect((await app.inject({ url: '/v1/categories/drone-mapping' })).statusCode).toBe(404);
    const all = (await app.inject({ url: '/v1/admin/categories', headers: admin })).json();
    expect(all.items.find((c: { slug: string }) => c.slug === 'drone-mapping')).toMatchObject({ active: false });
  });

  it('lets a signed-in person report a review, and upholding takes it down', async () => {
    const pending = (await app.inject({ url: '/v1/admin/reviews?status=pending', headers: admin })).json().items[0];
    await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${pending._id}`, headers: admin, payload: { status: 'published' } });
    const reviewId = (await app.inject({ url: `/v1/companies/${slug}/reviews` })).json().items[0].id;
    // The owner was signed out when suspended earlier, so sign in again.
    const login = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'owner@acme.example.com', password: 'passw0rd-strong' } });
    const owner = { authorization: `Bearer ${login.json().token}` };
    expect((await app.inject({ method: 'POST', url: `/v1/reviews/${reviewId}/report`, payload: { reason: 'not-a-client', details: 'We never worked with this person.' } })).statusCode).toBe(401);
    const sent = await app.inject({ method: 'POST', url: `/v1/reviews/${reviewId}/report`, headers: owner, payload: { reason: 'not-a-client', details: 'We never worked with this person.' } });
    expect(sent.statusCode).toBe(202);
    expect((await app.inject({ method: 'POST', url: `/v1/reviews/${reviewId}/report`, headers: owner, payload: { reason: 'other', details: 'Reporting the same review again.' } })).statusCode).toBe(409);

    const queue = (await app.inject({ url: '/v1/admin/review-reports', headers: admin })).json();
    expect(queue.items[0]).toMatchObject({ byCompanyOwner: true, reason: 'not-a-client', company: { slug }, review: { reviewer: { name: 'Rahul Mehta' } } });
    expect((await app.inject({ url: '/v1/admin/overview', headers: admin })).json().queues.reports).toBe(1);

    await app.inject({ method: 'PATCH', url: `/v1/admin/review-reports/${queue.items[0]._id}`, headers: admin, payload: { status: 'upheld', note: 'Reviewer could not show a contract.' } });
    expect((await app.inject({ url: `/v1/companies/${slug}/reviews` })).json().items).toHaveLength(0);
    expect((await app.inject({ url: `/v1/companies/${slug}` })).json().rating.count).toBe(0);
  });
});
