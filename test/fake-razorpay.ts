import { createHmac } from 'node:crypto';

/** In-memory stand-in for the parts of the Razorpay API the Verified plan uses. */
export class FakeRazorpay {
  plans: Array<{ id: string; amount: number; currency: string; period: string }> = [];
  subscriptions = new Map<string, { id: string; status: string; plan_id: string; total_count: number; current_start: number | null; current_end: number | null }>();
  payments = new Map<string, { id: string; amount: number; currency: string; status: string; created_at: number }>();
  private seq = 0;

  /** `idTag` keeps ids from two accounts (test and live keys) apart. */
  constructor(readonly keySecret: string, readonly webhookSecret: string, private readonly idTag = 'test') {}

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (init?.method === 'POST' && url.pathname === '/v1/plans') {
      const plan = { id: this.id('plan'), amount: body.item.amount, currency: body.item.currency, period: body.period };
      this.plans.push(plan);
      return json(plan);
    }
    if (init?.method === 'POST' && url.pathname === '/v1/subscriptions') {
      const sub = { id: this.id('sub'), status: 'created', plan_id: body.plan_id, total_count: body.total_count, current_start: null, current_end: null };
      this.subscriptions.set(sub.id, sub);
      return json(sub);
    }
    const sub = url.pathname.match(/^\/v1\/subscriptions\/([^/]+)(\/cancel)?$/);
    if (sub) {
      const found = this.subscriptions.get(sub[1] ?? '');
      if (!found) return json({ error: { description: 'not found' } }, 404);
      if (sub[2]) return json({ ...found, status: 'active' });
      return json(found);
    }
    const pay = url.pathname.match(/^\/v1\/payments\/([^/]+)$/);
    if (pay) return this.payments.has(pay[1] ?? '') ? json(this.payments.get(pay[1] ?? '')) : json({ error: { description: 'not found' } }, 404);
    return json({ error: { description: 'unknown route' } }, 404);
  };

  /** What Checkout does: charges the first month and returns a signed result. */
  charge(subscriptionId: string, amount: number) {
    const sub = this.subscriptions.get(subscriptionId);
    if (!sub) throw new Error('no subscription');
    const now = Math.floor(Date.now() / 1000);
    sub.status = 'active';
    sub.current_start = sub.current_end ?? now;
    const plan = this.plans.find((item) => item.id === sub.plan_id);
    sub.current_end = sub.current_start + (plan?.period === 'yearly' ? 365 : 30) * 86_400;
    const currency = plan?.currency ?? 'INR';
    const payment = { id: this.id('pay'), amount, currency, status: 'captured', created_at: now };
    this.payments.set(payment.id, payment);
    return {
      payment,
      checkout: {
        razorpay_payment_id: payment.id,
        razorpay_subscription_id: subscriptionId,
        razorpay_signature: createHmac('sha256', this.keySecret).update(`${payment.id}|${subscriptionId}`).digest('hex'),
      },
    };
  }

  webhook(event: string, subscriptionId: string, payment?: { id: string; amount: number; currency?: string; created_at: number }) {
    const body = JSON.stringify({
      event,
      payload: { subscription: { entity: this.subscriptions.get(subscriptionId) }, ...(payment ? { payment: { entity: { currency: 'USD', ...payment, status: 'captured' } } } : {}) },
    });
    return { body, signature: createHmac('sha256', this.webhookSecret).update(body).digest('hex') };
  }

  private id(prefix: string) {
    this.seq += 1;
    return `${prefix}_${this.idTag}${String(this.seq).padStart(6, '0')}`;
  }
}
