import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import { isDuplicateKey } from '../../lib/errors.js';
import type { Mailer } from '../../lib/mailer.js';
import { UserModel } from '../auth/user.model.js';
import type { BillingService } from '../billing/billing.service.js';
import type { BriefAccessService } from '../brief-access/brief-access.service.js';
import { CompanyModel } from '../companies/company.model.js';
import { renderRichEmail } from '../notifications/rich-email.js';
import { checkoutReminderEmail, REMINDER_COUNT } from './checkout-reminder.email.js';
import { CheckoutReminderModel, type CheckoutReminder } from './checkout-reminder.model.js';

const DAY = 86_400_000;
/** Days after the checkout was opened when each reminder goes out: one every 3 to 4 days, for three weeks. */
export const REMINDER_DAYS = [3, 7, 10, 14, 17, 21] as const;
const LEASE_MS = 10 * 60 * 1000;
const BATCH = 200;
const TICK_MS = 10 * 60 * 1000;

const formatUsd = (cents: number) => {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
};

/**
 * Emails companies that opened the Verified plan checkout but did not pay. Runs in the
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
  ) {
    billing.onEvent(async (event) => {
      if (event.type === 'checkout-started') await this.schedule(event.companyId, event.userId);
      else if (event.type === 'paid' && event.subscription.product !== 'sponsor') await this.stop(event.subscription.companyId, 'paid');
    });
  }

  private link(path: string): string {
    return `${this.websiteUrl.replace(/\/+$/, '')}${path}`;
  }

  /** The company opened checkout. Starts reminders, unless they are already running or the company asked us to stop. */
  async schedule(companyId: Types.ObjectId, userId: string, now = new Date()): Promise<void> {
    const fresh = { status: 'active', userId, startedAt: now, sendCount: 0, nextSendAt: new Date(now.getTime() + REMINDER_DAYS[0] * DAY) };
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
        if (await this.access.isPaid(row.companyId)) {
          await this.stop(row.companyId, 'paid');
          continue;
        }
        const [company, user] = await Promise.all([
          CompanyModel.findById(row.companyId, { name: 1, status: 1 }).lean<{ name: string; status: string }>(),
          UserModel.findById(row.userId, { email: 1, firstName: 1 }).lean<{ email: string; firstName: string }>(),
        ]);
        if (!company || company.status !== 'published' || !user) {
          await this.stop(row.companyId, 'stopped');
          continue;
        }
        prices ??= await this.billing.planPrices();
        const quota = await this.access.status(row.companyId);
        const step = row.sendCount + 1;
        const email = checkoutReminderEmail({
          step,
          to: user.email,
          firstName: user.firstName,
          companyName: company.name,
          monthly: formatUsd(prices['verified-monthly']),
          yearly: formatUsd(prices['verified-yearly']),
          freeLimit: quota.freeLimit,
          freeUsed: quota.used,
          waiting: quota.locked,
          planUrl: this.link('/dashboard/company/verified'),
          stopUrl: this.link(`/unsubscribe?type=reminders&token=${encodeURIComponent(row.token)}`),
        });
        // "Just reply" only makes sense when replies reach our inbox.
        await this.mailer.send(renderRichEmail(this.replyTo ? { ...email, replyTo: this.replyTo } : { ...email, footnote: undefined }, this.websiteUrl));
        const last = step >= Math.min(REMINDER_COUNT, REMINDER_DAYS.length);
        await CheckoutReminderModel.updateOne(
          { _id: row._id, status: 'active' },
          last
            ? { $set: { status: 'done', sendCount: step, lastSentAt: now }, $unset: { nextSendAt: 1 } }
            : { $set: { sendCount: step, lastSentAt: now, nextSendAt: new Date(row.startedAt.getTime() + REMINDER_DAYS[step]! * DAY) } },
        );
        sent += 1;
      } catch (error) {
        // The lease runs out and a later run tries again.
        this.log('Checkout reminder failed', error);
      }
    }
    return sent;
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
