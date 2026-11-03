'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { refresh } from 'next/cache';
import { accountRequest, adminSend, ApiError } from '@/lib/api';
import { accessFor, ADMIN_COOKIE, can, getAdmin } from '@/lib/auth';
import type { Permission } from '@/lib/permissions';

export interface ActionState {
  error?: string;
  /** Typed email, kept after a failed login. */
  email?: string;
  done?: number;
}

const field = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

export async function login(_prev: ActionState, form: FormData): Promise<ActionState> {
  const email = field(form, 'email').toLowerCase();
  const password = String(form.get('password') ?? '');
  if (!email || !password) return { error: 'Enter your email and password.', email };
  // Same answer for unknown emails and non-admins, so the panel does not reveal who is an admin.
  const denied = { error: 'This email and password do not open the admin panel.', email };
  try {
    if (!(await accessFor(email))) return denied;
    const clientIp = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim();
    const session = await accountRequest<{ token: string; expiresAt: string }>('/auth/login', {
      method: 'POST',
      body: { email, password, remember: false },
      clientIp,
    });
    (await cookies()).set(ADMIN_COOKIE, session.token, {
      httpOnly: true,
      // COOKIE_SECURE=false lets the panel sign in over plain http (e.g. http://IP:port) until a domain with https is set up.
      secure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/',
      expires: new Date(session.expiresAt),
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 429) return { error: 'Too many attempts. Please wait 15 minutes and try again.', email };
    if (error instanceof ApiError && error.status < 500) return denied;
    console.error('Admin login failed', error);
    return { error: 'The server did not answer. Please try again in a moment.', email };
  }
  redirect('/');
}

export async function logout(): Promise<void> {
  const store = await cookies();
  const token = store.get(ADMIN_COOKIE)?.value;
  if (token) await accountRequest('/auth/logout', { method: 'POST', token }).catch(() => undefined);
  store.delete(ADMIN_COOKIE);
  redirect('/login');
}

/** Which statuses each queue accepts (mirrored from the API) and who may decide. */
const DECISIONS = {
  companies: { statuses: ['published', 'rejected', 'suspended'], permission: 'listings', note: false },
  reviews: { statuses: ['published', 'rejected'], permission: 'reviews', note: true },
  claims: { statuses: ['approved', 'rejected'], permission: 'claims', note: true },
  verifications: { statuses: ['approved', 'rejected'], permission: 'verifications', note: true },
  'review-reports': { statuses: ['upheld', 'dismissed'], permission: 'reviews', note: true },
  users: { statuses: ['active', 'suspended'], permission: 'users', note: false },
} as const satisfies Record<string, { statuses: readonly string[]; permission: Permission; note: boolean }>;

type Queue = keyof typeof DECISIONS;

export async function decide(_prev: ActionState, form: FormData): Promise<ActionState> {
  const admin = await getAdmin();
  if (!admin) redirect('/login');
  const queue = field(form, 'queue') as Queue;
  const id = field(form, 'id');
  const status = field(form, 'status');
  const note = field(form, 'note').slice(0, 1000);
  const rule = DECISIONS[queue];
  if (!rule || !(rule.statuses as readonly string[]).includes(status) || !/^[a-f\d]{24}$/i.test(id)) return { error: 'This action is not allowed.' };
  if (!can(admin, rule.permission)) return { error: 'You do not have access to this section.' };
  if (status === 'rejected' && (queue === 'claims' || queue === 'verifications') && !note) return { error: 'Write a short reason. The company sees it.' };
  try {
    const body: Record<string, unknown> = { status };
    if (rule.note && note) body.note = note;
    await adminSend('PATCH', `/${queue}/${id}`, body, admin.email);
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) return { error: error.message };
    console.error('Admin decision failed', error);
    return { error: 'The server did not answer. Please try again.' };
  }
  refresh();
  return { done: Date.now() };
}
