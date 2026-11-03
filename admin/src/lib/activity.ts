import type { AuditEntry } from './types';

const SUBJECTS: Record<string, string> = {
  companies: 'a listing',
  reviews: 'a review',
  'review-reports': 'a review report',
  claims: 'an ownership claim',
  verifications: 'a Verified check',
  leads: 'a client brief',
  users: 'an account',
  team: 'a team member',
  blog: 'a blog post',
  categories: 'a service',
  featured: 'the featured companies',
  settings: 'the site settings',
};

const STATUS_WORDS: Record<string, string> = {
  published: 'Published',
  rejected: 'Rejected',
  suspended: 'Suspended',
  approved: 'Approved',
  upheld: 'Upheld',
  dismissed: 'Dismissed',
  active: 'Activated',
  disabled: 'Disabled',
  contacted: 'Marked as contacted',
  closed: 'Closed',
  spam: 'Marked as spam',
};

/** "PATCH /v1/admin/reviews/:id {status: published}" → "Published a review". */
export function describe(entry: AuditEntry): string {
  const section = entry.route.replace(/^\/v1\/admin\//, '').split('/')[0] ?? '';
  const subject = SUBJECTS[section] ?? section.replace(/-/g, ' ');
  const detail = entry.detail ?? {};
  const status = typeof detail.status === 'string' ? detail.status : '';
  if (section === 'blog' && entry.method !== 'DELETE') {
    const title = typeof detail.title === 'string' ? ` "${detail.title}"` : '';
    return `${entry.method === 'POST' ? 'Wrote' : status === 'published' ? 'Saved and published' : 'Saved'} the blog post${title}`;
  }
  if (entry.method === 'DELETE') return `Removed ${subject}`;
  if (entry.method === 'POST') return `Added ${subject}`;
  if (entry.method === 'PUT') return `Updated ${subject}`;
  if (status && STATUS_WORDS[status]) return `${STATUS_WORDS[status]} ${subject}`;
  return `Changed ${subject}`;
}

/** Where the record lives in the panel, when it has a page. */
export function targetHref(entry: AuditEntry): string | null {
  const section = entry.route.replace(/^\/v1\/admin\//, '').split('/')[0];
  if (!entry.targetId) return null;
  if (section === 'companies') return `/directory/${entry.targetId}`;
  if (section === 'users') return `/users/${entry.targetId}`;
  if (section === 'blog') return `/blog/${entry.targetId}`;
  return null;
}
