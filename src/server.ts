import { buildApp, createServices } from './app.js';
import { loadEnv } from './config/env.js';
import { connectMongo, disconnectMongo } from './db/mongo.js';
import { Cache } from './lib/cache.js';

const env = loadEnv();
await connectMongo(env.MONGO_URI);
const cache = Cache.create(env.REDIS_URL);
const app = await buildApp(env, createServices(cache));

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'Shutting down');
  await app.close();
  await Promise.all([disconnectMongo(), cache.close()]);
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: env.HOST, port: env.PORT });
