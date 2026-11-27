import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { AuditModel } from '../src/modules/team/team.model.js';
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

function brief(status: 'new' | 'contacted' | 'closed', createdAt: Date) {
  return {
    serviceSlug: 'custom-software-development',
    serviceName: 'Custom software development',
    budget: PROJECT_BUDGETS[0],
    timeline: TIMELINES[0],
    description: 'Need a booking portal for a clinic chain.',
    contact: { name: 'Riya', email: 'riya@lakeside.test' },
    status,
    createdAt,
  };
}

const unseen = async (email: string) => (await app.inject({ url: `/v1/admin/seen?admin=${encodeURIComponent(email)}`, headers: owner })).json<{ leads: number }>().leads;

describe('client briefs badge', () => {
  it('needs the admin key', async () => {
    expect((await app.inject({ url: '/v1/admin/seen?admin=a@b.test' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PUT', url: '/v1/admin/seen/leads' })).statusCode).toBe(401);
  });

  it('counts only new briefs that came in after each admin last opened the page', async () => {
    const hourAgo = new Date(Date.now() - 3600_000);
    await LeadModel.create([brief('new', hourAgo), brief('new', hourAgo), brief('contacted', hourAgo)], { timestamps: false });

    // Never opened: every New brief counts, as before.
    expect(await unseen('owner@accelfied.test')).toBe(2);

    const mark = await app.inject({ method: 'PUT', url: '/v1/admin/seen/leads', headers: owner });
    expect(mark.statusCode).toBe(204);
    expect(await unseen('owner@accelfied.test')).toBe(0);
    // Another admin has not opened it yet.
    expect(await unseen('ops@accelfied.test')).toBe(2);

    // A brief that arrives afterwards shows up again.
    await LeadModel.create(brief('new', new Date(Date.now() + 1000)));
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
