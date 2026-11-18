import { z } from 'zod';
import { HOURLY_RATES, INDUSTRIES, MIN_PROJECT_SIZES, TEAM_SIZES } from '../shared/constants.js';

/** Most companies one import file may hold. Larger lists are split into several files. */
export const MAX_IMPORT_ROWS = 200;

/** Fields the researcher could not find on the company's site and guessed. Shown to admins so they can check them. */
export const ESTIMABLE_FIELDS = ['teamSize', 'hourlyRate', 'minProjectSize', 'foundedYear', 'industries', 'contactEmail'] as const;

const url = z
  .string()
  .trim()
  .max(300)
  .url()
  .refine((value) => /^https?:\/\//i.test(value), 'Must start with http:// or https://');

const optionalUrl = url.or(z.literal('')).default('');

const location = z.object({
  city: z.string().trim().min(1).max(80),
  region: z.string().trim().max(80).default(''),
  country: z.string().trim().min(2).max(80),
  countryCode: z.string().trim().length(2).toUpperCase(),
});

/**
 * One company in an import file. Mirrors the public listing form, plus where
 * the data came from and which values are estimates. Ratings and reviews are
 * never part of an import: they only come from real published reviews.
 */
export const importRow = z
  .object({
    name: z.string().trim().min(2).max(120),
    tagline: z.string().trim().max(160).default(''),
    description: z.string().trim().min(80).max(5000),
    website: url,
    logoUrl: optionalUrl,
    foundedYear: z.coerce.number().int().min(1800).max(new Date().getUTCFullYear()).optional(),
    teamSize: z.enum(TEAM_SIZES),
    hourlyRate: z.enum(HOURLY_RATES),
    minProjectSize: z.coerce
      .number()
      .refine((value) => (MIN_PROJECT_SIZES as readonly number[]).includes(value), 'Unsupported project size'),
    headquarters: location,
    otherLocations: z.array(location).max(20).default([]),
    services: z
      .array(z.object({ slug: z.string().trim().max(100), percent: z.coerce.number().int().min(5).max(100) }))
      .min(1)
      .max(10),
    industries: z.array(z.enum(INDUSTRIES)).max(10).default([]),
    contactEmail: z.string().trim().email().max(200),
    contactPhone: z.string().trim().max(30).default(''),
    socials: z
      .object({ linkedin: optionalUrl, facebook: optionalUrl, instagram: optionalUrl, x: optionalUrl, youtube: optionalUrl })
      .partial()
      .default({}),
    estimated: z.array(z.enum(ESTIMABLE_FIELDS)).max(ESTIMABLE_FIELDS.length).default([]),
    /** Pages the data was taken from, kept for the admin's reference. */
    sources: z.array(url).max(10).default([]),
  })
  .refine((row) => row.services.reduce((sum, s) => sum + s.percent, 0) === 100, {
    message: 'Service focus must add up to 100%',
    path: ['services'],
  });
export type ImportRow = z.infer<typeof importRow>;

/**
 * Rows are checked one by one in the service so a single bad row is reported
 * next to its line instead of rejecting the whole file.
 */
export const importBody = z.object({
  companies: z.array(z.unknown()).min(1).max(MAX_IMPORT_ROWS),
  /** false keeps the new listings in the Listings queue for a second look. */
  publish: z.boolean().default(true),
});
export type ImportBody = z.infer<typeof importBody>;

export const importListQuery = z.object({
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
