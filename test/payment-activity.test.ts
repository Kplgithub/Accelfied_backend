import type { FastifyInstance } from 'fastify';
import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import type { MailMessage } from '../src/lib/mailer.js';
import { SettingModel, SubscriptionModel } from '../src/modules/billing/billing.model.js';
import { CheckoutReminderModel } from '../src/modules/checkout-reminders/checkout-reminder.model.js';
import { nextSendTime } from '../src/modules/checkout-reminders/checkout-reminder.service.js';
import { CompanyPostModel } from '../src/modules/company-posts/company-post.model.js';
import { PaymentAttemptModel } from '../src/modules/payment-activity/payment-attempt.model.js';
import { FakeRazorpay } from './fake-razorpay.js';
import { ADMIN_KEY, applicationPayload, asUser, setupApp, teardown } from './helpers.js';

const admin = { 'x-admin-key': ADMIN_KEY };
const razorpay = new FakeRazorpay('rzp-test-secret', 'rzp-webhook-secret');
const outbox: MailMessage[] = [];
const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
const DAY = 86_400_000;
let app: FastifyInstance;
let services: Services;

beforeAll(async () => {
  ({ app, services } = await setupApp({
    mailer: { send: async (message) => void outbox.push(message) },
    razorpay: { keyId: 'rzp_live_key', keySecret: razorpay.keySecret, webhookSecret: razorpay.webhookSecret },
    razorpayFetch: razorpay.fetch,
    seller: { legalName: 'Accelfied Pvt Ltd', gstin: '08AAACA1234A1Z5', address: 'Jaipur, Rajasthan' },
    supportEmail: 'support@accelfied.test',
  }));
});

afterAll(async () => {
  await teardown(app, services);
});

let seq = 0;
async function liveCompany(name: string) {
  seq += 1;
  const email = `owner${seq}@pay.example.com`;
  const headers = await asUser(app, email, 'provider');
  const created = await app.inject({
    method: 'POST',
    url: '/v1/companies/applications',
    headers,
    payload: applicationPayload({ name, website: `https://pay${seq}.example.com` }),
  });
  expect(created.statusCode).toBe(201);
  const { id, slug } = created.json<{ id: string; slug: string }>();
  await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
  return { headers, id, slug, email };
}

const track = (headers: Record<string, string>, ref: string, event: string, reason?: string) =>
  app.inject({ method: 'POST', url: '/v1/me/payment-activity', headers, payload: { ref, event, ...(reason ? { reason } : {}) } });

describe('payment activity', () => {
  it('records pressed Pay, a refused card and the payment, and shows them to the admin plan-wise', async () => {
    const pixel = await liveCompany('Pixelcraft Labs');
    const { subscriptionId } = (await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers: pixel.headers })).json<{ subscriptionId: string }>();

    expect((await track(pixel.headers, subscriptionId, 'opened')).statusCode).toBe(204);
    expect((await track(pixel.headers, subscriptionId, 'failed', 'Card declined: international payments off')).statusCode).toBe(204);
    let row = await PaymentAttemptModel.findOne({ ref: subscriptionId }).lean();
    expect(row).toMatchObject({ product: 'verified', interval: 'monthly', amount: 600, status: 'failed', opens: 1, failures: 1, lastError: 'Card declined: international payments off' });

    // Someone else cannot write to this checkout, and made-up checkouts are refused.
    const stranger = await liveCompany('Northwind Apps');
    expect((await track(stranger.headers, subscriptionId, 'closed')).statusCode).toBe(404);
    expect((await track(pixel.headers, 'sub_doesnotexist', 'opened')).statusCode).toBe(404);
    // The browser saying "paid" does not make it paid.
    expect((await track(pixel.headers, subscriptionId, 'paid')).statusCode).toBe(204);
    expect((await PaymentAttemptModel.findOne({ ref: subscriptionId }).lean())!.status).toBe('failed');

    // Admin list: the failed tab.
    const failed = (await app.inject({ url: '/v1/admin/payment-activity/attempts?status=failed', headers: admin })).json();
    expect(failed.items.map((item: { ref: string }) => item.ref)).toEqual([subscriptionId]);
    expect(failed.items[0]).toMatchObject({ company: { name: 'Pixelcraft Labs' }, user: { email: pixel.email } });
    expect(failed.items[0].events).toBeUndefined();

    // Pays (confirmed by Razorpay), then a renewal comes by webhook.
    const first = razorpay.charge(subscriptionId, 600);
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers: pixel.headers, payload: first.checkout })).statusCode).toBe(204);
    await settle();
    const renewal = razorpay.charge(subscriptionId, 600);
    const event = razorpay.webhook('subscription.charged', subscriptionId, renewal.payment);
    const hook = () =>
      app.inject({ method: 'POST', url: '/v1/webhooks/razorpay', headers: { 'content-type': 'application/json', 'x-razorpay-signature': event.signature }, payload: event.body });
    await hook();
    await hook();
    await settle();
    row = await PaymentAttemptModel.findOne({ ref: subscriptionId }).lean();
    expect(row).toMatchObject({ status: 'paid', paidCount: 2, paidTotal: 1_200 });
    // A late "closed" from the browser does not undo a payment.
    await track(pixel.headers, subscriptionId, 'closed');
    expect((await PaymentAttemptModel.findOne({ ref: subscriptionId }).lean())!.status).toBe('paid');

    // A sponsored place: pressed Pay and closed the window.
    const sponsor = (await app.inject({ method: 'POST', url: '/v1/me/sponsorships', headers: stranger.headers, payload: { service: 'web-development', country: 'IN', city: 'Pune' } })).json<{
      subscriptionId: string;
    }>();
    await track(stranger.headers, sponsor.subscriptionId, 'opened');
    await track(stranger.headers, sponsor.subscriptionId, 'closed');
    expect(await PaymentAttemptModel.findOne({ ref: sponsor.subscriptionId }).lean()).toMatchObject({ product: 'sponsor', amount: 2_900, status: 'closed' });

    const summary = (await app.inject({ url: '/v1/admin/payment-activity/summary?range=month', headers: admin })).json();
    expect(summary.plans.find((plan: { key: string }) => plan.key === 'verified-monthly')).toMatchObject({ price: 600, revenue: 1_200, payments: 2, companies: 1, activeNow: 1 });
    expect(summary.plans.find((plan: { key: string }) => plan.key === 'sponsor-monthly')).toMatchObject({ price: 2_900, revenue: 0, payments: 0 });
    expect(summary.revenue.total).toBe(1_200);
    expect(summary.paid).toEqual({ payments: 2, companies: 1 });
    expect(summary.notPaid).toBe(1);
    expect(summary.funnel).toEqual({ pressed: 2, failedOnce: 1, closed: 1, paid: 1 });
    expect(summary.counts).toEqual({ all: 2, paid: 1, failed: 0, open: 1 });

    // Filter by plan and search by company or email.
    const sponsors = (await app.inject({ url: '/v1/admin/payment-activity/attempts?plan=sponsor-monthly', headers: admin })).json();
    expect(sponsors.items).toHaveLength(1);
    const byName = (await app.inject({ url: '/v1/admin/payment-activity/attempts?q=pixelcraft', headers: admin })).json();
    expect(byName.items.map((item: { ref: string }) => item.ref)).toEqual([subscriptionId]);
    const byEmail = (await app.inject({ url: `/v1/admin/payment-activity/attempts?q=${encodeURIComponent(stranger.email)}`, headers: admin })).json();
    expect(byEmail.items.map((item: { ref: string }) => item.ref)).toEqual([sponsor.subscriptionId]);

    // The slider: every step, newest first, with the invoices.
    const detail = (await app.inject({ url: `/v1/admin/payment-activity/attempts/${row!._id.toString()}`, headers: admin })).json();
    expect(detail.events[0].type).toBe('closed');
    expect(detail.events.map((e: { type: string }) => e.type).sort()).toEqual(['closed', 'failed', 'opened', 'paid', 'paid']);
    expect(detail.events.filter((e: { detail: string }) => e.detail === 'Autopay renewal')).toHaveLength(1);
    expect(detail.events.find((e: { type: string }) => e.type === 'opened').detail).toBe('Verified plan, monthly ($6)');
    expect(detail.invoices).toHaveLength(2);
    expect((await app.inject({ url: '/v1/admin/payment-activity/attempts/nothing', headers: admin })).statusCode).toBe(404);
    expect((await app.inject({ url: '/v1/admin/payment-activity/summary' })).statusCode).toBe(401);
  });

  it('emails a sponsored-place checkout daily at 10 AM IST for 14 days, noting each email in the timeline', async () => {
    const harbor = await liveCompany('Harbor Digital');
    const { subscriptionId } = (await app.inject({ method: 'POST', url: '/v1/me/sponsorships', headers: harbor.headers, payload: { service: 'web-development', country: 'IN', city: 'Pune' } })).json<{
      subscriptionId: string;
    }>();
    await track(harbor.headers, subscriptionId, 'opened');
    await settle();
    const reminder = await CheckoutReminderModel.findOne({ companyId: harbor.id }).lean();
    expect(reminder).toMatchObject({ status: 'active', sendCount: 0 });
    // Only this company's reminders in this test.
    await CheckoutReminderModel.updateMany({ _id: { $ne: reminder!._id } }, { $set: { status: 'stopped' }, $unset: { nextSendAt: 1 } });

    let at = reminder!.nextSendAt!.getTime();
    for (let day = 1; day <= 14; day += 1) {
      expect(await services.checkoutReminders.sendDue(new Date(at + 1000))).toBe(1);
      const next = (await CheckoutReminderModel.findById(reminder!._id).lean())!;
      if (day < 14) {
        expect(next.nextSendAt!.getTime()).toBe(at + DAY);
        at += DAY;
      } else {
        expect(next.status).toBe('done');
      }
    }
    expect(await services.checkoutReminders.sendDue(new Date(at + 5 * DAY))).toBe(0);
    const mails = outbox.filter((mail) => mail.to === harbor.email && mail.text.includes('Stop these reminders'));
    expect(mails).toHaveLength(14);
    expect(mails[0]!.subject).toBe('Harbor Digital, you missed your payment');
    expect(mails[0]!.text).toContain('sponsored place, $29 a month');
    expect(mails[0]!.text).toContain('/dashboard/company/sponsored');
    expect(mails[0]!.html).toContain('A place at the top');
    expect(mails[13]!.subject).toBe('Last reminder: your sponsored place');
    const detail = (await app.inject({ url: `/v1/admin/payment-activity/attempts?q=harbor`, headers: admin })).json();
    expect(detail.items[0].reminder).toMatchObject({ status: 'done', sendCount: 14 });
    const row = await PaymentAttemptModel.findOne({ ref: subscriptionId }).lean();
    expect(row!.events.filter((e) => e.type === 'reminder')).toHaveLength(14);
    expect(row!.events.at(-1)!.detail).toBe('Reminder email 14 of 14 sent');
  });

  it('does not remind a company whose only checkout is paid', async () => {
    const paidCo = await liveCompany('Quickwave Infotech');
    const { subscriptionId } = (await app.inject({ method: 'POST', url: '/v1/me/sponsorships', headers: paidCo.headers, payload: { service: 'web-development', country: 'IN', city: 'Pune' } })).json<{
      subscriptionId: string;
    }>();
    await track(paidCo.headers, subscriptionId, 'opened');
    const charge = razorpay.charge(subscriptionId, 2_900);
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers: paidCo.headers, payload: charge.checkout })).statusCode).toBe(204);
    await settle();
    const reminder = await CheckoutReminderModel.findOne({ companyId: paidCo.id }).lean();
    await CheckoutReminderModel.updateMany({ _id: { $ne: reminder!._id } }, { $set: { status: 'stopped' }, $unset: { nextSendAt: 1 } });
    // Even if the "paid" note raced the reminder, the sender checks before writing.
    await CheckoutReminderModel.updateOne({ _id: reminder!._id }, { $set: { status: 'active', nextSendAt: new Date() } });
    expect(await services.checkoutReminders.sendDue(new Date(Date.now() + 1000))).toBe(0);
    expect((await CheckoutReminderModel.findById(reminder!._id).lean())!.status).toBe('paid');
  });

  it('stops reminders for a blog post once it is paid', async () => {
    const studio = await liveCompany('Codeverse Studio');
    const owner = await app.inject({ url: '/v1/me/billing', headers: studio.headers });
    expect(owner.statusCode).toBe(200);
    const post = await CompanyPostModel.create({
      companyId: new Types.ObjectId(studio.id),
      userId: new Types.ObjectId(),
      title: 'How we ship apps in six weeks',
      body: 'Body',
      payment: { orderId: 'order_codeverse1' },
    });
    await track(studio.headers, 'order_codeverse1', 'opened');
    await settle();
    expect(await PaymentAttemptModel.findOne({ ref: 'order_codeverse1' }).lean()).toMatchObject({ product: 'blog-post', amount: 100, label: 'How we ship apps in six weeks' });
    const reminder = await CheckoutReminderModel.findOne({ companyId: studio.id }).lean();
    expect(reminder!.status).toBe('active');

    // Paid on its page; the reminder notices before sending.
    await CompanyPostModel.updateOne({ _id: post._id }, { $set: { status: 'pending', 'payment.paymentId': 'pay_codeverse1', 'payment.amount': 100, 'payment.currency': 'USD', 'payment.paidAt': new Date() } });
    expect(await services.checkoutReminders.sendDue(new Date(reminder!.nextSendAt!.getTime() + 1000))).toBe(0);
    expect((await CheckoutReminderModel.findById(reminder!._id).lean())!.status).toBe('paid');
    expect(await PaymentAttemptModel.findOne({ ref: 'order_codeverse1' }).lean()).toMatchObject({ status: 'paid', paidCount: 1, paidTotal: 100 });
  });

  it('rebuilds history once from earlier subscriptions', async () => {
    const old = await liveCompany('Mintleaf Technologies');
    await SubscriptionModel.create({ companyId: old.id, userId: new Types.ObjectId(), razorpayId: 'sub_oldone', status: 'created', product: 'verified', interval: 'yearly', createdAt: new Date(Date.now() - 20 * DAY) });
    await SettingModel.deleteOne({ _id: 'payment-activity.backfill.v1' });
    expect(await services.paymentActivity.backfill()).toBeGreaterThanOrEqual(1);
    expect(await PaymentAttemptModel.findOne({ ref: 'sub_oldone' }).lean()).toMatchObject({ status: 'started', amount: 5_900, interval: 'yearly' });
    expect(await services.paymentActivity.backfill()).toBe(0);
  });

  it('sends the first reminder at the first 10 AM IST at least 12 hours away', () => {
    // 9:00 AM IST → next day 10 AM; 9:00 PM IST → next day 10 AM.
    expect(nextSendTime(new Date('2026-11-28T03:30:00Z'), 12 * 3_600_000).toISOString()).toBe('2026-11-29T04:30:00.000Z');
    expect(nextSendTime(new Date('2026-11-28T15:30:00Z'), 12 * 3_600_000).toISOString()).toBe('2026-11-29T04:30:00.000Z');
    // 11 PM IST → 10 AM is only 11 hours away, so the day after.
    expect(nextSendTime(new Date('2026-11-28T17:30:00Z'), 12 * 3_600_000).toISOString()).toBe('2026-11-30T04:30:00.000Z');
  });
});
