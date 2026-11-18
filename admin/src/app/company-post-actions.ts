'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { adminSend, ApiError } from '@/lib/api';
import { can, getAdmin } from '@/lib/auth';
import type { ActionState } from './actions';

const field = (form: FormData, key: string, max: number) => String(form.get(key) ?? '').trim().slice(0, max);

/** Approve (publish on the blog) or send back a company's paid blog post. */
export async function decideCompanyPost(_prev: ActionState, form: FormData): Promise<ActionState> {
  const admin = await getAdmin();
  if (!admin) redirect('/login');
  if (!can(admin, 'blog')) return { error: 'You do not have access to this section.' };
  const id = field(form, 'id', 24);
  const status = field(form, 'status', 20);
  if (!/^[a-f\d]{24}$/i.test(id) || (status !== 'published' && status !== 'rejected')) return { error: 'This action is not allowed.' };
  const body =
    status === 'published'
      ? { status, seoTitle: field(form, 'seoTitle', 70), seoDescription: field(form, 'seoDescription', 170) }
      : { status, note: field(form, 'note', 1000) };
  if (status === 'rejected' && !body.note) return { error: 'Write a short reason. The company sees it.' };
  try {
    await adminSend('PATCH', `/company-posts/${id}`, body, admin.email);
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) return { error: error.message };
    console.error('Company post decision failed', error);
    return { error: 'The server did not answer. Please try again.' };
  }
  refresh();
  return { done: Date.now() };
}
