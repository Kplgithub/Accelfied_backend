import { Types } from 'mongoose';
import { conflict, HttpError, isDuplicateKey, notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import type { CompanyService } from '../companies/company.service.js';
import {
  InvoiceModel,
  PAYING_STATUSES,
  SettingModel,
  SubscriptionModel,
  VerificationModel,
  type Invoice,
  type Subscription,
  type SubscriptionStatus,
  type Verification,
  type VerificationStatus,
} from './billing.model.js';
import type { ConfirmBody, VerificationBody } from './billing.schemas.js';
import type { RazorpayClient, RazorpayPayment, RazorpaySubscription } from './razorpay.js';

/** Accelfied Verified: $59 a month, 18% GST included. Amounts in cents. */
export const VERIFIED_PLAN = {
  name: 'Accelfied Verified',
  currency: 'USD' as const,
  total: 5_900,
  gstRate: 0.18,
  /** The part of the price before GST, as the invoice shows it. */
  get taxable() {
    return Math.round(this.total / (1 + this.gstRate));
  },
  get gst() {
    return this.total - this.taxable;
  },
};

type PlanDto = { name: string; taxable: number; gst: number; total: number; gstRate: number; currency: string };
const planDto = (): PlanDto => ({
  name: VERIFIED_PLAN.name,
  taxable: VERIFIED_PLAN.taxable,
  gst: VERIFIED_PLAN.gst,
  total: VERIFIED_PLAN.total,
  gstRate: VERIFIED_PLAN.gstRate,
  currency: VERIFIED_PLAN.currency,
});

export interface Seller {
  legalName: string;
  gstin: string;
  address: string;
}

export interface BillingDto {
  enabled: boolean;
  keyId: string | null;
  plan: PlanDto;
  company: { id: string; name: string; status: string; verified: boolean } | null;
  subscription: { id: string; status: SubscriptionStatus; currentEnd: string | null; cancelAtCycleEnd: boolean } | null;
  verification: (Omit<Verification, '_id' | 'companyId' | 'submittedAt' | 'decidedAt'> & { submittedAt: string; decidedAt: string | null }) | null;
  invoices: Array<{ id: string; number: string; total: number; currency: string; paidAt: string; periodStart: string | null; periodEnd: string | null }>;
}

type OwnedBasics = { _id: Types.ObjectId; name: string; status: string; verified: boolean };

/** Razorpay plans cannot change price, so the setting is per price: a new price creates a new plan. */
const PLAN_SETTING = `razorpay.verifiedPlanId.${VERIFIED_PLAN.currency}${VERIFIED_PLAN.total}`;
const toDate = (unix: number | null | undefined) => (unix ? new Date(unix * 1000) : null);

/**
 * The paid Verified plan. A company pays through a Razorpay subscription,
 * shares its business details, and our team approves them. The badge shows
 * only while both hold: an approved check and a subscription that is paying.
 */
export class BillingService {
  constructor(
    private readonly companies: CompanyService,
    private readonly razorpay: RazorpayClient | null,
    private readonly seller: Seller,
    private readonly planId?: string,
  ) {}

  get enabled(): boolean {
    return this.razorpay !== null;
  }

  /** What the admin sees on the plan settings page. Secrets are never returned. */
  async settingsForAdmin() {
    const storedPlan = await SettingModel.findById(PLAN_SETTING).lean<{ value?: string }>();
    const keyId = this.razorpay?.config.keyId ?? '';
    return {
      enabled: this.enabled,
      mode: keyId.startsWith('rzp_live_') ? 'live' : keyId ? 'test' : 'off',
      keyId: keyId ? `${keyId.slice(0, 12)}…` : '',
      webhookConfigured: Boolean(this.razorpay?.config.webhookSecret),
      planId: this.planId ?? storedPlan?.value ?? '',
      plan: planDto(),
      seller: this.seller,
    };
  }

  async overview(userId: string): Promise<BillingDto> {
    const company = await this.ownedCompany(userId, false);
    const [subscription, verification, invoices] = company
      ? await Promise.all([
          this.latestSubscription(company._id),
          VerificationModel.findOne({ companyId: company._id }).lean<Verification>(),
          InvoiceModel.find({ companyId: company._id }).sort({ paidAt: -1, _id: -1 }).limit(36).lean<Invoice[]>(),
        ])
      : [null, null, []];
    return {
      enabled: this.enabled,
      keyId: this.razorpay?.config.keyId ?? null,
      plan: planDto(),
      company: company ? { id: company._id.toString(), name: company.name, status: company.status, verified: company.verified } : null,
      subscription: subscription
        ? {
            id: subscription.razorpayId,
            status: subscription.status,
            currentEnd: subscription.currentEnd?.toISOString() ?? null,
            cancelAtCycleEnd: subscription.cancelAtCycleEnd,
          }
        : null,
      verification: verification
        ? {
            legalName: verification.legalName,
            gstin: verification.gstin,
            registrationNumber: verification.registrationNumber,
            pan: verification.pan,
            address: verification.address,
            status: verification.status,
            reviewNote: verification.reviewNote,
            submittedAt: verification.submittedAt.toISOString(),
            decidedAt: verification.decidedAt?.toISOString() ?? null,
          }
        : null,
      invoices: invoices.map((invoice) => ({
        id: invoice._id.toString(),
        number: invoice.number,
        total: invoice.total,
        currency: invoice.currency ?? 'INR',
        paidAt: invoice.paidAt.toISOString(),
        periodStart: invoice.periodStart?.toISOString() ?? null,
        periodEnd: invoice.periodEnd?.toISOString() ?? null,
      })),
    };
  }

  /** Starts a subscription; the website then opens Razorpay Checkout with its id. */
  async subscribe(userId: string): Promise<{ subscriptionId: string; keyId: string }> {
    const razorpay = this.requireRazorpay();
    const company = await this.ownedCompany(userId, true);
    if (company.status !== 'published') throw conflict('Your listing must be live before you can join Verified.');
    const current = await this.latestSubscription(company._id);
    if (current && PAYING_STATUSES.includes(current.status)) throw conflict('Your company is already on the Verified plan.');
    // Reuse a subscription that was created but never paid, so retries do not pile up.
    if (current?.status === 'created') return { subscriptionId: current.razorpayId, keyId: razorpay.config.keyId };

    const subscription = await razorpay.createSubscription(await this.ensurePlan(), { companyId: company._id.toString(), userId });
    await SubscriptionModel.create({
      companyId: company._id,
      userId,
      razorpayId: subscription.id,
      status: subscription.status as SubscriptionStatus,
      currentStart: toDate(subscription.current_start),
      currentEnd: toDate(subscription.current_end),
    });
    return { subscriptionId: subscription.id, keyId: razorpay.config.keyId };
  }

  /** Called with what Checkout returns after the first payment. */
  async confirm(userId: string, body: ConfirmBody): Promise<void> {
    const razorpay = this.requireRazorpay();
    if (!razorpay.checkoutSignatureValid(body.razorpay_payment_id, body.razorpay_subscription_id, body.razorpay_signature)) {
      throw new HttpError(400, 'INVALID_SIGNATURE', 'We could not confirm this payment. If money was taken, contact us and we will sort it out.');
    }
    const company = await this.ownedCompany(userId, true);
    const local = await SubscriptionModel.findOne({ razorpayId: body.razorpay_subscription_id, companyId: company._id }).lean<Subscription>();
    if (!local) throw notFound('Subscription not found');
    const [remote, payment] = await Promise.all([
      razorpay.getSubscription(body.razorpay_subscription_id),
      razorpay.getPayment(body.razorpay_payment_id),
    ]);
    await this.applySubscription(remote);
    if (payment.status === 'captured' || payment.status === 'authorized') await this.recordPayment(remote, payment);
  }

  async cancel(userId: string): Promise<void> {
    const razorpay = this.requireRazorpay();
    const company = await this.ownedCompany(userId, true);
    const current = await this.latestSubscription(company._id);
    if (!current || !PAYING_STATUSES.includes(current.status)) throw conflict('There is no active plan to cancel.');
    await razorpay.cancelSubscription(current.razorpayId);
    await SubscriptionModel.updateOne({ _id: current._id }, { $set: { cancelAtCycleEnd: true } });
  }

  async submitVerification(userId: string, body: VerificationBody): Promise<void> {
    const company = await this.ownedCompany(userId, true);
    const current = await this.latestSubscription(company._id);
    if (!current || !PAYING_STATUSES.includes(current.status)) throw conflict('Join the Verified plan first, then share your business details.');
    const existing = await VerificationModel.findOne({ companyId: company._id }, { status: 1 }).lean<{ status: VerificationStatus }>();
    if (existing?.status === 'approved') throw conflict('Your business is already verified.');
    await VerificationModel.updateOne(
      { companyId: company._id },
      { $set: { ...body, status: 'pending', reviewNote: '', submittedAt: new Date() }, $unset: { decidedAt: 1 } },
      { upsert: true },
    );
  }

  /** Razorpay webhooks keep subscription state and invoices in step, even when the visitor closes the page. */
  async handleWebhook(rawBody: string, signature: string): Promise<void> {
    const razorpay = this.requireRazorpay();
    if (!razorpay.webhookSignatureValid(rawBody, signature)) throw new HttpError(400, 'INVALID_SIGNATURE', 'Invalid webhook signature');
    const event = JSON.parse(rawBody) as {
      event: string;
      payload: { subscription?: { entity: RazorpaySubscription }; payment?: { entity: RazorpayPayment } };
    };
    const subscription = event.payload.subscription?.entity;
    if (!event.event.startsWith('subscription.') || !subscription) return;
    await this.applySubscription(subscription);
    const payment = event.payload.payment?.entity;
    if (event.event === 'subscription.charged' && payment) await this.recordPayment(subscription, payment);
  }

  async listVerifications(status: VerificationStatus, page: number, limit: number): Promise<Page<Verification & { company: { slug: string; name: string; website: string } | null; subscriptionStatus: SubscriptionStatus | null }>> {
    const filter = { status };
    const [rows, total] = await Promise.all([
      VerificationModel.find(filter).sort({ submittedAt: 1 }).skip((page - 1) * limit).limit(limit).lean<Verification[]>(),
      VerificationModel.countDocuments(filter),
    ]);
    const items = await Promise.all(
      rows.map(async (row) => {
        const [company, subscription] = await Promise.all([this.companies.summaryForAdmin(row.companyId), this.latestSubscription(row.companyId)]);
        return { ...row, company, subscriptionStatus: subscription?.status ?? null };
      }),
    );
    return toPage(items, total, page, limit);
  }

  async decideVerification(id: string, status: Exclude<VerificationStatus, 'pending'>, note = ''): Promise<void> {
    if (!Types.ObjectId.isValid(id)) throw notFound('Verification not found');
    const row = await VerificationModel.findOneAndUpdate(
      { _id: id, status: 'pending' },
      { $set: { status, reviewNote: note, decidedAt: new Date() } },
      { returnDocument: 'after' },
    ).lean<Verification>();
    if (!row) throw notFound('No pending verification with this id');
    await this.syncBadge(row.companyId);
  }

  async getInvoice(userId: string, id: string): Promise<Invoice & { seller: Seller }> {
    const company = await this.ownedCompany(userId, true);
    if (!Types.ObjectId.isValid(id)) throw notFound('Invoice not found');
    const invoice = await InvoiceModel.findOne({ _id: id, companyId: company._id }).lean<Invoice>();
    if (!invoice) throw notFound('Invoice not found');
    return { ...invoice, currency: invoice.currency ?? 'INR', seller: this.seller };
  }

  private async applySubscription(remote: RazorpaySubscription): Promise<void> {
    const local = await SubscriptionModel.findOneAndUpdate(
      { razorpayId: remote.id },
      { $set: { status: remote.status, currentStart: toDate(remote.current_start), currentEnd: toDate(remote.current_end) } },
      { returnDocument: 'after' },
    ).lean<Subscription>();
    if (local) await this.syncBadge(local.companyId);
  }

  /** One invoice per payment; the webhook and the checkout confirmation may both report it. */
  private async recordPayment(subscription: RazorpaySubscription, payment: RazorpayPayment): Promise<void> {
    if (await InvoiceModel.exists({ razorpayPaymentId: payment.id })) return;
    const local = await SubscriptionModel.findOne({ razorpayId: subscription.id }).lean<Subscription>();
    if (!local) return;
    const [company, verification] = await Promise.all([
      this.companies.summaryForAdmin(local.companyId),
      VerificationModel.findOne({ companyId: local.companyId }).lean<Verification>(),
    ]);
    const paidAt = toDate(payment.created_at) ?? new Date();
    const buyerGstin = verification?.gstin ?? '';
    // Same state: CGST and SGST at 9% each. Different or unknown state: IGST at 18%.
    const intraState = Boolean(this.seller.gstin && buyerGstin && this.seller.gstin.slice(0, 2) === buyerGstin.slice(0, 2));
    const taxable = Math.round(payment.amount / (1 + VERIFIED_PLAN.gstRate));
    const gst = payment.amount - taxable;
    const half = Math.floor(gst / 2);
    try {
      await InvoiceModel.create({
        companyId: local.companyId,
        number: await this.nextInvoiceNumber(paidAt),
        razorpayPaymentId: payment.id,
        razorpaySubscriptionId: subscription.id,
        description: `${VERIFIED_PLAN.name}, monthly plan`,
        taxable,
        cgst: intraState ? half : 0,
        sgst: intraState ? gst - half : 0,
        igst: intraState ? 0 : gst,
        total: payment.amount,
        currency: payment.currency || VERIFIED_PLAN.currency,
        billedTo: {
          name: verification?.legalName ?? company?.name ?? 'Company',
          gstin: buyerGstin,
          address: verification?.address ?? '',
        },
        periodStart: toDate(subscription.current_start),
        periodEnd: toDate(subscription.current_end),
        paidAt,
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }

  /** Badge on only while the check is approved and the plan is paying. */
  private async syncBadge(companyId: Types.ObjectId): Promise<void> {
    const [subscription, verification] = await Promise.all([
      this.latestSubscription(companyId),
      VerificationModel.findOne({ companyId }, { status: 1 }).lean<{ status: VerificationStatus }>(),
    ]);
    const verified = Boolean(subscription && PAYING_STATUSES.includes(subscription.status) && verification?.status === 'approved');
    await this.companies.setVerified(companyId, verified);
  }

  /** Invoice numbers run per Indian financial year (April to March): AF/2026-27/00001. */
  private async nextInvoiceNumber(paidAt: Date): Promise<string> {
    const ist = new Date(paidAt.getTime() + 5.5 * 3600_000);
    const startYear = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
    const fy = `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
    const counter = await SettingModel.findOneAndUpdate({ _id: `invoice:${fy}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' }).lean<{ seq: number }>();
    return `AF/${fy}/${String(counter?.seq ?? 1).padStart(5, '0')}`;
  }

  private async ensurePlan(): Promise<string> {
    if (this.planId) return this.planId;
    const saved = await SettingModel.findById(PLAN_SETTING).lean<{ value?: string }>();
    if (saved?.value) return saved.value;
    const plan = await this.requireRazorpay().createPlan({
      name: VERIFIED_PLAN.name,
      amount: VERIFIED_PLAN.total,
      currency: VERIFIED_PLAN.currency,
      description: '$59 a month, GST included',
    });
    await SettingModel.updateOne({ _id: PLAN_SETTING }, { $set: { value: plan.id } }, { upsert: true });
    return plan.id;
  }

  private latestSubscription(companyId: Types.ObjectId): Promise<Subscription | null> {
    return SubscriptionModel.findOne({ companyId }).sort({ createdAt: -1, _id: -1 }).lean<Subscription>();
  }

  private async ownedCompany(userId: string, required: true): Promise<OwnedBasics>;
  private async ownedCompany(userId: string, required: false): Promise<OwnedBasics | null>;
  private async ownedCompany(userId: string, required: boolean): Promise<OwnedBasics | null> {
    const company = await this.companies.ownedBasics(userId);
    if (!company && required) throw notFound('List your company first.');
    return company;
  }

  private requireRazorpay(): RazorpayClient {
    if (!this.razorpay) throw new HttpError(503, 'PAYMENTS_DISABLED', 'Online payment is not switched on yet.');
    return this.razorpay;
  }
}
