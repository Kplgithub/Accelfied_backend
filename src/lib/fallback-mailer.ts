import type { MailMessage, Mailer } from './mailer.js';

/** The calendar day in India (IST, UTC+5:30), for example `2026-12-02`. */
export function istDay(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * True when a provider refused the email because its sending limit is used up
 * (Brevo free plan: 300 a day), as opposed to a problem with one email such as a
 * bad address. Provider errors carry the SMTP reply text and sometimes an HTTP status.
 */
export function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { message, response, responseCode, code } = error as {
    message?: unknown;
    response?: unknown;
    responseCode?: unknown;
    code?: unknown;
  };
  if (responseCode === 429 || code === 'ETOOMANYREQUESTS') return true;
  const text = [message, response].filter((value): value is string => typeof value === 'string').join(' ');
  return /daily (sending )?(limit|quota)|sending (limit|quota)|(limit|quota)[^.]{0,30}(reached|exceeded|exhausted)|(reached|exceeded)[^.]{0,30}(limit|quota)|quota|rate.?limit|too many (emails|messages|requests)/i.test(text);
}

/** True when the provider refused this one recipient (bad or unknown address), so another provider would refuse too. */
export function isRecipientError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { responseCode, message } = error as { responseCode?: unknown; message?: unknown };
  if (typeof responseCode === 'number' && [550, 551, 553].includes(responseCode)) return true;
  return typeof message === 'string' && /no such user|mailbox (unavailable|not found)|invalid (recipient|address)|user unknown|recipient (address )?rejected/i.test(message);
}

/**
 * Our own count of emails sent through the main provider each Indian day. Brevo does not
 * always refuse mail over its daily limit: it can accept it and then mark it "Blocked", so
 * no error ever reaches us. Counting ourselves moves mail to the backup before that happens.
 * Account mail may use the main provider up to `limit`; bulk mail (invites) stops at
 * `bulkLimit`, which keeps the last part of the main provider's day for sign-up codes.
 */
export interface MainCap {
  limit: number;
  bulkLimit: number;
  /** Emails sent through the main provider on this Indian day so far. */
  used(day: string): Promise<number>;
  /** Counts one email sent through the main provider. */
  record(day: string): Promise<void>;
  /**
   * When set, account mail (sign-up codes, resets, receipts) goes to the backup provider first,
   * until `limit` emails were sent through it that day, so those emails never share a daily quota
   * with invites. Past the limit, or if the backup fails, the main provider is used.
   */
  backupFirst?: {
    limit: number;
    used(day: string): Promise<number>;
    record(day: string): Promise<void>;
  };
}

/**
 * Sends through the main provider and moves to the backup provider when the main one
 * says its daily limit is used up. The email that hit the limit is sent again through
 * the backup straight away, so nothing is lost. Any other failure of the main provider
 * (down, login refused, timeout) also sends that one email through the backup, unless it
 * is bulk mail or the address itself was refused. For the rest of that Indian day every
 * email goes to the backup; the next day the main provider is tried first again.
 */
export class FallbackMailer implements Mailer {
  private backupDay: string | null = null;

  constructor(
    private readonly main: Mailer,
    private readonly backup: Mailer,
    private readonly log: (message: string) => void = () => undefined,
    private readonly now: () => Date = () => new Date(),
    private readonly cap?: MainCap,
  ) {}

  get delivers(): boolean {
    return this.main.delivers !== false;
  }

  /** True while today's emails go through the backup provider. */
  get usingBackup(): boolean {
    return this.backupDay === istDay(this.now());
  }

  /** Sends through the backup provider and counts it against the backup's own daily quota. */
  private async sendBackup(message: MailMessage, day: string): Promise<void> {
    await this.backup.send(message);
    await this.cap?.backupFirst?.record(day).catch(() => undefined);
  }

  async send(message: MailMessage): Promise<void> {
    const day = istDay(this.now());
    const first = this.cap?.backupFirst;
    if (first && message.priority !== 'bulk' && (await first.used(day).catch(() => first.limit)) < first.limit) {
      try {
        return await this.sendBackup(message, day);
      } catch (error) {
        if (isRecipientError(error)) throw error;
        this.log(`Backup email provider failed (${error instanceof Error ? error.message : String(error)}): trying the main provider.`);
      }
    }
    if (this.usingBackup) return this.sendBackup(message, day);
    if (this.cap) {
      const used = await this.cap.used(day).catch(() => 0);
      if (used >= (message.priority === 'bulk' ? this.cap.bulkLimit : this.cap.limit)) return this.sendBackup(message, day);
    }
    try {
      await this.main.send(message);
      await this.cap?.record(day).catch(() => undefined);
    } catch (error) {
      if (!isQuotaError(error)) {
        // Sign-up codes and other account mail must arrive even when the main provider has a problem.
        if (message.priority === 'bulk' || isRecipientError(error)) throw error;
        this.log(`Main email provider failed (${error instanceof Error ? error.message : String(error)}): sending this email through the backup provider.`);
        await this.sendBackup(message, day);
        return;
      }
      this.backupDay = istDay(this.now());
      this.log('Main email provider limit reached: sending through the backup provider for the rest of today (IST).');
      await this.sendBackup(message, day);
    }
  }
}
