import { buildApp, createServices } from './app.js';
import { InviteReplyService } from './modules/company-invites/invite-replies.js';
import { loadEnv } from './config/env.js';
import { connectMongo, disconnectMongo } from './db/mongo.js';
import { Cache } from './lib/cache.js';
import mongoose from 'mongoose';
import { FallbackMailer } from './lib/fallback-mailer.js';
import { LogMailer, MailQueue, SmtpMailer, type Mailer } from './lib/mailer.js';
import { LocalStorage } from './lib/storage.js';
import { WebsiteNotifier } from './lib/website.js';
import { IndexNowClient } from './modules/indexnow/indexnow.client.js';
import { IndexNowWorker } from './modules/indexnow/indexnow.worker.js';
import { createClaudeRefiner } from './modules/website-autofill/refine.js';
import { createSafeFetcher } from './modules/website-autofill/safe-fetch.js';

const env = loadEnv();
await connectMongo(env.MONGO_URI);
const cache = Cache.create(env.REDIS_URL);
// The notifier logs through the app logger once the app exists.
let logError: (message: string, error: unknown) => void = () => undefined;
const website = new WebsiteNotifier(env.WEBSITE_REVALIDATE_URL, env.WEBSITE_REVALIDATE_SECRET, (message, error) =>
  logError(message, error),
);
// Emails go through a background queue. Without SMTP settings they are written to the log.
let logMail: (message: { to: string; subject: string; text: string }) => void = () => undefined;
const smtp: Mailer | null =
  env.MAIL_DRIVER === 'smtp'
    ? new SmtpMailer({ host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_SECURE, user: env.SMTP_USER, pass: env.SMTP_PASS, from: env.MAIL_FROM })
    : null;
const mainSent = new Map<string, number>();
const backupSent = new Map<string, number>();
// Backup provider: Mailjet over SMTP, used only after the main provider's daily limit is reached.
const backup: Mailer | null =
  smtp && env.MAILJET_API_KEY && env.MAILJET_API_SECRET
    ? new SmtpMailer({ host: 'in-v3.mailjet.com', port: env.MAILJET_SMTP_PORT, secure: env.MAILJET_SMTP_PORT === 465, user: env.MAILJET_API_KEY, pass: env.MAILJET_API_SECRET, from: env.MAIL_FROM })
    : null;
const driver: Mailer = smtp
  ? backup
    ? new FallbackMailer(smtp, backup, (message) => logError(message, undefined), () => new Date(), {
        limit: env.MAIL_MAIN_DAILY_LIMIT,
        bulkLimit: Math.max(0, env.MAIL_MAIN_DAILY_LIMIT - env.MAIL_BULK_RESERVE),
        // Redis keeps the count across restarts; the in-process count covers a missing Redis.
        used: async (day) => Math.max((await cache.get<number>(`mail:main:${day}`)) ?? 0, mainSent.get(day) ?? 0),
        record: async (day) => {
          const next = (mainSent.get(day) ?? 0) + 1;
          mainSent.clear();
          mainSent.set(day, next);
          await cache.incr(`mail:main:${day}`, 2 * 24 * 3600);
        },
        backupFirst: {
          limit: env.MAIL_BACKUP_ACCOUNT_LIMIT,
          used: async (day) => Math.max((await cache.get<number>(`mail:backup:${day}`)) ?? 0, backupSent.get(day) ?? 0),
          record: async (day) => {
            const next = (backupSent.get(day) ?? 0) + 1;
            backupSent.clear();
            backupSent.set(day, next);
            await cache.incr(`mail:backup:${day}`, 2 * 24 * 3600);
          },
        },
      })
    : smtp
  : new LogMailer((message) => logMail(message));
const mailer = new MailQueue(driver, (message, error) => logError(message, error));
const storage = new LocalStorage(env.UPLOAD_DIR, env.UPLOAD_PUBLIC_URL ?? `${env.WEBSITE_URL.replace(/\/+$/, '')}/uploads`);
const services = createServices(cache, {
    website,
    mailer,
    log: (message, error) => logError(message, error),
    websiteUrl: env.WEBSITE_URL,
    supportEmail: env.SUPPORT_EMAIL,
    inboundKey: InviteReplyService.keyFrom(env.ADMIN_API_KEY),
    storage,
    autofillFetch: createSafeFetcher(env.AUTOFILL_ALLOW_PRIVATE && env.NODE_ENV !== 'production'),
    autofillRefiner: createClaudeRefiner(env.ANTHROPIC_API_KEY, env.AUTOFILL_MODEL, (message, error) => logError(message, error)),
    oauthClients: {
      ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } }
        : {}),
      ...(env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET
        ? { linkedin: { clientId: env.LINKEDIN_CLIENT_ID, clientSecret: env.LINKEDIN_CLIENT_SECRET } }
        : {}),
    },
    ...(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET
      ? {
          razorpay: {
            keyId: env.RAZORPAY_KEY_ID,
            keySecret: env.RAZORPAY_KEY_SECRET,
            webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
            apiUrl: env.RAZORPAY_API_URL,
            planId: env.RAZORPAY_PLAN_ID,
          },
        }
      : {}),
    seller: { legalName: env.SELLER_LEGAL_NAME, gstin: env.SELLER_GSTIN, address: env.SELLER_ADDRESS },
  });
const app = await buildApp(env, services, { uploadsDir: storage.root });
logError = (message, error) => app.log.warn({ err: error }, message);
logMail = (message) => app.log.info({ mail: message }, 'Email (log driver)');

// Sends new and changed public pages to IndexNow in the background (production only).
const indexNow =
  env.NODE_ENV === 'production' && env.INDEXNOW_ENABLED
    ? new IndexNowWorker(new IndexNowClient({ siteUrl: env.INDEXNOW_SITE_URL, key: env.INDEXNOW_KEY }), {
        log: (message, error, details) => (error ? logError(message, error) : app.log.info(details ?? {}, message)),
      })
    : null;

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'Shutting down');
  await indexNow?.stop();
  await app.close();
  await mailer.drain();
  await Promise.all([disconnectMongo(), cache.close()]);
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: env.HOST, port: env.PORT });
indexNow?.start();

// With live Razorpay keys, payments made earlier with test keys stop counting (badges, sponsored places, revenue).
services.billing
  .setAsideTestRecords()
  .then((moved) => {
    if (moved.subscriptions || moved.invoices) app.log.info(moved, 'Moved test-mode payments to test_subscriptions and test_invoices');
  })
  .catch((error: unknown) => logError('Could not set aside test-mode payments; will retry on next start', error));

// Builds the Payments page history once from earlier subscriptions, invoices and blog post payments.
services.paymentActivity
  .backfill()
  .then((made) => {
    if (made) app.log.info({ made }, 'Payment history rebuilt for the admin Payments page');
  })
  .catch((error: unknown) => logError('Could not rebuild payment history; will retry on next start', error));

// Production starts with autoIndex off. Build any index that does not exist yet (new
// collections and new fields) in the background; existing indexes are left untouched.
if (env.NODE_ENV === 'production') {
  for (const model of Object.values(mongoose.models)) {
    model.createIndexes().catch((error: unknown) => logError(`Could not build indexes for ${model.modelName}`, error));
  }
}
