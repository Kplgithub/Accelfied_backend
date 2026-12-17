import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  MONGO_URI: z.string().min(1, 'MONGO_URI is required'),
  REDIS_URL: z.string().optional(),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  ADMIN_API_KEY: z.string().min(32, 'ADMIN_API_KEY must be at least 32 characters'),
  IP_HASH_SALT: z.string().min(16, 'IP_HASH_SALT must be at least 16 characters'),
  TRUST_PROXY: booleanString,
  /** Public website address, used in links inside emails. */
  WEBSITE_URL: z.string().url().default('http://localhost:3000'),
  /** Optional. Google and LinkedIn sign-in; each turns on when both its values are set. */
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  LINKEDIN_CLIENT_ID: z.string().optional(),
  LINKEDIN_CLIENT_SECRET: z.string().optional(),
  /** Optional. Razorpay for the Verified plan; payments turn on when the key id and secret are set. */
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  /** Optional. An existing Razorpay plan; otherwise one is created on first use. */
  RAZORPAY_PLAN_ID: z.string().optional(),
  /** Optional. Points at a stand-in server for local testing. */
  RAZORPAY_API_URL: z.string().url().optional(),
  /** Seller details printed on GST invoices. */
  SELLER_LEGAL_NAME: z.string().default('Accelfied'),
  SELLER_GSTIN: z.string().default(''),
  SELLER_ADDRESS: z.string().default(''),
  /**
   * Email. `log` writes emails to the log (nothing is sent). `smtp` sends through
   * any SMTP provider (Zoho ZeptoMail, Amazon SES, Resend, Brevo, Google Workspace...).
   */
  MAIL_DRIVER: z.enum(['log', 'smtp']).default('log'),
  /**
   * All SMTP settings in one value, e.g. smtps://user:password@smtp.zeptomail.in:465
   * (smtp:// for port 587). Setting it turns email on and fills SMTP_HOST, SMTP_PORT,
   * SMTP_SECURE, SMTP_USER and SMTP_PASS, which still work on their own without it.
   */
  SMTP_URL: z.string().optional(),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  /** true for port 465. */
  SMTP_SECURE: booleanString,
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  /**
   * Backup email provider (Mailjet). When both are set and the main provider says its
   * daily limit is used up, emails go through Mailjet for the rest of that Indian day.
   * The sender in MAIL_FROM must be verified in Mailjet too.
   */
  MAILJET_API_KEY: z.string().default(''),
  MAILJET_API_SECRET: z.string().default(''),
  /** The server's host blocks port 587, so Mailjet is reached on 2525 (STARTTLS) by default. 465 uses TLS from the start. */
  MAILJET_SMTP_PORT: z.coerce.number().int().positive().default(2525),
  /**
   * Emails a day the main provider is trusted with (Brevo free plan: 300). Past this, account
   * mail goes through the backup provider. Bulk mail (invites) stops MAIL_BULK_RESERVE earlier
   * so sign-up codes always have room. Raise it after upgrading the main plan.
   */
  MAIL_MAIN_DAILY_LIMIT: z.coerce.number().int().positive().default(290),
  MAIL_BULK_RESERVE: z.coerce.number().int().nonnegative().default(60),
  /**
   * Account mail (codes, resets, receipts) a day sent through the backup provider first. Mailjet free allows 200.
   * Default 0 = Brevo first: the Mailjet account was suspended on 2026-12-17, so mail sent there was lost.
   * Set it again (for example 150) once Mailjet is active.
   */
  MAIL_BACKUP_ACCOUNT_LIMIT: z.coerce.number().int().nonnegative().default(0),
  /** Sender, for example: Accelfied <no-reply@accelfied.com> */
  MAIL_FROM: z.string().default('Accelfied <no-reply@accelfied.com>'),
  /** Our inbox for contact form messages. Empty turns those emails off (they are still saved). */
  SUPPORT_EMAIL: z.string().default(''),
  /** Uploaded pictures. Keep this folder outside the deployed code so deploys never remove it. */
  UPLOAD_DIR: z.string().default('uploads'),
  /** Public address of that folder. Defaults to <WEBSITE_URL>/uploads, which the website forwards here. */
  UPLOAD_PUBLIC_URL: z.string().url().optional(),
  /**
   * Optional. Claude tidies up the details read from a company's website on the get-listed
   * page. Without a key the details are still read from the page itself.
   */
  ANTHROPIC_API_KEY: z.string().optional(),
  AUTOFILL_MODEL: z.string().default('claude-opus-5-5'),
  /** Local development only: lets the autofill read sites on this machine. Ignored in production. */
  AUTOFILL_ALLOW_PRIVATE: booleanString,
  /** Optional. The website's /api/revalidate endpoint and its shared secret. */
  WEBSITE_REVALIDATE_URL: z.string().url().optional(),
  WEBSITE_REVALIDATE_SECRET: z.string().min(16).optional(),
  /**
   * IndexNow: new and changed public pages are sent to Bing, Yandex and the other IndexNow
   * search engines. Runs in production only. The website serves the key at <INDEXNOW_SITE_URL>/<key>.txt.
   */
  INDEXNOW_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  INDEXNOW_KEY: z
    .string()
    .regex(/^[a-zA-Z0-9-]{8,128}$/, 'INDEXNOW_KEY: 8 to 128 letters, digits or dashes')
    .default('90605e152dbd403aca454ffbce0d7244'),
  /** The canonical site address sent to IndexNow (always the www address). */
  INDEXNOW_SITE_URL: z.string().url().default('https://www.accelfied.com'),
});

export type Env = z.infer<typeof envSchema>;

/** Settings that only make sense together are checked here. */
function checkCombinations(env: Env): string[] {
  const problems: string[] = [];
  if (env.MAIL_DRIVER === 'smtp' && !env.SMTP_HOST) problems.push('SMTP_HOST: required when MAIL_DRIVER=smtp');
  return problems;
}

/** Spreads SMTP_URL into the separate SMTP settings. Throws on a value that is not an smtp:// or smtps:// address. */
export function expandSmtpUrl(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const raw = source.SMTP_URL?.trim();
  if (!raw) return source;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid environment configuration:\nSMTP_URL: write it as smtps://user:password@host:465 or smtp://user:password@host:587');
  }
  if ((url.protocol !== 'smtp:' && url.protocol !== 'smtps:') || !url.hostname) {
    throw new Error('Invalid environment configuration:\nSMTP_URL: must start with smtp:// or smtps:// and name the mail server');
  }
  const secure = url.protocol === 'smtps:';
  const user = decodeURIComponent(url.username);
  return {
    ...source,
    MAIL_DRIVER: source.MAIL_DRIVER || 'smtp',
    SMTP_HOST: url.hostname,
    SMTP_PORT: url.port || (secure ? '465' : '587'),
    SMTP_SECURE: secure ? 'true' : 'false',
    SMTP_USER: user,
    SMTP_PASS: decodeURIComponent(url.password),
    // Contact form emails go to the mail account itself unless SUPPORT_EMAIL says otherwise.
    SUPPORT_EMAIL: source.SUPPORT_EMAIL || (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user) ? user : ''),
  };
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(expandSmtpUrl(source));
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  const problems = checkCombinations(parsed.data);
  if (problems.length) throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
  return parsed.data;
}
