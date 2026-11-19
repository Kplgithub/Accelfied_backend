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

describe('Paying in rupees or dollars', () => {
  it('shows both prices and charges ₹520 a month on a rupee plan, invoiced in rupees', async () => {
    const { headers } = await liveCompany('Rupee Works');
    const overview = (await app.inject({ url: '/v1/me/billing', headers })).json();
    expect(overview.prices.INR.monthly).toMatchObject({ total: 52_000, currency: 'INR', interval: 'monthly' });
    expect(overview.prices.INR.yearly).toMatchObject({ total: 499_900, currency: 'INR', interval: 'yearly' });
    expect(overview.prices.USD.monthly).toMatchObject({ total: 600, currency: 'USD' });
    // Older websites read these; they stay in dollars.
    expect(overview.plans.monthly).toMatchObject({ total: 600, currency: 'USD' });

    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, payload: { currency: 'EUR' } })).statusCode).toBe(400);

    // Opening checkout in dollars, then switching to rupees, starts a rupee subscription.
    const dollars = (await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, payload: { interval: 'monthly' } })).json<{ subscriptionId: string }>();
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 600, currency: 'USD' });
    const rupees = (await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, payload: { interval: 'monthly', currency: 'INR' } })).json<{
      subscriptionId: string;
    }>();
    expect(rupees.subscriptionId).not.toBe(dollars.subscriptionId);
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 52_000, currency: 'INR', period: 'monthly' });
    // Asking again in rupees reuses the unpaid rupee subscription.
    const again = (await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, payload: { interval: 'monthly', currency: 'INR' } })).json();
    expect(again.subscriptionId).toBe(rupees.subscriptionId);

    const { checkout } = razorpay.charge(rupees.subscriptionId, 52_000);
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers, payload: checkout })).statusCode).toBe(204);
    const after = (await app.inject({ url: '/v1/me/billing', headers })).json();
    expect(after.subscription).toMatchObject({ status: 'active', currency: 'INR', interval: 'monthly' });
    // Seller in Rajasthan, buyer GSTIN unknown: IGST at 18% on ₹440.68.
    expect(after.invoices[0]).toMatchObject({ total: 52_000, currency: 'INR', description: 'Verified plan, monthly' });
    const invoice = (await app.inject({ url: `/v1/me/billing/invoices/${after.invoices[0].id}`, headers })).json().invoice;
    expect(invoice).toMatchObject({ taxable: 44_068, igst: 7_932, total: 52_000, currency: 'INR' });
  });

  it('charges a sponsored place ₹2,450 a month when the company pays in rupees', async () => {
    const { headers } = await liveCompany('Rupee Ads');
    const overview = (await app.inject({ url: '/v1/me/sponsorships', headers })).json();
    expect(overview.prices.INR).toMatchObject({ total: 245_000, currency: 'INR' });
    const page = overview.options[0];
    const started = await app.inject({
      method: 'POST',
      url: '/v1/me/sponsorships',
      headers,
      payload: { service: page.service.slug, ...(page.countryCode ? { country: page.countryCode } : {}), ...(page.city ? { city: page.city } : {}), currency: 'INR' },
    });
    expect(started.statusCode).toBe(200);
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 245_000, currency: 'INR' });
    const { checkout } = razorpay.charge(started.json().subscriptionId, 245_000);
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers, payload: checkout })).statusCode).toBe(204);
    const mine = (await app.inject({ url: '/v1/me/sponsorships', headers })).json().options.find((option: { mine: unknown }) => option.mine);
    expect(mine.mine).toMatchObject({ status: 'active', currency: 'INR' });
  });

  it('keeps dollar and rupee revenue apart for the admin', async () => {
    const { headers } = await liveCompany('Dollar Works');
    const { subscriptionId } = (await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, payload: {} })).json();
    const { checkout } = razorpay.charge(subscriptionId, 600);
    await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers, payload: checkout });

    const overview = (await app.inject({ url: '/v1/admin/overview', headers: admin })).json();
    expect(overview.revenue).toMatchObject({ monthTotal: 600, monthInvoices: 1, allTimeTotal: 600 });
    expect(overview.revenueInr).toMatchObject({ monthTotal: 297_000, monthInvoices: 2, allTimeTotal: 297_000 });

    const charts = (await app.inject({ url: '/v1/admin/analytics?days=30', headers: admin })).json();
    const money = charts.series.filter((series: { unit: string }) => series.unit === 'cents');
    expect(money.map((series: { key: string; currency: string; total: number }) => [series.key, series.currency, series.total])).toEqual([
      ['revenue', 'USD', 600],
      ['revenue-inr', 'INR', 297_000],
    ]);

    const settings = (await app.inject({ url: '/v1/admin/settings/billing', headers: admin })).json();
    expect(settings.plans.map((plan: { key: string; currency: string; total: number }) => `${plan.key} ${plan.currency} ${plan.total}`)).toEqual([
      'verified-monthly USD 600',
      'verified-monthly INR 52000',
      'verified-yearly USD 5900',
      'verified-yearly INR 499900',
      'sponsor-monthly USD 2900',
      'sponsor-monthly INR 245000',
    ]);
    expect(settings.plans.find((plan: { key: string; currency: string }) => plan.key === 'verified-monthly' && plan.currency === 'INR').planId).toMatch(/^plan_/);

    const report = await app.inject({ url: '/v1/admin/export/payments?format=csv', headers: admin });
    expect(report.statusCode).toBe(200);
    expect(report.body).toContain('Currency');
    expect(report.body).toContain('INR');
  });
});
