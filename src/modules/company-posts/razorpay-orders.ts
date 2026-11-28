import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../../lib/errors.js';
import type { RazorpayConfig } from '../billing/razorpay.js';

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
}

export interface RazorpayOrderPayment {
  id: string;
  order_id?: string | null;
  amount: number;
  currency: string;
  status: string;
  created_at: number;
  method?: string;
  international?: boolean;
  card?: { international?: boolean } | null;
}

/** One-time payments through Razorpay Orders, with the same keys as the Verified plan. */
export class RazorpayOrders {
  private readonly apiUrl: string;

  constructor(
    readonly config: RazorpayConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.apiUrl = (config.apiUrl ?? 'https://api.razorpay.com').replace(/\/+$/, '');
  }

  /** `amount` is in the currency's smallest unit. Payments on the order are captured automatically. */
  createOrder(body: { amount: number; currency: string; receipt: string; notes: Record<string, string> }): Promise<RazorpayOrder> {
    return this.call('POST', '/v1/orders', { ...body, payment_capture: 1 });
  }

  getPayment(id: string): Promise<RazorpayOrderPayment> {
    return this.call('GET', `/v1/payments/${encodeURIComponent(id)}`);
  }

  async orderPayments(orderId: string): Promise<RazorpayOrderPayment[]> {
    const data = await this.call<{ items?: RazorpayOrderPayment[] }>('GET', `/v1/orders/${encodeURIComponent(orderId)}/payments`);
    return data.items ?? [];
  }

  /** Checkout signs `order_id|payment_id` with the key secret. */
  signatureValid(orderId: string, paymentId: string, signature: string): boolean {
    const expected = Buffer.from(createHmac('sha256', this.config.keySecret).update(`${orderId}|${paymentId}`).digest('hex'));
    const given = Buffer.from(signature);
    return expected.length === given.length && timingSafeEqual(expected, given);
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
