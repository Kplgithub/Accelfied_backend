import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import type { MailMessage } from '../src/lib/mailer.js';
import { CheckoutReminderModel } from '../src/modules/checkout-reminders/checkout-reminder.model.js';
import { FakeRazorpay } from './fake-razorpay.js';
import { ADMIN_KEY, applicationPayload, asUser, reviewPayload, setupApp, teardown } from './helpers.js';

const admin = { 'x-admin-key': ADMIN_KEY };
const razorpay = new FakeRazorpay('rzp-test-secret', 'rzp-webhook-secret');
const outbox: MailMessage[] = [];
const mailTo = (to: string, subjectStart = '') => outbox.filter((m) => m.to === to && m.subject.startsWith(subjectStart));
const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
const DAY = 86_400_000;

let app: FastifyInstance;
let services: Services;
let owner: { authorization: string };
let slug = '';
let companyId = '';
const OWNER = 'founder@lakeside.example.com';

beforeAll(async () => {
  ({ app, services } = await setupApp({
    mailer: { send: async (message) => void outbox.push(message) },
    razorpay: { keyId: 'rzp_live_key', keySecret: razorpay.keySecret, webhookSecret: razorpay.webhookSecret },
    razorpayFetch: razorpay.fetch,
    seller: { legalName: 'Accelfied Pvt Ltd', gstin: '08AAACA1234A1Z5', address: 'Jaipur, Rajasthan' },
    supportEmail: 'support@accelfied.test',
  }));
  owner = await asUser(app, OWNER, 'provider');
  const created = await app.inject({
    method: 'POST',
    url: '/v1/companies/applications',
    headers: owner,
    payload: applicationPayload({ name: 'Lakeside Digital', website: 'https://lakeside.example.com' }),
  });
  ({ id: companyId, slug } = created.json<{ id: string; slug: string }>());
  await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${companyId}`, headers: admin, payload: { status: 'published' } });
});

afterAll(async () => {
  await teardown(app, services);
});

async function sendBrief(n: number) {
  const client = await asUser(app, `client${n}@fabrikam.example.com`);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/leads',
    headers: client,
    payload: {
      companySlug: slug,
      serviceSlug: 'web-development',
      budget: '10000-49999',
      timeline: '1-3-months',
      description: `Brief number ${n}: we need a booking website for our clinics with payments and reminders.`,
      contact: { name: `Client ${n}`, phone: '+91 98290 00000', companyName: 'Fabrikam Clinics' },
    },
  });
  expect(res.statusCode).toBe(201);
  return client;
}

type CompanyLead = { id: string; description: string; locked: boolean; contactHidden: boolean; contact: { email: string; phone: string }; conversationId: string };
const companyLeads = async () => (await app.inject({ url: '/v1/me/company/leads?limit=50', headers: owner })).json<{ items: CompanyLead[] }>().items;
const access = async () => (await app.inject({ url: '/v1/me/company/brief-access', headers: owner })).json();

describe('five free project briefs', () => {
  it('gives a free company 5 full briefs without the client email or phone', async () => {
    expect(await access()).toEqual({ paid: false, freeLimit: 5, used: 0, remaining: 5, locked: 0 });
    for (let n = 1; n <= 5; n += 1) await sendBrief(n);
    const mails = mailTo(OWNER, 'New project brief');
    expect(mails).toHaveLength(5);
    for (const mail of mails) {
      expect(mail.replyTo).toBeUndefined();
      expect(mail.text).not.toContain('@fabrikam.example.com');
      expect(mail.text).not.toContain('98290');
    }
    expect(mails[0]!.text).toContain('You have 4 free briefs left.');
    expect(mails[4]!.text).toContain('This was your last free brief.');
    const leads = await companyLeads();
    expect(leads).toHaveLength(5);
    expect(leads.every((lead) => !lead.locked && lead.contactHidden && lead.contact.email === '' && lead.contact.phone === '' && lead.description.startsWith('Brief number'))).toBe(true);
    expect(await access()).toEqual({ paid: false, freeLimit: 5, used: 5, remaining: 0, locked: 0 });
  });

  it('still emails the sixth brief, but locked, and keeps it closed everywhere', async () => {
    const client = await sendBrief(6);
    const mail = mailTo(OWNER, 'New project brief').at(-1)!;
    expect(mail.subject).toBe('New project brief for Lakeside Digital: Web Development (locked)');
    expect(mail.text).not.toContain('Brief number 6');
    expect(mail.text).toContain('Get the Verified plan');
    expect(mail.html).toContain('Locked');
    expect(mail.replyTo).toBeUndefined();

    const locked = (await companyLeads())[0]!;
    expect(locked).toMatchObject({ locked: true, description: '', contact: { email: '', phone: '' } });
    expect(await access()).toMatchObject({ used: 5, remaining: 0, locked: 1 });

    // Messages: the brief text is hidden and replies wait for the plan.
    const inbox = (await app.inject({ url: '/v1/me/conversations?as=company', headers: owner })).json<{ items: Array<{ id: string; locked: boolean; lastPreview: string }> }>();
    const conv = inbox.items.find((item) => item.id === locked.conversationId)!;
    expect(conv.locked).toBe(true);
    expect(conv.lastPreview).not.toContain('Brief number 6');
    const thread = (await app.inject({ url: `/v1/me/conversations/${locked.conversationId}`, headers: owner })).json<{ messages: Array<{ body: string; locked: boolean }> }>();
    expect(thread.messages[0]).toMatchObject({ locked: true });
    expect(thread.messages[0]!.body).not.toContain('Brief number 6');
    const reply = await app.inject({ method: 'POST', url: `/v1/me/conversations/${locked.conversationId}/messages`, headers: owner, payload: { body: 'Hello there' } });
    expect(reply.statusCode).toBe(402);
    // The client still sees their own brief.
    const clientThread = (await app.inject({ url: `/v1/me/conversations/${locked.conversationId}`, headers: client })).json<{ messages: Array<{ body: string }> }>();
    expect(clientThread.messages[0]!.body).toContain('Brief number 6');
  });

  it('opens every brief and the client contact once the company pays, and reminds it while it does not', async () => {
    const started = await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers: owner });
    expect(started.statusCode).toBe(200);
    const { subscriptionId } = started.json<{ subscriptionId: string }>();
    await settle();

    // Checkout opened but not paid: one reminder a day at 10 AM IST, the first at least 12 hours later.
    const row = await CheckoutReminderModel.findOne({}).lean();
    expect(row).toMatchObject({ status: 'active', sendCount: 0 });
    const start = row!.startedAt.getTime();
    const firstAt = row!.nextSendAt!.getTime();
    const tenIst = (at: number) => (at + 330 * 60_000) % DAY === 10 * 3_600_000;
    expect(tenIst(firstAt)).toBe(true);
    expect(firstAt - start).toBeGreaterThanOrEqual(12 * 3_600_000);
    expect(firstAt - start).toBeLessThan(DAY + 12 * 3_600_000);
    expect(await services.checkoutReminders.sendDue(new Date(firstAt - 1000))).toBe(0);
    expect(await services.checkoutReminders.sendDue(new Date(firstAt + 1000))).toBe(1);
    // Running again at once sends nothing more.
    expect(await services.checkoutReminders.sendDue(new Date(firstAt + 2000))).toBe(0);
    const reminder = mailTo(OWNER, 'Lakeside Digital, you missed your payment')[0]!;
    expect(reminder.html).toContain('Unlimited project briefs');
    expect(reminder.html).toContain('Visit Accelfied');
    expect(reminder.html).toContain('Or choose yearly: $59 a year');
    expect(reminder.text).toContain('Verified plan, monthly, $6 a month');
    expect(reminder.text).toContain('1 project brief is locked for you');
    expect(reminder.text).toContain('/unsubscribe?type=reminders&token=');
    expect(reminder.replyTo).toBe('support@accelfied.test');
    // The next one: 10 AM IST the next day.
    expect((await CheckoutReminderModel.findOne({}).lean())!.nextSendAt!.getTime()).toBe(firstAt + DAY);

    // Pays: a receipt, the reminders stop, and briefs open.
    const first = razorpay.charge(subscriptionId, 600);
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers: owner, payload: first.checkout })).statusCode).toBe(204);
    await settle();
    const receipt = mailTo(OWNER, 'Payment received')[0]!;
    expect(receipt.subject).toBe('Payment received: Verified plan for Lakeside Digital');
    expect(receipt.text).toContain('$6.00');
    expect(receipt.text).toMatch(/Invoice: AF\/\d{4}-\d{2}\/00001/);
    expect(receipt.text).toContain('Share my business details');
    expect((await CheckoutReminderModel.findOne({}).lean())!.status).toBe('paid');
    expect(await services.checkoutReminders.sendDue(new Date(start + 30 * DAY))).toBe(0);

    expect(await access()).toMatchObject({ paid: true, locked: 0 });
    const leads = await companyLeads();
    expect(leads.every((lead) => !lead.locked && !lead.contactHidden)).toBe(true);
    expect(leads[0]!.description).toContain('Brief number 6');
    expect(leads[0]!.contact.email).toBe('client6@fabrikam.example.com');
    const thread = (await app.inject({ url: `/v1/me/conversations/${leads[0]!.conversationId}`, headers: owner })).json<{ messages: Array<{ body: string; locked: boolean }> }>();
    expect(thread.messages[0]).toMatchObject({ locked: false });
    expect(thread.messages[0]!.body).toContain('Brief number 6');
    expect((await app.inject({ method: 'POST', url: `/v1/me/conversations/${leads[0]!.conversationId}/messages`, headers: owner, payload: { body: 'Hello there' } })).statusCode).toBe(201);

    // New briefs: full, with the client's email as Reply-To.
    await sendBrief(7);
    const paidMail = mailTo(OWNER, 'New project brief').at(-1)!;
    expect(paidMail.replyTo).toBe('client7@fabrikam.example.com');
    expect(paidMail.text).toContain('Brief number 7');

    // Renewal, failed charge, cancellation: our own emails.
    const second = razorpay.charge(subscriptionId, 600);
    const webhook = (event: ReturnType<FakeRazorpay['webhook']>) =>
      app.inject({ method: 'POST', url: '/v1/webhooks/razorpay', headers: { 'content-type': 'application/json', 'x-razorpay-signature': event.signature }, payload: event.body });
    expect((await webhook(razorpay.webhook('subscription.charged', subscriptionId, second.payment))).statusCode).toBe(200);
    // The same webhook twice sends one email.
    expect((await webhook(razorpay.webhook('subscription.charged', subscriptionId, second.payment))).statusCode).toBe(200);
    await settle();
    expect(mailTo(OWNER, 'Your Verified plan renewed')).toHaveLength(1);

    razorpay.subscriptions.get(subscriptionId)!.status = 'pending';
    await webhook(razorpay.webhook('subscription.pending', subscriptionId));
    await webhook(razorpay.webhook('subscription.pending', subscriptionId));
    await settle();
    expect(mailTo(OWNER, 'Payment failed for your Verified plan')).toHaveLength(1);

    razorpay.subscriptions.get(subscriptionId)!.status = 'active';
    await webhook(razorpay.webhook('subscription.charged', subscriptionId, razorpay.charge(subscriptionId, 600).payment));
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/cancel', headers: owner })).statusCode).toBeLessThan(300);
    await settle();
    const cancelled = mailTo(OWNER, 'Your Verified plan is cancelled');
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]!.text).toContain('(IST)');

    razorpay.subscriptions.get(subscriptionId)!.status = 'halted';
    await webhook(razorpay.webhook('subscription.halted', subscriptionId));
    await settle();
    expect(mailTo(OWNER, 'Your Verified plan is paused')).toHaveLength(1);
  });

  it('stops reminders from the link in the email', async () => {
    const other = await asUser(app, 'owner@harbour.example.com', 'provider');
    const created = await app.inject({ method: 'POST', url: '/v1/companies/applications', headers: other, payload: applicationPayload({ name: 'Harbour Apps', website: 'https://harbour.example.com' }) });
    await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${created.json<{ id: string }>().id}`, headers: admin, payload: { status: 'published' } });
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers: other })).statusCode).toBe(200);
    await settle();
    const row = await CheckoutReminderModel.findOne({ companyId: created.json<{ id: string }>().id }).lean();
    expect((await app.inject({ method: 'POST', url: '/v1/checkout-reminders/unsubscribe', payload: { token: 'x'.repeat(30) } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/v1/checkout-reminders/unsubscribe', payload: { token: row!.token } })).statusCode).toBe(200);
    expect(await services.checkoutReminders.sendDue(new Date(row!.startedAt.getTime() + 30 * DAY))).toBe(0);
    // Opening checkout again does not restart them.
    await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers: other });
    await settle();
    expect((await CheckoutReminderModel.findById(row!._id).lean())!.status).toBe('unsubscribed');
  });
});

describe('review and Verified emails', () => {
  it('emails the company the stars of a verified review', async () => {
    const reviewer = await asUser(app, 'rahul@contoso.example.com');
    const created = await app.inject({ method: 'POST', url: '/v1/reviews', headers: reviewer, payload: reviewPayload(slug, { overall: 4 }) });
    expect(created.statusCode).toBe(201);
    await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${created.json<{ id: string }>().id}`, headers: admin, payload: { status: 'published', verified: true } });
    const mail = mailTo(OWNER, 'New 4.0 star review')[0]!;
    expect(mail.subject).toBe('New 4.0 star review for Lakeside Digital is live');
    expect(mail.text).toContain('★★★★☆');
    expect(mail.text).toContain('Rahul Mehta, Head of Product, Contoso Retail');
    expect(mail.html).toContain('Review verified');
    expect(mail.html).toContain('&#9733;');
    expect(mail.html).toContain('Within four months a third of our repeat customers');
  });

  it('emails the company once when its Verified badge goes live', async () => {
    const { CompanyModel } = await import('../src/modules/companies/company.model.js');
    const { Types } = await import('mongoose');
    await CompanyModel.updateOne({ _id: companyId }, { $set: { verified: false } });
    await services.companies.setVerified(new Types.ObjectId(companyId), true);
    await services.companies.setVerified(new Types.ObjectId(companyId), true);
    const mails = mailTo(OWNER, 'Lakeside Digital is now Verified');
    expect(mails).toHaveLength(1);
    expect(mails[0]!.html).toContain('Congratulations, Lakeside Digital is Verified');
  });
});
