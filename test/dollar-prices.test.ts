import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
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

let seq = 0;
async function liveCompany(name: string) {
  seq += 1;
  const headers = await asUser(app, `owner${seq}@rupees.example.com`, 'provider');
  const created = await app.inject({
    method: 'POST',
    url: '/v1/companies/applications',
    headers,
    payload: applicationPayload({ name, website: `https://rupees${seq}.example.com` }),
  });
  const { id } = created.json<{ id: string }>();
  await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
  return { headers };
}

describe('Charging in US dollars only', () => {
  it('shows only dollar prices and charges $6 a month even when an old website asks for rupees', async () => {
    const { headers } = await liveCompany('Dollar Only Works');
    const overview = (await app.inject({ url: '/v1/me/billing', headers })).json();
    expect(overview.prices).toBeUndefined();
    expect(overview.plans.monthly).toMatchObject({ total: 600, currency: 'USD', interval: 'monthly' });
    expect(overview.plans.yearly).toMatchObject({ total: 5_900, currency: 'USD', interval: 'yearly' });

    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, payload: { currency: 'EUR' } })).statusCode).toBe(400);

    // A website built before dollars-only still sends INR: it gets the dollar plan.
    const started = (await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, payload: { interval: 'monthly', currency: 'INR' } })).json<{
      subscriptionId: string;
    }>();
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 600, currency: 'USD', period: 'monthly' });
    const again = (await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, payload: { interval: 'monthly' } })).json();
    expect(again.subscriptionId).toBe(started.subscriptionId);

    const { checkout } = razorpay.charge(started.subscriptionId, 600);
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers, payload: checkout })).statusCode).toBe(204);
    const after = (await app.inject({ url: '/v1/me/billing', headers })).json();
    expect(after.subscription).toMatchObject({ status: 'active', currency: 'USD', interval: 'monthly' });
    expect(after.invoices[0]).toMatchObject({ total: 600, currency: 'USD', description: 'Verified plan, monthly' });
  });

  it('charges a sponsored place $29 a month in dollars', async () => {
    const { headers } = await liveCompany('Dollar Ads');
    const overview = (await app.inject({ url: '/v1/me/sponsorships', headers })).json();
    expect(overview.prices).toBeUndefined();
    expect(overview.plan).toMatchObject({ total: 2_900, currency: 'USD' });
    const page = overview.options[0];
    const started = await app.inject({
      method: 'POST',
      url: '/v1/me/sponsorships',
      headers,
      payload: { service: page.service.slug, ...(page.countryCode ? { country: page.countryCode } : {}), ...(page.city ? { city: page.city } : {}), currency: 'INR' },
    });
    expect(started.statusCode).toBe(200);
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 2_900, currency: 'USD' });
    const { checkout } = razorpay.charge(started.json().subscriptionId, 2_900);
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers, payload: checkout })).statusCode).toBe(204);
    const mine = (await app.inject({ url: '/v1/me/sponsorships', headers })).json().options.find((option: { mine: unknown }) => option.mine);
    expect(mine.mine).toMatchObject({ status: 'active', currency: 'USD' });
  });

  it('shows the admin dollar revenue and dollar plans only', async () => {
    const overview = (await app.inject({ url: '/v1/admin/overview', headers: admin })).json();
    expect(overview.revenue).toMatchObject({ monthTotal: 3_500, monthInvoices: 2, allTimeTotal: 3_500 });
    expect(overview.revenueInr).toMatchObject({ monthTotal: 0, monthInvoices: 0 });

    const charts = (await app.inject({ url: '/v1/admin/analytics?days=30', headers: admin })).json();
    const money = charts.series.filter((series: { unit: string }) => series.unit === 'cents');
    expect(money.map((series: { key: string; currency: string; total: number }) => [series.key, series.currency, series.total])).toEqual([['revenue', 'USD', 3_500]]);

    const settings = (await app.inject({ url: '/v1/admin/settings/billing', headers: admin })).json();
    expect(settings.plans.map((plan: { key: string; currency: string; total: number }) => `${plan.key} ${plan.currency} ${plan.total}`)).toEqual([
      'verified-monthly USD 600',
      'verified-yearly USD 5900',
      'sponsor-monthly USD 2900',
    ]);
    expect(settings.plans.find((plan: { key: string }) => plan.key === 'verified-monthly').planId).toMatch(/^plan_/);
  });
});
