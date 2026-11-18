import { Schema, model, type Types } from 'mongoose';

/** Razorpay subscription states. https://razorpay.com/docs/payments/subscriptions/states/ */
export const SUBSCRIPTION_STATUSES = ['created', 'authenticated', 'active', 'pending', 'halted', 'cancelled', 'completed', 'expired', 'paused'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
/** States in which the company is paying, or Razorpay is still retrying a charge. */
export const PAYING_STATUSES: readonly SubscriptionStatus[] = ['authenticated', 'active', 'pending'];

const subscriptionSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    razorpayId: { type: String, required: true, unique: true },
    status: { type: String, enum: SUBSCRIPTION_STATUSES, default: 'created' },
    currentStart: { type: Date },
    currentEnd: { type: Date },
    cancelAtCycleEnd: { type: Boolean, default: false },
  },
  { timestamps: true },
);
subscriptionSchema.index({ companyId: 1, createdAt: -1 });
subscriptionSchema.index({ status: 1 });

export interface Subscription {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  userId: Types.ObjectId;
  razorpayId: string;
  status: SubscriptionStatus;
  currentStart?: Date | null;
  currentEnd?: Date | null;
  cancelAtCycleEnd: boolean;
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
  billedTo: { name: string; gstin: string; address: string };
  periodStart?: Date | null;
  periodEnd?: Date | null;
  paidAt: Date;
}
export const InvoiceModel = model('Invoice', invoiceSchema);

/** Small key/value store: invoice counters and the Razorpay plan id. */
const settingSchema = new Schema({ _id: { type: String, required: true }, value: { type: Schema.Types.Mixed }, seq: { type: Number, default: 0 } });
export const SettingModel = model('Setting', settingSchema);
