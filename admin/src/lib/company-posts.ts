/** A blog post a company wrote and paid for. Mirrors AdminCompanyPostDto in the API. */
export interface AdminCompanyPost {
  id: string;
  title: string;
  excerpt: string;
  body: string;
  coverUrl: string;
  tags: string[];
  status: 'draft' | 'pending' | 'published' | 'rejected';
  paid: boolean;
  paidAt: string | null;
  submittedAt: string | null;
  liveBy: string | null;
  decidedAt: string | null;
  decidedBy: string;
  reviewNote: string;
  blogSlug: string | null;
  words: number;
  createdAt: string;
  updatedAt: string;
  company: { slug: string; name: string; logoUrl: string; verified: boolean } | null;
  payment: { orderId: string; paymentId: string; amount: number; currency: string } | null;
}

export const POST_STATUS_LABEL: Record<AdminCompanyPost['status'], string> = {
  draft: 'Not paid',
  pending: 'Waiting',
  published: 'Live',
  rejected: 'Sent back',
};

/** "Due in 5 h" or "2 h late", against the 72-hour promise. */
export function dueLabel(liveBy: string | null, now = Date.now()): { text: string; late: boolean } | null {
  if (!liveBy) return null;
  const hours = Math.round((new Date(liveBy).getTime() - now) / 3600_000);
  if (hours < 0) return { text: `${-hours} h late`, late: true };
  return { text: hours === 0 ? 'Due within the hour' : `Due in ${hours} h`, late: false };
}
