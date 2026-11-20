import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import type { MailMessage, Mailer } from '../src/lib/mailer.js';
import { CompanyInviteModel } from '../src/modules/company-invites/company-invite.model.js';
import { ADMIN_KEY, asUser, setupApp, teardown } from './helpers.js';

class FakeMailer implements Mailer {
  readonly delivers = true;
  sent: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
}

const DAY = 24 * 60 * 60 * 1000;
const admin = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'ops@accelfied.test' };
const mailer = new FakeMailer();
let app: FastifyInstance;
let services: Services;

beforeAll(async () => {
  ({ app, services } = await setupApp({ rateLimit: false, mailer }));
});

afterAll(async () => {
  await teardown(app, services);
});

async function invite(invites: Array<Record<string, unknown>>, followUps = true) {
  return app.inject({ method: 'POST', url: '/v1/admin/company-invites', headers: admin, payload: { invites, followUps } });
}

async function statusOf(email: string) {
  return CompanyInviteModel.findOne({ email }).lean();
}

describe('company invites from the admin panel', () => {
  it('needs the admin key', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/admin/company-invites', payload: { invites: [] } });
    expect(res.statusCode).toBe(401);
  });

  it('adds single and bulk invites, skipping repeats and people who already have an account', async () => {
    await asUser(app, 'existing@member.example.com', 'provider');
    const res = await invite([
      { email: 'Founder@Lakeside.example.com', companyName: 'Lakeside Apps', contactName: 'Riya Sharma', website: 'lakeside.example.com' },
      { email: 'founder@lakeside.example.com', companyName: 'Lakeside Apps again' },
      { email: 'existing@member.example.com', companyName: 'Member Co' },
      { email: 'hello@amber.example.com', companyName: 'Amber Fort Media' },
    ]);
    expect(res.statusCode).toBe(201);
    const body = res.json<{ created: number; skipped: Array<{ line: number; reason: string }>; emailOn: boolean }>();
    expect(body.created).toBe(2);
    expect(body.emailOn).toBe(true);
    expect(body.skipped).toEqual([
      expect.objectContaining({ line: 2, reason: 'Listed twice in this file' }),
      expect.objectContaining({ line: 3, reason: 'Already has an Accelfied account' }),
    ]);

    const again = await invite([{ email: 'hello@amber.example.com', companyName: 'Amber Fort Media' }]);
    expect(again.json<{ created: number; skipped: Array<{ reason: string }> }>().skipped[0]!.reason).toBe('Already invited');

    const bad = await invite([{ email: 'not-an-email', companyName: 'X Co' }]);
    expect(bad.statusCode).toBe(400);
  });

  it('sends the invite, then follow-ups on day 3 and day 10, then stops', async () => {
    const start = new Date();
    expect(await services.companyInvites.sendDue(start)).toBe(2);
    const first = mailer.sent.find((mail) => mail.to === 'founder@lakeside.example.com')!;
    expect(first.subject).toBe('Invitation: list Lakeside Apps on Accelfied for free');
    // Every email greets the company, even when a contact name was given.
    expect(first.text).toContain('Hi Lakeside Apps,');
    expect(first.text).not.toContain('Riya');
    expect(mailer.sent.find((mail) => mail.to === 'hello@amber.example.com')!.html).toContain('Hi Amber Fort Media,');
    expect(first.html).toMatch(/\/api\/invite\/[\w-]+\?l=join&amp;s=1/);
    expect(first.html).toContain('/unsubscribe?token=');
    expect((await statusOf('founder@lakeside.example.com'))!.status).toBe('sent');

    // Nothing more is due on day 2.
    expect(await services.companyInvites.sendDue(new Date(start.getTime() + 2 * DAY))).toBe(0);
    expect(await services.companyInvites.sendDue(new Date(start.getTime() + 3 * DAY + 1000))).toBe(2);
    expect(mailer.sent.at(-1)!.subject).toMatch(/^Re: /);
    expect(mailer.sent.at(-1)!.text).toMatch(/^Hi (Lakeside Apps|Amber Fort Media),$/m);
    expect(await services.companyInvites.sendDue(new Date(start.getTime() + 10 * DAY + 2000))).toBe(2);
    expect(mailer.sent.at(-1)!.subject).toBe('Last note from Accelfied');
    expect(mailer.sent.at(-1)!.text).toMatch(/^Hi (Lakeside Apps|Amber Fort Media),$/m);
    expect(await services.companyInvites.sendDue(new Date(start.getTime() + 40 * DAY))).toBe(0);
    const done = (await statusOf('founder@lakeside.example.com'))!;
    expect(done.sendCount).toBe(3);
    expect(done.nextSendAt).toBeUndefined();
  });

  it('stops following up once the company signs up, unsubscribes or an admin stops it', async () => {
    await invite([
      { email: 'team@joins.example.com', companyName: 'Joins Later' },
      { email: 'team@unsub.example.com', companyName: 'Says No' },
      { email: 'team@stopped.example.com', companyName: 'Admin Stops' },
    ]);
    const now = new Date();
    expect(await services.companyInvites.sendDue(now)).toBe(3);

    await asUser(app, 'team@joins.example.com', 'provider');
    const unsub = await statusOf('team@unsub.example.com');
    const res = await app.inject({ method: 'POST', url: '/v1/company-invites/unsubscribe', payload: { token: unsub!.unsubscribeToken } });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ companyName: string }>().companyName).toBe('Says No');
    const stopped = await statusOf('team@stopped.example.com');
    expect((await app.inject({ method: 'POST', url: `/v1/admin/company-invites/${stopped!._id}/stop`, headers: admin })).statusCode).toBe(204);

    const before = mailer.sent.length;
    expect(await services.companyInvites.sendDue(new Date(now.getTime() + 4 * DAY))).toBe(0);
    expect(mailer.sent.length).toBe(before);
    expect((await statusOf('team@joins.example.com'))!.status).toBe('joined');
    expect((await statusOf('team@unsub.example.com'))!.status).toBe('unsubscribed');
    expect((await statusOf('team@stopped.example.com'))!.status).toBe('stopped');

    const bogus = await app.inject({ method: 'POST', url: '/v1/company-invites/unsubscribe', payload: { token: 'nope-nope-nope' } });
    expect(bogus.statusCode).toBe(404);
  });

  it('asks a company to claim the listing we made for it, and lists invites with counts', async () => {
    const imported = await app.inject({
      method: 'POST',
      url: '/v1/admin/company-imports',
      headers: admin,
      payload: {
        companies: [
          {
            name: 'Jal Mahal Studio',
            description: 'Jal Mahal Studio builds websites and online stores for retailers and service businesses in Rajasthan and across India.',
            website: 'https://jalmahal.example.com',
            teamSize: '1-9',
            hourlyRate: '<25',
            minProjectSize: 1000,
            headquarters: { city: 'Jaipur', region: 'Rajasthan', country: 'India', countryCode: 'IN' },
            services: [{ slug: 'web-development', percent: 100 }],
            contactEmail: 'studio@jalmahal.example.com',
          },
        ],
      },
    });
    expect(imported.json<{ created: number }>().created).toBe(1);

    await invite([{ email: 'studio@jalmahal.example.com', companyName: 'Jal Mahal Studio', website: 'https://www.jalmahal.example.com/' }], false);
    await services.companyInvites.sendDue(new Date());
    const mail = mailer.sent.at(-1)!;
    expect(mail.subject).toBe('Jal Mahal Studio is on Accelfied. Claim your profile');
    expect(mail.html).toMatch(/\/api\/invite\/[\w-]+\?l=profile&amp;s=1/);
    const token = (await statusOf('studio@jalmahal.example.com'))!.unsubscribeToken;
    const target = await app.inject({ method: 'POST', url: '/v1/company-invites/click', payload: { token, link: 'join', step: 1, record: false } });
    expect(target.json<{ path: string }>().path).toContain('next=%2Fclaim%2Fjal-mahal-studio');
    const row = (await statusOf('studio@jalmahal.example.com'))!;
    expect(row.maxSends).toBe(1);
    expect(row.nextSendAt).toBeUndefined();

    const list = await app.inject({ method: 'GET', url: '/v1/admin/company-invites?status=sent', headers: admin });
    const page = list.json<{ items: Array<{ email: string }>; counts: Record<string, number> }>();
    expect(page.counts).toMatchObject({ joined: 1, unsubscribed: 1, stopped: 1 });
    expect(page.items.every((item) => item.email)).toBe(true);
    expect(page.counts.sent).toBe(page.items.length);
  });

  it('holds invites while email is off', async () => {
    const off = await setupApp({ rateLimit: false });
    try {
      await off.app.inject({ method: 'POST', url: '/v1/admin/company-invites', headers: admin, payload: { invites: [{ email: 'a@off.example.com', companyName: 'Off Co' }] } });
      expect(await off.services.companyInvites.sendDue(new Date())).toBe(0);
      expect((await CompanyInviteModel.findOne({ email: 'a@off.example.com' }).lean())!.status).toBe('queued');
    } finally {
      await off.app.close();
    }
  });
});

describe('invite link clicks', () => {
  async function click(payload: Record<string, unknown>) {
    return app.inject({ method: 'POST', url: '/v1/company-invites/click', payload });
  }

  it('records who clicked, ignores link checkers, and filters the admin list', async () => {
    await invite([{ email: 'team@hawamahal.example.com', companyName: 'Hawa Mahal Labs' }], false);
    const sentAt = new Date();
    await services.companyInvites.sendDue(sentAt);
    const mail = mailer.sent.at(-1)!;
    const token = (await statusOf('team@hawamahal.example.com'))!.unsubscribeToken;
    expect(mail.text).toContain(`/api/invite/${token}?l=join&s=1`);
    expect(mail.text).not.toContain('/join?as=provider');

    // A mail scanner opening the link right after delivery does not count.
    const { openInviteLink } = await import('../src/modules/company-invites/company-invite-clicks.js');
    await openInviteLink(token, 'join', 1, { record: true, now: new Date(sentAt.getTime() + 5_000) });
    expect((await statusOf('team@hawamahal.example.com'))!.clickCount ?? 0).toBe(0);

    // Neither does a lookup the website marks as not a person.
    const lookup = await click({ token, link: 'join', step: 1, record: false });
    expect(lookup.json<{ path: string }>().path).toBe('/join?as=provider&next=%2Fget-listed&utm_source=company_invite&utm_medium=email&utm_campaign=invite_1');
    expect((await statusOf('team@hawamahal.example.com'))!.clickCount ?? 0).toBe(0);

    // A person opening it a minute later counts.
    await CompanyInviteModel.updateOne({ unsubscribeToken: token }, { $set: { lastSentAt: new Date(Date.now() - 60_000) } });
    const res = await click({ token, link: 'join', step: 1 });
    expect(res.statusCode).toBe(200);
    await click({ token, link: 'join', step: 1 });
    const row = (await statusOf('team@hawamahal.example.com'))!;
    expect(row.clickCount).toBe(2);
    expect(row.firstClickedAt).toBeInstanceOf(Date);
    expect(row.lastClickedLink).toBe('join');

    const yes = await app.inject({ method: 'GET', url: '/v1/admin/company-invites?clicked=yes', headers: admin });
    const page = yes.json<{ items: Array<{ email: string; clickCount: number; firstClickedAt: string }>; clicked: number }>();
    expect(page.items.map((item) => item.email)).toEqual(['team@hawamahal.example.com']);
    expect(page.items[0]!.clickCount).toBe(2);
    expect(page.clicked).toBe(1);
    const no = await app.inject({ method: 'GET', url: '/v1/admin/company-invites?clicked=no', headers: admin });
    expect(no.json<{ items: Array<{ email: string }> }>().items.some((item) => item.email === 'team@hawamahal.example.com')).toBe(false);
  });

  it('sends an unknown or broken link to the join page', async () => {
    const res = await click({ token: 'not-a-real-token-1234', link: 'weird', step: 'x' });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ path: string }>().path).toBe('/join?as=provider');
  });
});
