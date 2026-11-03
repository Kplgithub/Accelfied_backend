import type { FastifyInstance } from 'fastify';
import mongoose from 'mongoose';
import { buildApp, createServices, type Services } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { Cache } from '../src/lib/cache.js';

export const ADMIN_KEY = 'test-admin-key-0123456789abcdef0123';

/**
 * Tests run against a real MongoDB. Point MONGO_URI_TEST at a disposable
 * database; it is dropped before each test file.
 */
export async function setupApp(
  options: { rateLimit?: boolean; redisUrl?: string } = {},
): Promise<{ app: FastifyInstance; services: Services }> {
  const uri = process.env.MONGO_URI_TEST ?? 'mongodb://127.0.0.1:27017/accelfied_test?directConnection=true';
  const env = loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
    MONGO_URI: uri,
    ADMIN_API_KEY: ADMIN_KEY,
    IP_HASH_SALT: 'test-salt-0123456789',
  });
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((model) => model.syncIndexes()));
  const cache = Cache.create(options.redisUrl);
  await cache.client?.flushdb();
  const services = createServices(cache);
  await services.categories.seed();
  const app = await buildApp(env, services, { rateLimit: options.rateLimit ?? false });
  return { app, services };
}

export async function teardown(app: FastifyInstance, services?: Services): Promise<void> {
  await app.close();
  await services?.cache.close();
  await mongoose.disconnect();
}

export function applicationPayload(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Northwind Studio',
    tagline: 'Product engineering for growing teams',
    description:
      'Northwind Studio designs and builds web and mobile products for growing companies, from discovery workshops to launch and long-term support.',
    website: 'https://northwind.example.com',
    foundedYear: 2016,
    teamSize: '50-249',
    hourlyRate: '25-49',
    minProjectSize: 10000,
    headquarters: { city: 'Pune', region: 'Maharashtra', country: 'India', countryCode: 'IN' },
    otherLocations: [{ city: 'London', country: 'United Kingdom', countryCode: 'GB' }],
    services: [
      { slug: 'web-development', percent: 60 },
      { slug: 'mobile-app-development', percent: 40 },
    ],
    industries: ['Financial services'],
    contactEmail: 'hello@northwind.example.com',
    applicant: { name: 'Asha Rao', email: 'asha@northwind.example.com', jobTitle: 'Founder' },
    ...overrides,
  };
}

export function reviewPayload(companySlug: string, overrides: { email?: string; overall?: number } = {}) {
  const overall = overrides.overall ?? 5;
  return {
    companySlug,
    reviewer: {
      name: 'Rahul Mehta',
      email: overrides.email ?? 'rahul@contoso.example.com',
      jobTitle: 'Head of Product',
      companyName: 'Contoso Retail',
      industry: 'Retail',
      companySize: '250-999',
      location: 'Mumbai, India',
      anonymous: false,
    },
    project: {
      title: 'Customer loyalty app',
      serviceSlug: 'mobile-app-development',
      budget: '50000-199999',
      startedOn: '2025-01',
      endedOn: '2025-08',
    },
    ratings: { overall, quality: overall, schedule: 4, cost: 4, willingToRefer: 5 },
    content: {
      background: 'We are a retail chain with 120 stores and needed a loyalty app for our customers.',
      challenge: 'Our old points system lived on paper cards and we could not see repeat purchase behaviour.',
      solution: 'The team built native iOS and Android apps with a points wallet and an admin dashboard.',
      results: 'Within four months a third of our repeat customers were using the app every week.',
    },
    consent: true,
  };
}
