import type { FastifyInstance } from 'fastify';
import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { SubscriptionModel, VerificationModel } from '../src/modules/billing/billing.model.js';
import { CompanyModel } from '../src/modules/companies/company.model.js';
import { ADMIN_KEY, setupApp, teardown } from './helpers.js';

const key = { 'x-admin-key': ADMIN_KEY };
let app: FastifyInstance;
let services: Services;

beforeAll(async () => {
  ({ app, services } = await setupApp({ rateLimit: false }));
});

afterAll(async () => {
  await teardown(app, services);
});

interface Row {
  company: { name: string; city: string } | null;
  approvedBy: string | null;
  approvedAt: string | null;
  badgeLive: boolean;
  subscriptionStatus: string | null;
}
const list = async (query: string) => (await app.inject({ url: `/v1/admin/verified-approvals?${query}`, headers: key })).json<{ items: Row[]; total: number }>();
const names = (rows: Row[]) => rows.map((row) => row.company?.name).sort();

async function check(name: string, verified: boolean, status: 'pending' | 'approved' = 'pending') {
  const _id = new Types.ObjectId();
  await CompanyModel.collection.insertOne({ _id, name, slug: name.toLowerCase().replace(/\s+/g, '-'), website: 'https://example.test', verified, headquarters: { city: 'Pune', region: 'Maharashtra', country: 'India', countryCode: 'IN' } });
  const row = await VerificationModel.create({ companyId: _id, legalName: `${name} Pvt Ltd`, pan: 'ABCDE1234F', address: 'Pune', submittedAt: new Date(), status, decidedAt: status === 'approved' ? new Date('2026-11-01') : undefined });
  return { companyId: _id, id: String(row._id) };
}

const approve = (id: string, actor: string) =>
  app.inject({ method: 'PATCH', url: `/v1/admin/verifications/${id}`, headers: { ...key, 'x-admin-actor': actor }, payload: { status: 'approved' } });

describe('approved Verified checks with who approved them', () => {
  it('needs the admin key', async () => {
    expect((await app.inject({ url: '/v1/admin/verified-approvals' })).statusCode).toBe(401);
  });

  it('shows who approved each company and filters by me, others and badge', async () => {
    const northwind = await check('Northwind Softlabs', false);
    const bluepeak = await check('Bluepeak Digital', false);
    const kestrel = await check('Kestrel Apps', false);
    await check('Old Approval Co', true, 'approved'); // approved before, with no activity log entry
    await check('Still Waiting', false);
    await SubscriptionModel.collection.insertOne({ companyId: northwind.companyId, product: 'verified', status: 'active', createdAt: new Date() });

    expect((await approve(northwind.id, 'Owner@Accelfied.test')).statusCode).toBe(204);
    expect((await approve(bluepeak.id, 'owner@accelfied.test')).statusCode).toBe(204);
    expect((await approve(kestrel.id, 'ops@accelfied.test')).statusCode).toBe(204);

    const all = await list('');
    expect(all.total).toBe(4);
    expect(names(all.items)).toEqual(['Bluepeak Digital', 'Kestrel Apps', 'Northwind Softlabs', 'Old Approval Co']);

    const mine = await list('approvedBy=me&actor=owner@accelfied.test');
    expect(names(mine.items)).toEqual(['Bluepeak Digital', 'Northwind Softlabs']);
    for (const row of mine.items) {
      expect(row.approvedBy).toBe('owner@accelfied.test');
      expect(row.approvedAt).toBeTruthy();
    }
    expect(mine.items.find((row) => row.company?.name === 'Northwind Softlabs')).toMatchObject({ subscriptionStatus: 'active', badgeLive: true });

    const others = await list('approvedBy=others&actor=owner@accelfied.test');
    expect(names(others.items)).toEqual(['Kestrel Apps', 'Old Approval Co']);
    const old = others.items.find((row) => row.company?.name === 'Old Approval Co');
    expect(old?.approvedBy).toBeNull(); // not invented: the log has no entry
    expect(old?.approvedAt).toBe(new Date('2026-11-01').toISOString());

    // The badge needs a paying plan too; only Northwind pays, and the old one was marked verified directly.
    expect(names((await list('badge=live')).items)).toEqual(['Northwind Softlabs', 'Old Approval Co']);
    expect(names((await list('badge=off&approvedBy=me&actor=owner@accelfied.test')).items)).toEqual(['Bluepeak Digital']);

    // "Me" with no approvals is empty, not everything.
    expect((await list('approvedBy=me&actor=nobody@accelfied.test')).total).toBe(0);
  });

  it('refuses unknown filters', async () => {
    expect((await app.inject({ url: '/v1/admin/verified-approvals?approvedBy=everyone', headers: key })).statusCode).toBe(400);
  });
});

describe('live listings with who put them live', () => {
  async function listing(name: string, status: 'pending' | 'published') {
    const _id = new Types.ObjectId();
    await CompanyModel.collection.insertOne({ _id, name, slug: name.toLowerCase().replace(/\s+/g, '-'), website: 'https://example.test', status, verified: false, createdAt: new Date(), headquarters: { city: 'Indore', region: 'Madhya Pradesh', country: 'India', countryCode: 'IN' } });
    return String(_id);
  }
  const put = (id: string, actor: string) =>
    app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: { ...key, 'x-admin-actor': actor }, payload: { status: 'published' } });
  const live = async (query: string) =>
    (await app.inject({ url: `/v1/admin/approved-listings?${query}`, headers: key })).json<{ items: Array<{ name: string; approvedBy: string | null; approvedAt: string | null }>; total: number }>();
  const listed = (rows: Array<{ name: string }>) => rows.map((row) => row.name).filter((name) => name.startsWith('L ')).sort();

  it('splits approved by me, by others and went live directly', async () => {
    const mine = await listing('L Mine Tech', 'pending');
    const theirs = await listing('L Their Tech', 'pending');
    await listing('L Invite Profile', 'published');
    await listing('L Still Waiting', 'pending');
    expect((await put(mine, 'owner@accelfied.test')).statusCode).toBe(204);
    expect((await put(theirs, 'ops@accelfied.test')).statusCode).toBe(204);

    expect(listed((await live('approvedBy=all')).items)).toEqual(['L Invite Profile', 'L Mine Tech', 'L Their Tech']);
    const me = await live('approvedBy=me&actor=owner@accelfied.test');
    expect(me.items.map((row) => row.name)).toEqual(['L Mine Tech']);
    expect(me.items[0]).toMatchObject({ approvedBy: 'owner@accelfied.test' });
    expect(me.items[0]?.approvedAt).toBeTruthy();
    expect(listed((await live('approvedBy=others&actor=owner@accelfied.test')).items)).toEqual(['L Their Tech']);
    const direct = await live('approvedBy=direct');
    expect(listed(direct.items)).toEqual(['L Invite Profile']);
    expect(direct.items.find((row) => row.name === 'L Invite Profile')).toMatchObject({ approvedBy: null, approvedAt: null });
  });
});
