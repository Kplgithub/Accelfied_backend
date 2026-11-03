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
  /** Optional. The website's /api/revalidate endpoint and its shared secret. */
  WEBSITE_REVALIDATE_URL: z.string().url().optional(),
  WEBSITE_REVALIDATE_SECRET: z.string().min(16).optional(),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return parsed.data;
}
