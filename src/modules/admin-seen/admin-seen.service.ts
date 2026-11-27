import { countNewLeadGroups } from '../lead-groups/lead-groups.service.js';
import { AdminSeenModel, type SeenSection } from './admin-seen.model.js';

/**
 * Client brief counts for one admin, each brief counted once however many companies it went to.
 * `leads`: new briefs that came in since the admin last opened the page (the sidebar badge).
 * `leadsTotal`: every brief still marked New (the Overview tile).
 */
export async function unseenCounts(email: string): Promise<{ leads: number; leadsTotal: number }> {
  const seen = await AdminSeenModel.findOne({ email: email.toLowerCase(), section: 'leads' }, { seenAt: 1 }).lean<{ seenAt: Date } | null>();
  const [leadsTotal, leads] = await Promise.all([countNewLeadGroups(), seen ? countNewLeadGroups(seen.seenAt) : null]);
  return { leads: leads ?? leadsTotal, leadsTotal };
}

/** Records that this admin has just opened the page. */
export async function markSeen(email: string, section: SeenSection, at = new Date()): Promise<void> {
  await AdminSeenModel.updateOne({ email: email.toLowerCase(), section }, { $set: { seenAt: at } }, { upsert: true });
}
