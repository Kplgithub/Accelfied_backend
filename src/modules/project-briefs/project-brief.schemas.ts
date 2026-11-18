import { z } from 'zod';
import { PROJECT_BUDGETS, TEAM_SIZES, TIMELINES } from '../shared/constants.js';
import { LOCATION_PREFERENCES } from './project-brief.model.js';

export const MAX_SEND = 5;

const website = z
  .string()
  .trim()
  .max(300)
  .transform((value) => (value && !/^https?:\/\//i.test(value) ? `https://${value}` : value))
  .refine((value) => {
    if (!value) return true;
    try {
      return Boolean(new URL(value).hostname.includes('.'));
    } catch {
      return false;
    }
  }, 'Enter a valid website address');

const lines = (max: number, length: number) => z.array(z.string().trim().min(2).max(length)).max(max);

/** Answers from the step-by-step questions. The brief text is written from these on the server. */
export const createBriefBody = z
  .object({
    serviceSlug: z.string().trim().min(1).max(100),
    goal: z.string().trim().min(20, 'Tell us a little more, at least 20 characters').max(3000),
    locationPreference: z.enum(LOCATION_PREFERENCES).default('any'),
    countries: z.array(z.string().trim().length(2).toUpperCase()).max(10).default([]),
    nearCity: z.string().trim().max(80).default(''),
    website: website.default(''),
    companyName: z.string().trim().max(120).default(''),
    about: z.string().trim().max(1500).default(''),
    employees: z.enum([...TEAM_SIZES, '']).default(''),
    budget: z.enum(PROJECT_BUDGETS),
    timeline: z.enum(TIMELINES),
  })
  .refine((body) => body.locationPreference !== 'countries' || body.countries.length > 0, {
    message: 'Pick at least one country',
    path: ['countries'],
  });
export type CreateBriefBody = z.infer<typeof createBriefBody>;

/** The review screen: every section of the brief can be edited before sending. */
export const updateBriefBody = z.object({
  companyName: z.string().trim().max(120),
  introduction: z.string().trim().min(20).max(3000),
  objectives: lines(10, 300),
  deliverables: lines(15, 300),
  questions: lines(10, 300),
  additionalRequirements: z.string().trim().max(2000),
  budget: z.enum(PROJECT_BUDGETS),
  timeline: z.enum(TIMELINES),
});
export type UpdateBriefBody = z.infer<typeof updateBriefBody>;

export const sendBriefBody = z.object({
  /** Leave empty to send to the best matches. */
  companySlugs: z.array(z.string().trim().min(1).max(120)).max(MAX_SEND).default([]),
  contactName: z.string().trim().min(2).max(120),
  contactPhone: z.string().trim().max(30).default(''),
});
export type SendBriefBody = z.infer<typeof sendBriefBody>;

export const briefIdParam = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id') });
