import { LeadModel } from '../leads/lead.model.js';
import { AdminSeenModel, type SeenSection } from './admin-seen.model.js';

/** Sidebar counts for one admin: items still waiting that arrived after they last opened the page. */
export async function unseenCounts(email: string): Promise<Record<SeenSection, number>> {
  const seen = await AdminSeenModel.findOne({ email: email.toLowerCase(), section: 'leads' }, { seenAt: 1 }).lean<{ seenAt: Date } | null>();
  // Uses the { status, createdAt } index on leads.
  const leads = await LeadModel.countDocuments({ status: 'new', ...(seen ? { createdAt: { $gt: seen.seenAt } } : {}) });
  return { leads };
}

/** Records that this admin has just opened the page. */
export async function markSeen(email: string, section: SeenSection, at = new Date()): Promise<void> {
  await AdminSeenModel.updateOne({ email: email.toLowerCase(), section }, { $set: { seenAt: at } }, { upsert: true });
}
