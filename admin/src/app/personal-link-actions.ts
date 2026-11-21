'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { adminSend, ApiError } from '@/lib/api';
import { can, getAdmin } from '@/lib/auth';
import { WEBSITE_URL } from '@/lib/format';

export interface PersonalLinkState {
  error?: string;
  /** The new link, ready to copy. */
  url?: string;
  companyName?: string;
  done?: number;
}

const text = (form: FormData, key: string, max: number) => String(form.get(key) ?? '').trim().slice(0, max);

async function withAdmin(work: (actor: string) => Promise<PersonalLinkState>): Promise<PersonalLinkState> {
  const admin = await getAdmin();
  if (!admin) redirect('/login');
  if (!can(admin, 'companies')) return { error: 'You do not have access to this section.' };
  try {
    const state = await work(admin.email);
    refresh();
    return { ...state, done: Date.now() };
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) {
      const issue = error.issues[0];
      return { error: issue ? `${issue.path ? `${issue.path}: ` : ''}${issue.message}` : error.message };
    }
    console.error('Personal link failed', error);
    return { error: 'The server did not answer. Please try again.' };
  }
}

export async function createPersonalLink(_prev: PersonalLinkState, form: FormData): Promise<PersonalLinkState> {
  const companyName = text(form, 'companyName', 120);
  const note = text(form, 'note', 200);
  if (companyName.length < 2) return { error: 'Enter the company name.' };
  return withAdmin(async (actor) => {
    const link = await adminSend<{ ref: string; companyName: string }>('POST', '/personal-links', { companyName, note }, actor);
    return { url: personalLinkUrl(link.ref), companyName: link.companyName };
  });
}

export async function deletePersonalLink(_prev: PersonalLinkState, form: FormData): Promise<PersonalLinkState> {
  const id = text(form, 'id', 24);
  if (!/^[a-f\d]{24}$/i.test(id)) return { error: 'Unknown link.' };
  return withAdmin(async (actor) => {
    await adminSend('DELETE', `/personal-links/${id}`, undefined, actor);
    return {};
  });
}

function personalLinkUrl(ref: string): string {
  return `${WEBSITE_URL}/join?ref=${encodeURIComponent(ref)}`;
}
