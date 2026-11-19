import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { CompanyModel } from '../src/modules/companies/company.model.js';
import { SubscriptionModel } from '../src/modules/billing/billing.model.js';
import { FakeRazorpay } from './fake-razorpay.js';
import { ADMIN_KEY, applicationPayload, asUser, setupApp, teardown } from './helpers.js';

const admin = { 'x-admin-key': ADMIN_KEY };
const razorpay = new FakeRazorpay('rzp-test-secret', 'rzp-webhook-secret');
let app: FastifyInstance;
let services: Services;

beforeAll(async () => {
  ({ app, services } = await setupApp({
    razorpay: { keyId: 'rzp_test_key', keySecret: razorpay.keySecret, webhookSecret: razorpay.webhookSecret },
    razorpayFetch: razorpay.fetch,
    seller: { legalName: 'Accelfied Pvt Ltd', gstin: '08AAACA1234A1Z5', address: 'Jaipur, Rajasthan' },
  }));
});

afterAll(async () => {
  await teardown(app, services);
});

async function ownerWithLiveCompany(email: string, name: string) {
  const headers = await asUser(app, email, 'provider');
  const created = await app.inject({
    method: 'POST',
    url: '/v1/companies/applications',
    headers,
    payload: applicationPayload({ name, website: `https://${name.toLowerCase().replace(/\W+/g, '')}.example.com` }),
  });
  expect(created.statusCode).toBe(201);
  const { id, slug } = created.json<{ id: string; slug: string }>();
  return { headers, id, slug };
}

const billing = async (headers: Record<string, string>) => (await app.inject({ url: '/v1/me/billing', headers })).json();
const verified = async (slug: string) => (await app.inject({ url: `/v1/companies/${slug}` })).json<{ verified: boolean }>().verified;
const webhook = (event: ReturnType<FakeRazorpay['webhook']>) =>
  app.inject({ method: 'POST', url: '/v1/webhooks/razorpay', headers: { 'content-type': 'application/json', 'x-razorpay-signature': event.signature }, payload: event.body });

describe('Verified plan', () => {
  it('shows the plan price with GST', async () => {
    const { headers } = await ownerWithLiveCompany('price@billing.example.com', 'Price Check Studio');
    const overview = await billing(headers);
    expect(overview.enabled).toBe(true);
    expect(overview.keyId).toBe('rzp_test_key');
    expect(overview.plan).toEqual({ name: 'Verified plan', taxable: 508, gst: 92, total: 600, gstRate: 0.18, currency: 'USD', interval: 'monthly' });
    expect(overview.plans.yearly).toEqual({ name: 'Verified plan', taxable: 5_000, gst: 900, total: 5_900, gstRate: 0.18, currency: 'USD', interval: 'yearly' });
    expect(overview.subscription).toBeNull();
  });

  it('runs from payment to badge, invoices every charge, and removes the badge when payments stop', async () => {
    const { headers, id, slug } = await ownerWithLiveCompany('owner@brightpixel.example.com', 'BrightPixel Labs');

    // The listing must be live first.
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers })).statusCode).toBe(409);
    await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
    expect(await verified(slug)).toBe(false);

    const started = await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers });
    expect(started.statusCode).toBe(200);
    const { subscriptionId } = started.json<{ subscriptionId: string }>();
    expect(razorpay.plans).toEqual([expect.objectContaining({ amount: 600, currency: 'USD' })]);
    // Pressing the button again reuses the unpaid subscription.
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers })).json().subscriptionId).toBe(subscriptionId);

    // Details are only taken once the plan is paid.
    const early = await app.inject({ method: 'POST', url: '/v1/me/billing/verification', headers, payload: details() });
    expect(early.statusCode).toBe(409);

    const first = razorpay.charge(subscriptionId, 600);
    const forged = await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers, payload: { ...first.checkout, razorpay_signature: 'bad' } });
    expect(forged.statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers, payload: first.checkout })).statusCode).toBe(204);

    let overview = await billing(headers);
    expect(overview.subscription.status).toBe('active');
    expect(overview.invoices).toHaveLength(1);
    expect(overview.invoices[0].number).toMatch(/^AF\/\d{4}-\d{2}\/00001$/);
    // Paid but not yet checked: no badge.
    expect(await verified(slug)).toBe(false);

    // The webhook for the same payment does not create a second invoice.
    expect((await webhook(razorpay.webhook('subscription.charged', subscriptionId, first.payment))).statusCode).toBe(200);
    expect((await billing(headers)).invoices).toHaveLength(1);

    const invoice = (await app.inject({ url: `/v1/me/billing/invoices/${overview.invoices[0].id}`, headers })).json().invoice;
    expect(invoice).toMatchObject({ taxable: 508, igst: 92, cgst: 0, sgst: 0, total: 600, currency: 'USD' });
    expect(invoice.seller.gstin).toBe('08AAACA1234A1Z5');
    const stranger = await asUser(app, 'stranger@billing.example.com', 'provider');
    expect((await app.inject({ url: `/v1/me/billing/invoices/${overview.invoices[0].id}`, headers: stranger })).statusCode).toBe(404);

    const badPan = await app.inject({ method: 'POST', url: '/v1/me/billing/verification', headers, payload: { ...details(), pan: '12345' } });
    expect(badPan.statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/verification', headers, payload: details() })).statusCode).toBe(204);
    expect((await billing(headers)).verification.status).toBe('pending');

    const queue = (await app.inject({ url: '/v1/admin/verifications', headers: admin })).json();
    const request = queue.items.find((item: { company: { slug: string } }) => item.company.slug === slug);
    expect(request).toMatchObject({ pan: 'ABCDE1234F', subscriptionStatus: 'active' });
    await app.inject({ method: 'PATCH', url: `/v1/admin/verifications/${request._id}`, headers: admin, payload: { status: 'approved' } });
    expect(await verified(slug)).toBe(true);

    // If we ever miss an update, opening the dashboard puts the badge right again.
    await SubscriptionModel.updateOne({ razorpayId: subscriptionId }, { $set: { status: 'created' } });
    await CompanyModel.updateOne({ slug }, { $set: { verified: false } });
    overview = await billing(headers);
    expect(overview.subscription.status).toBe('active');
    expect(overview.company.verified).toBe(true);
    expect(await verified(slug)).toBe(true);

    // Next month: same state as the seller, so CGST and SGST.
    const second = razorpay.charge(subscriptionId, 600);
    expect((await webhook(razorpay.webhook('subscription.charged', subscriptionId, second.payment))).statusCode).toBe(200);
    overview = await billing(headers);
    expect(overview.invoices).toHaveLength(2);
    const latest = (await app.inject({ url: `/v1/me/billing/invoices/${overview.invoices[0].id}`, headers })).json().invoice;
    expect(latest).toMatchObject({ number: expect.stringMatching(/00002$/), cgst: 46, sgst: 46, igst: 0, billedTo: { gstin: '08ABCDE1234F1Z5' } });

    const unsigned = await app.inject({
      method: 'POST',
      url: '/v1/webhooks/razorpay',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'nope' },
      payload: razorpay.webhook('subscription.halted', subscriptionId).body,
    });
    expect(unsigned.statusCode).toBe(400);
    expect(await verified(slug)).toBe(true);

    const sub = razorpay.subscriptions.get(subscriptionId);
    if (sub) sub.status = 'halted';
    expect((await webhook(razorpay.webhook('subscription.halted', subscriptionId))).statusCode).toBe(200);
    expect(await verified(slug)).toBe(false);
  });
});

function details() {
  return {
    legalName: 'BrightPixel Labs Private Limited',
    gstin: '08abcde1234f1z5',
    registrationNumber: 'U72900RJ2019PTC012345',
    pan: 'abcde1234f',
    address: '12 MI Road, Jaipur, Rajasthan 302001',
  };
}

describe('Admin overview and payments', () => {
  it('counts queues and this month’s revenue, and lists every payment with its company', async () => {
    expect((await app.inject({ url: '/v1/admin/overview' })).statusCode).toBe(401);
    const overview = (await app.inject({ url: '/v1/admin/overview', headers: admin })).json();
    expect(overview.queues).toMatchObject({ companies: 1, verifications: 0 });
    expect(overview.totals).toMatchObject({ publishedCompanies: 1, verifiedCompanies: 0 });
    expect(overview.revenue).toEqual({ monthTotal: 1_200, monthTaxable: 1_016, monthInvoices: 2, allTimeTotal: 1_200 });

    const payments = (await app.inject({ url: '/v1/admin/payments?limit=10', headers: admin })).json();
    expect(payments.total).toBe(2);
    expect(payments.items[0]).toMatchObject({ number: expect.stringMatching(/00002$/), total: 600, company: { name: 'BrightPixel Labs' } });
  });
});
