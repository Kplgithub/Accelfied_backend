import { z } from 'zod';
import { HOURLY_RATES, INDUSTRIES, MIN_PROJECT_SIZES, TEAM_SIZES } from '../shared/constants.js';

export const MAX_AWARDS = 20;
export const MAX_PACKAGES = 8;
export const MAX_FEATURES = 20;

const url = z
  .string()
  .trim()
  .max(300)
  .url()
  .refine((value) => /^https?:\/\//i.test(value), 'Must start with http:// or https://');

const location = z.object({
  city: z.string().trim().min(1).max(80),
  region: z.string().trim().max(80).default(''),
  country: z.string().trim().min(2).max(80),
  countryCode: z.string().trim().length(2).toUpperCase(),
});

export const basicsBody = z.object({
  teamSize: z.enum(TEAM_SIZES),
  hourlyRate: z.enum(HOURLY_RATES),
  minProjectSize: z.coerce
    .number()
    .refine((value) => (MIN_PROJECT_SIZES as readonly number[]).includes(value), 'Unsupported project size'),
  foundedYear: z.coerce.number().int().min(1800).max(new Date().getUTCFullYear()).nullable(),
});
export type BasicsBody = z.infer<typeof basicsBody>;

export const servicesBody = z
  .object({
    services: z
      .array(z.object({ slug: z.string().trim().min(1).max(100), percent: z.coerce.number().int().min(5).max(100) }))
      .min(1)
      .max(10),
  })
  .refine((body) => body.services.reduce((sum, s) => sum + s.percent, 0) === 100, {
    message: 'Service focus must add up to 100%',
    path: ['services'],
  })
  .refine((body) => new Set(body.services.map((s) => s.slug)).size === body.services.length, {
    message: 'Each service can be listed once',
    path: ['services'],
  });
export type ServicesBody = z.infer<typeof servicesBody>;

export const industriesBody = z.object({
  industries: z.array(z.enum(INDUSTRIES)).max(10).refine((list) => new Set(list).size === list.length, 'Each industry can be listed once'),
});

export const locationsBody = z.object({
  headquarters: location,
  otherLocations: z.array(location).max(20).default([]),
});
export type LocationsBody = z.infer<typeof locationsBody>;

export const clientFocusBody = z
  .object({
    small: z.coerce.number().int().min(0).max(100),
    midmarket: z.coerce.number().int().min(0).max(100),
    enterprise: z.coerce.number().int().min(0).max(100),
  })
  .refine((body) => [0, 100].includes(body.small + body.midmarket + body.enterprise), {
    message: 'Client focus must add up to 100%',
    path: ['small'],
  });
export type ClientFocusBody = z.infer<typeof clientFocusBody>;

export const awardBody = z.object({
  title: z.string().trim().min(2).max(140),
  url: url.or(z.literal('')).default(''),
  year: z.coerce.number().int().min(1950).max(new Date().getUTCFullYear()).nullable().default(null),
});
export type AwardBody = z.infer<typeof awardBody>;

const tier = z.object({
  price: z.coerce.number().int().min(1).max(10_000_000),
  duration: z.string().trim().max(40).default(''),
  summary: z.string().trim().max(300).default(''),
});

export const packageBody = z
  .object({
    title: z.string().trim().min(3).max(100),
    serviceSlug: z.string().trim().min(1).max(100),
    description: z.string().trim().max(600).default(''),
    tiers: z.array(tier).length(3),
    features: z
      .array(z.object({ label: z.string().trim().min(1).max(80), values: z.array(z.string().trim().max(40)).length(3) }))
      .max(MAX_FEATURES)
      .default([]),
    status: z.enum(['published', 'hidden']).default('published'),
  })
  .refine((body) => body.tiers.every((tier, index) => index === 0 || (body.tiers[index - 1]?.price ?? 0) <= tier.price), {
    message: 'Prices should go up from Starter to Scale',
    path: ['tiers'],
  });
export type PackageBody = z.infer<typeof packageBody>;

export const idParam = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id') });
