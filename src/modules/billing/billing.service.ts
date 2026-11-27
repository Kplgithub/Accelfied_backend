import { Types } from 'mongoose';
import { conflict, HttpError, isDuplicateKey, notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import type { CompanyService } from '../companies/company.service.js';
import {
  InvoiceModel,
  PAYING_STATUSES,
  type Interval,
  type Product,
  SettingModel,
  SubscriptionModel,
  TEST_INVOICES,
  TEST_SUBSCRIPTIONS,
  VerificationModel,
  type Invoice,
  type Subscription,
  type SubscriptionStatus,
  type Verification,
  type VerificationStatus,
} from './billing.model.js';
import type { ConfirmBody, VerificationBody } from './billing.schemas.js';
import { modeOfKey, nextInvoiceNumber, type PaymentMode } from './payment-mode.js';
import type { RazorpayClient, RazorpayPayment, RazorpaySubscription } from './razorpay.js';

export type PlanKey = 'verified-monthly' | 'verified-yearly' | 'sponsor-monthly';

/**
 * New payments are charged only in US dollars. Rupee prices stay below for subscriptions
 * and orders that were started in rupees before dollars-only, so their renewals still work.
 */
export const CURRENCIES = ['USD', 'INR'] as const;
export type Currency = (typeof CURRENCIES)[number];
/** The currency of every new payment. */
export const DEFAULT_CURRENCY: Currency = 'USD';

interface PlanDef {
  key: PlanKey;
  product: Product;
  interval: Interval;
  name: string;
  /** Total charged per currency, GST included, in the smallest unit (cents, paise). */
  totals: Record<Currency, number>;
  /** How the plan is described on Razorpay. */
  description: Record<Currency, string>;
}

/** Everything a company can pay for. Prices include 18% GST. */
export const PLANS: Record<PlanKey, PlanDef> = {
  'verified-monthly': {
    key: 'verified-monthly',
    product: 'verified',
    interval: 'monthly',
    name: 'Verified plan',
    totals: { USD: 600, INR: 52_000 },
    description: { USD: '$6 a month, GST included', INR: '₹520 a month, GST included' },
  },
  'verified-yearly': {
    key: 'verified-yearly',
    product: 'verified',
    interval: 'yearly',
    name: 'Verified plan',
    totals: { USD: 5_900, INR: 499_900 },
    description: { USD: '$59 a year, GST included', INR: '₹4,999 a year, GST included' },
  },
  'sponsor-monthly': {
    key: 'sponsor-monthly',
    product: 'sponsor',
    interval: 'monthly',
    name: 'Accelfied Sponsored listing',
    totals: { USD: 2_900, INR: 245_000 },
    description: { USD: '$29 a month per directory page, GST included', INR: '₹2,450 a month per directory page, GST included' },
  },
};
const GST_RATE = 0.18;
/** Charges Razorpay may take before a subscription ends: ten years either way. */
const TOTAL_COUNT: Record<Interval, number> = { monthly: 120, yearly: 10 };

/** The Verified plan, monthly: $6 a month, 18% GST included. Amounts in cents. */
export const VERIFIED_PLAN = {
  name: PLANS['verified-monthly'].name,
  currency: DEFAULT_CURRENCY,
  total: PLANS['verified-monthly'].totals[DEFAULT_CURRENCY],
  gstRate: GST_RATE,
  /** The part of the price before GST, as the invoice shows it. */
  get taxable() {
    return Math.round(this.total / (1 + this.gstRate));
  },
  get gst() {
    return this.total - this.taxable;
  },
};

export type PlanDto = { name: string; taxable: number; gst: number; total: number; gstRate: number; currency: string; interval: Interval };
export const planDto = (key: PlanKey = 'verified-monthly', currency: Currency = DEFAULT_CURRENCY, totalOverride?: number): PlanDto => {
  const plan = PLANS[key];
  const total = totalOverride ?? plan.totals[currency];
  const taxable = Math.round(total / (1 + GST_RATE));
  return { name: plan.name, taxable, gst: total - taxable, total, gstRate: GST_RATE, currency, interval: plan.interval };
};

const PLAN_PRICES_KEY = 'billing.planPrices';

function formatUsdLabel(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

function planWithUsdPrice(key: PlanKey, usdCents: number): PlanDef {
  const base = PLANS[key];
  if (usdCents === base.totals.USD) return base;
  const suffix = key === 'verified-yearly' ? 'a year, GST included' : key === 'sponsor-monthly' ? 'a month per directory page, GST included' : 'a month, GST included';
  return {
    ...base,
    totals: { ...base.totals, USD: usdCents },
    description: { ...base.description, USD: `${formatUsdLabel(usdCents)} ${suffix}` },
  };
}

const verifiedPlanKey = (interval: Interval | undefined): PlanKey => (interval === 'yearly' ? 'verified-yearly' : 'verified-monthly');
const planOf = (subscription: Pick<Subscription, 'product' | 'interval'>): PlanDef =>
  subscription.product === 'sponsor' ? PLANS['sponsor-monthly'] : PLANS[verifiedPlanKey(subscription.interval)];

/** Verified subscriptions; ones made before sponsored places existed have no product. */
const VERIFIED_ONLY = { product: { $ne: 'sponsor' } } as const;

export interface Seller {
  legalName: string;
  gstin: string;
  address: string;
}

export interface BillingDto {
  enabled: boolean;
  keyId: string | null;
  /** The monthly plan; `plans` has both billing periods. */
  plan: PlanDto;
  plans: Record<Interval, PlanDto>;
  company: { id: string; name: string; status: string; verified: boolean } | null;
  subscription: { id: string; status: SubscriptionStatus; interval: Interval; currency: Currency; currentEnd: string | null; cancelAtCycleEnd: boolean } | null;
  verification: (Omit<Verification, '_id' | 'companyId' | 'submittedAt' | 'decidedAt'> & { submittedAt: string; decidedAt: string | null }) | null;
  invoices: Array<{ id: string; number: string; description: string; total: number; currency: string; paidAt: string; periodStart: string | null; periodEnd: string | null }>;
}

type Listener = (subscription: Subscription) => Promise<void>;

/** What billing emails and checkout reminders hear about. Listeners never slow or break a payment. */
export type BillingEvent =
  | { type: 'checkout-started'; companyId: Types.ObjectId; userId: string }
  | { type: 'paid'; subscription: Subscription; invoice: Invoice; first: boolean }
  | { type: 'status'; subscription: Subscription; from: SubscriptionStatus }
  | { type: 'cancel-scheduled'; subscription: Subscription };

type OwnedBasics = { _id: Types.ObjectId; name: string; status: string; verified: boolean };

/**
 * Razorpay plans cannot change price, so the setting is per plan and price: a new price creates a new plan.
 * The monthly Verified plan keeps the key it had before other plans existed.
 * Test-mode plans do not exist in live mode (and the other way round), so test keys save their plans apart.
 */
const planSetting = (plan: PlanDef, currency: Currency, testMode: boolean) => {
  const total = plan.totals[currency];
  const key = plan.key === 'verified-monthly' ? `razorpay.verifiedPlanId.${currency}${total}` : `razorpay.planId.${plan.key}.${currency}${total}`;
  return testMode ? `${key}.test` : key;
};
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

  private readonly listeners: Listener[] = [];
  private readonly eventListeners: Array<(event: BillingEvent) => Promise<void> | void> = [];

  /** Billing emails and checkout reminders listen here. */
  onEvent(listener: (event: BillingEvent) => Promise<void> | void): void {
    this.eventListeners.push(listener);
  }

  private emit(event: BillingEvent): void {
    for (const listener of this.eventListeners) {
      Promise.resolve()
        .then(() => listener(event))
        .catch((error) => console.error(`Billing ${event.type} listener failed`, error));
    }
  }

  /** Sponsored places hear about their subscriptions here, so billing does not depend on them. */
  onSponsorChange(listener: Listener): void {
    this.listeners.push(listener);
  }

  get enabled(): boolean {
    return this.razorpay !== null;
  }

  /** Live or test Razorpay keys. Test keys keep their own plans (see planSetting) and records. */
  get mode(): PaymentMode {
    return modeOfKey(this.razorpay?.config.keyId);
  }

  private get testMode(): boolean {
    return this.mode === 'test';
  }

  /** Current USD prices (in cents) for each plan, with hardcoded defaults as fallback. */
  async planPrices(): Promise<Record<PlanKey, number>> {
    const row = await SettingModel.findById(PLAN_PRICES_KEY).lean<{ value?: Partial<Record<PlanKey, number>> }>();
    const saved = row?.value ?? {};
    const valid = (key: PlanKey) => {
      const value = saved[key];
      return typeof value === 'number' && Number.isInteger(value) && value >= 100 ? value : PLANS[key].totals[DEFAULT_CURRENCY];
    };
    return {
      'verified-monthly': valid('verified-monthly'),
      'verified-yearly': valid('verified-yearly'),
      'sponsor-monthly': valid('sponsor-monthly'),
    };
  }

  async savePlanPrices(prices: Record<PlanKey, number>): Promise<void> {
    await SettingModel.updateOne({ _id: PLAN_PRICES_KEY }, { $set: { value: prices } }, { upsert: true });
  }

  async planFor(key: PlanKey, currency: Currency = DEFAULT_CURRENCY): Promise<PlanDto> {
    const prices = await this.planPrices();
    return planDto(key, currency, currency === DEFAULT_CURRENCY ? prices[key] : undefined);
  }

  async publicPlans(): Promise<Record<PlanKey, PlanDto>> {
    const prices = await this.planPrices();
    return {
      'verified-monthly': planDto('verified-monthly', DEFAULT_CURRENCY, prices['verified-monthly']),
      'verified-yearly': planDto('verified-yearly', DEFAULT_CURRENCY, prices['verified-yearly']),
      'sponsor-monthly': planDto('sponsor-monthly', DEFAULT_CURRENCY, prices['sponsor-monthly']),
    };
  }

  /** What the admin sees on the plan settings page. Secrets are never returned. */
  async settingsForAdmin() {
    const keys = Object.keys(PLANS) as PlanKey[];
    const prices = await this.planPrices();
    const settingIds = keys.map((key) => planSetting(planWithUsdPrice(key, prices[key]), DEFAULT_CURRENCY, this.testMode));
    const stored = await SettingModel.find({ _id: { $in: settingIds } }).lean<Array<{ _id: string; value?: string }>>();
    const storedId = (key: PlanKey, currency: Currency = DEFAULT_CURRENCY) =>
      stored.find((row) => row._id === planSetting(planWithUsdPrice(key, prices[key]), currency, this.testMode))?.value ?? '';
    const keyId = this.razorpay?.config.keyId ?? '';
    return {
      enabled: this.enabled,
      mode: keyId.startsWith('rzp_live_') ? 'live' : keyId ? 'test' : 'off',
      keyId: keyId ? `${keyId.slice(0, 12)}…` : '',
      webhookConfigured: Boolean(this.razorpay?.config.webhookSecret),
      planId: this.planId ?? storedId('verified-monthly'),
      plan: planDto('verified-monthly', DEFAULT_CURRENCY, prices['verified-monthly']),
      // Only the dollar plans: nothing new is charged in rupees.
      plans: keys.map((key) => ({
        key,
        product: PLANS[key].product,
        ...planDto(key, DEFAULT_CURRENCY, prices[key]),
        planId: key === 'verified-monthly' && this.planId ? this.planId : storedId(key, DEFAULT_CURRENCY),
      })),
      seller: this.seller,
    };
  }

  async overview(userId: string): Promise<BillingDto> {
    const [company, prices] = await Promise.all([this.ownedCompany(userId, false), this.planPrices()]);
    const [subscription, verification, invoices] = company
      ? await Promise.all([
          this.latestSubscription(company._id),
          VerificationModel.findOne({ companyId: company._id }).lean<Verification>(),
          InvoiceModel.find({ companyId: company._id }).sort({ paidAt: -1, _id: -1 }).limit(36).lean<Invoice[]>(),
        ])
      : [null, null, []];
    let current = subscription;
    if (company) {
      current = await this.refreshIfStuck(current, verification?.status);
      // Self-heal: the badge follows the plan and the check, even if an earlier update was missed.
      const expected = Boolean(current && PAYING_STATUSES.includes(current.status) && verification?.status === 'approved');
      if (expected !== company.verified) {
        await this.companies.setVerified(company._id, expected);
        company.verified = expected;
      }
    }
    return {
      enabled: this.enabled,
      keyId: this.razorpay?.config.keyId ?? null,
      plan: planDto('verified-monthly', DEFAULT_CURRENCY, prices['verified-monthly']),
      plans: {
        monthly: planDto('verified-monthly', DEFAULT_CURRENCY, prices['verified-monthly']),
        yearly: planDto('verified-yearly', DEFAULT_CURRENCY, prices['verified-yearly']),
      },
      company: company ? { id: company._id.toString(), name: company.name, status: company.status, verified: company.verified } : null,
      subscription: current
        ? {
            id: current.razorpayId,
            status: current.status,
            interval: current.interval ?? 'monthly',
            currency: current.currency ?? DEFAULT_CURRENCY,
            currentEnd: current.currentEnd?.toISOString() ?? null,
            cancelAtCycleEnd: current.cancelAtCycleEnd,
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
        description: invoice.description,
        total: invoice.total,
        currency: invoice.currency ?? 'INR',
        paidAt: invoice.paidAt.toISOString(),
        periodStart: invoice.periodStart?.toISOString() ?? null,
        periodEnd: invoice.periodEnd?.toISOString() ?? null,
      })),
    };
  }

  /** Starts a subscription; the website then opens Razorpay Checkout with its id. */
  async subscribe(userId: string, interval: Interval = 'monthly', currency: Currency = DEFAULT_CURRENCY): Promise<{ subscriptionId: string; keyId: string }> {
    const razorpay = this.requireRazorpay();
    const company = await this.ownedCompany(userId, true);
    if (company.status !== 'published') throw conflict('Your listing must be live before you can join the Verified plan.');
    const current = await this.latestSubscription(company._id);
    if (current && PAYING_STATUSES.includes(current.status)) throw conflict('Your company is already on the Verified plan.');
    // Reuse a subscription that was created but never paid, so retries do not pile up.
    this.emit({ type: 'checkout-started', companyId: company._id, userId });
    if (current?.status === 'created' && (current.interval ?? 'monthly') === interval && (current.currency ?? DEFAULT_CURRENCY) === currency) {
      return { subscriptionId: current.razorpayId, keyId: razorpay.config.keyId };
    }
    return this.startSubscription(company._id, userId, verifiedPlanKey(interval), currency);
  }

  /** Creates a Razorpay subscription for one of our plans and records it. Checkout then takes the first payment. */
  async startSubscription(
    companyId: Types.ObjectId,
    userId: string,
    key: PlanKey,
    currency: Currency = DEFAULT_CURRENCY,
    page?: { pageKey: string; pageLabel: string },
  ): Promise<{ subscriptionId: string; keyId: string }> {
    const razorpay = this.requireRazorpay();
    const prices = await this.planPrices();
    const plan = planWithUsdPrice(key, prices[key]);
    const notes: Record<string, string> = { companyId: companyId.toString(), userId, plan: key, currency, ...(page ? { page: page.pageKey } : {}) };
    const subscription = await razorpay.createSubscription(await this.ensurePlan(plan, currency), TOTAL_COUNT[plan.interval], notes);
    await SubscriptionModel.create({
      companyId,
      userId,
      razorpayId: subscription.id,
      status: subscription.status as SubscriptionStatus,
      currentStart: toDate(subscription.current_start),
      currentEnd: toDate(subscription.current_end),
      product: plan.product,
      interval: plan.interval,
      currency,
      ...page,
      mode: this.mode,
    });
    return { subscriptionId: subscription.id, keyId: razorpay.config.keyId };
  }

  /** Stops a subscription at the end of the paid period. */
  async cancelAtPeriodEnd(subscription: Pick<Subscription, '_id' | 'razorpayId'>): Promise<void> {
    await this.requireRazorpay().cancelSubscription(subscription.razorpayId);
    const updated = await SubscriptionModel.findOneAndUpdate(
      { _id: subscription._id, cancelAtCycleEnd: { $ne: true } },
      { $set: { cancelAtCycleEnd: true } },
      { returnDocument: 'after' },
    ).lean<Subscription>();
    if (updated) this.emit({ type: 'cancel-scheduled', subscription: updated });
  }

  get keyId(): string | null {
    return this.razorpay?.config.keyId ?? null;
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
    this.requireRazorpay();
    const company = await this.ownedCompany(userId, true);
    const current = await this.latestSubscription(company._id);
    if (!current || !PAYING_STATUSES.includes(current.status)) throw conflict('There is no active plan to cancel.');
    await this.cancelAtPeriodEnd(current);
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

  /**
   * With live keys, payments made earlier with test keys are not real money. They move to
   * test_subscriptions and test_invoices (kept, never deleted), so Verified badges, sponsored
   * places, revenue and company billing pages count real payments only. Older records that
   * have no mode yet are checked once with Razorpay: an id the live account does not know
   * was made with test keys. Safe to run on every start; a Razorpay error stops it until the next one.
   */
  async setAsideTestRecords(): Promise<{ subscriptions: number; invoices: number }> {
    const razorpay = this.razorpay;
    if (!razorpay || this.mode !== 'live') return { subscriptions: 0, invoices: 0 };

    const untaggedSubs = SubscriptionModel.find({ mode: { $exists: false } }, { razorpayId: 1 }).lean<Array<Pick<Subscription, '_id' | 'razorpayId'>>>().cursor();
    for await (const row of untaggedSubs) {
      const live = await razorpay.exists('subscriptions', row.razorpayId);
      await SubscriptionModel.updateOne({ _id: row._id }, { $set: { mode: live ? 'live' : 'test' } });
    }
    const untaggedInvoices = InvoiceModel.find({ mode: { $exists: false } }, { razorpayPaymentId: 1 }).lean<Array<Pick<Invoice, '_id' | 'razorpayPaymentId'>>>().cursor();
    for await (const row of untaggedInvoices) {
      const live = await razorpay.exists('payments', row.razorpayPaymentId);
      await InvoiceModel.updateOne({ _id: row._id }, { $set: { mode: live ? 'live' : 'test' } });
    }

    const subscriptions = await SubscriptionModel.find({ mode: 'test' }).lean<Subscription[]>();
    const invoices = await InvoiceModel.find({ mode: 'test' }).lean<Invoice[]>();
    // Copy first, then remove: a crash in between leaves a copy, never a loss. Upserts make reruns harmless.
    const copyAside = async (rows: Array<{ _id: Types.ObjectId }>, collection: string) => {
      if (rows.length) await SubscriptionModel.db.collection(collection).bulkWrite(rows.map((row) => ({ replaceOne: { filter: { _id: row._id }, replacement: row, upsert: true } })));
      return rows.map((row) => row._id);
    };
    await SubscriptionModel.deleteMany({ _id: { $in: await copyAside(subscriptions, TEST_SUBSCRIPTIONS) }, mode: 'test' });
    await InvoiceModel.deleteMany({ _id: { $in: await copyAside(invoices, TEST_INVOICES) }, mode: 'test' });

    // Badges and sponsored places follow the payments that are left.
    const verifiedCompanies = new Set(subscriptions.filter((row) => row.product !== 'sponsor').map((row) => row.companyId.toString()));
    for (const companyId of verifiedCompanies) await this.syncBadge(new Types.ObjectId(companyId));
    const sponsor = subscriptions.find((row) => row.product === 'sponsor');
    if (sponsor) await Promise.all(this.listeners.map((listener) => listener(sponsor)));
    return { subscriptions: subscriptions.length, invoices: invoices.length };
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
    const set = { status: remote.status, currentStart: toDate(remote.current_start), currentEnd: toDate(remote.current_end) };
    // A status change is taken by exactly one caller (webhook or checkout), so its email goes out once.
    const before = await SubscriptionModel.findOneAndUpdate({ razorpayId: remote.id, status: { $ne: remote.status as SubscriptionStatus } }, { $set: set }, { returnDocument: 'before' }).lean<Subscription>();
    const local = before
      ? ({ ...before, ...set } as Subscription)
      : await SubscriptionModel.findOneAndUpdate({ razorpayId: remote.id }, { $set: set }, { returnDocument: 'after' }).lean<Subscription>();
    if (!local) return;
    if (before) this.emit({ type: 'status', subscription: local, from: before.status });
    if (local.product === 'sponsor') await Promise.all(this.listeners.map((listener) => listener(local)));
    else await this.syncBadge(local.companyId);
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
    const taxable = Math.round(payment.amount / (1 + GST_RATE));
    const plan = planOf(local);
    const gst = payment.amount - taxable;
    const half = Math.floor(gst / 2);
    try {
      const invoice = await InvoiceModel.create({
        companyId: local.companyId,
        number: await nextInvoiceNumber(paidAt, local.mode ?? this.mode),
        razorpayPaymentId: payment.id,
        razorpaySubscriptionId: subscription.id,
        description: local.product === 'sponsor' ? `${plan.name}: ${local.pageLabel ?? 'directory page'}, monthly` : `${plan.name}, ${plan.interval}`,
        taxable,
        cgst: intraState ? half : 0,
        sgst: intraState ? gst - half : 0,
        igst: intraState ? 0 : gst,
        total: payment.amount,
        currency: payment.currency || local.currency || DEFAULT_CURRENCY,
        billedTo: {
          name: verification?.legalName ?? company?.name ?? 'Company',
          gstin: buyerGstin,
          address: verification?.address ?? '',
        },
        periodStart: toDate(subscription.current_start),
        periodEnd: toDate(subscription.current_end),
        paidAt,
        mode: local.mode ?? this.mode,
      });
      const count = await InvoiceModel.countDocuments({ razorpaySubscriptionId: subscription.id });
      this.emit({ type: 'paid', subscription: local, invoice: invoice.toObject<Invoice>(), first: count === 1 });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }

  /**
   * An approved company whose plan still reads as unpaid may have paid without us hearing back
   * (closed tab, missed webhook). Ask Razorpay once for the real state before showing it as unpaid.
   */
  private async refreshIfStuck(current: Subscription | null, check: VerificationStatus | undefined): Promise<Subscription | null> {
    if (!current || !this.razorpay || check !== 'approved' || PAYING_STATUSES.includes(current.status)) return current;
    if (current.status !== 'created') return current;
    try {
      await this.applySubscription(await this.razorpay.getSubscription(current.razorpayId));
      return await this.latestSubscription(current.companyId);
    } catch (error) {
      console.error('Refreshing a subscription from Razorpay failed', error);
      return current;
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

  /** The Razorpay plan id for one of our plans, made on first use. RAZORPAY_PLAN_ID overrides the monthly Verified plan. */
  private async ensurePlan(plan: PlanDef, currency: Currency): Promise<string> {
    // RAZORPAY_PLAN_ID is an old dollar plan; rupee payments always use our own.
    if (plan.key === 'verified-monthly' && currency === DEFAULT_CURRENCY && this.planId) return this.planId;
    const setting = planSetting(plan, currency, this.testMode);
    const saved = await SettingModel.findById(setting).lean<{ value?: string }>();
    if (saved?.value) return saved.value;
    const created = await this.requireRazorpay().createPlan({
      name: plan.name,
      amount: plan.totals[currency],
      currency,
      description: plan.description[currency],
      period: plan.interval,
    });
    // Two first payments at once could both create a plan; the first id saved wins and the other plan is never used.
    const stored = await SettingModel.findOneAndUpdate({ _id: setting }, { $setOnInsert: { value: created.id } }, { upsert: true, returnDocument: 'after' }).lean<{
      value?: string;
    }>();
    return stored?.value ?? created.id;
  }

  private latestSubscription(companyId: Types.ObjectId): Promise<Subscription | null> {
    return SubscriptionModel.findOne({ companyId, ...VERIFIED_ONLY }).sort({ createdAt: -1, _id: -1 }).lean<Subscription>();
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
