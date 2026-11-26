import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CompanyModel } from '../src/modules/companies/company.model.js';
import { NAME_COLLATION } from '../src/modules/company-search/company-search.service.js';
import { ADMIN_KEY, applicationPayload, postApplication, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
const admin = { 'x-admin-key': ADMIN_KEY };

interface Suggestion {
  slug: string;
  name: string;
  city: string;
  verified: boolean;
  rating: { average: number; count: number };
}

async function company(name: string, host: string, publish: boolean | 'verified' = true) {
  const created = await postApplication(app, applicationPayload({ name, website: `https://${host}.example.com`, contactEmail: `hi@${host}.example.com`, applicant: { name: 'Owner', email: `owner@${host}.example.com` } }));
  expect(created.statusCode).toBe(201);
  const { id, slug } = created.json<{ id: string; slug: string }>();
  if (publish) {
    const res = await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published', ...(publish === 'verified' ? { verified: true } : {}) } });
    expect(res.statusCode).toBe(204);
  }
  return slug;
}

async function suggest(q: string, limit?: number) {
  const res = await app.inject({ url: `/v1/companies/suggest?q=${encodeURIComponent(q)}${limit ? `&limit=${limit}` : ''}` });
  expect(res.statusCode).toBe(200);
  return res.json<{ items: Suggestion[] }>().items;
}

beforeAll(async () => {
  ({ app } = await setupApp());
  await company('Bluepeak Digital', 'bluepeak');
  await company('Bluestone Apps', 'bluestone', 'verified');
  await company('Blue Ocean Labs', 'blueocean');
  await company('Deep Ocean Media', 'deepocean');
  await company('Bluefin Waiting Co', 'bluefin', false);
  await company('Zest Infotech', 'zest');
});

afterAll(async () => {
  await teardown(app);
});

describe('company name suggestions', () => {
  it('matches names that start with the query, ignoring case, verified first', async () => {
    const items = await suggest('BLUE');
    expect(items.map((item) => item.name)).toEqual(['Bluestone Apps', 'Blue Ocean Labs', 'Bluepeak Digital']);
    expect(items[0]).toMatchObject({ verified: true, city: 'Pune', rating: { average: 0, count: 0 } });
  });

  it('never shows listings that are not published', async () => {
    const items = await suggest('bluefin');
    expect(items).toEqual([]);
  });

  it('finds whole words inside the name after the prefix matches', async () => {
    const items = await suggest('ocean');
    expect(items.map((item) => item.name).sort()).toEqual(['Blue Ocean Labs', 'Deep Ocean Media']);
  });

  it('returns related suggestions even when the company name is misspelled', async () => {
    const items = await suggest('zest infotch');
    expect(items).toEqual([expect.objectContaining({ name: 'Zest Infotech' })]);
  });

  it('respects the limit and ignores empty or odd input', async () => {
    expect(await suggest('blue', 2)).toHaveLength(2);
    expect(await suggest('   ')).toEqual([]);
    expect(await suggest('(.*')).toEqual([]);
    expect(await suggest('zest   info')).toEqual([expect.objectContaining({ name: 'Zest Infotech' })]);
  });

  it('rejects a limit above 10', async () => {
    const res = await app.inject({ url: '/v1/companies/suggest?q=blue&limit=50' });
    expect(res.statusCode).toBe(400);
  });

  it('uses the name index instead of scanning every company', async () => {
    const plan = await CompanyModel.find({ status: 'published', name: { $gte: 'blue', $lt: 'blue￿' } })
      .collation(NAME_COLLATION)
      .sort({ name: 1 })
      .limit(40)
      .explain('executionStats');
    const json = JSON.stringify(plan);
    expect(json).toContain('company_name_prefix');
    expect(json).not.toContain('COLLSCAN');
    const stats = (plan as unknown as Array<{ executionStats: { totalKeysExamined: number } }>)[0]?.executionStats ?? (plan as unknown as { executionStats: { totalKeysExamined: number } }).executionStats;
    expect(stats.totalKeysExamined).toBeLessThanOrEqual(4);
  });
});
