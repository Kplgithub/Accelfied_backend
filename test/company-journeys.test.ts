import type { FastifyInstance } from 'fastify';
import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { UserModel } from '../src/modules/auth/user.model.js';
import { CompanyImportModel } from '../src/modules/company-import/company-import.model.js';
import { CompanyInviteModel } from '../src/modules/company-invites/company-invite.model.js';
import { PREPARED_BY } from '../src/modules/company-invites/invite-profile.js';
import { CompanyModel } from '../src/modules/companies/company.model.js';
import { companyJourneys } from '../src/modules/company-journeys/company-journey.routes.js';
import { PersonalLinkModel } from '../src/modules/personal-links/personal-link.model.js';
import { ADMIN_KEY, applicationPayload, asUser, setupApp, teardown } from './helpers.js';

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
  name: string;
  source: string;
  accountAt: string | null;
  link?: { sentAt?: string; openedAt?: string | null; opens?: number; ref?: string; prepared?: boolean; importedBy?: string };
  listing?: { approvedBy?: string | null; approvedAt?: string | null; direct?: boolean };
  check?: { status?: string };
  approvers: string[];
}
type Result = { items: Row[]; total: number; counts: Record<string, number> };
const list = async (query = '') => {
  await companyJourneys.sync();
  return (await app.inject({ url: `/v1/admin/company-journeys?${query}`, headers: key })).json<Result>();
};
const names = (rows: Row[]) => rows.map((row) => row.name).sort();

async function apply(name: string, headers: { authorization: string }) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/companies/applications',
    headers,
    payload: applicationPayload({ name, website: `https://${name.toLowerCase().replace(/\s+/g, '')}.example.com` }),
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ id: string }>().id;
}
const approveListing = (id: string, actor: string) =>
  app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: { ...key, 'x-admin-actor': actor }, payload: { status: 'published' } });

describe('admin All companies: source and journey', () => {
  it('needs the admin key, and a signed-in account for the website note', async () => {
    expect((await app.inject({ url: '/v1/admin/company-journeys' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/me/personal-link-signup', payload: { ref: 'abc' } })).statusCode).toBe(401);
  });

  it('shows where each company came from and who approved it', async () => {
    // Personal link: link made, opened, then the account and listing; ops approves the listing.
    await PersonalLinkModel.create({ ref: 'cobalt-studio', companyName: 'Cobalt Studio', createdBy: 'owner@accelfied.test', clickCount: 2, firstClickedAt: new Date() });
    const cobaltUser = await asUser(app, 'founder@cobalt.example', 'provider');
    const note = await app.inject({ method: 'POST', url: '/v1/me/personal-link-signup', headers: cobaltUser, payload: { ref: 'cobalt-studio' } });
    expect(note.json()).toEqual({ recorded: true });
    // Once only, and unknown links are ignored.
    expect((await app.inject({ method: 'POST', url: '/v1/me/personal-link-signup', headers: cobaltUser, payload: { ref: 'cobalt-studio' } })).json()).toEqual({ recorded: false });
    const cobalt = await apply('Cobalt Studio', cobaltUser);
    expect((await approveListing(cobalt, 'ops@accelfied.test')).statusCode).toBe(204);

    // Joined directly: own account, listing approved by me.
    const lakeview = await apply('Lakeview Infotech', await asUser(app, 'hello@lakeview.example', 'provider'));
    expect((await approveListing(lakeview, 'owner@accelfied.test')).statusCode).toBe(204);

    // Joined directly, still waiting for approval.
    await apply('Waiting Works', await asUser(app, 'hi@waiting.example', 'provider'));

    // Email invite with a prepared profile; the company set its password.
    const preparedUser = await UserModel.create({ email: 'info@northwind.example', firstName: 'Northwind', lastName: 'Softlabs', accountType: 'provider', passwordHash: 'x' });
    const northwind = new Types.ObjectId();
    await CompanyModel.collection.insertOne({ _id: northwind, name: 'Northwind Softlabs', slug: 'northwind-softlabs', status: 'published', verified: false, ownerId: preparedUser._id, applicant: { name: 'Northwind', email: 'info@northwind.example', jobTitle: PREPARED_BY }, createdAt: new Date(), updatedAt: new Date() });
    await CompanyInviteModel.create({ email: 'info@northwind.example', companyName: 'Northwind Softlabs', unsubscribeToken: 'tok-1', status: 'joined', sendCount: 1, lastSentAt: new Date(), invitedBy: 'daily invites', clickCount: 3, firstClickedAt: new Date(), userId: preparedUser._id, preparedCompanyId: northwind, activatedAt: new Date(), prepareProfile: true });

    // Email invite, profile still waiting for a password: no account yet.
    const waitingUser = await UserModel.create({ email: 'info@kestrel.example', firstName: 'Kestrel', lastName: 'Apps', accountType: 'provider' });
    const kestrel = new Types.ObjectId();
    await CompanyModel.collection.insertOne({ _id: kestrel, name: 'Kestrel Apps', slug: 'kestrel-apps', status: 'published', verified: false, ownerId: waitingUser._id, applicant: { jobTitle: PREPARED_BY }, createdAt: new Date(), updatedAt: new Date() });
    await CompanyInviteModel.create({ email: 'info@kestrel.example', companyName: 'Kestrel Apps', unsubscribeToken: 'tok-2', status: 'sent', sendCount: 1, userId: waitingUser._id, preparedCompanyId: kestrel, prepareProfile: true });

    // Bulk import, nobody manages it.
    const imported = new Types.ObjectId();
    await CompanyModel.collection.insertOne({ _id: imported, name: 'Imported Labs', slug: 'imported-labs', status: 'published', verified: false, createdAt: new Date(), updatedAt: new Date() });
    await CompanyImportModel.create({ actor: 'owner@accelfied.test', publish: true, total: 1, created: 1, skipped: 0, lines: [{ line: 1, name: 'Imported Labs', result: 'created', companyId: imported }] });

    const all = await list();
    expect(all.total).toBe(6);
    expect(all.counts).toMatchObject({ all: 6, personal: 1, invite: 2, direct: 2, import: 1, team: 0 });
    const by = (name: string) => all.items.find((row) => row.name === name)!;
    expect(by('Cobalt Studio')).toMatchObject({ source: 'personal', link: { ref: 'cobalt-studio', opens: 2 }, listing: { approvedBy: 'ops@accelfied.test' } });
    expect(by('Cobalt Studio').accountAt).toBeTruthy();
    expect(by('Lakeview Infotech')).toMatchObject({ source: 'direct', approvers: ['owner@accelfied.test'] });
    expect(by('Waiting Works')).toMatchObject({ source: 'direct', approvers: [], listing: { direct: false } });
    expect(by('Northwind Softlabs')).toMatchObject({ source: 'invite', link: { prepared: true, opens: 3 }, listing: { direct: true } });
    expect(by('Northwind Softlabs').accountAt).toBeTruthy();
    expect(by('Kestrel Apps')).toMatchObject({ source: 'invite', accountAt: null });
    expect(by('Imported Labs')).toMatchObject({ source: 'import', accountAt: null, link: { importedBy: 'owner@accelfied.test' } });

    expect(names((await list('source=invite')).items)).toEqual(['Kestrel Apps', 'Northwind Softlabs']);
    expect(names((await list('source=invite&account=created')).items)).toEqual(['Northwind Softlabs']);
    expect(names((await list('approvedBy=me&actor=owner@accelfied.test')).items)).toEqual(['Lakeview Infotech']);
    expect(names((await list('approvedBy=others&actor=owner@accelfied.test')).items)).toEqual(['Cobalt Studio']);
    expect((await list('approvedBy=none')).total).toBe(4);
    expect(names((await list('q=lake')).items)).toEqual(['Lakeview Infotech']);
    expect((await list('account=none')).total).toBe(2);
  });

  it('picks up later changes on the next run', async () => {
    const waiting = await CompanyModel.findOne({ name: 'Waiting Works' }, { _id: 1 }).lean();
    expect((await approveListing(String(waiting!._id), 'owner@accelfied.test')).statusCode).toBe(204);
    // The page waits 2 minutes between runs; tests call the run directly.
    const mine = await list('approvedBy=me&actor=owner@accelfied.test');
    expect(names(mine.items)).toEqual(['Lakeview Infotech', 'Waiting Works']);
  });
});
