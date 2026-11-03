import { z } from 'zod';
import { PROJECT_BUDGETS, TIMELINES } from '../shared/constants.js';

export const createLeadBody = z.object({
  companySlug: z.string().max(100).optional(),
  serviceSlug: z.string().max(100),
  budget: z.enum(PROJECT_BUDGETS),
  timeline: z.enum(TIMELINES),
  description: z.string().trim().min(30).max(5000),
  preferredLocation: z.string().trim().max(120).default(''),
  contact: z.object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(200),
    phone: z.string().trim().max(30).default(''),
    companyName: z.string().trim().max(120).default(''),
  }),
  /** Honeypot. */
  companyFax: z.string().max(0).optional(),
});
export type CreateLeadBody = z.infer<typeof createLeadBody>;
