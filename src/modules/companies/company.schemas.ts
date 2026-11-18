import { z } from 'zod';
import { HOURLY_RATES, INDUSTRIES, MIN_PROJECT_SIZES, PROJECT_BUDGETS, TEAM_SIZES } from '../shared/constants.js';

/** Accepts `a,b` or repeated `?x=a&x=b` query values. */
const csvEnum = <const T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .transform((value) => (Array.isArray(value) ? value : value.split(',')).map((v) => v.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values)).max(20));

export const SORTS = ['recommended', 'rating', 'reviews', 'newest'] as const;

export const listCompaniesQuery = z.object({
  service: z.string().max(100).optional(),
  country: z.string().length(2).toUpperCase().optional(),
  city: z.string().trim().max(80).optional(),
  budget: z.enum(PROJECT_BUDGETS).optional(),
  hourlyRate: csvEnum(HOURLY_RATES).optional(),
  teamSize: csvEnum(TEAM_SIZES).optional(),
  industry: z.enum(INDUSTRIES).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  verified: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  q: z.string().trim().min(2).max(100).optional(),
  sort: z.enum(SORTS).default('recommended'),
  page: z.coerce.number().int().min(1).max(100).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListCompaniesQuery = z.infer<typeof listCompaniesQuery>;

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

export const companyApplicationBody = z
  .object({
    name: z.string().trim().min(2).max(120),
    tagline: z.string().trim().max(160).default(''),
    description: z.string().trim().min(80).max(5000),
    website: url,
    logoUrl: url.or(z.literal('')).default(''),
    foundedYear: z.coerce
      .number()
      .int()
      .min(1800)
      .max(new Date().getUTCFullYear())
      .optional(),
    teamSize: z.enum(TEAM_SIZES),
    hourlyRate: z.enum(HOURLY_RATES),
    minProjectSize: z.coerce
      .number()
      .refine((value) => (MIN_PROJECT_SIZES as readonly number[]).includes(value), 'Unsupported project size'),
    headquarters: location,
    otherLocations: z.array(location).max(20).default([]),
    services: z
      .array(z.object({ slug: z.string().max(100), percent: z.coerce.number().int().min(5).max(100) }))
      .min(1)
      .max(10),
    industries: z.array(z.enum(INDUSTRIES)).max(10).default([]),
    contactEmail: z.string().trim().email().max(200),
    contactPhone: z.string().trim().max(30).default(''),
    /** Name and email come from the signed-in account. */
    applicant: z.object({ jobTitle: z.string().trim().max(120).default('') }).default({ jobTitle: '' }),
    /** Honeypot. Real users never see or fill this field. */
    companyFax: z.string().max(0).optional(),
  })
  .refine((body) => body.services.reduce((sum, s) => sum + s.percent, 0) === 100, {
    message: 'Service focus must add up to 100%',
    path: ['services'],
  })
  .refine((body) => new Set(body.services.map((s) => s.slug)).size === body.services.length, {
    message: 'Each service can be listed once',
    path: ['services'],
  });
export type CompanyApplicationBody = z.infer<typeof companyApplicationBody>;

/** Fields an owner can change on their own listing without another review. */
export const updateOwnCompanyBody = z.object({
  tagline: z.string().trim().max(160),
  description: z.string().trim().min(80).max(5000),
  logoUrl: url.or(z.literal('')),
  contactEmail: z.string().trim().email().max(200),
  contactPhone: z.string().trim().max(30),
  clients: z.array(z.string().trim().min(1).max(80)).max(30),
  /** Optional so older forms keep working; when sent, it replaces all links. */
  socials: z
    .object({
      linkedin: socialUrl(['linkedin.com']),
      facebook: socialUrl(['facebook.com', 'fb.com']),
      instagram: socialUrl(['instagram.com']),
      x: socialUrl(['x.com', 'twitter.com']),
      youtube: socialUrl(['youtube.com', 'youtu.be']),
    })
    .optional(),
});
export type UpdateOwnCompanyBody = z.infer<typeof updateOwnCompanyBody>;

export const portfolioItemBody = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).default(''),
  imageUrl: url.or(z.literal('')).default(''),
  url: url.or(z.literal('')).default(''),
  serviceSlug: z.string().max(100).default(''),
});
export type PortfolioItemBody = z.infer<typeof portfolioItemBody>;

export const teamMemberBody = z.object({
  name: z.string().trim().min(2).max(80),
  role: z.string().trim().max(80).default(''),
  photoUrl: url.or(z.literal('')).default(''),
  linkedinUrl: socialUrl(['linkedin.com']),
});
export type TeamMemberBody = z.infer<typeof teamMemberBody>;

/** An https link on one of the given sites, or empty. */
function socialUrl(hosts: string[]) {
  return z
    .string()
    .trim()
    .max(300)
    .refine((value) => {
      if (!value) return true;
      try {
        const parsed = new URL(value);
        const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
        return parsed.protocol === 'https:' && hosts.some((h) => host === h || host.endsWith(`.${h}`));
      } catch {
        return false;
      }
    }, `Use a full https:// link on ${hosts[0]}`)
    .default('');
}
