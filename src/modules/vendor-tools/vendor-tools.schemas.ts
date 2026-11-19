import { z } from 'zod';
import { INDUSTRIES } from '../shared/constants.js';

const url = z
  .string()
  .trim()
  .max(300)
  .url()
  .refine((value) => /^https?:\/\//i.test(value), 'Must start with http:// or https://');

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
export const idParam = z.object({ id: objectId });

/** Task keys come from the website's list; kept short and simple so nothing odd is stored. */
export const taskParam = z.object({ key: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/, 'Invalid task') });
export const MAX_SKIPPED = 50;

export const featuredBody = z.object({ reviewId: objectId.nullable() });

export const MAX_STORY = 2000;
export const storyBody = z.object({ story: z.string().trim().max(MAX_STORY) });

export const PROJECT_STATUSES = ['published', 'pending', 'rejected'] as const;
export const projectsQuery = z.object({
  q: z.string().trim().max(100).default(''),
  service: z.string().trim().max(120).regex(/^[a-z0-9-]*$/).default(''),
  status: z.enum(PROJECT_STATUSES).or(z.literal('')).default(''),
  sort: z.enum(['newest', 'oldest', 'rating']).default('newest'),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(12),
});
export type ProjectsQuery = z.infer<typeof projectsQuery>;

export const portfolioFromProjectBody = z.object({
  description: z.string().trim().max(1000).default(''),
  imageUrl: url.or(z.literal('')).default(''),
  url: url.or(z.literal('')).default(''),
});
export type PortfolioFromProjectBody = z.infer<typeof portfolioFromProjectBody>;

export const PERFORMANCE_DAYS = [7, 30, 90, 180, 365] as const;
export const performanceQuery = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((value) => (PERFORMANCE_DAYS as readonly number[]).includes(value), 'Use 7, 30, 90, 180 or 365')
    .default(90),
  page: z.string().trim().max(300).default(''),
});

const text = (max: number) => z.string().trim().max(max).default('');
export const profileBody = z.object({
  avatarUrl: url.or(z.literal('')).default(''),
  jobTitle: text(100),
  companyName: text(120),
  contactEmail: z.string().trim().toLowerCase().max(200).email().or(z.literal('')).default(''),
  phone: z.string().trim().max(30).regex(/^[+\d\s()-]*$/, 'Use digits, spaces and + only').default(''),
  linkedinUrl: url
    .refine((value) => /^https?:\/\/([a-z0-9-]+\.)*linkedin\.com\//i.test(value), 'Must be a linkedin.com link')
    .or(z.literal(''))
    .default(''),
  xUrl: url
    .refine((value) => /^https?:\/\/([a-z0-9-]+\.)*(x|twitter)\.com\//i.test(value), 'Must be an x.com link')
    .or(z.literal(''))
    .default(''),
  location: text(120),
  industry: z.enum(INDUSTRIES).or(z.literal('')).default(''),
  headline: text(120),
  bio: text(1500),
});
export type ProfileBody = z.infer<typeof profileBody>;
