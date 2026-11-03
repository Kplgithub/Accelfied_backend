'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { refresh } from 'next/cache';
import { accountRequest, adminPatch, ApiError } from '@/lib/api';
import { ADMIN_COOKIE, getAdmin, isAdminEmail } from '@/lib/auth';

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
  if (!isAdminEmail(email)) return denied;
  try {
    const clientIp = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim();
    const session = await accountRequest<{ token: string; expiresAt: string }>('/auth/login', {
      method: 'POST',
      body: { email, password, remember: false },
      clientIp,
    });
    (await cookies()).set(ADMIN_COOKIE, session.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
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

/** Which statuses each queue accepts, mirrored from the API. */
const DECISIONS = {
  companies: ['published', 'rejected', 'suspended'],
  reviews: ['published', 'rejected'],
  claims: ['approved', 'rejected'],
  verifications: ['approved', 'rejected'],
} as const;

type Queue = keyof typeof DECISIONS;

export async function decide(_prev: ActionState, form: FormData): Promise<ActionState> {
  if (!(await getAdmin())) redirect('/login');
  const queue = field(form, 'queue') as Queue;
  const id = field(form, 'id');
  const status = field(form, 'status');
  const note = field(form, 'note').slice(0, 1000);
  const allowed: readonly string[] = DECISIONS[queue] ?? [];
  if (!allowed.includes(status) || !/^[a-f\d]{24}$/i.test(id)) return { error: 'This action is not allowed.' };
  if (status === 'rejected' && queue !== 'companies' && queue !== 'reviews' && !note) return { error: 'Write a short reason. The company sees it.' };
  try {
    const body: Record<string, unknown> = { status };
    if (queue !== 'companies' && note) body.note = note;
    await adminPatch(`/${queue}/${id}`, body);
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) return { error: error.message };
    console.error('Admin decision failed', error);
    return { error: 'The server did not answer. Please try again.' };
  }
  refresh();
  return { done: Date.now() };
}
