import { buildApp, createServices } from './app.js';
import { loadEnv } from './config/env.js';
import { connectMongo, disconnectMongo } from './db/mongo.js';
import { Cache } from './lib/cache.js';
import { WebsiteNotifier } from './lib/website.js';

const env = loadEnv();
await connectMongo(env.MONGO_URI);
const cache = Cache.create(env.REDIS_URL);
// The notifier logs through the app logger once the app exists.
let logError: (message: string, error: unknown) => void = () => undefined;
const website = new WebsiteNotifier(env.WEBSITE_REVALIDATE_URL, env.WEBSITE_REVALIDATE_SECRET, (message, error) =>
  logError(message, error),
);
const app = await buildApp(env, createServices(cache, website));
logError = (message, error) => app.log.warn({ err: error }, message);

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'Shutting down');
  await app.close();
  await Promise.all([disconnectMongo(), cache.close()]);
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: env.HOST, port: env.PORT });
