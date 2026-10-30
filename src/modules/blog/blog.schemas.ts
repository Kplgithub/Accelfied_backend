import { z } from 'zod';
import { POST_KINDS, POST_STATUSES } from './blog.model.js';

const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((value) => value === '' || /^https:\/\/[^\s]+$/i.test(value), 'Enter a full address starting with https://');

export const postBody = z.object({
  title: z.string().trim().min(5).max(160),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .max(120)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and dashes')
    .optional()
    .or(z.literal('')),
  excerpt: z.string().trim().max(300).default(''),
  body: z.string().max(60_000).default(''),
  coverUrl: httpsUrl.default(''),
  kind: z.enum(POST_KINDS),
  companySlug: z.string().trim().max(120).default(''),
  interviewee: z.object({ name: z.string().trim().max(120).default(''), role: z.string().trim().max(160).default('') }).default({ name: '', role: '' }),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  authorName: z.string().trim().min(2).max(120).default('Accelfied team'),
  seoTitle: z.string().trim().max(70).default(''),
  seoDescription: z.string().trim().max(170).default(''),
  status: z.enum(POST_STATUSES).default('draft'),
});
export type PostBody = z.infer<typeof postBody>;

export const listQuery = z.object({
  kind: z.enum(POST_KINDS).optional(),
  company: z.string().max(120).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(30).default(12),
});
