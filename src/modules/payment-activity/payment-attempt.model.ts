import { Schema, model, type Types } from 'mongoose';

/** What a company was paying for. */
export const ATTEMPT_PRODUCTS = ['verified', 'sponsor', 'blog-post'] as const;
export type AttemptProduct = (typeof ATTEMPT_PRODUCTS)[number];

/**
 * Where one checkout stands. `started`: pressed Pay and the payment window opened.
 * `closed`: closed the window without paying. `failed`: the last try was refused.
 * `paid`: money taken (renewals of a subscription add to the same row).
 */
export const ATTEMPT_STATUSES = ['started', 'closed', 'failed', 'paid'] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export const EVENT_TYPES = ['opened', 'closed', 'failed', 'paid', 'reminder', 'status'] as const;
export type AttemptEventType = (typeof EVENT_TYPES)[number];

/** Timeline rows kept per checkout; older ones drop off so a row never grows without limit. */
export const MAX_EVENTS = 100;

const eventSchema = new Schema(
  {
    type: { type: String, enum: EVENT_TYPES, required: true },
    at: { type: Date, required: true },
    /** Plain text: a bank's reason, "renewal", the reminder number. */
    detail: { type: String, default: '' },
    amount: { type: Number },
    paymentId: { type: String },
  },
  { _id: false },
);

/**
 * One checkout: a Razorpay subscription (Verified plan, sponsored place) or a Razorpay
 * order (company blog post), with every step the company took on it. The admin
 * Payments page lists these; revenue itself always comes from invoices.
 */
const paymentAttemptSchema = new Schema(
  {
    /** Razorpay subscription id or order id. */
    ref: { type: String, required: true, unique: true },
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    product: { type: String, enum: ATTEMPT_PRODUCTS, required: true },
    interval: { type: String, enum: ['monthly', 'yearly'] },
    /** Readable item, such as "Web development in Pune" for a sponsored place or the post title. */
    label: { type: String, default: '' },
    /** Price of one charge in cents, GST included. */
    amount: { type: Number, required: true },
    currency: { type: String, default: 'USD' },
    /** Where the buyer was when they pressed Pay (ISO code); missing on older checkouts. */
    country: { type: String },
    /** How the last payment was made: upi-autopay, upi, card, netbanking, other. */
    method: { type: String },
    /** The last payment was made with a card issued outside India. */
    international: { type: Boolean },
    status: { type: String, enum: ATTEMPT_STATUSES, default: 'started' },
    opens: { type: Number, default: 0 },
    failures: { type: Number, default: 0 },
    lastError: { type: String, default: '' },
    /** Charges taken on this checkout (the first payment plus renewals) and their sum in cents. */
    paidCount: { type: Number, default: 0 },
    paidTotal: { type: Number, default: 0 },
    startedAt: { type: Date, required: true },
    paidAt: { type: Date },
    lastEventAt: { type: Date, required: true },
    events: { type: [eventSchema], default: [] },
  },
  { timestamps: true },
);
// The admin list: newest first, optionally one status, product or company.
paymentAttemptSchema.index({ lastEventAt: -1, _id: -1 });
paymentAttemptSchema.index({ status: 1, lastEventAt: -1, _id: -1 });
paymentAttemptSchema.index({ product: 1, lastEventAt: -1, _id: -1 });
paymentAttemptSchema.index({ companyId: 1, lastEventAt: -1 });
// Filters on the admin list: currency, country and how they paid.
paymentAttemptSchema.index({ currency: 1, lastEventAt: -1, _id: -1 });
paymentAttemptSchema.index({ country: 1, lastEventAt: -1, _id: -1 }, { sparse: true });
paymentAttemptSchema.index({ method: 1, lastEventAt: -1, _id: -1 }, { sparse: true });
// The checkout funnel for a date range.
paymentAttemptSchema.index({ startedAt: -1 });

export interface AttemptEvent {
  type: AttemptEventType;
  at: Date;
  detail?: string;
  amount?: number;
  paymentId?: string;
}

export interface PaymentAttempt {
  _id: Types.ObjectId;
  ref: string;
  companyId: Types.ObjectId;
  userId?: Types.ObjectId | null;
  product: AttemptProduct;
  interval?: 'monthly' | 'yearly';
  label: string;
  amount: number;
  currency: string;
  country?: string | null;
  method?: string | null;
  international?: boolean;
  status: AttemptStatus;
  opens: number;
  failures: number;
  lastError: string;
  paidCount: number;
  paidTotal: number;
  startedAt: Date;
  paidAt?: Date | null;
  lastEventAt: Date;
  events: AttemptEvent[];
}

export const PaymentAttemptModel = model('PaymentAttempt', paymentAttemptSchema);
