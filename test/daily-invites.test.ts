import { execFile } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contactLinks, decodeCfEmail, extractEmails, findEmail, parseCsv, pickEmail, toCsv } from '../scripts/invite-emails.mjs';
import type { Services } from '../src/app.js';
import type { MailMessage, Mailer } from '../src/lib/mailer.js';
import { CompanyModel } from '../src/modules/companies/company.model.js';
import { CompanyInviteModel } from '../src/modules/company-invites/company-invite.model.js';
import { UserModel } from '../src/modules/auth/user.model.js';
import { ADMIN_KEY, applicationPayload, postApplication, setupApp, teardown } from './helpers.js';

const run = promisify(execFile);

describe('finding a company email on its website', () => {
  it('reads plain, mailto, obfuscated and Cloudflare protected addresses and drops junk', () => {
    // "info@kotastack.example" encoded the way Cloudflare does it, with key 0x2a.
    const key = 0x2a;
    const hex = key.toString(16) + [...'info@kotastack.example'].map((ch) => (ch.charCodeAt(0) ^ key).toString(16).padStart(2, '0')).join('');
    expect(decodeCfEmail(hex)).toBe('info@kotastack.example');
    const html = `<a href="mailto:Sales@BlueOrbit.example">Mail</a> hr [at] blueorbit [dot] example
      <img src="logo@2x.png"> <span data-cfemail="${hex}"></span> no-reply@blueorbit.example
      sentry: 0123456789abcdef0123@sentry.io`;
    expect(extractEmails(html).sort()).toEqual(['hr@blueorbit.example', 'info@kotastack.example', 'sales@blueorbit.example']);
  });

  it("prefers the company's own sales inbox over job inboxes, free mail and other people's addresses", () => {
    expect(pickEmail(['hr@blueorbit.example', 'sales@blueorbit.example', 'blueorbit@gmail.com'], 'blueorbit.example')).toBe('sales@blueorbit.example');
    expect(pickEmail(['careers@blueorbit.example', 'blueorbit@gmail.com'], 'blueorbit.example')).toBe('blueorbit@gmail.com');
    expect(pickEmail(['hello@themeauthor.example'], 'blueorbit.example')).toBe('');
    expect(pickEmail(['info@mail.blueorbit.example'], 'www.blueorbit.example'.replace('www.', ''))).toBe('info@mail.blueorbit.example');
  });

  it('follows contact links on the same site when the home page has no email', async () => {
    expect(contactLinks('<a href="/contact-us">Contact</a><a href="https://other.example/contact">x</a><a href="/blog">b</a>', 'https://blueorbit.example/')).toEqual([
      'https://blueorbit.example/contact-us',
    ]);
    const pages: Record<string, string> = {
      'https://blueorbit.example': '<a href="/contact-us">Contact</a>',
      'https://blueorbit.example/contact-us': '<p>Write to info@blueorbit.example</p>',
    };
    const visited: string[] = [];
    const load = async (url: string) => {
      visited.push(url);
      return url in pages ? { url, html: pages[url]! } : null;
    };
    expect(await findEmail('blueorbit.example', load)).toEqual({ email: 'info@blueorbit.example' });
    expect(visited).toEqual(['https://blueorbit.example', 'https://blueorbit.example/contact-us']);
    expect(await findEmail('https://down.example', async () => null)).toEqual({ email: '', reason: 'site not reachable' });
  });

  it('reads and writes CSV with quotes and commas', () => {
    const rows = parseCsv('company,website\r\n"Orbit, Labs",orbit.example\n\nPixel Fort,pixelfort.example\n');
    expect(rows).toEqual([
      { company: 'Orbit, Labs', website: 'orbit.example' },
      { company: 'Pixel Fort', website: 'pixelfort.example' },
    ]);
    expect(toCsv(rows, ['company', 'website'])).toBe('company,website\n"Orbit, Labs",orbit.example\nPixel Fort,pixelfort.example\n');
  });
});

class FakeMailer implements Mailer {
  readonly delivers = true;
  sent: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
}

describe('adding the daily invites on the server (send-invites.mjs against the real API)', () => {
  let app: FastifyInstance;
  let services: Services;
  let api = '';
  let dir = '';

  beforeAll(async () => {
    ({ app, services } = await setupApp({ rateLimit: false, mailer: new FakeMailer() }));
    await app.listen({ port: 0, host: '127.0.0.1' });
    api = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/v1`;
    dir = await mkdtemp(join(tmpdir(), 'invites-'));
  });

  afterAll(async () => {
    await teardown(app, services);
  });

  async function send(csv: string, env: Record<string, string> = {}) {
    const file = join(dir, `ready-${Date.now()}.csv`);
    await writeFile(file, csv);
    const { stdout } = await run('node', ['scripts/send-invites.mjs', file], {
      env: { ...process.env, ADMIN_API_KEY: ADMIN_KEY, INVITE_API_URL: api, MAILJET_API_KEY: '', MAILJET_API_SECRET: '', ...env },
    });
    return stdout;
  }

  it('skips managed listings and companies invited before, keeps within the budget and never prints emails', async () => {
    // A company that already manages its listing.
    const listing = await postApplication(app, applicationPayload({ name: 'Managed Works', website: 'https://www.managed.example' }));
    expect(listing.statusCode).toBe(201);
    await CompanyModel.updateOne({ website: /managed\.example/ }, { $set: { status: 'published' } });
    // Invited last week under another inbox; its follow-up is due tomorrow.
    await app.inject({
      method: 'POST',
      url: '/v1/admin/company-invites',
      headers: { 'x-admin-key': ADMIN_KEY },
      payload: { invites: [{ email: 'hr@oldinvite.example', companyName: 'Old Invite', website: 'oldinvite.example' }] },
    });
    await CompanyInviteModel.updateOne({ email: 'hr@oldinvite.example' }, { $set: { status: 'sent', sendCount: 1, nextSendAt: new Date(Date.now() + 60 * 60 * 1000) } });

    const csv = [
      'email,company,website',
      'info@managed.example,Managed Works,https://managed.example',
      'sales@oldinvite.example,Old Invite,https://oldinvite.example',
      'hello@first.example,First Studio,https://first.example',
      'hello@second.example,Second Labs,https://second.example',
      'hello@third.example,Third Apps,https://third.example',
    ].join('\n');
    // Budget 3 with one follow-up due leaves room for two new invites.
    const out = await send(csv, { INVITE_DAILY_BUDGET: '3' });
    expect(out).toContain('SKIP managed.example (already manages a listing)');
    expect(out).toContain('SKIP oldinvite.example (invited before)');
    expect(out).toContain('READY 5 NEW 3 FOLLOW_UPS_NEXT_24H 1 BUDGET 3 ALLOWED 2');
    expect(out).toContain('HELD_BACK 1');
    expect(out).toContain('INVITED first.example');
    expect(out).toContain('INVITED second.example');
    expect(out).toContain('CREATED 2');
    expect(out).not.toContain('@');

    const created = await CompanyInviteModel.find({ invitedBy: 'daily-invites' }).sort({ email: 1 }).lean();
    expect(created.map((row) => [row.email, row.maxSends])).toEqual([
      ['hello@first.example', 3],
      ['hello@second.example', 3],
    ]);

    // The next day: first and second are not invited twice, and third.example has since made an account.
    await UserModel.create({ email: 'hello@third.example', firstName: 'A', lastName: 'B', passwordHash: 'x', accountType: 'provider' });
    const next = await send(csv, { INVITE_FOLLOW_UPS: 'false' });
    expect(next).toContain('SKIP first.example (invited before)');
    // Queued first emails count towards the next 24 hours too.
    expect(next).toContain('READY 5 NEW 1 FOLLOW_UPS_NEXT_24H 3 BUDGET 250 ALLOWED 247');
    expect(next).toContain('CREATED 0 SKIPPED_BY_API {"Already has an Accelfied account":1}');
  });

  it('keeps the follow-up days within the budget too, and counts Mailjet in the default budget', async () => {
    const day = 24 * 60 * 60 * 1000;
    // Two invites sent yesterday: their first follow-up is due in 3 days, the last one 7 days after that.
    await app.inject({
      method: 'POST',
      url: '/v1/admin/company-invites',
      headers: { 'x-admin-key': ADMIN_KEY },
      payload: { invites: [
        { email: 'hi@later-one.example', companyName: 'Later One', website: 'later-one.example' },
        { email: 'hi@later-two.example', companyName: 'Later Two', website: 'later-two.example' },
      ] },
    });
    await CompanyInviteModel.updateMany(
      { email: /@later-(one|two)\.example$/ },
      { $set: { status: 'sent', sendCount: 1, maxSends: 3, nextSendAt: new Date(Date.now() + 3 * day + 60 * 60 * 1000) } },
    );
    const csv = [
      'email,company,website',
      'hello@alpha.example,Alpha Soft,https://alpha.example',
      'hello@beta.example,Beta Web,https://beta.example',
      'hello@gamma.example,Gamma Apps,https://gamma.example',
    ].join('\n');
    // From the first test: oldinvite is due today and on day 7; first and second today, day 3 and day 10.
    // So today holds 3 emails and days 3 and 10 hold 4 each. Budget 6 leaves room for 3 today
    // but only 2 on the follow-up days, so 2 new invites go out.
    const out = await send(csv, { INVITE_DAILY_BUDGET: '6' });
    expect(out).toContain('PLANNED_EMAILS day0=3 day3=4 day10=4');
    expect(out).toContain('READY 3 NEW 3 FOLLOW_UPS_NEXT_24H 3 BUDGET 6 ALLOWED 2');
    expect(out).toContain('HELD_BACK 1');
    expect(out).toContain('CREATED 2');

    // With the Mailjet keys in the server .env the default budget covers both providers.
    const both = await send('email,company,website\n', { MAILJET_API_KEY: 'key', MAILJET_API_SECRET: 'secret' });
    expect(both).toContain('MAILJET_BACKUP true');
    expect(both).toMatch(/BUDGET 420 ALLOWED \d+/);
    const one = await send('email,company,website\n');
    expect(one).toContain('MAILJET_BACKUP false');
    expect(one).toContain('BUDGET 250');
  });
});
