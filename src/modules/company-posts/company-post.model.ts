import { Schema, model, type Types } from 'mongoose';

/**
 * draft: written, not paid yet. pending: paid, waiting for our team.
 * published: approved and live on the blog. rejected: sent back with a note; the company can fix it and send it again without paying twice.
 */
export const COMPANY_POST_STATUSES = ['draft', 'pending', 'published', 'rejected'] as const;
export type CompanyPostStatus = (typeof COMPANY_POST_STATUSES)[number];

const companyPostSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true },
    excerpt: { type: String, default: '', trim: true },
    /** Markdown, the same format as our own blog posts. */
    body: { type: String, required: true },
    coverUrl: { type: String, default: '' },
    tags: { type: [String], default: [] },
    status: { type: String, enum: COMPANY_POST_STATUSES, default: 'draft' },
    payment: {
      orderId: { type: String },
      paymentId: { type: String },
      /** In the currency's smallest unit (cents). */
      amount: { type: Number },
      currency: { type: String },
      paidAt: { type: Date },
      /** What the order asked for; the payment must cover it. */
      orderAmount: { type: Number },
      orderCurrency: { type: String },
      /** Where the buyer was when they pressed Pay (ISO code). */
      country: { type: String },
      /** upi, card, netbanking, wallet. */
      method: { type: String },
      international: { type: Boolean },
    },
    /** When the post last went to our team: payment, or a fix after a rejection. The 72-hour promise counts from here. */
    submittedAt: { type: Date },
    decidedAt: { type: Date },
    reviewNote: { type: String, default: '' },
    decidedBy: { type: String, default: '' },
    /** The blog post made on approval. */
    blogPostId: { type: Schema.Types.ObjectId, ref: 'BlogPost' },
    blogSlug: { type: String },
  },
  { timestamps: true },
);
companyPostSchema.index({ companyId: 1, updatedAt: -1 });
companyPostSchema.index({ status: 1, submittedAt: 1, _id: 1 });
companyPostSchema.index({ 'payment.orderId': 1 }, { unique: true, partialFilterExpression: { 'payment.orderId': { $type: 'string' } } });

export interface CompanyPost {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  userId: Types.ObjectId;
  title: string;
  excerpt: string;
  body: string;
  coverUrl: string;
  tags: string[];
  status: CompanyPostStatus;
  payment?: {
    orderId?: string;
    paymentId?: string;
    amount?: number;
    currency?: string;
    paidAt?: Date | null;
    orderAmount?: number;
    orderCurrency?: string;
    country?: string | null;
    method?: string;
    international?: boolean;
  } | null;
  submittedAt?: Date | null;
  decidedAt?: Date | null;
  reviewNote: string;
  decidedBy: string;
  blogPostId?: Types.ObjectId | null;
  blogSlug?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const CompanyPostModel = model('CompanyPost', companyPostSchema);
