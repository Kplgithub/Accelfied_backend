import { z } from 'zod';

export const createClaimBody = z.object({
  workEmail: z.string().trim().toLowerCase().email('Enter a valid email address').max(200),
  jobTitle: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(30).default(''),
  message: z.string().trim().max(1000).default(''),
  confirm: z.literal(true, { error: 'Please confirm you are authorised to manage this company' }),
});
export type CreateClaimBody = z.infer<typeof createClaimBody>;
