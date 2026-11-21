import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import type { MailMessage, Mailer } from '../src/lib/mailer.js';
import { PasswordResetModel } from '../src/modules/auth/session.model.js';
import { UserModel } from '../src/modules/auth/user.model.js';
import { CompanyModel } from '../src/modules/companies/company.model.js';
import { CompanyInviteModel } from '../src/modules/company-invites/company-invite.model.js';
import { PREPARED_BY } from '../src/modules/company-invites/invite-profile.js';
import { FetchRefused, type PageFetcher } from '../src/modules/website-autofill/safe-fetch.js';
import { ADMIN_KEY, setupApp, teardown } from './helpers.js';

class FakeMailer implements Mailer {
  readonly delivers = true;
  sent: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
}

const HOME = `<!doctype html><html><head>
<title>Bluepeak Labs | Web and Mobile App Development Company in Jaipur</title>
<meta name="description" content="Bluepeak Labs builds web and mobile apps for startups and growing businesses across India, from first prototype to launch and support.">
</head><body>
<nav><a href="/contact">Contact</a></nav>
<h1>Apps that your customers love to use</h1>
<p>We are a team of designers and engineers who build web development and mobile app development projects with React, Flutter and Node.js for clients in retail, healthcare and education.</p>
<footer>Mail us at <a href="mailto:hello@bluepeak.example">hello@bluepeak.example</a></footer>
</body></html>`;
const CONTACT = `<html><head><title>Contact</title></head><body><p>Office: Tonk Road, Jaipur, Rajasthan 302015, India. Call +91 98290 12345</p></body></html>`;
// A site that names no city: the city from the invite list is used.
const PLAIN = `<!doctype html><html><head><title>Cedar Apps | Software development</title>
<meta name="description" content="Cedar Apps builds custom software, web development and mobile apps for small businesses that want to grow online.">
</head><body><h1>Cedar Apps</h1><p>Custom software and web development for small businesses, with design, build and support under one roof for every client we take on.</p></body></html>`;

const pages: Record<string, string> = {
  'https://bluepeak.example/': HOME,
  'https://bluepeak.example/contact': CONTACT,
  'https://cedar.example/': PLAIN,
  'https://maple.example/': PLAIN.replace(/Cedar/g, 'Maple'),
  'https://oak.example/': PLAIN.replace(/Cedar/g, 'Oak'),
};
const fetcher = (async (url, options) => {
  const body = pages[url];
  if (!body) throw new FetchRefused('The website answered with an error (404).');
  if (!options.allowTypes.test('text/html')) throw new FetchRefused('Not an image');
  return { url, status: 200, contentType: 'text/html; charset=utf-8', body: Buffer.from(body) };
}) as PageFetcher;

const DAY = 24 * 60 * 60 * 1000;
const admin = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'daily-invites' };
const mailer = new FakeMailer();
let app: FastifyInstance;
let services: Services;

beforeAll(async () => {
  ({ app, services } = await setupApp({ rateLimit: false, mailer, autofillFetch: fetcher }));
});

afterAll(async () => {
  await teardown(app, services);
});

async function invite(invites: Array<Record<string, unknown>>, prepareProfiles = true) {
  const res = await app.inject({ method: 'POST', url: '/v1/admin/company-invites', headers: admin, payload: { invites, prepareProfiles } });
  expect(res.statusCode).toBe(201);
  return res.json<{ created: number }>();
}

function tokenIn(mail: MailMessage): string {
  const match = /\/reset-password\?token=([A-Za-z0-9_-]+)/.exec(mail.text);
  expect(match).toBeTruthy();
  return match![1]!;
}

const lastMailTo = (email: string) => mailer.sent.filter((mail) => mail.to === email).at(-1)!;

describe('invites with a prepared profile and a set-password link', () => {
  it('prepares a hidden draft profile and a password-less account, and emails a set-password link', async () => {
    await invite([
      { email: 'hello@bluepeak.example', companyName: 'Bluepeak Labs', website: 'bluepeak.example', city: 'Jaipur' },
      { email: 'info@cedar.example', companyName: 'Cedar Apps', website: 'https://cedar.example', city: 'Indore' },
      { email: 'info@broken.example', companyName: 'Broken Site Co', website: 'https://broken.example', city: 'Pune' },
    ]);
    expect(await services.companyInvites.sendDue(new Date())).toBe(3);

    const first = lastMailTo('hello@bluepeak.example');
    expect(first.subject).toBe('Bluepeak Labs, your free Accelfied profile is ready');
    expect(first.text).toContain('Hi Bluepeak Labs,');
    expect(first.text).toContain('The profile is not public yet.');
    expect(first.text).toContain('Your sign-in email is hello@bluepeak.example. The button works for 30 days');
    expect(first.text).toContain('Set my password: https://accelfied.test/reset-password?token=');
    expect(first.text).toContain('Stop these emails and delete the prepared profile');
    expect(first.html).toContain('Set my password');

    const user = await UserModel.findOne({ email: 'hello@bluepeak.example' }).lean();
    expect(user).toMatchObject({ passwordHash: '', accountType: 'provider', firstName: 'Bluepeak Labs' });
    expect(user!.emailVerifiedAt ?? null).toBeNull();
    const company = await CompanyModel.findOne({ ownerId: user!._id }).lean();
    expect(company).toMatchObject({ name: 'Bluepeak Labs', status: 'draft', website: 'https://bluepeak.example' });
    expect(company!.headquarters).toMatchObject({ city: 'Jaipur', countryCode: 'IN', country: 'India' });
    expect(company!.applicant!.jobTitle).toBe(PREPARED_BY);
    expect(company!.contact!.email).toBe('hello@bluepeak.example');
    expect(company!.description.length).toBeGreaterThan(40);

    // No city on the website: the city from the list is used.
    const cedar = await CompanyModel.findOne({ name: 'Cedar Apps' }).lean();
    expect(cedar!.headquarters).toMatchObject({ city: 'Indore', countryCode: 'IN' });

    // Hidden from the public profile page and the admin review queue.
    expect((await app.inject({ method: 'GET', url: `/v1/companies/${company!.slug}` })).statusCode).toBe(404);
    const queue = await app.inject({ method: 'GET', url: '/v1/admin/companies?status=pending', headers: admin });
    expect(queue.json<{ items: Array<{ slug: string }> }>().items.map((row) => row.slug)).not.toContain(company!.slug);

    // An admin cannot publish it before the company has seen it.
    const publish = await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${company!._id}`, headers: admin, payload: { status: 'published' } });
    expect(publish.statusCode).toBe(409);

    // A website we cannot read gets the plain invite and nothing is made for it.
    expect(lastMailTo('info@broken.example').subject).toBe('Invitation: list Broken Site Co on Accelfied for free');
    expect(await UserModel.exists({ email: 'info@broken.example' })).toBeNull();
    expect((await CompanyInviteModel.findOne({ email: 'info@broken.example' }).lean())!.prepareProfile).toBe(false);

    const list = await app.inject({ method: 'GET', url: '/v1/admin/company-invites', headers: admin });
    const rows = list.json<{ items: Array<{ email: string; profile: string; profileSlug: string }> }>().items;
    expect(rows.find((row) => row.email === 'hello@bluepeak.example')).toMatchObject({ profile: 'prepared', profileSlug: company!.slug });
    expect(rows.find((row) => row.email === 'info@broken.example')).toMatchObject({ profile: 'none' });
  });

  it('keeps following up with a fresh link while no password is set', async () => {
    const later = new Date(Date.now() + 3 * DAY + 60_000);
    await services.companyInvites.sendDue(later);
    const second = lastMailTo('hello@bluepeak.example');
    expect(second.subject).toBe('Re: your Bluepeak Labs profile on Accelfied');
    expect(second.text).toContain('It stays hidden until you set a password');
    const invite = await CompanyInviteModel.findOne({ email: 'hello@bluepeak.example' }).lean();
    expect(invite).toMatchObject({ status: 'sent', sendCount: 2 });
    // Only one profile and one account, however many emails go out.
    expect(await CompanyModel.countDocuments({ name: 'Bluepeak Labs' })).toBe(1);
  });

  it('hands the profile over when the company sets its password through the link', async () => {
    // The link in the first email still works after the follow-up.
    const token = tokenIn(mailer.sent.find((mail) => mail.to === 'hello@bluepeak.example')!);
    const reset = await app.inject({ method: 'POST', url: '/v1/auth/reset-password', payload: { token, password: 'Bluepeak2026' } });
    expect(reset.statusCode).toBe(204);

    const user = await UserModel.findOne({ email: 'hello@bluepeak.example' }).lean();
    expect(user!.emailVerifiedAt).toBeInstanceOf(Date);
    const company = await CompanyModel.findOne({ ownerId: user!._id }).lean();
    expect(company!.status).toBe('pending');
    const invite = await CompanyInviteModel.findOne({ email: 'hello@bluepeak.example' }).lean();
    expect(invite).toMatchObject({ status: 'joined' });
    expect(invite!.activatedAt).toBeInstanceOf(Date);
    expect(invite!.nextSendAt ?? null).toBeNull();

    const login = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'hello@bluepeak.example', password: 'Bluepeak2026' } });
    expect(login.statusCode).toBe(200);

    // Now in the review queue, and an admin can approve it as usual.
    const queue = await app.inject({ method: 'GET', url: '/v1/admin/companies?status=pending', headers: admin });
    expect(queue.json<{ items: Array<{ slug: string }> }>().items.map((row) => row.slug)).toContain(company!.slug);
    const before = mailer.sent.length;
    await services.companyInvites.sendDue(new Date(Date.now() + 11 * DAY));
    expect(mailer.sent.slice(before).some((mail) => mail.to === 'hello@bluepeak.example')).toBe(false);
  });

  it('deletes the prepared account and profile when the company unsubscribes', async () => {
    const invite = await CompanyInviteModel.findOne({ email: 'info@cedar.example' }).lean();
    expect(invite!.userId).toBeTruthy();
    const res = await app.inject({ method: 'POST', url: '/v1/company-invites/unsubscribe', payload: { token: invite!.unsubscribeToken } });
    expect(res.statusCode).toBe(200);
    expect(await UserModel.exists({ email: 'info@cedar.example' })).toBeNull();
    expect(await CompanyModel.exists({ name: 'Cedar Apps' })).toBeNull();
    expect(await PasswordResetModel.exists({ userId: invite!.userId })).toBeNull();
    expect(await CompanyInviteModel.findOne({ _id: invite!._id }).lean()).toMatchObject({ status: 'unsubscribed' });
  });

  it('deletes them when an admin stops the invite, and when nobody sets a password in time', async () => {
    await invite([
      { email: 'info@maple.example', companyName: 'Maple Apps', website: 'https://maple.example', city: 'Surat' },
      { email: 'info@oak.example', companyName: 'Oak Apps', website: 'https://oak.example', city: 'Nagpur' },
    ]);
    const start = new Date(Date.now() + 20 * DAY);
    await services.companyInvites.sendDue(start);
    expect(await CompanyModel.countDocuments({ name: { $in: ['Maple Apps', 'Oak Apps'] }, status: 'draft' })).toBe(2);

    const maple = await CompanyInviteModel.findOne({ email: 'info@maple.example' }).lean();
    const stop = await app.inject({ method: 'POST', url: `/v1/admin/company-invites/${maple!._id}/stop`, headers: admin });
    expect(stop.statusCode).toBe(204);
    expect(await UserModel.exists({ email: 'info@maple.example' })).toBeNull();
    expect(await CompanyModel.exists({ name: 'Maple Apps' })).toBeNull();

    // Oak gets all three emails, then 30 quiet days, then the sweep removes what was made.
    await services.companyInvites.sendDue(new Date(start.getTime() + 3 * DAY + 60_000));
    await services.companyInvites.sendDue(new Date(start.getTime() + 10 * DAY + 120_000));
    expect(lastMailTo('info@oak.example').subject).toBe('Last note about the Oak Apps profile');
    expect(await services.companyInvites.sweepPrepared(new Date(start.getTime() + 20 * DAY))).toEqual({ activated: 0, discarded: 0 });
    expect(await services.companyInvites.sweepPrepared(new Date(start.getTime() + 41 * DAY))).toEqual({ activated: 0, discarded: 1 });
    expect(await UserModel.exists({ email: 'info@oak.example' })).toBeNull();
    expect(await CompanyModel.exists({ name: 'Oak Apps' })).toBeNull();
  });

  it('sends plain invites when prepareProfiles is off, and never touches an existing listing', async () => {
    await invite([{ email: 'team@plain.example', companyName: 'Plain Co', website: 'https://cedar.example' }], false);
    await services.companyInvites.sendDue(new Date(Date.now() + 60 * DAY));
    expect(lastMailTo('team@plain.example').subject).toBe('Invitation: list Plain Co on Accelfied for free');
    expect(await UserModel.exists({ email: 'team@plain.example' })).toBeNull();

    // Bluepeak already has a listing (the one it took over): a second invite to another inbox makes nothing new.
    await invite([{ email: 'sales@bluepeak.example', companyName: 'Bluepeak Labs', website: 'https://bluepeak.example' }]);
    await services.companyInvites.sendDue(new Date(Date.now() + 61 * DAY));
    expect(lastMailTo('sales@bluepeak.example').subject).not.toContain('profile is ready');
    expect(await UserModel.exists({ email: 'sales@bluepeak.example' })).toBeNull();
    expect(await CompanyModel.countDocuments({ name: 'Bluepeak Labs' })).toBe(1);
  });
});
