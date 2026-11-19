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
  const headers = await asUser(app, `owner${seq}@plans.example.com`, 'provider');
  const created = await app.inject({
    method: 'POST',
    url: '/v1/companies/applications',
    headers,
    payload: applicationPayload({ name, website: `https://plans${seq}.example.com` }),
  });
  expect(created.statusCode).toBe(201);
  const { id, slug } = created.json<{ id: string; slug: string }>();
  await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
  return { headers, id, slug };
}

const webhook = (event: ReturnType<FakeRazorpay['webhook']>) =>
  app.inject({ method: 'POST', url: '/v1/webhooks/razorpay', headers: { 'content-type': 'application/json', 'x-razorpay-signature': event.signature }, payload: event.body });

async function pay(headers: Record<string, string>, subscriptionId: string, amount: number) {
  const { checkout } = razorpay.charge(subscriptionId, amount);
  expect((await app.inject({ method: 'POST', url: '/v1/me/billing/confirm', headers, payload: checkout })).statusCode).toBe(204);
}

const PUNE = { service: 'web-development', country: 'IN', city: 'Pune' };
const sponsoredInPune = async () =>
  (await app.inject({ url: '/v1/sponsored?service=web-development&country=IN&city=pune' })).json<{ items: Array<{ slug: string }> }>().items.map((c) => c.slug);

describe('Yearly Verified plan', () => {
  it('charges $59 a year on its own Razorpay plan and invoices it as yearly', async () => {
    const { headers } = await liveCompany('Yearly Works');
    const yearly = await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, payload: { interval: 'yearly' } });
    expect(yearly.statusCode).toBe(200);
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 5_900, currency: 'USD', period: 'yearly' });
    const { subscriptionId } = yearly.json<{ subscriptionId: string }>();
    expect(razorpay.subscriptions.get(subscriptionId)?.total_count).toBe(10);

    // Switching to monthly before paying starts a new subscription; switching back starts another.
    const monthly = (await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, payload: { interval: 'monthly' } })).json();
    expect(monthly.subscriptionId).not.toBe(subscriptionId);
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 600, period: 'monthly' });
    const again = (await app.inject({ method: 'POST', url: '/v1/me/billing/subscribe', headers, payload: { interval: 'yearly' } })).json();
    // The yearly Razorpay plan is made once and reused.
    expect(razorpay.plans.filter((plan) => plan.period === 'yearly')).toHaveLength(1);

    await pay(headers, again.subscriptionId, 5_900);
    const overview = (await app.inject({ url: '/v1/me/billing', headers })).json();
    expect(overview.subscription).toMatchObject({ status: 'active', interval: 'yearly' });
    expect(overview.invoices[0]).toMatchObject({ total: 5_900, description: 'Verified plan, yearly' });
    const invoice = (await app.inject({ url: `/v1/me/billing/invoices/${overview.invoices[0].id}`, headers })).json().invoice;
    expect(invoice).toMatchObject({ taxable: 5_000, igst: 900, total: 5_900 });

    const settings = (await app.inject({ url: '/v1/admin/settings/billing', headers: admin })).json();
    expect(settings.plans.filter((plan: { currency: string }) => plan.currency === 'USD').map((plan: { key: string; total: number }) => [plan.key, plan.total])).toEqual([
      ['verified-monthly', 600],
      ['verified-yearly', 5_900],
      ['sponsor-monthly', 2_900],
    ]);
  });
});

describe('Sponsored places', () => {
  it('lists the pages a company can sponsor and sells at most three places per page', async () => {
    const first = await liveCompany('Sponsor One');
    const overview = (await app.inject({ url: '/v1/me/sponsorships', headers: first.headers })).json();
    expect(overview.plan).toMatchObject({ total: 2_900, interval: 'monthly' });
    expect(overview.maxPerPage).toBe(3);
    const keys = overview.options.map((option: { pageKey: string }) => option.pageKey);
    expect(keys).toEqual(expect.arrayContaining(['web-development', 'web-development:IN', 'web-development:IN:pune', 'mobile-app-development:GB:london']));

    // Only pages for the company's own services and places.
    const elsewhere = await app.inject({ method: 'POST', url: '/v1/me/sponsorships', headers: first.headers, payload: { service: 'web-development', country: 'US' } });
    expect(elsewhere.statusCode).toBe(409);

    const started = await app.inject({ method: 'POST', url: '/v1/me/sponsorships', headers: first.headers, payload: PUNE });
    expect(started.statusCode).toBe(200);
    expect(razorpay.plans.at(-1)).toMatchObject({ amount: 2_900, period: 'monthly' });
    const firstSub: string = started.json().subscriptionId;
    expect(await sponsoredInPune()).toEqual([]);
    await pay(first.headers, firstSub, 2_900);
    expect(await sponsoredInPune()).toEqual([first.slug]);

    // A sponsorship is not the Verified plan.
    const billing = (await app.inject({ url: '/v1/me/billing', headers: first.headers })).json();
    expect(billing.subscription).toBeNull();
    expect(billing.invoices[0]).toMatchObject({ total: 2_900, description: 'Accelfied Sponsored listing: Web Development in Pune, monthly' });
    expect((await app.inject({ method: 'POST', url: '/v1/me/sponsorships', headers: first.headers, payload: PUNE })).statusCode).toBe(409);

    // Two more companies take the other places. A company that opened checkout holds its place while it pays.
    const second = await liveCompany('Sponsor Two');
    const third = await liveCompany('Sponsor Three');
    const fourth = await liveCompany('Sponsor Four');
    const secondSub = (await app.inject({ method: 'POST', url: '/v1/me/sponsorships', headers: second.headers, payload: PUNE })).json().subscriptionId;
    await pay(second.headers, secondSub, 2_900);
    const thirdStart = await app.inject({ method: 'POST', url: '/v1/me/sponsorships', headers: third.headers, payload: PUNE });
    expect(thirdStart.statusCode).toBe(200);
    const full = await app.inject({ method: 'POST', url: '/v1/me/sponsorships', headers: fourth.headers, payload: PUNE });
    expect(full.statusCode).toBe(409);
    expect(full.json().message).toMatch(/All 3 sponsored places/);
    const fourthView = (await app.inject({ url: '/v1/me/sponsorships', headers: fourth.headers })).json();
    expect(fourthView.options.find((option: { pageKey: string }) => option.pageKey === 'web-development:IN:pune')).toMatchObject({ taken: 3, mine: null });
    // Other pages are still open.
    expect((await app.inject({ method: 'POST', url: '/v1/me/sponsorships', headers: fourth.headers, payload: { service: 'web-development', country: 'IN' } })).statusCode).toBe(200);

    expect(await sponsoredInPune()).toEqual([first.slug, second.slug]);
    const active = (await app.inject({ url: '/v1/admin/sponsorships', headers: admin })).json();
    expect(active.items).toHaveLength(2);
    expect(active.items[0]).toMatchObject({ pageKey: 'web-development:IN:pune', pageLabel: 'Web Development in Pune' });

    // Cancelling keeps the place until the paid month ends; a stopped subscription frees it.
    expect((await app.inject({ method: 'POST', url: '/v1/me/sponsorships/cancel', headers: first.headers, payload: { pageKey: 'web-development:IN:pune' } })).statusCode).toBe(204);
    const mine = (await app.inject({ url: '/v1/me/sponsorships', headers: first.headers })).json();
    expect(mine.options.find((option: { pageKey: string }) => option.pageKey === 'web-development:IN:pune').mine).toMatchObject({ status: 'active', cancelAtCycleEnd: true });
    razorpay.subscriptions.get(firstSub)!.status = 'cancelled';
    expect((await webhook(razorpay.webhook('subscription.cancelled', firstSub))).statusCode).toBe(200);
    expect(await sponsoredInPune()).toEqual([second.slug]);

    // Paying companies on the admin overview count the Verified plan only (the yearly company above).
    const totals = (await app.inject({ url: '/v1/admin/overview', headers: admin })).json();
    expect(totals.totals.payingCompanies).toBe(1);
  });
});

describe('Premier Verified', () => {
  it('needs the Verified badge, 10 published reviews and an average of 4.5', async () => {
    const { isPremier } = await import('../src/modules/companies/company.dto.js');
    const rating = (count: number, average: number) => ({ count, average }) as never;
    expect(isPremier({ verified: true, rating: rating(10, 4.5) })).toBe(true);
    expect(isPremier({ verified: true, rating: rating(10, 4.46) })).toBe(true); // shown as 4.5
    expect(isPremier({ verified: true, rating: rating(9, 5) })).toBe(false);
    expect(isPremier({ verified: true, rating: rating(40, 4.4) })).toBe(false);
    expect(isPremier({ verified: false, rating: rating(40, 5) })).toBe(false);
  });
});
