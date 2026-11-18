import { z } from 'zod';
import { COMPANY_POST_STATUSES } from './company-post.model.js';

/** Our uploads are served over https in production; local runs use http://localhost. */
const pictureUrl = z
  .string()
  .trim()
  .max(500)
  .refine((value) => value === '' || /^https:\/\/\S+$/i.test(value) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/\S*$/i.test(value), 'Upload the cover picture again');

export const MIN_WORDS = 150;

export const companyPostBody = z.object({
  title: z.string().trim().min(10, 'Use a title of at least 10 characters').max(120),
  excerpt: z.string().trim().max(300).default(''),
  body: z
    .string()
    .max(60_000)
    .refine((value) => value.trim().split(/\s+/).filter(Boolean).length >= MIN_WORDS, `Write at least ${MIN_WORDS} words`),
  coverUrl: pictureUrl.default(''),
  tags: z.array(z.string().trim().min(1).max(40)).max(5).default([]),
});
export type CompanyPostBody = z.infer<typeof companyPostBody>;

export const confirmBody = z.object({
  razorpay_order_id: z.string().trim().min(1).max(100),
  razorpay_payment_id: z.string().trim().min(1).max(100),
  razorpay_signature: z.string().trim().min(1).max(200),
});
export type ConfirmOrderBody = z.infer<typeof confirmBody>;

export const idParams = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id') });

export const adminListQuery = z.object({
  status: z.enum(COMPANY_POST_STATUSES).default('pending'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const adminDecision = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('published'),
    seoTitle: z.string().trim().max(70).default(''),
    seoDescription: z.string().trim().max(170).default(''),
  }),
  z.object({ status: z.literal('rejected'), note: z.string().trim().min(3, 'Write a short reason. The company sees it.').max(1000) }),
]);
export type AdminDecision = z.infer<typeof adminDecision>;
