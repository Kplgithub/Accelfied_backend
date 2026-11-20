import { SettingModel } from './billing.model.js';

/** Razorpay test keys start with rzp_test_; anything else takes real money. */
export type PaymentMode = 'live' | 'test';

export const modeOfKey = (keyId: string | null | undefined): PaymentMode => (keyId?.startsWith('rzp_test_') ? 'test' : 'live');

/**
 * GST invoice numbers run per Indian financial year (April to March): AF/2026-27/00001.
 * Test payments get their own series (TEST/2026-27/00001), so real invoices have no gaps.
 */
export async function nextInvoiceNumber(paidAt: Date, mode: PaymentMode): Promise<string> {
  const ist = new Date(paidAt.getTime() + 5.5 * 3600_000);
  const startYear = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  const fy = `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
  const live = mode === 'live';
  const counter = await SettingModel.findOneAndUpdate(
    { _id: live ? `invoice:${fy}` : `invoice-test:${fy}` },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  ).lean<{ seq: number }>();
  return `${live ? 'AF' : 'TEST'}/${fy}/${String(counter?.seq ?? 1).padStart(5, '0')}`;
}
