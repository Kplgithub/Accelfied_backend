import { z } from 'zod';
import { INTERVALS } from './billing.model.js';
import { CURRENCIES, PRICE_ITEMS, PRICE_LIMITS } from './price-book.js';

/** Rupees for companies in India, dollars elsewhere. Leaving it out means dollars, as on older websites. */
export const currencyField = z.enum(CURRENCIES).default('USD');

/** Where the buyer is (ISO code), as the website worked it out. Only noted for the admin; never changes a price. */
export const buyerCountryField = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/)
  .optional()
  .catch(undefined);

/** The website may send no body at all: that means the monthly plan in dollars. */
export const subscribeBody = z.preprocess((value) => value ?? {}, z.object({ interval: z.enum(INTERVALS).default('monthly'), currency: currencyField, buyerCountry: buyerCountryField }));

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

const priceOf = (currency: 'USD' | 'INR') =>
  z
    .number()
    .int()
    .min(PRICE_LIMITS[currency].min, currency === 'INR' ? 'Price must be at least ₹1' : 'Price must be at least $1')
    .max(PRICE_LIMITS[currency].max);

/** Every item in both currencies, in cents and paise. */
export const pricesBody = z.object({
  prices: z.object(Object.fromEntries(PRICE_ITEMS.map((item) => [item, z.object({ USD: priceOf('USD'), INR: priceOf('INR') })])) as Record<
    (typeof PRICE_ITEMS)[number],
    z.ZodObject<{ USD: z.ZodNumber; INR: z.ZodNumber }>
  >),
});
export type PricesBody = z.infer<typeof pricesBody>;
