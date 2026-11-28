import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../../lib/errors.js';

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret?: string;
  /** Tests and local runs point this at a stand-in server. */
  apiUrl?: string;
}

export interface RazorpaySubscription {
  id: string;
  status: string;
  current_start: number | null;
  current_end: number | null;
  ended_at?: number | null;
}

export interface RazorpayPayment {
  id: string;
  amount: number;
  currency: string;
  status: string;
  created_at: number;
  /** upi, card, netbanking, emandate, wallet. */
  method?: string;
  international?: boolean;
  card?: { international?: boolean } | null;
}

/** The few Razorpay API calls the Verified plan needs. */
export class RazorpayClient {
  private readonly apiUrl: string;

  constructor(
    readonly config: RazorpayConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.apiUrl = (config.apiUrl ?? 'https://api.razorpay.com').replace(/\/+$/, '');
  }

  /** `amount` is in the currency's smallest unit (paise, cents). */
  createPlan(body: { name: string; amount: number; currency: string; description: string; period: 'monthly' | 'yearly' }): Promise<{ id: string }> {
    return this.call('POST', '/v1/plans', {
      period: body.period,
      interval: 1,
      item: { name: body.name, amount: body.amount, currency: body.currency, description: body.description },
    });
  }

  /** `totalCount` is how many charges Razorpay may take; the company can cancel at any time. */
  createSubscription(planId: string, totalCount: number, notes: Record<string, string>): Promise<RazorpaySubscription> {
    return this.call('POST', '/v1/subscriptions', { plan_id: planId, total_count: totalCount, customer_notify: 1, notes });
  }

  getSubscription(id: string): Promise<RazorpaySubscription> {
    return this.call('GET', `/v1/subscriptions/${encodeURIComponent(id)}`);
  }

  cancelSubscription(id: string): Promise<RazorpaySubscription> {
    return this.call('POST', `/v1/subscriptions/${encodeURIComponent(id)}/cancel`, { cancel_at_cycle_end: 1 });
  }

  getPayment(id: string): Promise<RazorpayPayment> {
    return this.call('GET', `/v1/payments/${encodeURIComponent(id)}`);
  }

  /**
   * Whether this account (and key mode) knows a subscription or payment. Live keys cannot see
   * test-mode ids, so false means it was made with the other keys. Network trouble throws.
   */
  async exists(kind: 'subscriptions' | 'payments', id: string): Promise<boolean> {
    const res = await this.fetchFn(`${this.apiUrl}/v1/${kind}/${encodeURIComponent(id)}`, {
      method: 'GET',
      headers: { authorization: `Basic ${Buffer.from(`${this.config.keyId}:${this.config.keySecret}`).toString('base64')}` },
      signal: AbortSignal.timeout(15_000),
    });
    await res.body?.cancel().catch(() => undefined);
    if (res.ok) return true;
    // Razorpay answers an unknown id with 400 ("The id provided does not exist") or 404.
    if (res.status === 400 || res.status === 404) return false;
    throw new HttpError(502, 'PAYMENT_PROVIDER_ERROR', `Razorpay answered ${res.status} when checking ${kind}/${id}`);
  }

  /** Checkout returns this signature after the first payment of a subscription. */
  checkoutSignatureValid(paymentId: string, subscriptionId: string, signature: string): boolean {
    return safeEqual(hmac(this.config.keySecret, `${paymentId}|${subscriptionId}`), signature);
  }

  webhookSignatureValid(rawBody: string, signature: string): boolean {
    return Boolean(this.config.webhookSecret) && safeEqual(hmac(this.config.webhookSecret ?? '', rawBody), signature);
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await this.fetchFn(`${this.apiUrl}${path}`, {
      method,
      headers: {
        authorization: `Basic ${Buffer.from(`${this.config.keyId}:${this.config.keySecret}`).toString('base64')}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json().catch(() => null)) as (T & { error?: { description?: string } }) | null;
    if (!res.ok || !data) {
      throw new HttpError(502, 'PAYMENT_PROVIDER_ERROR', data?.error?.description ?? 'The payment provider did not respond. Please try again.');
    }
    return data;
  }
}

const hmac = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('hex');

function safeEqual(expected: string, given: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
