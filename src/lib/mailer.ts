import nodemailer, { type Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Optional HTML version. Mail apps that cannot show HTML use `text`. */
  html?: string;
  /** Where replies go, for example the client who sent a brief. */
  replyTo?: string;
  /**
   * `bulk` marks mass mail such as company invites. Everything else (sign-up codes,
   * password resets, receipts) is sent first and never waits behind bulk mail.
   */
  priority?: 'bulk';
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
  /** False when emails are only logged, so features that wait for an email link must not. */
  readonly delivers?: boolean;
}

/**
 * Writes emails to the log instead of sending them. Used in development and
 * whenever no email provider is configured.
 */
export class LogMailer implements Mailer {
  readonly delivers = false;

  constructor(private readonly log: (message: MailMessage) => void = () => undefined) {}

  async send(message: MailMessage): Promise<void> {
    this.log({ to: message.to, subject: message.subject, text: message.text, replyTo: message.replyTo });
  }
}

export interface SmtpConfig {
  host: string;
  port: number;
  /** true for port 465 (TLS from the start); false uses STARTTLS on 587. */
  secure: boolean;
  user: string;
  pass: string;
  /** Sender shown to people, for example `Accelfied <no-reply@accelfied.com>`. */
  from: string;
}

/**
 * Sends through any SMTP provider: Zoho ZeptoMail, Amazon SES, Resend, Brevo,
 * Google Workspace and others all offer SMTP, so switching provider is only a
 * change of settings.
 */
export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;

  constructor(private readonly config: SmtpConfig) {
    this.transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.user ? { user: config.user, pass: config.pass } : undefined,
      pool: true,
      maxConnections: 5,
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.config.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      replyTo: message.replyTo,
    });
  }
}

/**
 * Sends in the background so a slow provider never slows a request down.
 * Each email is tried up to three times. Failures are logged, never thrown.
 */
export class MailQueue implements Mailer {
  private readonly queue: Array<{ message: MailMessage; attempt: number }> = [];
  private readonly bulkQueue: Array<{ message: MailMessage; attempt: number }> = [];
  private running = 0;
  private runningBulk = 0;
  private readonly timers = new Set<NodeJS.Timeout>();

  constructor(
    private readonly mailer: Mailer,
    private readonly log: (message: string, error: unknown) => void = () => undefined,
    private readonly concurrency = 4,
    private readonly retryDelayMs = 5_000,
  ) {}

  get delivers(): boolean {
    return this.mailer.delivers !== false;
  }

  async send(message: MailMessage): Promise<void> {
    this.enqueue({ message, attempt: 1 });
    this.pump();
  }

  private enqueue(job: { message: MailMessage; attempt: number }): void {
    (job.message.priority === 'bulk' ? this.bulkQueue : this.queue).push(job);
  }

  /** Resolves when every queued email was sent or gave up. Used on shutdown and in tests. */
  async drain(timeoutMs = 10_000): Promise<void> {
    const until = Date.now() + timeoutMs;
    while ((this.queue.length || this.bulkQueue.length || this.running || this.timers.size) && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  /** Bulk mail may use every slot but one, so a sign-up code always finds a free slot. */
  private nextJob(): { message: MailMessage; attempt: number } | undefined {
    if (this.queue.length) return this.queue.shift();
    if (this.bulkQueue.length && this.runningBulk < Math.max(1, this.concurrency - 1)) return this.bulkQueue.shift();
    return undefined;
  }

  private pump(): void {
    while (this.running < this.concurrency) {
      const job = this.nextJob();
      if (!job) break;
      const bulk = job.message.priority === 'bulk';
      this.running += 1;
      if (bulk) this.runningBulk += 1;
      this.mailer
        .send(job.message)
        .catch((error: unknown) => {
          if (job.attempt >= 3) {
            this.log(`Email to ${job.message.to} failed: ${job.message.subject}`, error);
            return;
          }
          const timer = setTimeout(() => {
            this.timers.delete(timer);
            this.enqueue({ message: job.message, attempt: job.attempt + 1 });
            this.pump();
          }, this.retryDelayMs * job.attempt);
          timer.unref();
          this.timers.add(timer);
        })
        .finally(() => {
          this.running -= 1;
          if (bulk) this.runningBulk -= 1;
          this.pump();
        });
    }
  }
}
