import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { isDuplicateKey } from '../../lib/errors.js';
import type { Mailer } from '../../lib/mailer.js';
import { UserModel } from '../auth/user.model.js';
import type { BillingService } from '../billing/billing.service.js';
import { formatAmount } from '../billing/billing.service.js';
import type { BriefAccessService } from '../brief-access/brief-access.service.js';
import { CompanyModel } from '../companies/company.model.js';
import type { PaymentActivityService } from '../payment-activity/payment-activity.service.js';
import type { PaymentAttempt } from '../payment-activity/payment-attempt.model.js';
import { checkoutReminderEmail, REMINDER_COUNT, type ReminderInput } from './checkout-reminder.email.js';
import { CheckoutReminderModel, type CheckoutReminder } from './checkout-reminder.model.js';

const DAY = 86_400_000;
const IST_OFFSET = 330 * 60 * 1000;
/** Reminders go out once a day at 10 AM India time (kapil, 2026-11-28). */
const SEND_HOUR_IST = 10;
/** The first one waits at least this long after the payment window was opened. */
const FIRST_GAP = 12 * 60 * 60 * 1000;

/** The first 10 AM IST that is at least `gap` after `from`. */
export function nextSendTime(from: Date, gap = 0): Date {
  const earliest = from.getTime() + gap;
  const ist = new Date(earliest + IST_OFFSET);
  let at = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), SEND_HOUR_IST) - IST_OFFSET;
  if (at < earliest) at += DAY;
  return new Date(at);
}

const istDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const LEASE_MS = 10 * 60 * 1000;
const BATCH = 200;
const TICK_MS = 10 * 60 * 1000;

/** "$6" or "₹520": the reminder shows the price in the currency the company was paying in. */
const priceText = (minor: number, currency: string | undefined) => formatAmount(minor, currency === 'INR' ? 'INR' : 'USD');

/**
 * Emails companies that pressed a Pay button (Verified plan, sponsored place, blog post) but
 * did not pay: one designed email a day at 10 AM IST, for 14 days. Runs in the
 * API process like the company invites: a timer picks due rows with a lease, so two
 * processes never send the same reminder, and a crash only delays an email.
 */
export class CheckoutReminderService {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly mailer: Mailer,
    private readonly websiteUrl: string,
    private readonly billing: BillingService,
    private readonly access: BriefAccessService,
    private readonly log: (message: string, error: unknown) => void = () => undefined,
    /** Where replies to reminders go. */
    private readonly replyTo = '',
    private readonly activity: PaymentActivityService | null = null,
  ) {
    billing.onEvent(async (event) => {
      if (event.type === 'checkout-started') await this.schedule(event.companyId, event.userId);
      else if (event.type === 'paid') await this.stopIfNothingOpen(event.subscription.companyId);
    });
    // Sponsored places and blog posts start reminders too, when their payment window opens.
    activity?.onOpened((companyId, userId) => this.schedule(companyId, userId));
  }

  /** A payment came in: stop, unless the company still has another checkout it left unpaid. */
  private async stopIfNothingOpen(companyId: Types.ObjectId): Promise<void> {
    const open = await this.activity?.latestOpen(companyId);
    if (!open) await this.stop(companyId, 'paid');
  }

  private link(path: string): string {
    return `${this.websiteUrl.replace(/\/+$/, '')}${path}`;
  }

  /** The company opened checkout. Starts reminders, unless they are already running or the company asked us to stop. */
  async schedule(companyId: Types.ObjectId, userId: string, now = new Date()): Promise<void> {
    const fresh = { status: 'active', userId, startedAt: now, sendCount: 0, nextSendAt: nextSendTime(now, FIRST_GAP) };
    // Paid before and opened checkout again later (for example after the plan ended): start over.
    const restarted = await CheckoutReminderModel.updateOne({ companyId, status: { $in: ['paid', 'done', 'stopped'] } }, { $set: fresh, $unset: { lastSentAt: 1 } });
    if (restarted.modifiedCount) return;
    try {
      await CheckoutReminderModel.updateOne({ companyId }, { $setOnInsert: { ...fresh, companyId, token: randomBytes(24).toString('base64url') } }, { upsert: true });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
  }

  async stop(companyId: Types.ObjectId, status: 'paid' | 'stopped'): Promise<void> {
    await CheckoutReminderModel.updateOne({ companyId, status: 'active' }, { $set: { status }, $unset: { nextSendAt: 1 } });
  }

  async unsubscribe(token: string): Promise<boolean> {
    const result = await CheckoutReminderModel.updateOne({ token }, { $set: { status: 'unsubscribed' }, $unset: { nextSendAt: 1 } });
    return result.matchedCount > 0;
  }

  get emailOn(): boolean {
    return this.mailer.delivers !== false;
  }

  /** Sends every reminder that is due. Returns how many went out. */
  async sendDue(now = new Date()): Promise<number> {
    if (!this.emailOn) return 0;
    let sent = 0;
    let prices: Awaited<ReturnType<BillingService['planPrices']>> | null = null;
    for (let i = 0; i < BATCH; i += 1) {
      const row = await CheckoutReminderModel.findOneAndUpdate(
        { status: 'active', nextSendAt: { $lte: now } },
        { $set: { nextSendAt: new Date(now.getTime() + LEASE_MS) } },
        { sort: { nextSendAt: 1 } },
      ).lean<CheckoutReminder>();
      if (!row) break;
      try {
        const attempt = (await this.activity?.latestOpen(row.companyId)) ?? null;
        if (await this.alreadyPaid(row.companyId, attempt)) {
          await this.stop(row.companyId, 'paid');
          continue;
        }
        const [company, user] = await Promise.all([
          CompanyModel.findById(row.companyId, { name: 1, slug: 1, status: 1 }).lean<{ name: string; slug: string; status: string }>(),
          UserModel.findById(row.userId, { email: 1, firstName: 1 }).lean<{ email: string; firstName: string }>(),
        ]);
        if (!company || company.status !== 'published' || !user) {
          await this.stop(row.companyId, 'stopped');
          continue;
        }
        prices ??= await this.billing.planPrices();
        const [quota, verified] = await Promise.all([this.access.status(row.companyId), this.access.isPaid(row.companyId)]);
        const step = row.sendCount + 1;
        const email = checkoutReminderEmail({
          step,
          to: user.email,
          firstName: user.firstName,
          companyName: company.name,
          ...this.itemFor(attempt, prices),
          startedOn: istDay.format(attempt?.startedAt ?? row.startedAt),
          failed: attempt?.status === 'failed',
          freeLimit: quota.freeLimit,
          freeUsed: quota.used,
          waiting: quota.locked,
          verified,
          siteUrl: this.link(''),
          dashboardUrl: this.link('/dashboard'),
          profileUrl: this.link(`/profile/${encodeURIComponent(company.slug)}`),
          stopUrl: this.link(`/unsubscribe?type=reminders&token=${encodeURIComponent(row.token)}`),
          replyTo: this.replyTo,
        });
        await this.mailer.send(email);
        const last = step >= REMINDER_COUNT;
        await CheckoutReminderModel.updateOne(
          { _id: row._id, status: 'active' },
          last
            ? { $set: { status: 'done', sendCount: step, lastSentAt: now }, $unset: { nextSendAt: 1 } }
            : { $set: { sendCount: step, lastSentAt: now, nextSendAt: nextSendTime(now, 60 * 60 * 1000) } },
        );
        if (attempt) await this.activity?.noteReminder(attempt.ref, step, REMINDER_COUNT, now).catch((error) => this.log('Could not note reminder', error));
        sent += 1;
      } catch (error) {
        // The lease runs out and a later run tries again.
        this.log('Checkout reminder failed', error);
      }
    }
    return sent;
  }

  /** The checkout the email is about is paid by now (or, with none known, the Verified plan is). */
  private async alreadyPaid(companyId: Types.ObjectId, attempt: PaymentAttempt | null): Promise<boolean> {
    // Every checkout we know of for this company is paid: nothing left to remind about.
    if (!attempt && (await this.activity?.hasAny(companyId))) return true;
    if (!attempt || attempt.product === 'verified') return this.access.isPaid(companyId);
    return (await this.activity?.reconcile(attempt.ref, attempt.product)) ?? false;
  }

  private itemFor(attempt: PaymentAttempt | null, prices: Awaited<ReturnType<BillingService['planPrices']>>): Pick<ReminderInput, 'item' | 'alternative' | 'payUrl'> {
    if (attempt?.product === 'blog-post') {
      return {
        item: { product: 'blog-post', title: 'company blog post', price: priceText(attempt.amount, attempt.currency), per: 'one time', note: attempt.label || 'Written by you, published by our team' },
        payUrl: this.link('/dashboard/company/blog'),
      };
    }
    if (attempt?.product === 'sponsor') {
      return {
        item: { product: 'sponsor', title: 'sponsored place', price: priceText(attempt.amount, attempt.currency), per: 'a month', note: attempt.label ? `Top of ${attempt.label}` : 'Autopay, cancel any time' },
        payUrl: this.link('/dashboard/company/sponsored'),
      };
    }
    const yearly = attempt?.interval === 'yearly';
    const currency = attempt?.currency === 'INR' ? 'INR' : 'USD';
    const monthly = prices['verified-monthly'][currency];
    const yearlyPrice = prices['verified-yearly'][currency];
    return {
      item: {
        product: 'verified',
        title: `Verified plan, ${yearly ? 'yearly' : 'monthly'}`,
        price: priceText(attempt?.amount ?? (yearly ? yearlyPrice : monthly), currency),
        per: yearly ? 'a year' : 'a month',
        note: 'Autopay, cancel any time',
      },
      alternative: yearly
        ? `Or choose monthly: ${priceText(monthly, currency)} a month`
        : `Or choose yearly: ${priceText(yearlyPrice, currency)} a year`,
      payUrl: this.link('/dashboard/company/verified'),
    };
  }

  /** Starts the background sender. Called once by the server, never in tests. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.kick(), TICK_MS);
    this.timer.unref();
    this.kick();
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  private kick(): void {
    if (!this.timer || this.running) return;
    this.running = this.sendDue()
      .then(() => undefined)
      .catch((error) => this.log('Checkout reminder run failed', error))
      .finally(() => {
        this.running = null;
      });
  }
}
