import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { DEFAULT_PRICES, mergePrices, PriceBook } from '../src/modules/billing/price-book.js';
import { FakeRazorpay } from './fake-razorpay.js';
import { ADMIN_KEY, applicationPayload, asUser, setupApp, teardown } from './helpers.js';

const admin = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'owner@accelfied.test' };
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
  const headers = await asUser(app, `owner${seq}@country.example.com`, 'provider');
  const created = await app.inject({
    method: 'POST',
    url: '/v1/companies/applications',
    headers,
    payload: applicationPayload({ name, website: `https://country${seq}.example.com` }),
  });
  const { id } = created.json<{ id: string }>();
  await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
  return { headers };
}

const subscribe = (headers: Record<string, string>, payload?: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, ...(payload ? { payload } : {}) });

const allPrices = (overrides: Partial<Record<keyof typeof DEFAULT_PRICES, { USD: number; INR: number }>> = {}) => ({ prices: { ...DEFAULT_PRICES, ...overrides } });

describe('Prices by country: rupees in India, dollars elsewhere', () => {
  it('lists every price in both currencies for the website', async () => {
    const res = await app.inject({ url: '/v1/billing/plans' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    // Older websites read `plans`, in dollars.
    expect(body.plans['verified-monthly']).toMatchObject({ total: 600, currency: 'USD' });
    expect(body.prices).toEqual(DEFAULT_PRICES);
  });

  it('charges ₹520 a month to a company paying in rupees, by UPI Autopay, and renews in rupees', async () => {
    const { headers } = await liveCompany('Rupee Works');
    const overview = (await app.inject({ url: '/v1/me/billing', headers })).json();
    expect(overview.prices.INR.monthly).toMatchObject({ total: 52_000, taxable: 44_068, gst: 7_932, currency: 'INR' });
    expect(overview.prices.INR.yearly).toMatchObject({ total: 499_900, currency: 'INR' });
    expect(overview.prices.USD.monthly).toMatchObject({ total: 600, currency: 'USD' });
    expect(overview.company.countryCode).toBe('IN');

    const started = (await subscribe(headers, { interval: 'monthly', currency: 'INR', buyerCountry: 'IN' })).json<{ subscriptionId: string }>();
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 52_000, currency: 'INR', period: 'monthly' });
    // Pressing Pay again reuses the unpaid checkout.
    expect((await subscribe(headers, { interval: 'monthly', currency: 'INR', buyerCountry: 'IN' })).json().subscriptionId).toBe(started.subscriptionId);

    const { checkout } = razorpay.charge(started.subscriptionId, 52_000, { method: 'upi' });
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers, payload: checkout })).statusCode).toBe(204);
    const after = (await app.inject({ url: '/v1/me/billing', headers })).json();
    expect(after.subscription).toMatchObject({ status: 'active', currency: 'INR', interval: 'monthly', amount: 52_000 });
    expect(after.invoices[0]).toMatchObject({ total: 52_000, currency: 'INR', method: 'upi', description: 'Verified plan, monthly' });

    // Next month Razorpay takes the autopay charge and tells us by webhook.
    const renewal = razorpay.charge(started.subscriptionId, 52_000, { method: 'upi' });
    const hook = razorpay.webhook('subscription.charged', started.subscriptionId, renewal.payment);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhooks/razorpay',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': hook.signature },
      payload: hook.body,
    });
    expect(res.statusCode).toBe(200);
    const invoices = (await app.inject({ url: '/v1/me/billing', headers })).json().invoices;
    expect(invoices).toHaveLength(2);
    expect(invoices.every((invoice: { currency: string; total: number }) => invoice.currency === 'INR' && invoice.total === 52_000)).toBe(true);
  });

  it('charges $6 a month to a company paying in dollars, and dollars when the website sends nothing', async () => {
    const { headers } = await liveCompany('Dollar Works');
    expect((await subscribe(headers, { currency: 'EUR' })).statusCode).toBe(400);
    // A country the website could not read is ignored, never an error.
    const started = (await subscribe(headers, { interval: 'monthly', currency: 'USD', buyerCountry: 'not-a-country' })).json<{ subscriptionId: string }>();
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 600, currency: 'USD' });
    const { checkout } = razorpay.charge(started.subscriptionId, 600, { method: 'card', international: true });
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers, payload: checkout })).statusCode).toBe(204);
    const after = (await app.inject({ url: '/v1/me/billing', headers })).json();
    expect(after.invoices[0]).toMatchObject({ total: 600, currency: 'USD', method: 'card' });

    const { headers: other } = await liveCompany('No Body Works');
    await subscribe(other);
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 600, currency: 'USD' });
  });

  it('lets the admin set every price in both currencies, and keeps running plans at their old price', async () => {
    // Too low, too high or missing items are refused.
    const low = await app.inject({ method: 'PUT', url: '/v1/admin/settings/billing', headers: admin, payload: allPrices({ 'verified-monthly': { USD: 600, INR: 50 } }) });
    expect(low.statusCode).toBe(400);
    const missing = await app.inject({ method: 'PUT', url: '/v1/admin/settings/billing', headers: admin, payload: { prices: { 'verified-monthly': { USD: 600, INR: 52_000 } } } });
    expect(missing.statusCode).toBe(400);
    // The old dollars-only body from an older admin panel is refused, not half-saved.
    expect((await app.inject({ method: 'PUT', url: '/v1/admin/settings/billing', headers: admin, payload: { 'verified-monthly': 700 } })).statusCode).toBe(400);

    // A company starts checkout in rupees but does not pay yet.
    const { headers: waiting } = await liveCompany('Waiting Works');
    const oldCheckout = (await subscribe(waiting, { currency: 'INR' })).json<{ subscriptionId: string }>();

    const saved = await app.inject({
      method: 'PUT',
      url: '/v1/admin/settings/billing',
      headers: admin,
      payload: allPrices({ 'verified-monthly': { USD: 600, INR: 49_900 }, 'company-post': { USD: 150, INR: 9_900 } }),
    });
    expect(saved.statusCode).toBe(204);

    const settings = (await app.inject({ url: '/v1/admin/settings/billing', headers: admin })).json();
    expect(settings.prices['verified-monthly']).toEqual({ USD: 600, INR: 49_900 });
    expect(settings.priceChanges.slice(0, 3)).toEqual([
      expect.objectContaining({ item: 'verified-monthly', currency: 'INR', from: 52_000, to: 49_900, by: 'owner@accelfied.test' }),
      expect.objectContaining({ item: 'company-post', currency: 'USD', from: 100, to: 150 }),
      expect.objectContaining({ item: 'company-post', currency: 'INR', from: 8_500, to: 9_900 }),
    ]);
    expect(settings.plans.map((plan: { key: string; currency: string; total: number }) => `${plan.key} ${plan.currency} ${plan.total}`)).toEqual([
      'verified-monthly USD 600',
      'verified-monthly INR 49900',
      'verified-yearly USD 5900',
      'verified-yearly INR 499900',
      'sponsor-monthly USD 2900',
      'sponsor-monthly INR 245000',
    ]);

    // The website sees the new price at once.
    expect((await app.inject({ url: '/v1/billing/plans' })).json().prices['verified-monthly'].INR).toBe(49_900);

    // Pressing Pay again after the change gets the new price, not the old unpaid checkout.
    const fresh = (await subscribe(waiting, { currency: 'INR' })).json<{ subscriptionId: string }>();
    expect(fresh.subscriptionId).not.toBe(oldCheckout.subscriptionId);
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 49_900, currency: 'INR', period: 'monthly' });

    // Saving the same prices again adds nothing to the history.
    await app.inject({ method: 'PUT', url: '/v1/admin/settings/billing', headers: admin, payload: allPrices({ 'verified-monthly': { USD: 600, INR: 49_900 }, 'company-post': { USD: 150, INR: 9_900 } }) });
    expect((await app.inject({ url: '/v1/admin/settings/billing', headers: admin })).json().priceChanges).toHaveLength(settings.priceChanges.length);

    // Put the first prices back for the tests below.
    await app.inject({ method: 'PUT', url: '/v1/admin/settings/billing', headers: admin, payload: allPrices() });
  });

  it('charges a sponsored place ₹2,450 a month in rupees', async () => {
    const { headers } = await liveCompany('Rupee Ads');
    const overview = (await app.inject({ url: '/v1/me/sponsorships', headers })).json();
    expect(overview.plan).toMatchObject({ total: 2_900, currency: 'USD' });
    expect(overview.prices.INR).toMatchObject({ total: 245_000, currency: 'INR' });
    const page = overview.options[0];
    const started = await app.inject({
      method: 'POST',
      url: '/v1/me/sponsorships',
      headers,
      payload: { service: page.service.slug, ...(page.countryCode ? { country: page.countryCode } : {}), ...(page.city ? { city: page.city } : {}), currency: 'INR', buyerCountry: 'IN' },
    });
    expect(started.statusCode).toBe(200);
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 245_000, currency: 'INR' });
    const { checkout } = razorpay.charge(started.json().subscriptionId, 245_000, { method: 'netbanking' });
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers, payload: checkout })).statusCode).toBe(204);
    const mine = (await app.inject({ url: '/v1/me/sponsorships', headers })).json().options.find((option: { mine: unknown }) => option.mine);
    expect(mine.mine).toMatchObject({ status: 'active', currency: 'INR' });
  });

  it('shows the admin where payments came from: by currency, country and method, never mixed', async () => {
    // A blog post paid by one-time UPI, from India.
    const { headers } = await liveCompany('Rupee Writers');
    const { id } = (
      await app.inject({
        method: 'POST',
        url: '/v1/me/company-posts',
        headers,
        payload: {
          title: 'How we ship mobile apps every two weeks in Pune',
          excerpt: 'The release routine that keeps our clients and their users happy.',
          body: `## Our routine\n\n${'We plan, build and test every release with the client in the room. '.repeat(30)}`,
          tags: ['Mobile Apps'],
        },
      })
    ).json<{ id: string }>();
    const order = (await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/checkout`, headers, payload: { currency: 'INR', buyerCountry: 'IN' } })).json<{ orderId: string }>();
    // The website reports the window opening, then the payment.
    const track = (event: string) => app.inject({ method: 'POST', url: '/v1/me/payment-activity', headers, payload: { ref: order.orderId, event } });
    expect((await track('opened')).statusCode).toBe(204);
    const paid = await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/confirm`, headers, payload: razorpay.payOrder(order.orderId, { method: 'upi' }) });
    expect(paid.statusCode).toBe(200);
    expect((await track('paid')).statusCode).toBe(204);

    // A sponsored place started in dollars from the United States, paid by an international card.
    const { headers: us } = await liveCompany('Dollar Ads Abroad');
    const page = (await app.inject({ url: '/v1/me/sponsorships', headers: us })).json().options[0];
    const started = await app.inject({
      method: 'POST',
      url: '/v1/me/sponsorships',
      headers: us,
      payload: { service: page.service.slug, ...(page.countryCode ? { country: page.countryCode } : {}), ...(page.city ? { city: page.city } : {}), currency: 'USD', buyerCountry: 'US' },
    });
    const charged = razorpay.charge(started.json().subscriptionId, 2_900, { method: 'card', international: true });
    expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers: us, payload: charged.checkout })).statusCode).toBe(204);

    const summary = (await app.inject({ url: '/v1/admin/payment-activity/summary?range=month', headers: admin })).json();
    // Rupees: 2 x ₹520 (Rupee Works), ₹2,450 (sponsor), ₹85 (post). Dollars: $6 (Dollar Works), $29 (sponsor abroad).
    expect(summary.revenue).toMatchObject({ total: 3_500, inr: 52_000 * 2 + 245_000 + 8_500, payments: { USD: 2, INR: 4 } });
    const monthly = summary.plans.find((plan: { key: string }) => plan.key === 'verified-monthly');
    expect(monthly).toMatchObject({ prices: { USD: 600, INR: 52_000 }, revenueBy: { USD: 600, INR: 104_000 }, paymentsBy: { USD: 1, INR: 2 } });
    const post = summary.plans.find((plan: { key: string }) => plan.key === 'blog-post');
    expect(post).toMatchObject({ prices: { USD: 100, INR: 8_500 }, revenueBy: { USD: 0, INR: 8_500 } });

    // India first. Payments with no country noted show apart, not guessed.
    expect(summary.byCountry[0]).toMatchObject({ country: 'IN', payments: 4, totals: { INR: 357_500, USD: 0 } });
    expect(summary.byCountry).toContainEqual(expect.objectContaining({ country: 'US', payments: 1, totals: { USD: 2_900, INR: 0 } }));
    expect(summary.byCountry).toContainEqual(expect.objectContaining({ country: '', payments: 1, totals: { USD: 600, INR: 0 } }));

    const method = (name: string) => summary.byMethod.find((row: { method: string }) => row.method === name);
    expect(method('upi-autopay')).toMatchObject({ payments: 2, totals: { INR: 104_000, USD: 0 } });
    expect(method('upi')).toMatchObject({ payments: 1, totals: { INR: 8_500, USD: 0 } });
    expect(method('card')).toMatchObject({ payments: 2, international: 2, totals: { USD: 3_500, INR: 0 } });
    expect(method('netbanking')).toMatchObject({ payments: 1, totals: { INR: 245_000, USD: 0 } });

    // India only, and outside India only.
    const india = (await app.inject({ url: '/v1/admin/payment-activity/summary?range=month&region=in', headers: admin })).json();
    expect(india.revenue).toMatchObject({ total: 0, inr: 357_500 });
    const abroad = (await app.inject({ url: '/v1/admin/payment-activity/summary?range=all&region=abroad', headers: admin })).json();
    expect(abroad.revenue).toMatchObject({ total: 3_500, inr: 0 });

    // The list of checkouts filters by currency, country and method.
    const list = (query: string) => app.inject({ url: `/v1/admin/payment-activity/attempts?${query}`, headers: admin }).then((res) => res.json());
    const rupees = await list('currency=INR');
    expect(rupees.items).toHaveLength(3);
    expect(rupees.items.find((row: { product: string }) => row.product === 'blog-post')).toMatchObject({ country: 'IN', method: 'upi', status: 'paid', amount: 8_500 });
    expect(rupees.items.every((row: { currency: string }) => row.currency === 'INR')).toBe(true);
    const autopay = await list('method=upi-autopay');
    expect(autopay.items).toHaveLength(1);
    expect(autopay.items[0]).toMatchObject({ currency: 'INR', country: 'IN', method: 'upi-autopay', status: 'paid' });
    const fromUs = await list('country=us');
    expect(fromUs.items).toHaveLength(1);
    expect(fromUs.items[0]).toMatchObject({ product: 'sponsor', method: 'card', international: true });
    expect((await app.inject({ url: '/v1/admin/payment-activity/attempts?method=crypto', headers: admin })).statusCode).toBe(400);
  });
});

describe('Price book', () => {
  it('uses the default for any saved price that is missing or broken, one price at a time', () => {
    const merged = mergePrices({ 'verified-monthly': { USD: 700, INR: 'lots' }, 'company-post': { INR: -5 } }, { 'verified-yearly': 6_000 });
    expect(merged['verified-monthly']).toEqual({ USD: 700, INR: 52_000 });
    expect(merged['verified-yearly']).toEqual({ USD: 6_000, INR: 499_900 });
    expect(merged['company-post']).toEqual(DEFAULT_PRICES['company-post']);
    expect(mergePrices(null)).toEqual(DEFAULT_PRICES);
  });

  it('keeps checkout working with the last known prices when the database cannot be read', async () => {
    const errors: string[] = [];
    const book = new PriceBook((message) => errors.push(message));
    const known = await book.get();
    // Expire the cache, then break the read.
    (book as unknown as { cached: { until: number } }).cached.until = 0;
    const { SettingModel } = await import('../src/modules/billing/billing.model.js');
    const original = SettingModel.find.bind(SettingModel);
    (SettingModel as unknown as { find: unknown }).find = () => {
      throw new Error('database down');
    };
    try {
      expect(await book.get()).toEqual(known);
      expect(await new PriceBook(() => undefined).get()).toEqual(DEFAULT_PRICES);
    } finally {
      (SettingModel as unknown as { find: unknown }).find = original;
    }
    expect(errors).toHaveLength(1);
  });
});
