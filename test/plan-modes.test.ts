import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { SettingModel } from '../src/modules/billing/billing.model.js';
import { FakeRazorpay } from './fake-razorpay.js';
import { ADMIN_KEY, applicationPayload, asUser, setupApp, teardown } from './helpers.js';

const admin = { 'x-admin-key': ADMIN_KEY };
const MONTHLY = 'razorpay.verifiedPlanId.USD600';
let app: FastifyInstance | undefined;
let services: Services | undefined;

afterEach(async () => {
  if (app) await teardown(app, services);
  app = undefined;
});

async function start(keyId: string, razorpay: FakeRazorpay) {
  ({ app, services } = await setupApp({
    razorpay: { keyId, keySecret: razorpay.keySecret, webhookSecret: razorpay.webhookSecret },
    razorpayFetch: razorpay.fetch,
  }));
  return app;
}

async function subscribe(server: FastifyInstance) {
  const headers = await asUser(server, `owner-${Date.now()}@modes.example.com`, 'provider');
  const created = await server.inject({ method: 'POST', url: '/v1/companies/applications', headers, payload: applicationPayload({ name: 'Mode Works', website: 'https://modeworks.example.com' }) });
  const { id } = created.json<{ id: string }>();
  await server.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
  const res = await server.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, payload: { interval: 'monthly' } });
  expect(res.statusCode).toBe(200);
}

describe('Razorpay plans per key mode', () => {
  it('saves plans made with test keys apart from live plans', async () => {
    const razorpay = new FakeRazorpay('secret', 'webhook');
    const server = await start('rzp_test_abc', razorpay);
    await SettingModel.create({ _id: MONTHLY, value: 'plan_live_only' });
    await subscribe(server);
    expect(razorpay.plans).toHaveLength(1);
    const saved = await SettingModel.findById(`${MONTHLY}.test`).lean<{ value?: string }>();
    expect(saved?.value).toBe(razorpay.plans[0]?.id);
    expect((await SettingModel.findById(MONTHLY).lean<{ value?: string }>())?.value).toBe('plan_live_only');
  });

  it('live keys keep using the live plan and ignore test plans', async () => {
    const razorpay = new FakeRazorpay('secret', 'webhook');
    const server = await start('rzp_live_abc', razorpay);
    await SettingModel.create({ _id: `${MONTHLY}.test`, value: 'plan_test_only' });
    await subscribe(server);
    expect(razorpay.plans).toHaveLength(1);
    expect((await SettingModel.findById(MONTHLY).lean<{ value?: string }>())?.value).toBe(razorpay.plans[0]?.id);
  });
});
