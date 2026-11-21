import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { PersonalLinkModel } from '../src/modules/personal-links/personal-link.model.js';
import { ADMIN_KEY, setupApp, teardown } from './helpers.js';

const admin = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'ops@accelfied.test' };
let app: FastifyInstance;
let services: Services;

beforeAll(async () => {
  ({ app, services } = await setupApp({ rateLimit: false }));
});

afterAll(async () => {
  await teardown(app, services);
});

interface Link {
  id: string;
  ref: string;
  companyName: string;
  note: string;
  phone: string;
  createdBy: string;
  clickCount: number;
  firstClickedAt: string | null;
  lastClickedAt: string | null;
}

async function create(companyName: string, note = '', phone?: string) {
  const res = await app.inject({ method: 'POST', url: '/v1/admin/personal-links', headers: admin, payload: { companyName, note, ...(phone ? { phone } : {}) } });
  expect(res.statusCode).toBe(201);
  return res.json<Link>();
}

async function click(ref: string) {
  return app.inject({ method: 'POST', url: '/v1/personal-links/click', payload: { ref } });
}

describe('personal links', () => {
  it('needs the admin key to make or list links', async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/admin/personal-links', payload: { companyName: 'Lakeside Apps' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/admin/personal-links' })).statusCode).toBe(401);
  });

  it('makes a readable, unique ref from the company name', async () => {
    const a = await create('Lakeside Apps', 'Riya, +91 98290 00000');
    const b = await create('Amber Fort Media');
    expect(a.ref).toBe('lakeside-apps');
    expect(b.ref).toBe('amber-fort-media');
    expect(a).toMatchObject({ companyName: 'Lakeside Apps', note: 'Riya, +91 98290 00000', createdBy: 'ops@accelfied.test', clickCount: 0, firstClickedAt: null });
    const bad = await app.inject({ method: 'POST', url: '/v1/admin/personal-links', headers: admin, payload: { companyName: 'x' } });
    expect(bad.statusCode).toBe(400);
  });

  it('keeps a WhatsApp number in international form and refuses a broken one', async () => {
    const withPhone = await create('Hawa Mahal Digital', '', '098290 12345');
    expect(withPhone.phone).toBe('919829012345');
    expect((await create('Jal Mahal Tech', '', '+971 50 123 4567')).phone).toBe('971501234567');
    const bad = await app.inject({ method: 'POST', url: '/v1/admin/personal-links', headers: admin, payload: { companyName: 'Nahargarh Labs', phone: '12345' } });
    expect(bad.statusCode).toBe(400);
    await PersonalLinkModel.deleteMany({ ref: { $in: ['hawa-mahal-digital', 'jal-mahal-tech'] } });
  });

  it('gives a second link for the same name its own number', async () => {
    const again = await create('Lakeside  Apps!');
    expect(again.ref).toBe('lakeside-apps-2');
    await PersonalLinkModel.deleteOne({ ref: 'lakeside-apps-2' });
  });

  it('counts opens of /join?ref=..., and ignores unknown or odd refs', async () => {
    const link = await create('Pink City Codeworks');
    expect((await click(link.ref)).statusCode).toBe(204);
    expect((await click('PINK-CITY-CODEWORKS')).statusCode).toBe(204);
    const saved = await PersonalLinkModel.findOne({ ref: link.ref }).lean();
    expect(saved?.clickCount).toBe(2);
    expect(saved?.firstClickedAt).toBeInstanceOf(Date);
    expect(saved!.lastClickedAt!.getTime()).toBeGreaterThanOrEqual(saved!.firstClickedAt!.getTime());

    expect((await click('no-such-company')).statusCode).toBe(204);
    expect((await click('.*')).statusCode).toBe(204);
    expect(await PersonalLinkModel.countDocuments({ clickCount: { $gt: 0 } })).toBe(1);
  });

  it('lists links with click counts, filters and search, and deletes', async () => {
    const all = (await app.inject({ method: 'GET', url: '/v1/admin/personal-links', headers: admin })).json<{ items: Link[]; all: number; clicked: number; total: number }>();
    expect(all.all).toBe(3);
    expect(all.clicked).toBe(1);
    expect(all.items[0]!.companyName).toBe('Pink City Codeworks');
    expect(all.items[0]!.clickCount).toBe(2);

    const clicked = (await app.inject({ method: 'GET', url: '/v1/admin/personal-links?clicked=yes', headers: admin })).json<{ items: Link[] }>();
    expect(clicked.items.map((row) => row.companyName)).toEqual(['Pink City Codeworks']);
    const notYet = (await app.inject({ method: 'GET', url: '/v1/admin/personal-links?clicked=no', headers: admin })).json<{ total: number }>();
    expect(notYet.total).toBe(2);
    const search = (await app.inject({ method: 'GET', url: '/v1/admin/personal-links?q=riya', headers: admin })).json<{ items: Link[] }>();
    expect(search.items.map((row) => row.companyName)).toEqual(['Lakeside Apps']);

    const target = all.items.find((row) => row.companyName === 'Amber Fort Media')!;
    expect((await app.inject({ method: 'DELETE', url: `/v1/admin/personal-links/${target.id}`, headers: admin })).statusCode).toBe(204);
    expect((await app.inject({ method: 'DELETE', url: `/v1/admin/personal-links/${target.id}`, headers: admin })).statusCode).toBe(404);
  });
});
