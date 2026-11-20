import type { FastifyInstance } from 'fastify';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServices, type Services } from '../src/app.js';
import { InvoiceModel, SubscriptionModel, TEST_INVOICES, TEST_SUBSCRIPTIONS } from '../src/modules/billing/billing.model.js';
import { CompanyModel } from '../src/modules/companies/company.model.js';
import { FakeRazorpay } from './fake-razorpay.js';
import { ADMIN_KEY, applicationPayload, asUser, setupApp, teardown } from './helpers.js';

const admin = { 'x-admin-key': ADMIN_KEY };
// Two Razorpay accounts: the test keys and the live keys never see each other's ids.
const testAccount = new FakeRazorpay('rzp-test-secret', 'rzp-webhook-secret');
const liveAccount = new FakeRazorpay('rzp-live-secret', 'rzp-webhook-secret', 'live');
let app: FastifyInstance;
let services: Services;

beforeAll(async () => {
  ({ app, services } = await setupApp({
    razorpay: { keyId: 'rzp_test_key', keySecret: testAccount.keySecret, webhookSecret: testAccount.webhookSecret },
    razorpayFetch: testAccount.fetch,
  }));
});

afterAll(async () => {
  await teardown(app, services);
});

const liveBilling = () =>
  createServices(services.cache, {
    razorpay: { keyId: 'rzp_live_key', keySecret: liveAccount.keySecret, webhookSecret: liveAccount.webhookSecret },
    razorpayFetch: liveAccount.fetch,
  }).billing;

async function verifiedWithTestKeys() {
  const headers = await asUser(app, 'owner@tidewater.example.com', 'provider');
  const created = await app.inject({ method: 'POST', url: '/v1/companies/applications', headers, payload: applicationPayload({ name: 'Tidewater Apps', website: 'https://tidewater.example.com' }) });
  const { id } = created.json<{ id: string }>();
  await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
  const { subscriptionId } = (await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers })).json<{ subscriptionId: string }>();
  const paid = testAccount.charge(subscriptionId, 600);
  expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers, payload: paid.checkout })).statusCode).toBe(204);
  const details = { legalName: 'Tidewater Apps Private Limited', gstin: '', registrationNumber: '', pan: 'abcde1234f', address: '4 Tonk Road, Jaipur' };
  expect((await app.inject({ method: 'POST', url: '/v1/me/billing/verification', headers, payload: details })).statusCode).toBe(204);
  const queue = (await app.inject({ url: '/v1/admin/verifications', headers: admin })).json<{ items: Array<{ _id: string }> }>();
  await app.inject({ method: 'PATCH', url: `/v1/admin/verifications/${queue.items[0]?._id}`, headers: admin, payload: { status: 'approved' } });
  return { id, subscriptionId, paymentId: paid.payment.id };
}

describe('Moving from test keys to live keys', () => {
  it('keeps test payments out of badges, invoices and revenue once live keys are in use', async () => {
    const { id, subscriptionId } = await verifiedWithTestKeys();
    expect((await CompanyModel.findById(id).lean())?.verified).toBe(true);
    const testSub = await SubscriptionModel.findOne({ razorpayId: subscriptionId }).lean();
    expect(testSub?.mode).toBe('test');
    // Test payments have their own invoice series, so real invoices start at 00001 with no gaps.
    const testInvoice = await InvoiceModel.findOne({ razorpaySubscriptionId: subscriptionId }).lean();
    expect(testInvoice?.mode).toBe('test');
    expect(testInvoice?.number).toMatch(/^TEST\/\d{4}-\d{2}\/00001$/);

    // Records from before modes existed: one the live account knows, one it does not.
    const liveSub = await liveAccount.fetch('https://api.razorpay.com/v1/subscriptions', { method: 'POST', body: JSON.stringify({ plan_id: 'plan_x', total_count: 12 }) }).then((res) => res.json() as Promise<{ id: string }>);
    const companyId = new Types.ObjectId(id);
    const userId = new Types.ObjectId();
    await SubscriptionModel.collection.insertMany([
      { companyId, userId, razorpayId: liveSub.id, status: 'cancelled', product: 'verified', interval: 'monthly', cancelAtCycleEnd: false, createdAt: new Date(0) },
      { companyId, userId, razorpayId: 'sub_oldtest1', status: 'active', product: 'sponsor', pageKey: 'web-development:IN:pune', interval: 'monthly', cancelAtCycleEnd: false, createdAt: new Date(0) },
    ]);

    // Test keys leave everything where it is.
    expect(await services.billing.setAsideTestRecords()).toEqual({ subscriptions: 0, invoices: 0 });

    const billing = liveBilling();
    expect(await billing.setAsideTestRecords()).toEqual({ subscriptions: 2, invoices: 1 });
    expect((await SubscriptionModel.find().lean()).map((row) => [row.razorpayId, row.mode])).toEqual([[liveSub.id, 'live']]);
    expect(await InvoiceModel.countDocuments()).toBe(0);
    const db = mongoose.connection.db!;
    expect((await db.collection(TEST_SUBSCRIPTIONS).find().toArray()).map((row) => row.razorpayId).sort()).toEqual([subscriptionId, 'sub_oldtest1'].sort());
    expect(await db.collection(TEST_INVOICES).countDocuments()).toBe(1);
    // The test payment no longer keeps the Verified badge on.
    expect((await CompanyModel.findById(id).lean())?.verified).toBe(false);

    // Running again on the next start changes nothing.
    expect(await billing.setAsideTestRecords()).toEqual({ subscriptions: 0, invoices: 0 });
  });

  it('a Razorpay outage stops the check without moving anything it could not confirm', async () => {
    await SubscriptionModel.collection.insertOne({ companyId: new Types.ObjectId(), userId: new Types.ObjectId(), razorpayId: 'sub_unknown', status: 'active', product: 'verified', cancelAtCycleEnd: false, createdAt: new Date() });
    const down = createServices(services.cache, {
      razorpay: { keyId: 'rzp_live_key', keySecret: 'x', webhookSecret: 'y' },
      razorpayFetch: async () => new Response('{}', { status: 503 }),
    }).billing;
    await expect(down.setAsideTestRecords()).rejects.toThrow();
    expect((await SubscriptionModel.findOne({ razorpayId: 'sub_unknown' }).lean())?.mode).toBeUndefined();
  });
});
