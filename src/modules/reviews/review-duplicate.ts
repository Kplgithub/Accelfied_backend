import type { Types } from 'mongoose';
import { ReviewModel } from './review.model.js';

const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);

/**
 * One key per real mailbox, so alias tricks do not count as a new person:
 * Gmail ignores dots and "+tag", and googlemail.com is the same inbox as gmail.com.
 * Other providers only lose the "+tag" part.
 */
export function emailIdentityKey(email: string): string {
  const [rawLocal = '', rawDomain = ''] = email.trim().toLowerCase().split('@');
  const domain = rawDomain === 'googlemail.com' ? 'gmail.com' : rawDomain;
  let local = rawLocal.split('+')[0] ?? '';
  if (GMAIL_DOMAINS.has(rawDomain)) local = local.replaceAll('.', '');
  return `${local}@${domain}`;
}

/**
 * True when this person already has a pending or published review for the company,
 * either from the same account or from another address of the same mailbox.
 * Rejected reviews do not count, so a rejected reviewer may try again.
 */
export async function hasActiveReview(companyId: Types.ObjectId, userId: string, email: string): Promise<boolean> {
  const key = emailIdentityKey(email);
  const rows = await ReviewModel.find(
    { companyId, status: { $in: ['pending', 'published'] } },
    { authorUserId: 1, 'reviewer.email': 1 },
  ).lean<Array<{ authorUserId?: Types.ObjectId | null; reviewer: { email: string } }>>();
  return rows.some((row) => row.authorUserId?.toString() === userId || emailIdentityKey(row.reviewer.email) === key);
}
