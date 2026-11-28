import { Types } from 'mongoose';
import { HttpError, isDuplicateKey, notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import { InvoiceModel, VerificationModel, type Verification } from '../billing/billing.model.js';
import { countryOrNull, CURRENCIES, DEFAULT_CURRENCY, type Currency, type Seller } from '../billing/billing.service.js';
import { DEFAULT_PRICES, PriceBook } from '../billing/price-book.js';
import { modeOfKey, nextInvoiceNumber, type PaymentMode } from '../billing/payment-mode.js';
import { BlogPostModel } from '../blog/blog.model.js';
import type { BlogService } from '../blog/blog.service.js';
import { CompanyModel } from '../companies/company.model.js';
import type { CompanyService } from '../companies/company.service.js';
import { CompanyPostModel, type CompanyPost, type CompanyPostStatus } from './company-post.model.js';
import type { AdminDecision, CompanyPostBody, ConfirmOrderBody } from './company-post.schemas.js';
import type { RazorpayOrderPayment, RazorpayOrders } from './razorpay-orders.js';

/** 18% GST is included in every post price. Prices themselves come from the price book (admin Plan and prices). */
export const POST_PRICE = { currency: 'USD', gstRate: 0.18 } as const;
/** The first prices, GST included: what orders made before the price book were charged. */
export const POST_PRICES: Record<Currency, number> = DEFAULT_PRICES['company-post'];
/**
 * A payment covers the post when it is at least what its order asked for, in the same currency.
 * Orders made before orders kept their own price are checked against the first prices.
 */
const paidEnough = (payment: { amount: number; currency?: string | null }, order?: { orderAmount?: number; orderCurrency?: string } | null) => {
  const currency = (payment.currency || DEFAULT_CURRENCY) as Currency;
  if (!CURRENCIES.includes(currency)) return false;
  if (order?.orderAmount && order.orderCurrency) return currency === order.orderCurrency && payment.amount >= order.orderAmount;
  return payment.amount >= POST_PRICES[currency];
};
/** How a payment was made, as Razorpay names it. */
const methodOf = (payment: RazorpayOrderPayment) => (typeof payment.method === 'string' ? payment.method.slice(0, 20) : '');
/** What we promise the company: live within this many hours of sending. */
export const REVIEW_HOURS = 72;
/** Unpaid drafts one company can keep at a time. */
const MAX_DRAFTS = 20;
const PAID_STATUSES = new Set(['captured', 'authorized']);

const taxableOf = (total: number) => Math.round(total / (1 + POST_PRICE.gstRate));

export interface CompanyPostDto {
  id: string;
  title: string;
  excerpt: string;
  coverUrl: string;
  tags: string[];
  status: CompanyPostStatus;
  paid: boolean;
  paidAt: string | null;
  submittedAt: string | null;
  /** Latest time we promise to have it live: sent + 72 hours. Null until paid. */
  liveBy: string | null;
  decidedAt: string | null;
  reviewNote: string;
  blogSlug: string | null;
  words: number;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyPostOverview {
  enabled: boolean;
  /** In dollars, for older websites; `prices` has both currencies. */
  price: { total: number; taxable: number; gst: number; currency: string };
  prices: Record<Currency, { total: number; taxable: number; gst: number; currency: string }>;
  reviewHours: number;
  /** `countryCode`: head office country, used to pick ₹ or $. */
  company: { name: string; slug: string; status: string; countryCode: string | null } | null;
  posts: CompanyPostDto[];
}

type OwnedCompany = { _id: Types.ObjectId; name: string; slug: string; status: string; countryCode: string | null };

/** Paid blog posts written by listed companies. Our team approves each one before it goes on the blog. */
export class CompanyPostService {
  constructor(
    private readonly blog: BlogService,
    private readonly companies: CompanyService,
    private readonly razorpay: RazorpayOrders | null,
    private readonly seller: Seller,
    private readonly prices: PriceBook = new PriceBook(),
  ) {}

  /** Live or test Razorpay keys; test payments get their own invoice series. */
  private get mode(): PaymentMode {
    return modeOfKey(this.razorpay?.config.keyId);
  }

  // ---- The company's side ----

  async overview(userId: string): Promise<CompanyPostOverview> {
    const company = await this.ownedCompany(userId);
    const rows = company
      ? await CompanyPostModel.find({ companyId: company._id }, { body: 0 }).sort({ updatedAt: -1, _id: -1 }).limit(200).lean<Array<Omit<CompanyPost, 'body'>>>()
      : [];
    const book = (await this.prices.get())['company-post'];
    const priceIn = (currency: Currency) => {
      const total = book[currency];
      const taxable = taxableOf(total);
      return { total, taxable, gst: total - taxable, currency };
    };
    // List rows leave the body out; count words only where the full post is read.
    return {
      enabled: Boolean(this.razorpay),
      price: priceIn(DEFAULT_CURRENCY),
      prices: { USD: priceIn('USD'), INR: priceIn('INR') },
      reviewHours: REVIEW_HOURS,
      company: company ? { name: company.name, slug: company.slug, status: company.status, countryCode: company.countryCode } : null,
      posts: rows.map((row) => toDto({ ...row, body: '' })),
    };
  }

  async get(userId: string, id: string): Promise<CompanyPostDto & { body: string; keyId: string | null }> {
    const company = await this.requireCompany(userId);
    let post = await this.find(company, id);
    // Checkout may have taken the money while the page closed; ask Razorpay before showing "not paid".
    if (post.status === 'draft' && post.payment?.orderId && this.razorpay) {
      const payments = await this.razorpay.orderPayments(post.payment.orderId).catch(() => []);
      const paid = payments.find((payment) => PAID_STATUSES.has(payment.status) && paidEnough(payment, post.payment));
      if (paid) {
        await this.markPaid(post, post.payment.orderId, paid);
        post = await this.find(company, id);
      }
    }
    return { ...toDto(post), body: post.body, keyId: this.razorpay?.config.keyId ?? null };
  }

  async create(userId: string, body: CompanyPostBody): Promise<{ id: string }> {
    const company = await this.requireCompany(userId);
    const drafts = await CompanyPostModel.countDocuments({ companyId: company._id, status: 'draft' });
    if (drafts >= MAX_DRAFTS) throw new HttpError(409, 'TOO_MANY_DRAFTS', `You have ${MAX_DRAFTS} unpaid drafts. Send or delete some first.`);
    const post = await CompanyPostModel.create({ ...clean(body), companyId: company._id, userId, status: 'draft' });
    return { id: post._id.toString() };
  }

  /** Drafts, sent-back posts and published posts can change. A paid post waiting for review stays as it was sent. */
  async update(userId: string, id: string, body: CompanyPostBody): Promise<void> {
    const company = await this.requireCompany(userId);
    const cleaned = clean(body);
    const current = await CompanyPostModel.findOneAndUpdate(
      { _id: this.objectId(id), companyId: company._id, status: { $in: ['draft', 'rejected', 'published'] } },
      { $set: cleaned },
      { returnDocument: 'before' },
    ).lean<CompanyPost>();
    if (!current) {
      await this.explainLocked(company, id);
      return;
    }
    if (current.status === 'published' && current.blogPostId) {
      const existing = await BlogPostModel.findById(current.blogPostId, { seoTitle: 1, seoDescription: 1 }).lean<{
        seoTitle?: string;
        seoDescription?: string;
      }>();
      await this.blog.update(
        current.blogPostId.toString(),
        {
          title: cleaned.title,
          slug: '',
          excerpt: cleaned.excerpt,
          body: cleaned.body,
          coverUrl: cleaned.coverUrl,
          kind: 'company-feature',
          companySlug: company.slug,
          interviewee: { name: '', role: '' },
          tags: cleaned.tags,
          authorName: company.name,
          seoTitle: existing?.seoTitle ?? '',
          seoDescription: existing?.seoDescription ?? '',
          status: 'published',
        },
        company.name,
      );
    }
  }

  async remove(userId: string, id: string): Promise<void> {
    const company = await this.requireCompany(userId);
    const result = await CompanyPostModel.deleteOne({ _id: this.objectId(id), companyId: company._id, status: 'draft' });
    if (result.deletedCount === 0) await this.explainLocked(company, id, 'Only unpaid drafts can be deleted.');
  }

  /** Makes a Razorpay order for one post. Checkout then takes the $1. */
  async checkout(
    userId: string,
    id: string,
    currency: Currency = DEFAULT_CURRENCY,
    buyerCountry: string | null = null,
  ): Promise<{ orderId: string; keyId: string; amount: number; currency: string }> {
    const company = await this.requireCompany(userId);
    if (company.status !== 'published') throw new HttpError(409, 'LISTING_NOT_LIVE', 'Your listing goes live after our team approves it. You can send a blog post right after that.');
    const razorpay = this.requireRazorpay();
    const post = await this.find(company, id);
    if (post.status !== 'draft') throw new HttpError(409, 'ALREADY_PAID', 'This post is already paid for.');
    const amount = await this.prices.price('company-post', currency);
    const country = countryOrNull(buyerCountry);
    const order = await razorpay.createOrder({
      amount,
      currency,
      receipt: `post_${post._id.toString()}`,
      notes: { companyPostId: post._id.toString(), companyId: company._id.toString(), product: 'company-blog-post' },
    });
    // The latest order wins; an older, unpaid one is simply never charged.
    const saved = await CompanyPostModel.updateOne(
      { _id: post._id, status: 'draft' },
      { $set: { 'payment.orderId': order.id, 'payment.orderAmount': order.amount, 'payment.orderCurrency': order.currency, 'payment.country': country } },
    );
    if (saved.matchedCount === 0) throw new HttpError(409, 'ALREADY_PAID', 'This post is already paid for.');
    return { orderId: order.id, keyId: razorpay.config.keyId, amount: order.amount, currency: order.currency };
  }

  /** Called with what Checkout returns. The signature proves Razorpay took this payment for this order. */
  async confirm(userId: string, id: string, body: ConfirmOrderBody): Promise<CompanyPostDto> {
    const razorpay = this.requireRazorpay();
    const company = await this.requireCompany(userId);
    const post = await this.find(company, id);
    if (post.status !== 'draft') return toDto(post);
    if (post.payment?.orderId !== body.razorpay_order_id || !razorpay.signatureValid(body.razorpay_order_id, body.razorpay_payment_id, body.razorpay_signature)) {
      throw new HttpError(400, 'INVALID_SIGNATURE', 'We could not confirm this payment. If money was taken, contact us and we will sort it out.');
    }
    const payment = await razorpay.getPayment(body.razorpay_payment_id);
    if (!PAID_STATUSES.has(payment.status) || !paidEnough(payment, post.payment) || (payment.order_id && payment.order_id !== body.razorpay_order_id)) {
      throw new HttpError(402, 'PAYMENT_NOT_COMPLETE', 'The payment did not go through. You have not been charged.');
    }
    await this.markPaid(post, body.razorpay_order_id, payment);
    return toDto(await this.find(company, id));
  }

  /** A sent-back post goes to our team again after the company fixes it. It was paid for once already. */
  async resubmit(userId: string, id: string): Promise<void> {
    const company = await this.requireCompany(userId);
    const result = await CompanyPostModel.updateOne(
      { _id: this.objectId(id), companyId: company._id, status: 'rejected' },
      { $set: { status: 'pending', submittedAt: new Date() } },
    );
    if (result.matchedCount === 0) await this.explainLocked(company, id, 'Only posts our team sent back can be sent again.');
  }

  // ---- Our team ----

  async adminList(status: CompanyPostStatus, page: number, limit: number): Promise<Page<AdminCompanyPostDto>> {
    const query = { status };
    // Waiting posts: oldest first, so the 72-hour promise is kept. The rest: most recent first.
    const sort: Record<string, 1 | -1> = status === 'pending' ? { submittedAt: 1, _id: 1 } : { updatedAt: -1, _id: -1 };
    const [rows, total] = await Promise.all([
      CompanyPostModel.find(query).sort(sort).skip((page - 1) * limit).limit(limit).lean<CompanyPost[]>(),
      CompanyPostModel.countDocuments(query),
    ]);
    const companies = await companyCards(rows);
    return toPage(rows.map((row) => toAdminDto(row, companies)), total, page, limit);
  }

  async adminGet(id: string): Promise<AdminCompanyPostDto> {
    const row = await CompanyPostModel.findById(this.objectId(id)).lean<CompanyPost>();
    if (!row) throw notFound('Post not found');
    return toAdminDto(row, await companyCards([row]));
  }

  async pendingCount(): Promise<number> {
    return CompanyPostModel.countDocuments({ status: 'pending' });
  }

  async decide(id: string, decision: AdminDecision, actor: string): Promise<{ status: CompanyPostStatus; blogSlug: string | null }> {
    const _id = this.objectId(id);
    const decidedAt = new Date();
    if (decision.status === 'rejected') {
      const result = await CompanyPostModel.updateOne(
        { _id, status: 'pending' },
        { $set: { status: 'rejected', reviewNote: decision.note, decidedAt, decidedBy: actor } },
      );
      if (result.matchedCount === 0) await this.explainNotPending(_id);
      return { status: 'rejected', blogSlug: null };
    }
    // Take the post off the queue first, so two admins approving at once make one blog post.
    const post = await CompanyPostModel.findOneAndUpdate(
      { _id, status: 'pending' },
      { $set: { status: 'published', reviewNote: '', decidedAt, decidedBy: actor } },
      { returnDocument: 'before' },
    ).lean<CompanyPost>();
    if (!post) return this.explainNotPending(_id);
    try {
      const company = await CompanyModel.findById(post.companyId, { slug: 1, name: 1 }).lean<{ slug: string; name: string }>();
      if (!company) throw new HttpError(409, 'COMPANY_GONE', 'This company is no longer listed.');
      const created = await this.blog.create(
        {
          title: post.title,
          slug: '',
          excerpt: post.excerpt,
          body: post.body,
          coverUrl: post.coverUrl,
          kind: 'company-feature',
          companySlug: company.slug,
          interviewee: { name: '', role: '' },
          tags: post.tags,
          authorName: company.name,
          seoTitle: decision.seoTitle,
          seoDescription: decision.seoDescription,
          status: 'published',
        },
        actor,
      );
      await CompanyPostModel.updateOne({ _id }, { $set: { blogPostId: new Types.ObjectId(created.id), blogSlug: created.slug } });
      return { status: 'published', blogSlug: created.slug };
    } catch (error) {
      await CompanyPostModel.updateOne({ _id, status: 'published' }, { $set: { status: 'pending', decidedAt: null, decidedBy: '' } });
      throw error;
    }
  }

  // ---- Helpers ----

  private async markPaid(post: CompanyPost, orderId: string, payment: RazorpayOrderPayment): Promise<void> {
    const paidAt = payment.created_at ? new Date(payment.created_at * 1000) : new Date();
    const result = await CompanyPostModel.updateOne(
      { _id: post._id, status: 'draft', 'payment.orderId': orderId },
      {
        $set: {
          status: 'pending',
          'payment.paymentId': payment.id,
          'payment.amount': payment.amount,
          'payment.currency': payment.currency || POST_PRICE.currency,
          'payment.paidAt': paidAt,
          'payment.method': methodOf(payment),
          'payment.international': Boolean(payment.international ?? payment.card?.international),
          // The 72 hours start now, not when the payment was made, if the page reported it late.
          submittedAt: new Date(),
        },
      },
    );
    if (result.modifiedCount === 1) await this.recordInvoice(post, orderId, payment, paidAt);
  }

  /** A GST invoice for the $1, listed in the company's Billing page with the plan invoices. */
  private async recordInvoice(post: CompanyPost, orderId: string, payment: RazorpayOrderPayment, paidAt: Date): Promise<void> {
    if (await InvoiceModel.exists({ razorpayPaymentId: payment.id })) return;
    const [company, verification] = await Promise.all([
      this.companies.summaryForAdmin(post.companyId),
      VerificationModel.findOne({ companyId: post.companyId }).lean<Verification>(),
    ]);
    const buyerGstin = verification?.gstin ?? '';
    const intraState = Boolean(this.seller.gstin && buyerGstin && this.seller.gstin.slice(0, 2) === buyerGstin.slice(0, 2));
    const taxable = taxableOf(payment.amount);
    const gst = payment.amount - taxable;
    const half = Math.floor(gst / 2);
    try {
      await InvoiceModel.create({
        companyId: post.companyId,
        number: await nextInvoiceNumber(paidAt, this.mode),
        razorpayPaymentId: payment.id,
        // Invoices name the Razorpay subscription; a one-time post has its order instead.
        razorpaySubscriptionId: orderId,
        description: `Company blog post: ${post.title.slice(0, 120)}`,
        taxable,
        cgst: intraState ? half : 0,
        sgst: intraState ? gst - half : 0,
        igst: intraState ? 0 : gst,
        total: payment.amount,
        currency: payment.currency || POST_PRICE.currency,
        method: methodOf(payment),
        international: Boolean(payment.international ?? payment.card?.international),
        ...(post.payment?.country ? { country: post.payment.country } : {}),
        billedTo: { name: verification?.legalName ?? company?.name ?? 'Company', gstin: buyerGstin, address: verification?.address ?? '' },
        paidAt,
        mode: this.mode,
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }

  private async find(company: OwnedCompany, id: string): Promise<CompanyPost> {
    const post = await CompanyPostModel.findOne({ _id: this.objectId(id), companyId: company._id }).lean<CompanyPost>();
    if (!post) throw notFound('Post not found');
    return post;
  }

  private async explainLocked(company: OwnedCompany, id: string, message = 'This post is with our team now and cannot be changed.'): Promise<never> {
    await this.find(company, id);
    throw new HttpError(409, 'POST_LOCKED', message);
  }

  private async explainNotPending(id: Types.ObjectId): Promise<never> {
    const exists = await CompanyPostModel.exists({ _id: id });
    if (!exists) throw notFound('Post not found');
    throw new HttpError(409, 'ALREADY_DECIDED', 'Someone already decided on this post. Reload the page.');
  }

  private async ownedCompany(userId: string): Promise<OwnedCompany | null> {
    const basics = await this.companies.ownedBasics(userId);
    if (!basics) return null;
    const slug = await CompanyModel.findById(basics._id, { slug: 1 }).lean<{ slug: string }>();
    return { _id: basics._id, name: basics.name, status: basics.status, slug: slug?.slug ?? '', countryCode: basics.countryCode ?? null };
  }

  private async requireCompany(userId: string): Promise<OwnedCompany> {
    const company = await this.ownedCompany(userId);
    if (!company) throw notFound('List your company first.');
    return company;
  }

  private objectId(id: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(id)) throw notFound('Post not found');
    return new Types.ObjectId(id);
  }

  private requireRazorpay(): RazorpayOrders {
    if (!this.razorpay) throw new HttpError(503, 'PAYMENTS_DISABLED', 'Online payment is not switched on yet.');
    return this.razorpay;
  }
}

export interface AdminCompanyPostDto extends CompanyPostDto {
  body: string;
  company: { slug: string; name: string; logoUrl: string; verified: boolean } | null;
  payment: { orderId: string; paymentId: string; amount: number; currency: string } | null;
  decidedBy: string;
}

function clean(body: CompanyPostBody) {
  return {
    title: body.title,
    excerpt: body.excerpt,
    body: body.body.trim(),
    coverUrl: body.coverUrl,
    tags: [...new Set(body.tags.map((tag) => tag.toLowerCase()))],
  };
}

const iso = (date?: Date | null) => (date ? date.toISOString() : null);

function toDto(row: CompanyPost): CompanyPostDto {
  const paidAt = row.payment?.paidAt ?? null;
  return {
    id: row._id.toString(),
    title: row.title,
    excerpt: row.excerpt,
    coverUrl: row.coverUrl,
    tags: row.tags,
    status: row.status,
    paid: Boolean(paidAt),
    paidAt: iso(paidAt),
    submittedAt: iso(row.submittedAt),
    liveBy: row.submittedAt ? new Date(row.submittedAt.getTime() + REVIEW_HOURS * 3600_000).toISOString() : null,
    decidedAt: iso(row.decidedAt),
    reviewNote: row.status === 'rejected' ? row.reviewNote : '',
    blogSlug: row.status === 'published' ? (row.blogSlug ?? null) : null,
    words: row.body ? row.body.trim().split(/\s+/).filter(Boolean).length : 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

type CompanyCard = NonNullable<AdminCompanyPostDto['company']>;

function toAdminDto(row: CompanyPost, companies: Map<string, CompanyCard>): AdminCompanyPostDto {
  return {
    ...toDto(row),
    reviewNote: row.reviewNote,
    blogSlug: row.blogSlug ?? null,
    body: row.body,
    company: companies.get(row.companyId.toString()) ?? null,
    payment: row.payment?.paymentId
      ? { orderId: row.payment.orderId ?? '', paymentId: row.payment.paymentId, amount: row.payment.amount ?? 0, currency: row.payment.currency ?? POST_PRICE.currency }
      : null,
    decidedBy: row.decidedBy,
  };
}

async function companyCards(rows: Array<{ companyId: Types.ObjectId }>): Promise<Map<string, CompanyCard>> {
  const ids = [...new Set(rows.map((row) => row.companyId.toString()))];
  if (!ids.length) return new Map();
  const found = await CompanyModel.find({ _id: { $in: ids } }, { slug: 1, name: 1, logoUrl: 1, verified: 1 }).lean<Array<CompanyCard & { _id: Types.ObjectId }>>();
  return new Map(found.map((c) => [c._id.toString(), { slug: c.slug, name: c.name, logoUrl: c.logoUrl, verified: c.verified }]));
}
