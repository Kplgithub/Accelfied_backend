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

describe('invites with a ready, live profile and a set-password link', () => {
  it('publishes a profile with a password-less account as owner, and emails a set-password link', async () => {
    await invite([
      { email: 'hello@bluepeak.example', companyName: 'Bluepeak Labs', website: 'bluepeak.example', city: 'Jaipur' },
      { email: 'info@cedar.example', companyName: 'Cedar Apps', website: 'https://cedar.example', city: 'Indore' },
      { email: 'info@broken.example', companyName: 'Broken Site Co', website: 'https://broken.example', city: 'Pune' },
    ]);
    expect(await services.companyInvites.sendDue(new Date())).toBe(3);

    const first = lastMailTo('hello@bluepeak.example');
    expect(first.subject).toBe('Bluepeak Labs is now listed on Accelfied');
    expect(first.text).toContain('Hi Bluepeak Labs,');
    expect(first.text).toContain('We have listed Bluepeak Labs using the public details on your website');
    expect(first.text).toContain('Your sign-in email is hello@bluepeak.example. The button works for 30 days');
    expect(first.text).toContain('Set my password: https://accelfied.test/reset-password?token=');
    expect(first.text).toContain('See the profile: https://accelfied.test/api/invite/');
    expect(first.html).toContain('Set my password');

    const user = await UserModel.findOne({ email: 'hello@bluepeak.example' }).lean();
    expect(user).toMatchObject({ passwordHash: '', accountType: 'provider', firstName: 'Bluepeak Labs' });
    expect(user!.emailVerifiedAt ?? null).toBeNull();
    const company = await CompanyModel.findOne({ ownerId: user!._id }).lean();
    expect(company).toMatchObject({ name: 'Bluepeak Labs', status: 'published', website: 'https://bluepeak.example' });
    expect(company!.headquarters).toMatchObject({ city: 'Jaipur', countryCode: 'IN', country: 'India' });
    expect(company!.applicant!.jobTitle).toBe(PREPARED_BY);
    expect(company!.contact!.email).toBe('hello@bluepeak.example');
    expect(company!.description.length).toBeGreaterThan(40);

    // No city on the website: the city from the list is used.
    const cedar = await CompanyModel.findOne({ name: 'Cedar Apps' }).lean();
    expect(cedar!.headquarters).toMatchObject({ city: 'Indore', countryCode: 'IN' });

    // Live on the public profile page right away.
    expect(company!.publishedAt).toBeInstanceOf(Date);
    expect((await app.inject({ method: 'GET', url: `/v1/companies/${company!.slug}` })).statusCode).toBe(200);
    // The "see the profile" link opens it.
    const invited = await CompanyInviteModel.findOne({ email: 'hello@bluepeak.example' }).lean();
    const click = await app.inject({ method: 'POST', url: '/v1/company-invites/click', payload: { token: invited!.unsubscribeToken, link: 'profile', step: 1, record: false } });
    expect(click.json<{ path: string }>().path).toContain(`/profile/${company!.slug}`);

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
    expect(second.text).toContain('Set a password to update it.');
    const invite = await CompanyInviteModel.findOne({ email: 'hello@bluepeak.example' }).lean();
    expect(invite).toMatchObject({ status: 'sent', sendCount: 2 });
    // Only one profile and one account, however many emails go out.
    expect(await CompanyModel.countDocuments({ name: 'Bluepeak Labs' })).toBe(1);
  });

  it('stops the emails once the company sets its password through the link', async () => {
    // The link in the first email still works after the follow-up.
    const token = tokenIn(mailer.sent.find((mail) => mail.to === 'hello@bluepeak.example')!);
    const reset = await app.inject({ method: 'POST', url: '/v1/auth/reset-password', payload: { token, password: 'Bluepeak2026' } });
    expect(reset.statusCode).toBe(204);

    const user = await UserModel.findOne({ email: 'hello@bluepeak.example' }).lean();
    expect(user!.emailVerifiedAt).toBeInstanceOf(Date);
    const company = await CompanyModel.findOne({ ownerId: user!._id }).lean();
    expect(company!.status).toBe('published');
    const invite = await CompanyInviteModel.findOne({ email: 'hello@bluepeak.example' }).lean();
    expect(invite).toMatchObject({ status: 'joined' });
    expect(invite!.activatedAt).toBeInstanceOf(Date);
    expect(invite!.nextSendAt ?? null).toBeNull();

    const login = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'hello@bluepeak.example', password: 'Bluepeak2026' } });
    expect(login.statusCode).toBe(200);

    const before = mailer.sent.length;
    await services.companyInvites.sendDue(new Date(Date.now() + 11 * DAY));
    expect(mailer.sent.slice(before).some((mail) => mail.to === 'hello@bluepeak.example')).toBe(false);
  });

  it('deletes the unused account on unsubscribe, keeping the profile as an unclaimed listing', async () => {
    const invite = await CompanyInviteModel.findOne({ email: 'info@cedar.example' }).lean();
    expect(invite!.userId).toBeTruthy();
    const res = await app.inject({ method: 'POST', url: '/v1/company-invites/unsubscribe', payload: { token: invite!.unsubscribeToken } });
    expect(res.statusCode).toBe(200);
    expect(await UserModel.exists({ email: 'info@cedar.example' })).toBeNull();
    const cedar = await CompanyModel.findOne({ name: 'Cedar Apps' }).lean();
    expect(cedar!.status).toBe('published');
    expect(cedar!.ownerId ?? null).toBeNull();
    expect(await PasswordResetModel.exists({ userId: invite!.userId })).toBeNull();
    expect(await CompanyInviteModel.findOne({ _id: invite!._id }).lean()).toMatchObject({ status: 'unsubscribed' });
  });

  it('deletes the unused account when an admin stops the invite, and the last email says the profile stays', async () => {
    await invite([
      { email: 'info@maple.example', companyName: 'Maple Apps', website: 'https://maple.example', city: 'Surat' },
      { email: 'info@oak.example', companyName: 'Oak Apps', website: 'https://oak.example', city: 'Nagpur' },
    ]);
    const start = new Date(Date.now() + 20 * DAY);
    await services.companyInvites.sendDue(start);
    expect(await CompanyModel.countDocuments({ name: { $in: ['Maple Apps', 'Oak Apps'] }, status: 'published', ownerId: { $exists: true } })).toBe(2);

    const maple = await CompanyInviteModel.findOne({ email: 'info@maple.example' }).lean();
    const stop = await app.inject({ method: 'POST', url: `/v1/admin/company-invites/${maple!._id}/stop`, headers: admin });
    expect(stop.statusCode).toBe(204);
    expect(await UserModel.exists({ email: 'info@maple.example' })).toBeNull();
    expect((await CompanyModel.findOne({ name: 'Maple Apps' }).lean())!.ownerId ?? null).toBeNull();

    await services.companyInvites.sendDue(new Date(start.getTime() + 3 * DAY + 60_000));
    await services.companyInvites.sendDue(new Date(start.getTime() + 10 * DAY + 120_000));
    const last = lastMailTo('info@oak.example');
    expect(last.subject).toBe('Last note about the Oak Apps profile');
    expect(last.text).toContain('It stays on Accelfied');
    // The account stays, so "Forgot password" keeps working after the 30-day link.
    expect(await UserModel.exists({ email: 'info@oak.example' })).toBeTruthy();
  });

  it('stops the emails when the company signs in with Google using the invited email', async () => {
    const oak = await CompanyInviteModel.findOne({ email: 'info@oak.example' }).lean();
    await UserModel.updateOne({ _id: oak!.userId }, { $push: { identities: { provider: 'google', subject: 'oak-1' } } });
    expect(await services.companyInvites.sweepPrepared()).toBe(0); // its emails already finished
    await CompanyInviteModel.updateOne({ _id: oak!._id }, { $set: { status: 'sent', nextSendAt: new Date() } });
    expect(await services.companyInvites.sweepPrepared()).toBe(1);
    expect(await CompanyInviteModel.findOne({ _id: oak!._id }).lean()).toMatchObject({ status: 'joined' });
  });

  it('sends plain invites when prepareProfiles is off, and never touches an existing listing', async () => {
    await invite([{ email: 'team@plain.example', companyName: 'Plain Co', website: 'https://cedar.example' }], false);
    await services.companyInvites.sendDue(new Date(Date.now() + 60 * DAY));
    // Cedar's profile is an unclaimed listing now, so this is the usual claim email.
    expect(lastMailTo('team@plain.example').subject).toBe('Plain Co is on Accelfied. Claim your profile');
    expect(await UserModel.exists({ email: 'team@plain.example' })).toBeNull();

    // Bluepeak already has a listing (the one it took over): a second invite to another inbox makes nothing new.
    await invite([{ email: 'sales@bluepeak.example', companyName: 'Bluepeak Labs', website: 'https://bluepeak.example' }]);
    await services.companyInvites.sendDue(new Date(Date.now() + 61 * DAY));
    expect(lastMailTo('sales@bluepeak.example').subject).toBe('Invitation: list Bluepeak Labs on Accelfied for free');
    expect(await UserModel.exists({ email: 'sales@bluepeak.example' })).toBeNull();
    expect(await CompanyModel.countDocuments({ name: 'Bluepeak Labs' })).toBe(1);
  });
});
