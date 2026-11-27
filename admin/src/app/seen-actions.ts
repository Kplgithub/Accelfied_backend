'use server';

import { refresh } from 'next/cache';
import { adminSend } from '@/lib/api';
import { can, getAdmin } from '@/lib/auth';

/**
 * Notes that the signed-in admin has opened the Client briefs page, so its sidebar badge
 * clears until a new brief comes in. Briefs keep their own status (New, Replied, Closed).
 */
export async function markLeadsSeen(): Promise<void> {
  const admin = await getAdmin();
  if (!admin || !can(admin, 'leads')) return;
  try {
    await adminSend('PUT', '/seen/leads', undefined, admin.email);
  } catch (error) {
    // Only the badge depends on this; the page itself still works.
    console.error('Could not mark client briefs as seen', error);
    return;
  }
  refresh();
}
