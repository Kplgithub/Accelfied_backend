import { Schema, model, type Types } from 'mongoose';

/** Razorpay subscription states. https://razorpay.com/docs/payments/subscriptions/states/ */
export const SUBSCRIPTION_STATUSES = ['created', 'authenticated', 'active', 'pending', 'halted', 'cancelled', 'completed', 'expired', 'paused'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
/** States in which the company is paying, or Razorpay is still retrying a charge. */
export const PAYING_STATUSES: readonly SubscriptionStatus[] = ['authenticated', 'active', 'pending'];

/** What a subscription pays for: the Verified plan, or a sponsored place on one directory page. */
export const PRODUCTS = ['verified', 'sponsor'] as const;
export type Product = (typeof PRODUCTS)[number];
export const INTERVALS = ['monthly', 'yearly'] as const;
export type Interval = (typeof INTERVALS)[number];

const subscriptionSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    razorpayId: { type: String, required: true, unique: true },
    status: { type: String, enum: SUBSCRIPTION_STATUSES, default: 'created' },
    currentStart: { type: Date },
    currentEnd: { type: Date },
    cancelAtCycleEnd: { type: Boolean, default: false },
    /** Subscriptions made before sponsored places and yearly billing have neither field: they are Verified, monthly. */
    product: { type: String, enum: PRODUCTS, default: 'verified' },
    interval: { type: String, enum: INTERVALS, default: 'monthly' },
    /** What the company pays in. Subscriptions made before rupee prices have none: they are in dollars. */
    currency: { type: String, enum: ['USD', 'INR'] },
    /** Price of one charge when it was started, GST included, in cents or paise. Renewals keep it: Razorpay plans never change price. */
    amount: { type: Number },
    /** Where the buyer was when they started it (ISO code), for the admin Payments page. */
    country: { type: String, uppercase: true, minlength: 2, maxlength: 2 },
    /** Sponsored places only: the directory page, such as "web-development:IN:pune", and its readable name. */
    pageKey: { type: String },
    pageLabel: { type: String },
    /** Which Razorpay keys made it. Older records have none until the API checks them on start. */
    mode: { type: String, enum: ['live', 'test'] },
  },
  { timestamps: true },
);
subscriptionSchema.index({ companyId: 1, createdAt: -1 });
subscriptionSchema.index({ status: 1 });
// Who holds the sponsored places on a page.
subscriptionSchema.index({ pageKey: 1, status: 1, createdAt: 1 }, { partialFilterExpression: { product: 'sponsor' } });

export interface Subscription {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  userId: Types.ObjectId;
  razorpayId: string;
  status: SubscriptionStatus;
  currentStart?: Date | null;
  currentEnd?: Date | null;
  cancelAtCycleEnd: boolean;
  product?: Product;
  interval?: Interval;
  currency?: 'USD' | 'INR';
  amount?: number;
  country?: string;
  pageKey?: string;
  pageLabel?: string;
  mode?: 'live' | 'test';
  createdAt: Date;
}
export const SubscriptionModel = model('Subscription', subscriptionSchema);

export const VERIFICATION_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

const verificationSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, unique: true },
    legalName: { type: String, required: true },
    gstin: { type: String, default: '' },
    registrationNumber: { type: String, default: '' },
    pan: { type: String, required: true },
    address: { type: String, required: true },
    status: { type: String, enum: VERIFICATION_STATUSES, default: 'pending' },
    reviewNote: { type: String, default: '' },
    submittedAt: { type: Date, required: true },
    decidedAt: { type: Date },
  },
  { timestamps: true },
);
verificationSchema.index({ status: 1, submittedAt: 1 });

export interface Verification {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  legalName: string;
  gstin: string;
  registrationNumber: string;
  pan: string;
  address: string;
  status: VerificationStatus;
  reviewNote: string;
  submittedAt: Date;
  decidedAt?: Date | null;
}
export const VerificationModel = model('Verification', verificationSchema);

const invoiceSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    number: { type: String, required: true, unique: true },
    razorpayPaymentId: { type: String, required: true, unique: true },
    razorpaySubscriptionId: { type: String, required: true },
    description: { type: String, required: true },
    /** ISO code. Invoices made before the plan moved to dollars have none and are in INR. */
    currency: { type: String, default: 'USD' },
    /** How it was paid, as Razorpay names it: upi, card, netbanking, emandate, wallet. Older invoices have none. */
    method: { type: String },
    /** Paid with a card issued outside India. */
    international: { type: Boolean },
    /** Where the buyer was when they started the checkout (ISO code). */
    country: { type: String },
    /** All amounts in the currency's smallest unit (cents, paise). */
    taxable: { type: Number, required: true },
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
    total: { type: Number, required: true },
    billedTo: {
      name: { type: String, required: true },
      gstin: { type: String, default: '' },
      address: { type: String, default: '' },
    },
    periodStart: { type: Date },
    periodEnd: { type: Date },
    paidAt: { type: Date, required: true },
    /** Which Razorpay keys took the payment; see the subscription field. */
    mode: { type: String, enum: ['live', 'test'] },
  },
  { timestamps: true },
);
invoiceSchema.index({ companyId: 1, paidAt: -1, _id: -1 });
invoiceSchema.index({ paidAt: -1, _id: -1 });

export interface Invoice {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  number: string;
  razorpayPaymentId: string;
  razorpaySubscriptionId: string;
  description: string;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  currency?: string;
  method?: string;
  international?: boolean;
  country?: string;
  billedTo: { name: string; gstin: string; address: string };
  periodStart?: Date | null;
  periodEnd?: Date | null;
  paidAt: Date;
  mode?: 'live' | 'test';
}
export const InvoiceModel = model('Invoice', invoiceSchema);

/** Small key/value store: invoice counters and the Razorpay plan id. */
const settingSchema = new Schema({ _id: { type: String, required: true }, value: { type: Schema.Types.Mixed }, seq: { type: Number, default: 0 } });
/** Where payments made with test keys go once live keys are in use: kept, but out of every live count. */
export const TEST_SUBSCRIPTIONS = 'test_subscriptions';
export const TEST_INVOICES = 'test_invoices';

export const SettingModel = model('Setting', settingSchema);
