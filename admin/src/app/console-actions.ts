'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { adminSend, ApiError } from '@/lib/api';
import { can, getAdmin, type Admin } from '@/lib/auth';
import { ALL_PERMISSIONS, ROLES, type Permission } from '@/lib/permissions';
import type { ActionState } from './actions';

const text = (form: FormData, key: string, max = 500) => String(form.get(key) ?? '').trim().slice(0, max);
const flag = (form: FormData, key: string) => form.get(key) === 'on' || form.get(key) === 'true';
const OBJECT_ID = /^[a-f\d]{24}$/i;

/** Runs one change for an admin who has `permission`, and turns API errors into a message for the form. */
async function run(permission: Permission, work: (admin: Admin) => Promise<void>): Promise<ActionState> {
  const admin = await getAdmin();
  if (!admin) redirect('/login');
  if (!can(admin, permission)) return { error: 'You do not have access to this section.' };
  try {
    await work(admin);
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) {
      const issue = error.issues[0];
      return { error: issue ? `${issue.path ? `${issue.path}: ` : ''}${issue.message}` : error.message };
    }
    console.error('Admin change failed', error);
    return { error: 'The server did not answer. Please try again.' };
  }
  refresh();
  return { done: Date.now() };
}

// ---- Team ----

function memberFields(form: FormData) {
  const role = text(form, 'role', 20);
  const permissions = form.getAll('permissions').map(String).filter((key): key is Permission => (ALL_PERMISSIONS as string[]).includes(key));
  return { name: text(form, 'name', 120), role: role in ROLES ? role : 'custom', permissions };
}

export async function addMember(_prev: ActionState, form: FormData): Promise<ActionState> {
  const email = text(form, 'email', 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Enter a valid email.' };
  const fields = memberFields(form);
  if (fields.name.length < 2) return { error: 'Enter their name.' };
  if (!fields.permissions.length) return { error: 'Pick at least one section.' };
  return run('team', (admin) => adminSend('POST', '/team', { email, ...fields }, admin.email));
}

export async function updateMember(_prev: ActionState, form: FormData): Promise<ActionState> {
  const id = text(form, 'id', 24);
  if (!OBJECT_ID.test(id)) return { error: 'This action is not allowed.' };
  const fields = memberFields(form);
  if (!fields.permissions.length) return { error: 'Pick at least one section.' };
  return run('team', (admin) => adminSend('PATCH', `/team/${id}`, fields, admin.email));
}

export async function setMemberStatus(_prev: ActionState, form: FormData): Promise<ActionState> {
  const id = text(form, 'id', 24);
  const status = text(form, 'status', 10);
  if (!OBJECT_ID.test(id)) return { error: 'This action is not allowed.' };
  if (status === 'remove') return run('team', (admin) => adminSend('DELETE', `/team/${id}`, undefined, admin.email));
  if (status !== 'active' && status !== 'disabled') return { error: 'This action is not allowed.' };
  return run('team', (admin) => adminSend('PATCH', `/team/${id}`, { status }, admin.email));
}

// ---- Blog ----

export async function savePost(_prev: ActionState, form: FormData): Promise<ActionState> {
  const id = text(form, 'id', 24);
  const status = text(form, 'intent', 20) === 'publish' ? 'published' : text(form, 'intent', 20) === 'unpublish' ? 'draft' : text(form, 'status', 20) || 'draft';
  const body = {
    title: text(form, 'title', 160),
    slug: text(form, 'slug', 120).toLowerCase(),
    excerpt: text(form, 'excerpt', 300),
    body: String(form.get('body') ?? '').slice(0, 60_000),
    coverUrl: text(form, 'coverUrl', 500),
    kind: text(form, 'kind', 20),
    companySlug: text(form, 'companySlug', 120),
    interviewee: { name: text(form, 'intervieweeName', 120), role: text(form, 'intervieweeRole', 160) },
    tags: text(form, 'tags', 500)
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean)
      .slice(0, 10),
    authorName: text(form, 'authorName', 120) || 'Accelfied team',
    seoTitle: text(form, 'seoTitle', 70),
    seoDescription: text(form, 'seoDescription', 170),
    status,
  };
  if (body.title.length < 5) return { error: 'Write a title of at least 5 characters.' };
  let saved: { id: string } | undefined;
  const result = await run('blog', async (admin) => {
    saved = id ? await adminSend<{ id: string }>('PATCH', `/blog/${id}`, body, admin.email) : await adminSend<{ id: string }>('POST', '/blog', body, admin.email);
  });
  if (result.error) return result;
  if (!id && saved) redirect(`/blog/${saved.id}?saved=1`);
  return result;
}

export async function deletePost(_prev: ActionState, form: FormData): Promise<ActionState> {
  const id = text(form, 'id', 24);
  if (!OBJECT_ID.test(id)) return { error: 'This action is not allowed.' };
  const result = await run('blog', (admin) => adminSend('DELETE', `/blog/${id}`, undefined, admin.email));
  if (result.error) return result;
  redirect('/blog?deleted=1');
}

// ---- Services, featured companies and site settings ----

export async function saveCategory(_prev: ActionState, form: FormData): Promise<ActionState> {
  const existing = text(form, 'existing', 80);
  const group = text(form, 'group', 60);
  const body = {
    name: text(form, 'name', 80),
    group,
    groupSlug: text(form, 'groupSlug', 80) || slugify(group),
    description: text(form, 'description', 300),
    popular: flag(form, 'popular'),
    order: Math.max(0, Math.min(999, Number.parseInt(text(form, 'order', 4), 10) || 0)),
    active: flag(form, 'active'),
  };
  if (existing) return run('settings', (admin) => adminSend('PATCH', `/categories/${encodeURIComponent(existing)}`, body, admin.email));
  const slug = text(form, 'slug', 80) || slugify(body.name);
  return run('settings', (admin) => adminSend('POST', '/categories', { ...body, slug }, admin.email));
}

export async function saveFeatured(_prev: ActionState, form: FormData): Promise<ActionState> {
  const slugs = form
    .getAll('slugs')
    .map((value) => String(value).trim())
    .filter(Boolean)
    .slice(0, 12);
  return run('settings', (admin) => adminSend('PUT', '/featured', { slugs }, admin.email));
}

const SEO_PAGES = ['home', 'services', 'agencies', 'blog', 'getVerified'] as const;

export async function saveSiteSettings(_prev: ActionState, form: FormData): Promise<ActionState> {
  const body = {
    announcement: { active: flag(form, 'announcementActive'), text: text(form, 'announcementText', 160), linkLabel: text(form, 'announcementLabel', 40), href: text(form, 'announcementHref', 300) },
    contact: { email: text(form, 'contactEmail', 200), phone: text(form, 'contactPhone', 40), address: text(form, 'contactAddress', 300) },
    legal: {
      companyName: text(form, 'legalCompanyName', 160),
      grievanceOfficer: text(form, 'legalOfficer', 120),
      grievanceEmail: text(form, 'legalOfficerEmail', 200),
      jurisdictionCity: text(form, 'legalCity', 80),
      updatedOn: text(form, 'legalUpdatedOn', 10),
    },
    seo: Object.fromEntries(SEO_PAGES.map((page) => [page, { title: text(form, `seo.${page}.title`, 70), description: text(form, `seo.${page}.description`, 170) }])),
  };
  if (body.announcement.active && !body.announcement.text) return { error: 'Write the announcement text, or turn the bar off.' };
  return run('settings', (admin) => adminSend('PUT', '/settings/site', body, admin.email));
}

const PRICE_ITEMS = ['verified-monthly', 'verified-yearly', 'sponsor-monthly', 'company-post'] as const;

/** "4,999" or "5.50" → 499900 or 550. Whole rupees or dollars and cents, 1 to 1,00,00,000. */
function minorOf(form: FormData, key: string): number | null {
  const num = Number(text(form, key, 20).replace(/[,\s₹$]/g, ''));
  if (!Number.isFinite(num) || num < 1 || num > 10_000_000) return null;
  return Math.round(num * 100);
}

/** Every price in rupees and dollars. Running autopay plans keep their price; new checkouts use these. */
export async function savePlanPrices(_prev: ActionState, form: FormData): Promise<ActionState> {
  const prices: Record<string, { USD: number; INR: number }> = {};
  for (const item of PRICE_ITEMS) {
    const usd = minorOf(form, `${item}.USD`);
    const inr = minorOf(form, `${item}.INR`);
    if (usd === null || inr === null) return { error: 'Enter every price: at least ₹1 and $1, numbers only.' };
    if (usd > 10_000_000) return { error: 'A dollar price can be at most $100,000.' };
    prices[item] = { USD: usd, INR: inr };
  }
  return run('payments', (admin) => adminSend('PUT', '/settings/billing', { prices }, admin.email));
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

// ---- Contact messages ----

export async function setContactStatus(_prev: ActionState, form: FormData): Promise<ActionState> {
  const id = text(form, 'id', 24);
  const status = text(form, 'status', 10);
  if (!OBJECT_ID.test(id) || (status !== 'new' && status !== 'done')) return { error: 'This action is not allowed.' };
  return run('leads', (admin) => adminSend('PATCH', `/contact-messages/${id}`, { status }, admin.email));
}
