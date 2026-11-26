import type { FastifyInstance } from 'fastify';
import mongoose from 'mongoose';
import { buildApp, createServices, type ServiceOptions, type Services } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { Cache } from '../src/lib/cache.js';
import type { Mailer } from '../src/lib/mailer.js';

export const ADMIN_KEY = 'test-admin-key-0123456789abcdef0123';

/**
 * Tests run against a real MongoDB. Point MONGO_URI_TEST at a disposable
 * database; it is dropped before each test file.
 */
export async function setupApp(
  options: {
    rateLimit?: boolean;
    redisUrl?: string;
    mailer?: Mailer;
    oauthClients?: ServiceOptions['oauthClients'];
    oauthFetch?: typeof fetch;
    razorpay?: ServiceOptions['razorpay'];
    razorpayFetch?: typeof fetch;
    seller?: ServiceOptions['seller'];
    storage?: ServiceOptions['storage'];
    testOtp?: string;
    autofillFetch?: ServiceOptions['autofillFetch'];
    autofillRefiner?: ServiceOptions['autofillRefiner'];
    inboundKey?: string;
    brevoFetch?: typeof fetch;
    resolveMx?: ServiceOptions['resolveMx'];
    supportEmail?: string;
    uploadsDir?: string;
    revalidateSecret?: string;
  } = {},
): Promise<{ app: FastifyInstance; services: Services }> {
  const uri = process.env.MONGO_URI_TEST ?? 'mongodb://127.0.0.1:27017/accelfied_test?directConnection=true';
  const env = loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
    MONGO_URI: uri,
    ADMIN_API_KEY: ADMIN_KEY,
    IP_HASH_SALT: 'test-salt-0123456789',
    ...(options.revalidateSecret ? { WEBSITE_REVALIDATE_SECRET: options.revalidateSecret } : {}),
  });
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((model) => model.syncIndexes()));
  const cache = Cache.create(options.redisUrl);
  await cache.client?.flushdb();
  const services = createServices(cache, {
    mailer: options.mailer,
    websiteUrl: 'https://accelfied.test',
    oauthClients: options.oauthClients,
    oauthFetch: options.oauthFetch,
    razorpay: options.razorpay,
    razorpayFetch: options.razorpayFetch,
    seller: options.seller,
    storage: options.storage,
    testOtp: options.testOtp,
    autofillFetch: options.autofillFetch,
    autofillRefiner: options.autofillRefiner,
    inboundKey: options.inboundKey,
    brevoFetch: options.brevoFetch,
    resolveMx: options.resolveMx,
    supportEmail: options.supportEmail,
  });
  await services.categories.seed();
  resetUsers();
  const app = await buildApp(env, services, { rateLimit: options.rateLimit ?? false, uploadsDir: options.uploadsDir });
  return { app, services };
}

export async function teardown(app: FastifyInstance, services?: Services): Promise<void> {
  await app.close();
  await services?.cache.close();
  await mongoose.disconnect();
}

const tokens = new Map<string, string>();
let ownerCount = 0;

/** Signs up (once per email) and returns headers that act as that account. */
export async function asUser(
  app: FastifyInstance,
  email: string,
  accountType: 'client' | 'provider' = 'client',
): Promise<{ authorization: string }> {
  let token = tokens.get(email);
  if (!token) {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { firstName: 'Test', lastName: 'User', email, password: 'passw0rd-strong', accountType },
    });
    if (res.statusCode !== 201) throw new Error(`register failed: ${res.body}`);
    token = res.json<{ token: string }>().token;
    tokens.set(email, token);
  }
  return { authorization: `Bearer ${token}` };
}

/** Each listing needs its own owner account, since an account manages one company. */
export async function postApplication(app: FastifyInstance, payload: Record<string, unknown>) {
  ownerCount += 1;
  const headers = await asUser(app, `owner${ownerCount}-${Date.now()}@example.com`, 'provider');
  return app.inject({ method: 'POST', url: '/v1/companies/applications', headers, payload });
}

export async function postReview(app: FastifyInstance, payload: ReturnType<typeof reviewPayload>) {
  return app.inject({ method: 'POST', url: '/v1/reviews', headers: await asUser(app, payload.reviewer.email), payload });
}

export function resetUsers(): void {
  tokens.clear();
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
