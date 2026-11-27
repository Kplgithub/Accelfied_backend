import type { FastifyInstance } from 'fastify';
import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { AuditModel } from '../src/modules/team/team.model.js';
import { CompanyModel } from '../src/modules/companies/company.model.js';
import { LeadModel } from '../src/modules/leads/lead.model.js';
import { PROJECT_BUDGETS, TIMELINES } from '../src/modules/shared/constants.js';
import { ADMIN_KEY, setupApp, teardown } from './helpers.js';

const owner = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'Owner@Accelfied.test' };
const teammate = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'ops@accelfied.test' };
let app: FastifyInstance;
let services: Services;

beforeAll(async () => {
  ({ app, services } = await setupApp({ rateLimit: false }));
});

afterAll(async () => {
  await teardown(app, services);
});

function brief(status: 'new' | 'contacted' | 'closed', createdAt: Date, description = 'Need a booking portal for a clinic chain.', companyId?: Types.ObjectId) {
  return {
    serviceSlug: 'custom-software-development',
    serviceName: 'Custom software development',
    budget: PROJECT_BUDGETS[0],
    timeline: TIMELINES[0],
    description,
    companyId,
    contact: { name: 'Riya', email: 'riya@lakeside.test' },
    status,
    createdAt,
  };
}

const counts = async (email: string) => (await app.inject({ url: `/v1/admin/seen?admin=${encodeURIComponent(email)}`, headers: owner })).json<{ leads: number; leadsTotal: number }>();
const unseen = async (email: string) => (await counts(email)).leads;

describe('client briefs badge', () => {
  it('needs the admin key', async () => {
    expect((await app.inject({ url: '/v1/admin/seen?admin=a@b.test' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PUT', url: '/v1/admin/seen/leads' })).statusCode).toBe(401);
  });

  it('counts only new briefs that came in after each admin last opened the page', async () => {
    const hourAgo = new Date(Date.now() - 3600_000);
    await LeadModel.create([brief('new', hourAgo, 'Clinic booking portal.'), brief('new', hourAgo, 'Inventory app for a bakery.'), brief('contacted', hourAgo)], { timestamps: false });

    // Never opened: every New brief counts, as before.
    expect(await unseen('owner@accelfied.test')).toBe(2);

    const mark = await app.inject({ method: 'PUT', url: '/v1/admin/seen/leads', headers: owner });
    expect(mark.statusCode).toBe(204);
    expect(await unseen('owner@accelfied.test')).toBe(0);
    // Another admin has not opened it yet.
    expect(await unseen('ops@accelfied.test')).toBe(2);

    // A brief that arrives afterwards shows up again.
    await LeadModel.create(brief('new', new Date(Date.now() + 1000), 'School fees website.'));
    expect(await unseen('owner@accelfied.test')).toBe(1);

    // Opening the page never changes a brief's own status, and is not written to the activity log.
    expect(await LeadModel.countDocuments({ status: 'new' })).toBe(3);
    expect(await AuditModel.countDocuments({ route: { $regex: 'seen' } })).toBe(0);

    // The overview's real queue count is unchanged.
    const overview = (await app.inject({ url: '/v1/admin/overview', headers: teammate })).json<{ queues: { leads: number } }>();
    expect(overview.queues.leads).toBe(3);
  });

  it('refuses an unknown page or a missing admin email', async () => {
    expect((await app.inject({ method: 'PUT', url: '/v1/admin/seen/users', headers: owner })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/v1/admin/seen/leads', headers: { 'x-admin-key': ADMIN_KEY } })).statusCode).toBe(400);
    expect((await app.inject({ url: '/v1/admin/seen', headers: owner })).statusCode).toBe(400);
  });
});

describe('one brief sent to several companies', () => {
  it('is counted once and shown as one card listing every company', async () => {
    await LeadModel.deleteMany({});
    const at = (min: number) => new Date(Date.now() - min * 60_000);
    const ids = [new Types.ObjectId(), new Types.ObjectId(), new Types.ObjectId()];
    // Raw insert: only the name and slug matter here.
    await CompanyModel.collection.insertMany(
      ['Lakeside Apps', 'Amber Fort Media', 'Hawa Mahal Digital'].map((name, i) => ({ _id: ids[i], name, slug: `group-test-${i}`, status: 'published' })),
    );
    const text = 'We need a CRM for 40 sales staff.';
    await LeadModel.create(
      [
        brief('new', at(30), text, ids[0]),
        brief('new', at(29), text, ids[1]),
        brief('new', at(28), text, ids[2]),
        brief('new', at(10), 'A different brief from the same client.', ids[0]),
        brief('contacted', at(5), text, ids[0]),
      ],
      { timestamps: false },
    );
    expect((await counts('fresh@accelfied.test')).leadsTotal).toBe(2);

    const res = await app.inject({ url: '/v1/admin/lead-groups?status=new&limit=1', headers: owner });
    expect(res.statusCode).toBe(200);
    const page1 = res.json<{ items: Array<{ description: string; sentTo: Array<{ company: { name: string } | null }> }>; total: number; totalPages: number }>();
    expect(page1.total).toBe(2);
    expect(page1.totalPages).toBe(2);
    expect(page1.items[0]?.description).toBe('A different brief from the same client.');
    const page2 = (await app.inject({ url: '/v1/admin/lead-groups?status=new&limit=1&page=2', headers: owner })).json<typeof page1>();
    expect(page2.items[0]?.description).toBe(text);
    expect(page2.items[0]?.sentTo).toHaveLength(3);
    expect(page2.items[0]?.sentTo.map((s) => s.company?.name)).toEqual(['Lakeside Apps', 'Amber Fort Media', 'Hawa Mahal Digital']);
    expect(page2.items[0]).not.toHaveProperty('ipHash');
  });
});

describe('client briefs grouped by client', () => {
  it('shows one row per client with each of their briefs once', async () => {
    const res = await app.inject({ url: '/v1/admin/lead-clients?status=new', headers: owner });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ total: number; items: Array<{ email: string; briefCount: number; briefs: Array<{ description: string; sentTo: unknown[] }> }> }>();
    // Left by the test above: one client, two briefs (one of them sent to three companies).
    expect(body.total).toBe(1);
    expect(body.items[0]?.email).toBe('riya@lakeside.test');
    expect(body.items[0]?.briefCount).toBe(2);
    expect(body.items[0]?.briefs.map((b) => b.description)).toEqual(['A different brief from the same client.', 'We need a CRM for 40 sales staff.']);
    expect(body.items[0]?.briefs[1]?.sentTo).toHaveLength(3);
  });
});
