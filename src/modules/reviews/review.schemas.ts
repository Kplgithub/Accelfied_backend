import { z } from 'zod';
import { INDUSTRIES, PROJECT_BUDGETS, TEAM_SIZES } from '../shared/constants.js';

const rating = z.coerce.number().int().min(1).max(5);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
const longText = (min: number) => z.string().trim().min(min).max(4000);

export const createReviewBody = z
  .object({
    companySlug: z.string().max(100),
    /** Token from a company's review invite email, when the reviewer came from one. */
    invite: z.string().max(200).optional(),
    reviewer: z.object({
      name: z.string().trim().min(2).max(120),
      jobTitle: z.string().trim().min(2).max(120),
      companyName: z.string().trim().min(2).max(120),
      industry: z.enum(INDUSTRIES).or(z.literal('')).default(''),
      companySize: z.enum(TEAM_SIZES),
      location: z.string().trim().max(120).default(''),
      anonymous: z.boolean().default(false),
    }),
    project: z.object({
      title: z.string().trim().min(4).max(140),
      serviceSlug: z.string().max(100),
      budget: z.enum(PROJECT_BUDGETS),
      startedOn: month,
      endedOn: month.optional(),
      ongoing: z.boolean().default(false),
    }),
    ratings: z.object({
      overall: rating,
      quality: rating,
      schedule: rating,
      cost: rating,
      willingToRefer: rating,
    }),
    content: z.object({
      background: longText(40),
      challenge: longText(40),
      solution: longText(40),
      results: longText(40),
    }),
    consent: z.literal(true, { error: 'Please confirm the review is truthful' }),
    /** Honeypot. */
    companyFax: z.string().max(0).optional(),
  })
  .refine((body) => body.project.ongoing || body.project.endedOn, {
    message: 'Add an end month or mark the project as ongoing',
    path: ['project', 'endedOn'],
  })
  .refine((body) => !body.project.endedOn || body.project.endedOn >= body.project.startedOn, {
    message: 'End month cannot be before the start month',
    path: ['project', 'endedOn'],
  });
export type CreateReviewBody = z.infer<typeof createReviewBody>;

export const listReviewsQuery = z.object({
  rating: z.coerce.number().int().min(1).max(5).optional(),
  service: z.string().max(100).optional(),
  sort: z.enum(['newest', 'highest', 'lowest']).default('newest'),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(20).default(10),
});
export type ListReviewsQuery = z.infer<typeof listReviewsQuery>;
