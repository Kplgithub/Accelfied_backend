import { Types } from 'mongoose';
import { HttpError, isDuplicateKey, notFound } from '../../lib/errors.js';
import { escapeRegex, toPage, type Page } from '../../lib/request.js';
import { UserModel } from '../auth/user.model.js';
import { InvoiceModel, PAYING_STATUSES, SettingModel, SubscriptionModel, type Invoice, type Subscription } from '../billing/billing.model.js';
import type { BillingService, PlanKey } from '../billing/billing.service.js';
import { CheckoutReminderModel } from '../checkout-reminders/checkout-reminder.model.js';
import { CompanyModel } from '../companies/company.model.js';
import type { CompanyService } from '../companies/company.service.js';
import { CompanyPostModel } from '../company-posts/company-post.model.js';
import { POST_PRICES } from '../company-posts/company-post.service.js';
import {
  MAX_EVENTS,
  PaymentAttemptModel,
  type AttemptEvent,
  type AttemptProduct,
  type AttemptStatus,
  type PaymentAttempt,
} from './payment-attempt.model.js';

/** What the website reports from the Razorpay window. Amounts and plans are never taken from it. */
export type ClientEvent = 'opened' | 'closed' | 'failed' | 'paid';

export const RANGES = ['today', '7d', 'month', 'all'] as const;
export type Range = (typeof RANGES)[number];
export const LIST_FILTERS = ['all', 'paid', 'failed', 'open'] as const;
export type ListFilter = (typeof LIST_FILTERS)[number];

export const PLAN_ROWS = ['verified-monthly', 'verified-yearly', 'sponsor-monthly', 'blog-post'] as const;
export type PlanRow = (typeof PLAN_ROWS)[number];

const IST_OFFSET = 330 * 60 * 1000;
const DAY = 86_400_000;
const BACKFILL_KEY = 'payment-activity.backfill.v1';
const OPEN: AttemptStatus[] = ['started', 'closed', 'failed'];

/** Midnight in India, as a UTC instant. */
export function startOfIstDay(now: Date): Date {
  const ist = new Date(now.getTime() + IST_OFFSET);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST_OFFSET);
}

function startOfIstMonth(now: Date, monthsBack = 0): Date {
  const ist = new Date(now.getTime() + IST_OFFSET);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - monthsBack, 1) - IST_OFFSET);
}

/** The window a range covers, and the one just before it (for "vs last month"). */
export function rangeWindow(range: Range, now = new Date()): { from: Date | null; to: Date; previous: { from: Date; to: Date } | null } {
  if (range === 'all') return { from: null, to: now, previous: null };
  if (range === 'month') {
    const from = startOfIstMonth(now);
    return { from, to: now, previous: { from: startOfIstMonth(now, 1), to: from } };
  }
  const from = range === 'today' ? startOfIstDay(now) : new Date(now.getTime() - 7 * DAY);
  const length = range === 'today' ? DAY : 7 * DAY;
  return { from, to: now, previous: { from: new Date(from.getTime() - length), to: from } };
}

const planKeyOf = (product: AttemptProduct, interval?: string): PlanRow =>
  product === 'blog-post' ? 'blog-post' : product === 'sponsor' ? 'sponsor-monthly' : interval === 'yearly' ? 'verified-yearly' : 'verified-monthly';

type CompanyCard = { slug: string; name: string };
type UserCard = { email: string; name: string };
type ReminderCard = { status: string; sendCount: number; nextSendAt: Date | null; lastSentAt: Date | null };

export type AttemptListItem = Omit<PaymentAttempt, 'events'> & { company: CompanyCard | null; user: UserCard | null; reminder: ReminderCard | null };
export type AttemptDetail = PaymentAttempt & {
  company: CompanyCard | null;
  user: UserCard | null;
  reminder: ReminderCard | null;
  invoices: Array<Pick<Invoice, 'number' | 'razorpayPaymentId' | 'total' | 'currency' | 'paidAt'> & { _id: Types.ObjectId }>;
};

export interface PaymentSummary {
  range: Range;
  from: Date | null;
  to: Date;
  revenue: { total: number; previous: number | null; inr: number };
  paid: { payments: number; companies: number };
  notPaid: number;
  failed: number;
  remindersActive: number;
  plans: Array<{ key: PlanRow; price: number; revenue: number; payments: number; companies: number; activeNow: number }>;
  funnel: { pressed: number; failedOnce: number; closed: number; paid: number };
  counts: Record<ListFilter, number>;
}

/**
 * Every checkout and what happened in it: who pressed Pay, closed the window, was refused
 * or paid. The website reports what happens inside the Razorpay window; payments
 * themselves come from billing (webhooks and confirmed checkouts), never from the browser.
 */
export class PaymentActivityService {
  private readonly openListeners: Array<(companyId: Types.ObjectId, userId: string) => Promise<void>> = [];

  constructor(
    private readonly billing: BillingService,
    private readonly companies: CompanyService,
    private readonly log: (message: string, error: unknown) => void = () => undefined,
  ) {
    billing.onEvent(async (event) => {
      if (event.type === 'paid') {
        await this.recordPaid(this.subscriptionBase(event.subscription, event.invoice.total), {
          at: event.invoice.paidAt,
          amount: event.invoice.total,
          paymentId: event.invoice.razorpayPaymentId,
          detail: event.first ? '' : 'Autopay renewal',
        });
      } else if (event.type === 'status') {
        const label = STATUS_NOTES[event.subscription.status];
        if (label) await this.note(event.subscription.razorpayId, { type: 'status', at: new Date(), detail: label });
      } else if (event.type === 'cancel-scheduled') {
        await this.note(event.subscription.razorpayId, { type: 'status', at: new Date(), detail: 'Asked to cancel at the end of the paid period' });
      }
    });
  }

  /** Checkout reminders start when a company opens any payment window. */
  onOpened(listener: (companyId: Types.ObjectId, userId: string) => Promise<void>): void {
    this.openListeners.push(listener);
  }

  // ---- What the website reports ----

  async track(userId: string, ref: string, event: ClientEvent, reason = '', now = new Date()): Promise<void> {
    const company = await this.companies.ownedBasics(userId);
    if (!company) throw notFound('List your company first.');
    const base = await this.baseFor(company._id, userId, ref);
    if (!base) throw new HttpError(404, 'CHECKOUT_NOT_FOUND', 'This checkout was not found.');

    if (event === 'paid') {
      // Only a payment our records already hold counts; the browser only tells us to look.
      await this.reconcile(base.ref, base.product);
      return;
    }
    const detail =
      event === 'failed' ? reason.trim().slice(0, 300) || 'The payment was refused.' : event === 'opened' ? openedNote(base) : '';
    await this.push(base, { type: event, at: now, detail }, event === 'opened' ? { opens: 1 } : event === 'failed' ? { failures: 1 } : {});
    const next: AttemptStatus = event === 'opened' ? 'started' : event;
    await PaymentAttemptModel.updateOne(
      { ref: base.ref, status: { $ne: 'paid' } },
      { $set: { status: next, ...(event === 'failed' ? { lastError: detail } : {}) } },
    );
    if (event === 'opened') {
      for (const listener of this.openListeners) await listener(company._id, userId).catch((error) => this.log('Checkout opened listener failed', error));
    }
  }

  /** The newest checkout the company left unpaid, for the reminder email. */
  async latestOpen(companyId: Types.ObjectId): Promise<PaymentAttempt | null> {
    return PaymentAttemptModel.findOne({ companyId, status: { $in: OPEN } }, { events: 0 })
      .sort({ lastEventAt: -1 })
      .lean<PaymentAttempt>();
  }

  /** Whether we know any checkout of this company (paid or not). */
  async hasAny(companyId: Types.ObjectId): Promise<boolean> {
    return (await PaymentAttemptModel.exists({ companyId })) !== null;
  }

  /** Adds "reminder email sent" to the checkout a reminder was about. */
  async noteReminder(ref: string, step: number, total: number, at = new Date()): Promise<void> {
    await this.note(ref, { type: 'reminder', at, detail: `Reminder email ${step} of ${total} sent` }, false);
  }

  /**
   * Looks at our own payment records for one checkout and marks it paid when they show
   * a payment. Returns true when it is paid.
   */
  async reconcile(ref: string, product: AttemptProduct): Promise<boolean> {
    if (product === 'blog-post') {
      const post = await CompanyPostModel.findOne({ 'payment.orderId': ref }, { companyId: 1, title: 1, payment: 1 }).lean<{
        _id: Types.ObjectId;
        companyId: Types.ObjectId;
        title: string;
        payment?: { paymentId?: string; amount?: number; currency?: string; paidAt?: Date | null };
      }>();
      const paid = post?.payment?.paidAt && post.payment.paymentId ? post.payment : null;
      if (!post || !paid) return false;
      const base = postBase(post);
      await this.recordPaid(base, { at: paid.paidAt!, amount: paid.amount ?? base.amount, paymentId: paid.paymentId!, detail: '' });
      return true;
    }
    const subscription = await SubscriptionModel.findOne({ razorpayId: ref }).lean<Subscription>();
    if (!subscription) return false;
    const invoices = await InvoiceModel.find({ razorpaySubscriptionId: ref }).sort({ paidAt: 1 }).limit(MAX_EVENTS).lean<Invoice[]>();
    for (const [index, invoice] of invoices.entries()) {
      await this.recordPaid(this.subscriptionBase(subscription, invoice.total), {
        at: invoice.paidAt,
        amount: invoice.total,
        paymentId: invoice.razorpayPaymentId,
        detail: index ? 'Autopay renewal' : '',
      });
    }
    return invoices.length > 0 || PAYING_STATUSES.includes(subscription.status);
  }

  // ---- Admin ----

  async summary(range: Range, now = new Date()): Promise<PaymentSummary> {
    const window = rangeWindow(range, now);
    const paidMatch = window.from ? { paidAt: { $gte: window.from, $lt: window.to } } : {};
    const startedMatch = window.from ? { startedAt: { $gte: window.from, $lt: window.to } } : {};
    const [byPlan, previous, funnelRows, prices, activeRows, counts, remindersActive] = await Promise.all([
      InvoiceModel.aggregate<{ _id: { plan: PlanRow; currency: string }; total: number; payments: number; companies: number }>([
        { $match: paidMatch },
        { $lookup: { from: 'subscriptions', localField: 'razorpaySubscriptionId', foreignField: 'razorpayId', as: 'sub', pipeline: [{ $project: { product: 1, interval: 1 } }] } },
        { $set: { sub: { $first: '$sub' } } },
        {
          $set: {
            plan: {
              $cond: [
                { $eq: [{ $type: '$sub' }, 'missing'] },
                'blog-post',
                { $concat: [{ $ifNull: ['$sub.product', 'verified'] }, '-', { $cond: [{ $eq: ['$sub.product', 'sponsor'] }, 'monthly', { $ifNull: ['$sub.interval', 'monthly'] }] }] },
              ],
            },
            cur: { $ifNull: ['$currency', 'INR'] },
          },
        },
        { $group: { _id: { plan: '$plan', currency: '$cur', companyId: '$companyId' }, total: { $sum: '$total' }, payments: { $sum: 1 } } },
        { $group: { _id: { plan: '$_id.plan', currency: '$_id.currency' }, total: { $sum: '$total' }, payments: { $sum: '$payments' }, companies: { $sum: 1 } } },
      ]),
      window.previous
        ? InvoiceModel.aggregate<{ total: number }>([
            { $match: { paidAt: { $gte: window.previous.from, $lt: window.previous.to }, currency: 'USD' } },
            { $group: { _id: null, total: { $sum: '$total' } } },
          ])
        : Promise.resolve(null),
      PaymentAttemptModel.aggregate<{ _id: AttemptStatus; count: number; failedOnce: number }>([
        { $match: startedMatch },
        { $group: { _id: '$status', count: { $sum: 1 }, failedOnce: { $sum: { $cond: [{ $gt: ['$failures', 0] }, 1, 0] } } } },
      ]),
      this.billing.planPrices(),
      SubscriptionModel.aggregate<{ _id: { product?: string; interval?: string }; count: number }>([
        { $match: { status: { $in: PAYING_STATUSES } } },
        { $group: { _id: { product: '$product', interval: '$interval' }, count: { $sum: 1 } } },
      ]),
      this.counts(),
      CheckoutReminderModel.countDocuments({ status: 'active' }),
    ]);

    const usd = byPlan.filter((row) => row._id.currency === 'USD');
    const plans = PLAN_ROWS.map((key) => {
      const rows = usd.filter((row) => row._id.plan === key);
      const activeNow =
        key === 'blog-post'
          ? 0
          : activeRows
              .filter((row) => planKeyOf((row._id.product ?? 'verified') as AttemptProduct, row._id.interval) === key)
              .reduce((sum, row) => sum + row.count, 0);
      return {
        key,
        price: key === 'blog-post' ? POST_PRICES.USD : prices[key as PlanKey],
        revenue: rows.reduce((sum, row) => sum + row.total, 0),
        payments: rows.reduce((sum, row) => sum + row.payments, 0),
        companies: rows.reduce((sum, row) => sum + row.companies, 0),
        activeNow,
      };
    });
    const paidCompanies = await this.distinctPaidCompanies(paidMatch);
    const byStatus = (status: AttemptStatus) => funnelRows.find((row) => row._id === status)?.count ?? 0;
    return {
      range,
      from: window.from,
      to: window.to,
      revenue: {
        total: plans.reduce((sum, plan) => sum + plan.revenue, 0),
        previous: previous ? (previous[0]?.total ?? 0) : null,
        inr: byPlan.filter((row) => row._id.currency === 'INR').reduce((sum, row) => sum + row.total, 0),
      },
      paid: { payments: byPlan.reduce((sum, row) => sum + row.payments, 0), companies: paidCompanies },
      notPaid: byStatus('started') + byStatus('closed'),
      failed: byStatus('failed'),
      remindersActive,
      plans,
      funnel: {
        pressed: funnelRows.reduce((sum, row) => sum + row.count, 0),
        failedOnce: funnelRows.reduce((sum, row) => sum + row.failedOnce, 0),
        closed: byStatus('closed'),
        paid: byStatus('paid'),
      },
      counts,
    };
  }

  async list(
    filter: ListFilter,
    page: number,
    limit: number,
    options: { product?: AttemptProduct | PlanRow; q?: string } = {},
  ): Promise<Page<AttemptListItem>> {
    const query: Record<string, unknown> = {};
    if (filter === 'paid') query.status = 'paid';
    else if (filter === 'failed') query.status = 'failed';
    else if (filter === 'open') query.status = { $in: ['started', 'closed'] };
    if (options.product) {
      const row = options.product;
      if (row === 'verified-monthly' || row === 'verified-yearly') Object.assign(query, { product: 'verified', interval: row.slice(9) });
      else if (row === 'sponsor-monthly') query.product = 'sponsor';
      else query.product = row;
    }
    const q = options.q?.trim();
    if (q) {
      const match = await this.searchCompanies(q);
      if (match.userIds.length) query.$or = [{ companyId: { $in: match.companyIds } }, { userId: { $in: match.userIds } }];
      else query.companyId = { $in: match.companyIds };
    }
    const [rows, total] = await Promise.all([
      PaymentAttemptModel.find(query, { events: 0 }).sort({ lastEventAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean<Omit<PaymentAttempt, 'events'>[]>(),
      Object.keys(query).length ? PaymentAttemptModel.countDocuments(query) : PaymentAttemptModel.estimatedDocumentCount(),
    ]);
    // A blog post paid while its tab was closed: our records know before this row does.
    await Promise.all(
      rows
        .filter((row) => row.product === 'blog-post' && row.status !== 'paid')
        .map(async (row) => {
          if (await this.reconcile(row.ref, row.product).catch(() => false)) row.status = 'paid';
        }),
    );
    const cards = await this.cards(rows);
    return toPage(
      rows.map((row) => ({ ...row, ...cardsFor(cards, row) })),
      total,
      page,
      limit,
    );
  }

  async detail(id: string): Promise<AttemptDetail> {
    if (!Types.ObjectId.isValid(id)) throw notFound('Payment not found');
    let row = await PaymentAttemptModel.findById(id).lean<PaymentAttempt>();
    if (!row) throw notFound('Payment not found');
    if (row.status !== 'paid' && row.product === 'blog-post' && (await this.reconcile(row.ref, row.product).catch(() => false))) {
      row = (await PaymentAttemptModel.findById(id).lean<PaymentAttempt>()) ?? row;
    }
    const [cards, invoices] = await Promise.all([
      this.cards([row]),
      InvoiceModel.find({ razorpaySubscriptionId: row.ref }, { number: 1, razorpayPaymentId: 1, total: 1, currency: 1, paidAt: 1 })
        .sort({ paidAt: -1 })
        .limit(24)
        .lean<AttemptDetail['invoices']>(),
    ]);
    return { ...row, events: [...row.events].reverse().sort((a, b) => b.at.getTime() - a.at.getTime()), ...cardsFor(cards, row), invoices };
  }

  /**
   * Checkouts made before this page existed, rebuilt once from subscriptions, invoices and
   * paid blog posts, so the page starts with the real history. Runs on start; a setting
   * marks it done. Steps the browser never reported then (closed, failed) are not invented.
   */
  async backfill(): Promise<number> {
    if (await SettingModel.exists({ _id: BACKFILL_KEY, value: true })) return 0;
    // Production starts with autoIndex off; the unique ref index keeps this safe to run twice.
    await PaymentAttemptModel.createIndexes();
    let made = 0;
    const prices = await this.billing.planPrices();
    const subscriptions = SubscriptionModel.find().sort({ _id: 1 }).lean<Subscription>().cursor();
    for await (const subscription of subscriptions) {
      const key = planKeyOf((subscription.product ?? 'verified') as AttemptProduct, subscription.interval);
      const base = this.subscriptionBase(subscription, key === 'blog-post' ? POST_PRICES.USD : prices[key as PlanKey]);
      if (await this.insertHistoric(base, subscription.createdAt)) made += 1;
      await this.reconcile(subscription.razorpayId, base.product);
    }
    const posts = CompanyPostModel.find({ 'payment.orderId': { $type: 'string' } }, { companyId: 1, userId: 1, title: 1, payment: 1, createdAt: 1 })
      .sort({ _id: 1 })
      .lean<{ _id: Types.ObjectId; companyId: Types.ObjectId; userId?: Types.ObjectId; title: string; createdAt: Date; payment?: { orderId?: string; paidAt?: Date | null } }>()
      .cursor();
    for await (const post of posts) {
      const base = postBase(post);
      if (await this.insertHistoric(base, post.payment?.paidAt ?? post.createdAt)) made += 1;
      await this.reconcile(base.ref, 'blog-post');
    }
    await SettingModel.updateOne({ _id: BACKFILL_KEY }, { $set: { value: true } }, { upsert: true });
    return made;
  }

  // ---- Inside ----

  private async counts(): Promise<Record<ListFilter, number>> {
    const [all, paid, failed, open] = await Promise.all([
      PaymentAttemptModel.estimatedDocumentCount(),
      PaymentAttemptModel.countDocuments({ status: 'paid' }),
      PaymentAttemptModel.countDocuments({ status: 'failed' }),
      PaymentAttemptModel.countDocuments({ status: { $in: ['started', 'closed'] } }),
    ]);
    return { all, paid, failed, open };
  }

  private async distinctPaidCompanies(match: Record<string, unknown>): Promise<number> {
    const [row] = await InvoiceModel.aggregate<{ count: number }>([{ $match: match }, { $group: { _id: '$companyId' } }, { $count: 'count' }]);
    return row?.count ?? 0;
  }

  /** "pixel" finds companies whose address starts with it; an email finds the person who paid. */
  private async searchCompanies(q: string): Promise<{ companyIds: Types.ObjectId[]; userIds: Types.ObjectId[] }> {
    if (q.includes('@')) {
      const user = await UserModel.findOne({ email: q.toLowerCase() }, { _id: 1 }).lean<{ _id: Types.ObjectId }>();
      return { companyIds: [], userIds: user ? [user._id] : [] };
    }
    const slug = q.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!slug) return { companyIds: [], userIds: [] };
    const companies = await CompanyModel.find({ slug: { $regex: `^${escapeRegex(slug)}` } }, { _id: 1 })
      .limit(50)
      .lean<Array<{ _id: Types.ObjectId }>>();
    return { companyIds: companies.map((company) => company._id), userIds: [] };
  }

  private async cards(rows: Array<{ companyId: Types.ObjectId; userId?: Types.ObjectId | null }>) {
    const companyIds = [...new Set(rows.map((row) => row.companyId.toString()))];
    const userIds = [...new Set(rows.flatMap((row) => (row.userId ? [row.userId.toString()] : [])))];
    const [companies, users, reminders] = await Promise.all([
      CompanyModel.find({ _id: { $in: companyIds } }, { slug: 1, name: 1 }).lean<Array<{ _id: Types.ObjectId; slug: string; name: string }>>(),
      userIds.length
        ? UserModel.find({ _id: { $in: userIds } }, { email: 1, firstName: 1, lastName: 1 }).lean<Array<{ _id: Types.ObjectId; email: string; firstName: string; lastName: string }>>()
        : [],
      CheckoutReminderModel.find({ companyId: { $in: companyIds } }, { companyId: 1, status: 1, sendCount: 1, nextSendAt: 1, lastSentAt: 1 }).lean<
        Array<{ companyId: Types.ObjectId; status: string; sendCount: number; nextSendAt?: Date | null; lastSentAt?: Date | null }>
      >(),
    ]);
    return {
      companies: new Map(companies.map((c) => [c._id.toString(), { slug: c.slug, name: c.name }])),
      users: new Map(users.map((u) => [u._id.toString(), { email: u.email, name: `${u.firstName} ${u.lastName}`.trim() }])),
      reminders: new Map(
        reminders.map((r) => [r.companyId.toString(), { status: r.status, sendCount: r.sendCount, nextSendAt: r.nextSendAt ?? null, lastSentAt: r.lastSentAt ?? null }]),
      ),
    };
  }

  private async baseFor(companyId: Types.ObjectId, userId: string, ref: string): Promise<AttemptBase | null> {
    const subscription = await SubscriptionModel.findOne({ razorpayId: ref, companyId }).lean<Subscription>();
    if (subscription) {
      const key = planKeyOf((subscription.product ?? 'verified') as AttemptProduct, subscription.interval) as PlanKey;
      const amount = subscription.currency === 'INR' ? (await this.billing.planFor(key, 'INR')).total : (await this.billing.planPrices())[key];
      return { ...this.subscriptionBase(subscription, amount), userId: new Types.ObjectId(userId) };
    }
    const post = await CompanyPostModel.findOne({ 'payment.orderId': ref, companyId }, { companyId: 1, title: 1, payment: 1 }).lean<{
      _id: Types.ObjectId;
      companyId: Types.ObjectId;
      title: string;
      payment?: { orderId?: string };
    }>();
    return post ? { ...postBase(post), userId: new Types.ObjectId(userId) } : null;
  }

  private subscriptionBase(subscription: Subscription, amount: number): AttemptBase {
    const product: AttemptProduct = subscription.product === 'sponsor' ? 'sponsor' : 'verified';
    return {
      ref: subscription.razorpayId,
      companyId: subscription.companyId,
      userId: subscription.userId,
      product,
      interval: product === 'sponsor' ? 'monthly' : (subscription.interval ?? 'monthly'),
      label: product === 'sponsor' ? (subscription.pageLabel ?? '') : '',
      amount,
      currency: subscription.currency ?? 'USD',
      startedAt: subscription.createdAt ?? new Date(),
    };
  }

  /** Adds one step to a checkout, creating the checkout row on its first step. */
  private async push(base: AttemptBase, event: AttemptEvent, inc: Record<string, number> = {}): Promise<void> {
    const { startedAt, ...fields } = base;
    const update = {
      $setOnInsert: { ...fields, startedAt: event.type === 'opened' ? event.at : startedAt },
      $max: { lastEventAt: event.at },
      $push: { events: { $each: [event], $slice: -MAX_EVENTS } },
      ...(Object.keys(inc).length ? { $inc: inc } : {}),
    };
    try {
      await PaymentAttemptModel.updateOne({ ref: base.ref }, update, { upsert: true });
    } catch (error) {
      // Two steps of a new checkout at once: the other one made the row, so add this step to it.
      if (!isDuplicateKey(error)) throw error;
      await PaymentAttemptModel.updateOne({ ref: base.ref }, update);
    }
  }

  /** A step on a checkout we already know; never creates one. */
  private async note(ref: string, event: AttemptEvent, touch = true): Promise<void> {
    await PaymentAttemptModel.updateOne(
      { ref },
      { $push: { events: { $each: [event], $slice: -MAX_EVENTS } }, ...(touch ? { $max: { lastEventAt: event.at } } : {}) },
    );
  }

  /** One payment taken. The same Razorpay payment is never counted twice. */
  private async recordPaid(base: AttemptBase, paid: { at: Date; amount: number; paymentId: string; detail: string }): Promise<void> {
    const event: AttemptEvent = { type: 'paid', at: paid.at, amount: paid.amount, paymentId: paid.paymentId, detail: paid.detail };
    const { startedAt, ...fields } = base;
    try {
      await PaymentAttemptModel.updateOne(
        { ref: base.ref, 'events.paymentId': { $ne: paid.paymentId } },
        {
          $setOnInsert: { ...fields, startedAt: startedAt ?? paid.at },
          $set: { status: 'paid' },
          $min: { paidAt: paid.at },
          $max: { lastEventAt: paid.at },
          $inc: { paidCount: 1, paidTotal: paid.amount },
          $push: { events: { $each: [event], $slice: -MAX_EVENTS } },
        },
        { upsert: true },
      );
    } catch (error) {
      // The row already holds this payment (the filter missed it, so the upsert tried a second row).
      if (!isDuplicateKey(error)) throw error;
    }
  }

  private async insertHistoric(base: AttemptBase, at: Date): Promise<boolean> {
    const { startedAt, ...fields } = base;
    const result = await PaymentAttemptModel.updateOne(
      { ref: base.ref },
      {
        $setOnInsert: {
          ...fields,
          startedAt: startedAt ?? at,
          lastEventAt: startedAt ?? at,
          status: 'started',
          opens: 1,
          events: [{ type: 'opened', at: startedAt ?? at, detail: 'Pressed Pay (recorded before step-by-step tracking began)' }],
        },
      },
      { upsert: true },
    );
    return result.upsertedCount > 0;
  }
}

interface AttemptBase {
  ref: string;
  companyId: Types.ObjectId;
  userId?: Types.ObjectId | null;
  product: AttemptProduct;
  interval?: 'monthly' | 'yearly';
  label: string;
  amount: number;
  currency: string;
  startedAt: Date;
}

function postBase(post: { _id: Types.ObjectId; companyId: Types.ObjectId; userId?: Types.ObjectId; title: string; payment?: { orderId?: string; currency?: string } | null; createdAt?: Date }): AttemptBase {
  return {
    ref: post.payment!.orderId!,
    companyId: post.companyId,
    userId: post.userId ?? null,
    product: 'blog-post',
    label: post.title.slice(0, 160),
    amount: post.payment?.currency === 'INR' ? POST_PRICES.INR : POST_PRICES.USD,
    currency: post.payment?.currency ?? 'USD',
    startedAt: post.createdAt ?? new Date(),
  };
}

const money = (cents: number, currency: string) => (currency === 'INR' ? `₹${(cents / 100).toFixed(0)}` : `$${Number.isInteger(cents / 100) ? cents / 100 : (cents / 100).toFixed(2)}`);

function openedNote(base: AttemptBase): string {
  if (base.product === 'blog-post') return `Company blog post, ${money(base.amount, base.currency)}`;
  if (base.product === 'sponsor') return `Sponsored place${base.label ? ` on ${base.label}` : ''}, ${money(base.amount, base.currency)} a month`;
  return `Verified plan, ${base.interval === 'yearly' ? `yearly (${money(base.amount, base.currency)})` : `monthly (${money(base.amount, base.currency)})`}`;
}

const STATUS_NOTES: Partial<Record<string, string>> = {
  pending: 'Autopay charge failed; Razorpay will retry',
  halted: 'Autopay stopped after failed retries',
  cancelled: 'Plan cancelled',
  completed: 'Plan finished all its charges',
  expired: 'Checkout expired without payment',
};

function cardsFor(
  cards: { companies: Map<string, CompanyCard>; users: Map<string, UserCard>; reminders: Map<string, ReminderCard> },
  row: { companyId: Types.ObjectId; userId?: Types.ObjectId | null },
) {
  return {
    company: cards.companies.get(row.companyId.toString()) ?? null,
    user: (row.userId && cards.users.get(row.userId.toString())) || null,
    reminder: cards.reminders.get(row.companyId.toString()) ?? null,
  };
}
