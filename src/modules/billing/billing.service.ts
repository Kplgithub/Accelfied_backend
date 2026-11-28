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
import { CURRENCIES, DEFAULT_CURRENCY, PriceBook, type Currency, type Prices } from './price-book.js';
import type { RazorpayClient, RazorpayPayment, RazorpaySubscription } from './razorpay.js';

export { CURRENCIES, DEFAULT_CURRENCY, type Currency } from './price-book.js';

export type PlanKey = 'verified-monthly' | 'verified-yearly' | 'sponsor-monthly';
export const PLAN_KEYS: readonly PlanKey[] = ['verified-monthly', 'verified-yearly', 'sponsor-monthly'];

interface PlanDef {
  key: PlanKey;
  product: Product;
  interval: Interval;
  name: string;
}

/** Everything a company can subscribe to. Prices come from the price book (admin Plan and prices). */
export const PLANS: Record<PlanKey, PlanDef> = {
  'verified-monthly': { key: 'verified-monthly', product: 'verified', interval: 'monthly', name: 'Verified plan' },
  'verified-yearly': { key: 'verified-yearly', product: 'verified', interval: 'yearly', name: 'Verified plan' },
  'sponsor-monthly': { key: 'sponsor-monthly', product: 'sponsor', interval: 'monthly', name: 'Accelfied Sponsored listing' },
};
const GST_RATE = 0.18;
/** Charges Razorpay may take before a subscription ends: ten years either way. */
const TOTAL_COUNT: Record<Interval, number> = { monthly: 120, yearly: 10 };

export type PlanDto = { name: string; taxable: number; gst: number; total: number; gstRate: number; currency: Currency; interval: Interval };
/** Both periods of the Verified plan in each currency, for the website to show the visitor's one. */
export type PlanPrices = Record<Currency, Record<Interval, PlanDto>>;

export const planDto = (key: PlanKey, currency: Currency, total: number): PlanDto => {
  const plan = PLANS[key];
  const taxable = Math.round(total / (1 + GST_RATE));
  return { name: plan.name, taxable, gst: total - taxable, total, gstRate: GST_RATE, currency, interval: plan.interval };
};

/** "$6", "$5.50" or "₹4,999", for Razorpay plan descriptions. */
export function formatAmount(minor: number, currency: Currency): string {
  const whole = minor / 100;
  if (currency === 'INR') return `₹${whole.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  return Number.isInteger(whole) ? `$${whole}` : `$${whole.toFixed(2)}`;
}

const describePlan = (key: PlanKey, currency: Currency, total: number) =>
  `${formatAmount(total, currency)} ${key === 'verified-yearly' ? 'a year' : key === 'sponsor-monthly' ? 'a month per directory page' : 'a month'}, GST included`;

/** A two-letter country code, or nothing. Used to note where a payment came from. */
export const countryOrNull = (value: string | null | undefined): string | null => (value && /^[A-Z]{2}$/.test(value) ? value : null);

const verifiedPlanKey = (interval: Interval | undefined): PlanKey => (interval === 'yearly' ? 'verified-yearly' : 'verified-monthly');
const planOf = (subscription: Pick<Subscription, 'product' | 'interval'>): PlanDef =>
  subscription.product === 'sponsor' ? PLANS['sponsor-monthly'] : PLANS[verifiedPlanKey(subscription.interval)];

/** How a payment was made, as Razorpay names it: "upi", "card", "netbanking", "emandate", "wallet". */
const methodOf = (payment: RazorpayPayment): string => (typeof payment.method === 'string' ? payment.method.slice(0, 20) : '');
/** A card issued outside India. */
const internationalOf = (payment: RazorpayPayment): boolean => Boolean(payment.international ?? payment.card?.international);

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
  /** Both periods in each currency: the website shows rupees in India and dollars elsewhere. */
  prices: PlanPrices;
  /** Where the company's head office is (ISO code), the first hint for which currency to show. */
  company: { id: string; name: string; status: string; verified: boolean; countryCode: string | null } | null;
  /** `amount`: what each renewal charges (the price when it started); null on older plans. */
  subscription: {
    id: string;
    status: SubscriptionStatus;
    interval: Interval;
    currency: Currency;
    amount: number | null;
    currentEnd: string | null;
    cancelAtCycleEnd: boolean;
  } | null;
  verification: (Omit<Verification, '_id' | 'companyId' | 'submittedAt' | 'decidedAt'> & { submittedAt: string; decidedAt: string | null }) | null;
  invoices: Array<{ id: string; number: string; description: string; total: number; currency: string; method: string; paidAt: string; periodStart: string | null; periodEnd: string | null }>;
}

type Listener = (subscription: Subscription) => Promise<void>;

/** What billing emails and checkout reminders hear about. Listeners never slow or break a payment. */
export type BillingEvent =
  | { type: 'checkout-started'; companyId: Types.ObjectId; userId: string }
  | { type: 'paid'; subscription: Subscription; invoice: Invoice; first: boolean }
  | { type: 'status'; subscription: Subscription; from: SubscriptionStatus }
  | { type: 'cancel-scheduled'; subscription: Subscription };

type OwnedBasics = { _id: Types.ObjectId; name: string; status: string; verified: boolean; countryCode?: string | null };

/**
 * Razorpay plans cannot change price, so the setting is per plan and price: a new price creates a new plan.
 * The monthly Verified plan keeps the key it had before other plans existed.
 * Test-mode plans do not exist in live mode (and the other way round), so test keys save their plans apart.
 */
const planSetting = (plan: PlanDef, currency: Currency, total: number, testMode: boolean) => {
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
    readonly prices: PriceBook = new PriceBook(),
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

  /** Every price in both currencies, from the admin Plan and prices page. */
  planPrices(): Promise<Prices> {
    return this.prices.get();
  }

  async planFor(key: PlanKey, currency: Currency = DEFAULT_CURRENCY): Promise<PlanDto> {
    return planDto(key, currency, (await this.prices.get())[key][currency]);
  }

  /** Dollar plans, for anything that only knows dollars. */
  async publicPlans(): Promise<Record<PlanKey, PlanDto>> {
    const prices = await this.prices.get();
    return Object.fromEntries(PLAN_KEYS.map((key) => [key, planDto(key, DEFAULT_CURRENCY, prices[key][DEFAULT_CURRENCY])])) as Record<PlanKey, PlanDto>;
  }

  async verifiedPrices(): Promise<PlanPrices> {
    const prices = await this.prices.get();
    const both = (currency: Currency) => ({
      monthly: planDto('verified-monthly', currency, prices['verified-monthly'][currency]),
      yearly: planDto('verified-yearly', currency, prices['verified-yearly'][currency]),
    });
    return { USD: both('USD'), INR: both('INR') };
  }

  /** What the admin sees on the plan settings page. Secrets are never returned. */
  async settingsForAdmin() {
    const [prices, history] = await Promise.all([this.prices.get(), this.prices.history()]);
    const pairs = PLAN_KEYS.flatMap((key) => CURRENCIES.map((currency) => ({ key, currency, setting: planSetting(PLANS[key], currency, prices[key][currency], this.testMode) })));
    const stored = await SettingModel.find({ _id: { $in: pairs.map((pair) => pair.setting) } }).lean<Array<{ _id: string; value?: string }>>();
    const storedId = (setting: string) => stored.find((row) => row._id === setting)?.value ?? '';
    const keyId = this.razorpay?.config.keyId ?? '';
    const monthlyUsd = pairs.find((pair) => pair.key === 'verified-monthly' && pair.currency === DEFAULT_CURRENCY)!;
    return {
      enabled: this.enabled,
      mode: keyId.startsWith('rzp_live_') ? 'live' : keyId ? 'test' : 'off',
      keyId: keyId ? `${keyId.slice(0, 12)}…` : '',
      webhookConfigured: Boolean(this.razorpay?.config.webhookSecret),
      planId: this.planId ?? storedId(monthlyUsd.setting),
      plan: planDto('verified-monthly', DEFAULT_CURRENCY, prices['verified-monthly'][DEFAULT_CURRENCY]),
      plans: pairs.map(({ key, currency, setting }) => ({
        key,
        product: PLANS[key].product,
        ...planDto(key, currency, prices[key][currency]),
        planId: key === 'verified-monthly' && currency === DEFAULT_CURRENCY && this.planId ? this.planId : storedId(setting),
      })),
      prices,
      priceChanges: history,
      seller: this.seller,
    };
  }

  async overview(userId: string): Promise<BillingDto> {
    const [company, prices] = await Promise.all([this.ownedCompany(userId, false), this.verifiedPrices()]);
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
      plan: prices[DEFAULT_CURRENCY].monthly,
      plans: prices[DEFAULT_CURRENCY],
      prices,
      company: company
        ? { id: company._id.toString(), name: company.name, status: company.status, verified: company.verified, countryCode: company.countryCode ?? null }
        : null,
      subscription: current
        ? {
            id: current.razorpayId,
            status: current.status,
            interval: current.interval ?? 'monthly',
            currency: current.currency ?? DEFAULT_CURRENCY,
            amount: typeof current.amount === 'number' ? current.amount : null,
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
        method: invoice.method ?? '',
        paidAt: invoice.paidAt.toISOString(),
        periodStart: invoice.periodStart?.toISOString() ?? null,
        periodEnd: invoice.periodEnd?.toISOString() ?? null,
      })),
    };
  }

  /** Starts a subscription; the website then opens Razorpay Checkout with its id. */
  async subscribe(
    userId: string,
    interval: Interval = 'monthly',
    currency: Currency = DEFAULT_CURRENCY,
    buyerCountry: string | null = null,
  ): Promise<{ subscriptionId: string; keyId: string }> {
    const razorpay = this.requireRazorpay();
    const company = await this.ownedCompany(userId, true);
    if (company.status !== 'published') throw conflict('Your listing must be live before you can join the Verified plan.');
    const current = await this.latestSubscription(company._id);
    if (current && PAYING_STATUSES.includes(current.status)) throw conflict('Your company is already on the Verified plan.');
    // Reuse a subscription that was created but never paid, so retries do not pile up.
    this.emit({ type: 'checkout-started', companyId: company._id, userId });
    // Only while its price is still the current one: after a price change the next checkout gets the new price.
    if (current?.status === 'created' && (current.interval ?? 'monthly') === interval && (current.currency ?? DEFAULT_CURRENCY) === currency) {
      const price = (await this.prices.get())[verifiedPlanKey(interval)][currency];
      if (current.amount === undefined || current.amount === price) return { subscriptionId: current.razorpayId, keyId: razorpay.config.keyId };
    }
    return this.startSubscription(company._id, userId, verifiedPlanKey(interval), currency, undefined, buyerCountry);
  }

  /** Creates a Razorpay subscription for one of our plans and records it. Checkout then takes the first payment. */
  async startSubscription(
    companyId: Types.ObjectId,
    userId: string,
    key: PlanKey,
    currency: Currency = DEFAULT_CURRENCY,
    page?: { pageKey: string; pageLabel: string },
    buyerCountry: string | null = null,
  ): Promise<{ subscriptionId: string; keyId: string }> {
    const razorpay = this.requireRazorpay();
    const plan = PLANS[key];
    const amount = (await this.prices.get())[key][currency];
    const country = countryOrNull(buyerCountry);
    const notes: Record<string, string> = {
      companyId: companyId.toString(),
      userId,
      plan: key,
      currency,
      ...(page ? { page: page.pageKey } : {}),
      ...(country ? { country } : {}),
    };
    const subscription = await razorpay.createSubscription(await this.ensurePlan(plan, currency, amount), TOTAL_COUNT[plan.interval], notes);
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
      amount,
      ...(country ? { country } : {}),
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
        method: methodOf(payment),
        international: internationalOf(payment),
        ...(local.country ? { country: local.country } : {}),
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
  private async ensurePlan(plan: PlanDef, currency: Currency, amount: number): Promise<string> {
    // RAZORPAY_PLAN_ID is an old $6 plan; any other price or currency uses our own.
    if (plan.key === 'verified-monthly' && currency === DEFAULT_CURRENCY && amount === 600 && this.planId) return this.planId;
    const setting = planSetting(plan, currency, amount, this.testMode);
    const saved = await SettingModel.findById(setting).lean<{ value?: string }>();
    if (saved?.value) return saved.value;
    const created = await this.requireRazorpay().createPlan({
      name: plan.name,
      amount,
      currency,
      description: describePlan(plan.key, currency, amount),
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
