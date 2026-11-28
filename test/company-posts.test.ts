import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { ADMIN_KEY, applicationPayload, asUser, setupApp, teardown } from './helpers.js';

const KEY_SECRET = 'rzp-orders-secret';
const admin = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'editor@accelfied.test' };

/** Stand-in for Razorpay Orders: create an order, pay it, read payments back. */
class FakeOrders {
  orders = new Map<string, { id: string; amount: number; currency: string; status: string; receipt: string }>();
  payments = new Map<string, { id: string; order_id: string; amount: number; currency: string; status: string; created_at: number }>();
  private seq = 0;

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (init?.method === 'POST' && url.pathname === '/v1/orders') {
      const body = JSON.parse(String(init.body));
      const order = { id: this.id('order'), amount: body.amount, currency: body.currency, status: 'created', receipt: body.receipt };
      this.orders.set(order.id, order);
      return json(order);
    }
    const orderPayments = url.pathname.match(/^\/v1\/orders\/([^/]+)\/payments$/);
    if (orderPayments) return json({ items: [...this.payments.values()].filter((p) => p.order_id === orderPayments[1]) });
    const pay = url.pathname.match(/^\/v1\/payments\/([^/]+)$/);
    if (pay) return this.payments.has(pay[1] ?? '') ? json(this.payments.get(pay[1] ?? '')) : json({ error: { description: 'not found' } }, 404);
    return json({ error: { description: 'unknown route' } }, 404);
  };

  /** What Checkout does: takes the money and returns a signed result. */
  pay(orderId: string, status = 'captured') {
    const order = this.orders.get(orderId);
    if (!order) throw new Error('no order');
    const payment = { id: this.id('pay'), order_id: orderId, amount: order.amount, currency: order.currency, status, created_at: Math.floor(Date.now() / 1000) };
    this.payments.set(payment.id, payment);
    return {
      razorpay_order_id: orderId,
      razorpay_payment_id: payment.id,
      razorpay_signature: createHmac('sha256', KEY_SECRET).update(`${orderId}|${payment.id}`).digest('hex'),
    };
  }

  private id(prefix: string) {
    this.seq += 1;
    return `${prefix}_t${String(this.seq).padStart(6, '0')}`;
  }
}

const razorpay = new FakeOrders();
let app: FastifyInstance;
let services: Services;

beforeAll(async () => {
  ({ app, services } = await setupApp({
    razorpay: { keyId: 'rzp_test_key', keySecret: KEY_SECRET },
    razorpayFetch: razorpay.fetch,
    seller: { legalName: 'Accelfied Pvt Ltd', gstin: '08AAACA1234A1Z5', address: 'Jaipur, Rajasthan' },
  }));
});

afterAll(async () => {
  await teardown(app, services);
});

async function owner(email: string, name: string, publish = true) {
  const headers = await asUser(app, email, 'provider');
  const created = await app.inject({
    method: 'POST',
    url: '/v1/companies/applications',
    headers,
    payload: applicationPayload({ name, website: `https://${name.toLowerCase().replace(/\W+/g, '')}.example.com` }),
  });
  expect(created.statusCode).toBe(201);
  const { id, slug } = created.json<{ id: string; slug: string }>();
  if (publish) await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
  return { headers, id, slug };
}

const words = (count: number) => Array.from({ length: count }, (_, i) => `word${i}`).join(' ');
const draft = (overrides: Record<string, unknown> = {}) => ({
  title: 'How we cut app launch time in half for a Jaipur retailer',
  excerpt: 'Five changes that took a retail app from idea to store in eight weeks.',
  body: `## Where we started\n\n${words(200)}`,
  tags: ['Mobile Apps', 'Retail'],
  ...overrides,
});

describe('Company blog posts', () => {
  it('runs from draft to payment to approval, and the post goes live on the blog', async () => {
    const { headers, slug } = await owner('writer@lumen.example.com', 'Lumen Apps');

    const overview = (await app.inject({ url: '/v1/me/company-posts', headers })).json();
    expect(overview).toMatchObject({ enabled: true, reviewHours: 72, price: { total: 100, taxable: 85, gst: 15, currency: 'USD' }, posts: [] });

    // Too short to send.
    expect((await app.inject({ method: 'POST', url: '/v1/me/company-posts', headers, payload: draft({ body: words(20) }) })).statusCode).toBe(400);

    const created = await app.inject({ method: 'POST', url: '/v1/me/company-posts', headers, payload: draft() });
    expect(created.statusCode).toBe(201);
    const { id } = created.json<{ id: string }>();

    // Drafts can be edited.
    const edited = await app.inject({ method: 'PUT', url: `/v1/me/company-posts/${id}`, headers, payload: draft({ title: 'How we cut app launch time in half' }) });
    expect(edited.statusCode).toBe(204);

    const checkout = await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/checkout`, headers });
    expect(checkout.statusCode).toBe(200);
    const order = checkout.json<{ orderId: string; keyId: string; amount: number; currency: string }>();
    expect(order).toMatchObject({ keyId: 'rzp_test_key', amount: 100, currency: 'USD' });

    const paid = razorpay.pay(order.orderId);
    const forged = await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/confirm`, headers, payload: { ...paid, razorpay_signature: 'bad' } });
    expect(forged.statusCode).toBe(400);
    const confirmed = await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/confirm`, headers, payload: paid });
    expect(confirmed.statusCode).toBe(200);
    const post = confirmed.json().post;
    expect(post).toMatchObject({ status: 'pending', paid: true });
    expect(new Date(post.liveBy).getTime() - new Date(post.submittedAt).getTime()).toBe(72 * 3600_000);
    // Confirming twice changes nothing and makes no second invoice.
    expect((await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/confirm`, headers, payload: paid })).statusCode).toBe(200);

    // The GST invoice shows in Billing.
    const billing = (await app.inject({ url: '/v1/me/billing', headers })).json();
    expect(billing.invoices).toHaveLength(1);
    expect(billing.invoices[0]).toMatchObject({ total: 100, currency: 'USD', description: 'Company blog post: How we cut app launch time in half' });

    // Locked while our team reviews it.
    expect((await app.inject({ method: 'PUT', url: `/v1/me/company-posts/${id}`, headers, payload: draft() })).statusCode).toBe(409);
    expect((await app.inject({ method: 'DELETE', url: `/v1/me/company-posts/${id}`, headers })).statusCode).toBe(409);

    // Not on the blog yet.
    expect((await app.inject({ url: '/v1/blog' })).json().items).toHaveLength(0);

    // Our team sees it in the queue.
    const queue = (await app.inject({ url: '/v1/admin/company-posts?status=pending', headers: admin })).json();
    expect(queue.total).toBe(1);
    expect(queue.items[0]).toMatchObject({ id, company: { slug, name: 'Lumen Apps' }, payment: { amount: 100, currency: 'USD' } });
    expect((await app.inject({ url: '/v1/admin/company-posts/count', headers: admin })).json()).toEqual({ pending: 1 });

    const approved = await app.inject({
      method: 'PATCH',
      url: `/v1/admin/company-posts/${id}`,
      headers: admin,
      payload: { status: 'published', seoTitle: 'Cut app launch time in half', seoDescription: 'Five changes from a Jaipur retail app.' },
    });
    expect(approved.statusCode).toBe(200);
    const { blogSlug } = approved.json<{ blogSlug: string }>();
    expect(blogSlug).toBe('how-we-cut-app-launch-time-in-half');
    // Approving twice does not make a second blog post.
    expect((await app.inject({ method: 'PATCH', url: `/v1/admin/company-posts/${id}`, headers: admin, payload: { status: 'published' } })).statusCode).toBe(409);

    const live = await app.inject({ url: `/v1/blog/${blogSlug}` });
    expect(live.statusCode).toBe(200);
    expect(live.json()).toMatchObject({
      title: 'How we cut app launch time in half',
      kind: 'company-feature',
      authorName: 'Lumen Apps',
      company: { slug, name: 'Lumen Apps' },
      tags: ['mobile apps', 'retail'],
      seoTitle: 'Cut app launch time in half',
    });
    const mine = (await app.inject({ url: '/v1/me/company-posts', headers })).json().posts;
    expect(mine[0]).toMatchObject({ status: 'published', blogSlug });
  });

  it('sends a post back with a note, and the company fixes it and sends it again without paying twice', async () => {
    const { headers } = await owner('writer@harbor.example.com', 'Harbor Digital');
    const { id } = (await app.inject({ method: 'POST', url: '/v1/me/company-posts', headers, payload: draft({ title: 'Choosing a web stack for a small business' }) })).json();
    const { orderId } = (await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/checkout`, headers })).json();
    await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/confirm`, headers, payload: razorpay.pay(orderId) });

    expect((await app.inject({ method: 'PATCH', url: `/v1/admin/company-posts/${id}`, headers: admin, payload: { status: 'rejected', note: '' } })).statusCode).toBe(400);
    const rejected = await app.inject({ method: 'PATCH', url: `/v1/admin/company-posts/${id}`, headers: admin, payload: { status: 'rejected', note: 'Remove the price list links.' } });
    expect(rejected.statusCode).toBe(200);

    let post = (await app.inject({ url: `/v1/me/company-posts/${id}`, headers })).json().post;
    expect(post).toMatchObject({ status: 'rejected', reviewNote: 'Remove the price list links.', paid: true });

    expect((await app.inject({ method: 'PUT', url: `/v1/me/company-posts/${id}`, headers, payload: draft({ title: 'Choosing a web stack for a small shop' }) })).statusCode).toBe(204);
    // A paid post cannot be paid again.
    expect((await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/checkout`, headers })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/resubmit`, headers })).statusCode).toBe(204);
    post = (await app.inject({ url: `/v1/me/company-posts/${id}`, headers })).json().post;
    expect(post).toMatchObject({ status: 'pending', title: 'Choosing a web stack for a small shop', reviewNote: '' });
    expect(razorpay.orders.size).toBeGreaterThan(0);
    const invoices = (await app.inject({ url: '/v1/me/billing', headers })).json().invoices;
    expect(invoices).toHaveLength(1);
  });

  it('picks up a payment made while the page was closed', async () => {
    const { headers } = await owner('writer@quill.example.com', 'Quill Works');
    const { id } = (await app.inject({ method: 'POST', url: '/v1/me/company-posts', headers, payload: draft() })).json();
    const { orderId } = (await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/checkout`, headers })).json();
    razorpay.pay(orderId);
    const post = (await app.inject({ url: `/v1/me/company-posts/${id}`, headers })).json().post;
    expect(post).toMatchObject({ status: 'pending', paid: true });
  });

  it('keeps companies to their own posts and needs a live listing to pay', async () => {
    const first = await owner('writer@atlas.example.com', 'Atlas Code');
    const other = await owner('writer@birch.example.com', 'Birch Labs', false);
    const { id } = (await app.inject({ method: 'POST', url: '/v1/me/company-posts', headers: first.headers, payload: draft() })).json();

    expect((await app.inject({ url: `/v1/me/company-posts/${id}`, headers: other.headers })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/v1/me/company-posts/${id}`, headers: other.headers })).statusCode).toBe(404);

    const own = (await app.inject({ method: 'POST', url: '/v1/me/company-posts', headers: other.headers, payload: draft() })).json();
    const blocked = await app.inject({ method: 'POST', url: `/v1/me/company-posts/${own.id}/checkout`, headers: other.headers });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toBe('LISTING_NOT_LIVE');

    // A client account without a company cannot write.
    const client = await asUser(app, 'client@nocompany.example.com');
    expect((await app.inject({ method: 'POST', url: '/v1/me/company-posts', headers: client, payload: draft() })).statusCode).toBe(404);
    expect((await app.inject({ url: '/v1/me/company-posts', headers: client })).json().company).toBeNull();

    // Unpaid drafts can be deleted.
    expect((await app.inject({ method: 'DELETE', url: `/v1/me/company-posts/${id}`, headers: first.headers })).statusCode).toBe(204);
    expect((await app.inject({ url: '/v1/me/company-posts' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/v1/admin/company-posts' })).statusCode).toBe(401);
  });

  it('charges ₹85 to a company paying in rupees and $1 to one paying in dollars', async () => {
    const { headers } = await owner('writer@kesar.example.com', 'Kesar Studio');
    const overview = (await app.inject({ url: '/v1/me/company-posts', headers })).json();
    expect(overview.price).toEqual({ total: 100, taxable: 85, gst: 15, currency: 'USD' });
    expect(overview.prices).toEqual({ USD: { total: 100, taxable: 85, gst: 15, currency: 'USD' }, INR: { total: 8_500, taxable: 7_203, gst: 1_297, currency: 'INR' } });
    const { id } = (await app.inject({ method: 'POST', url: '/v1/me/company-posts', headers, payload: draft() })).json<{ id: string }>();
    expect((await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/checkout`, headers, payload: { currency: 'EUR' } })).statusCode).toBe(400);
    // No body at all (an older website) still means dollars.
    const dollars = (await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/checkout`, headers })).json<{ amount: number; currency: string }>();
    expect(dollars).toMatchObject({ amount: 100, currency: 'USD' });
    const checkout = await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/checkout`, headers, payload: { currency: 'INR', buyerCountry: 'in' } });
    expect(checkout.statusCode).toBe(200);
    const order = checkout.json<{ orderId: string; amount: number; currency: string }>();
    expect(order).toMatchObject({ amount: 8_500, currency: 'INR' });
    const confirmed = await app.inject({ method: 'POST', url: `/v1/me/company-posts/${id}/confirm`, headers, payload: razorpay.pay(order.orderId) });
    expect(confirmed.json().post).toMatchObject({ status: 'pending', paid: true });
    const billing = (await app.inject({ url: '/v1/me/billing', headers })).json();
    expect(billing.invoices[0]).toMatchObject({ total: 8_500, currency: 'INR' });
  });
});
