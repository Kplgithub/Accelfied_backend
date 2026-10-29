import { z } from 'zod';
import { ACCOUNT_TYPES } from './user.model.js';

const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(200);
export const password = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(128, 'Use at most 128 characters')
  .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value), 'Use letters and at least one number');

export const registerBody = z.object({
  firstName: z.string().trim().min(1, 'Enter your first name').max(60),
  lastName: z.string().trim().min(1, 'Enter your last name').max(60),
  email,
  password,
  accountType: z.enum(ACCOUNT_TYPES),
  /** Honeypot. */
  companyFax: z.string().max(0).optional(),
});
export type RegisterBody = z.infer<typeof registerBody>;

export const loginBody = z.object({
  email,
  password: z.string().min(1, 'Enter your password').max(128),
  remember: z.boolean().default(false),
});
export type LoginBody = z.infer<typeof loginBody>;

export const forgotPasswordBody = z.object({ email });

export const resetPasswordBody = z.object({
  token: z.string().min(20).max(200),
  password,
});

export const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(128),
  password,
});

export const oauthStartQuery = z.object({
  redirectUri: z.string().url().max(300),
  accountType: z.enum(ACCOUNT_TYPES).default('client'),
  next: z.string().max(8000).default(''),
});

export const oauthFinishBody = z.object({
  code: z.string().min(1).max(2000),
  state: z.string().min(20).max(200),
});

export const updateProfileBody = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
});
