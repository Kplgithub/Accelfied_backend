import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { ADMIN_KEY, applicationPayload, asUser, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
let services: Services;
const admin = { 'x-admin-key': ADMIN_KEY };
let owner: { authorization: string };
let stranger: { authorization: string };
let slug = '';
let itemId = '';

type Portfolio = Array<{ id: string; title: string; description: string; url: string; imageUrl: string; serviceSlug: string }>;

beforeAll(async () => {
  ({ app, services } = await setupApp());
  owner = await asUser(app, 'owner@portfolio-edit.example.com', 'provider');
  stranger = await asUser(app, 'other@portfolio-edit.example.com', 'provider');
  const applied = await app.inject({
    method: 'POST',
    url: '/v1/companies/applications',
    headers: owner,
    payload: applicationPayload({ name: 'Litware Studio', website: 'https://litware-studio.example.com' }),
  });
  ({ slug } = applied.json<{ slug: string }>());
  const { id } = applied.json<{ id: string }>();
  await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
  const added = await app.inject({
    method: 'POST',
    url: '/v1/me/company/portfolio',
    headers: owner,
    payload: { title: 'Clinic booking app', description: 'First version', url: 'https://old.example.com', serviceSlug: 'web-development' },
  });
  itemId = added.json<{ company: { portfolio: Portfolio } }>().company.portfolio[0]!.id;
  await app.inject({ method: 'POST', url: '/v1/me/company/portfolio', headers: owner, payload: { title: 'Second project' } });
});

afterAll(async () => {
  await teardown(app, services);
});

describe('editing a portfolio item', () => {
  it('updates every field, keeps the id and order, and shows on the public profile right away', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: `/v1/me/company/portfolio/${itemId}`,
      headers: owner,
      payload: { title: 'Clinic booking platform', description: 'Rebuilt with online payments', url: 'https://new.example.com', imageUrl: '', serviceSlug: '' },
    });
    expect(res.statusCode).toBe(200);
    const portfolio = res.json<{ company: { portfolio: Portfolio } }>().company.portfolio;
    expect(portfolio).toHaveLength(2);
    expect(portfolio[0]).toMatchObject({ id: itemId, title: 'Clinic booking platform', description: 'Rebuilt with online payments', url: 'https://new.example.com', serviceSlug: '' });
    expect(portfolio[1]?.title).toBe('Second project');

    const profile = (await app.inject({ url: `/v1/companies/${slug}` })).json<{ portfolio: Array<{ title: string }> }>();
    expect(profile.portfolio.map((item) => item.title)).toEqual(['Clinic booking platform', 'Second project']);
  });

  it('checks the input like adding does', async () => {
    const short = await app.inject({ method: 'PUT', url: `/v1/me/company/portfolio/${itemId}`, headers: owner, payload: { title: 'x' } });
    expect(short.statusCode).toBe(400);
    const service = await app.inject({ method: 'PUT', url: `/v1/me/company/portfolio/${itemId}`, headers: owner, payload: { title: 'Valid title', serviceSlug: 'no-such-service' } });
    expect(service.statusCode).toBe(400);
  });

  it('only lets the owner edit their own item', async () => {
    expect((await app.inject({ method: 'PUT', url: `/v1/me/company/portfolio/${itemId}`, payload: { title: 'Taken over' } })).statusCode).toBe(401);
    const other = await app.inject({ method: 'PUT', url: `/v1/me/company/portfolio/${itemId}`, headers: stranger, payload: { title: 'Taken over' } });
    expect(other.statusCode).toBe(404);
    const missing = await app.inject({ method: 'PUT', url: '/v1/me/company/portfolio/0123456789abcdef01234567', headers: owner, payload: { title: 'Nothing here' } });
    expect(missing.statusCode).toBe(404);
    const mine = (await app.inject({ url: '/v1/me/company', headers: owner })).json<{ company: { portfolio: Portfolio } }>();
    expect(mine.company.portfolio[0]?.title).toBe('Clinic booking platform');
  });
});
