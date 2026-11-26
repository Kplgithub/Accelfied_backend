import { z } from 'zod';
import { INTERVALS } from './billing.model.js';

/**
 * Every new payment is charged in US dollars. `INR` is still accepted from a website
 * built before dollars-only, so its checkout keeps working, but it is charged in dollars too.
 */
export const currencyField = z
  .enum(['USD', 'INR'])
  .default('USD')
  .transform((): 'USD' => 'USD');

/** The website may send no body at all: that means the monthly plan in dollars. */
export const subscribeBody = z.preprocess((value) => value ?? {}, z.object({ interval: z.enum(INTERVALS).default('monthly'), currency: currencyField }));

export const confirmBody = z.object({
  razorpay_payment_id: z.string().min(1).max(100),
  razorpay_subscription_id: z.string().min(1).max(100),
  razorpay_signature: z.string().min(1).max(200),
});
export type ConfirmBody = z.infer<typeof confirmBody>;

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export const verificationBody = z.object({
  legalName: z.string().trim().min(2).max(200),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((value) => value === '' || GSTIN.test(value), 'Enter a valid 15-character GSTIN')
    .default(''),
  registrationNumber: z.string().trim().max(60).default(''),
  pan: z.string().trim().toUpperCase().regex(PAN, 'Enter a valid 10-character PAN'),
  address: z.string().trim().min(10).max(500),
});
export type VerificationBody = z.infer<typeof verificationBody>;

const planCents = z.number().int().min(100, 'Price must be at least $1').max(10_000_000);

export const planPricesBody = z.object({
  'verified-monthly': planCents,
  'verified-yearly': planCents,
  'sponsor-monthly': planCents,
});
export type PlanPricesBody = z.infer<typeof planPricesBody>;
