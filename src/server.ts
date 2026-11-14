import { buildApp, createServices } from './app.js';
import { loadEnv } from './config/env.js';
import { connectMongo, disconnectMongo } from './db/mongo.js';
import { Cache } from './lib/cache.js';
import { LogMailer } from './lib/mailer.js';
import { WebsiteNotifier } from './lib/website.js';

const env = loadEnv();
await connectMongo(env.MONGO_URI);
const cache = Cache.create(env.REDIS_URL);
// The notifier logs through the app logger once the app exists.
let logError: (message: string, error: unknown) => void = () => undefined;
const website = new WebsiteNotifier(env.WEBSITE_REVALIDATE_URL, env.WEBSITE_REVALIDATE_SECRET, (message, error) =>
  logError(message, error),
);
// Until an email provider is chosen, emails are written to the log.
let logMail: (message: { to: string; subject: string; text: string }) => void = () => undefined;
const mailer = new LogMailer((message) => logMail(message));
const app = await buildApp(env, createServices(cache, {
    website,
    mailer,
    log: (message, error) => logError(message, error),
    websiteUrl: env.WEBSITE_URL,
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
  }));
logError = (message, error) => app.log.warn({ err: error }, message);
logMail = (message) => app.log.info({ mail: message }, 'Email (log driver)');

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'Shutting down');
  await app.close();
  await Promise.all([disconnectMongo(), cache.close()]);
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: env.HOST, port: env.PORT });
