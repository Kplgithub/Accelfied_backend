'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { adminSend, ApiError } from '@/lib/api';
import { can, getAdmin } from '@/lib/auth';
import type { ActionState } from './actions';

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const LOGO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function errorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status < 500) {
    const issue = error.issues[0];
    return issue ? `${issue.path ? `${issue.path}: ` : ''}${issue.message}` : error.message;
  }
  console.error('Home page settings change failed', error);
  return 'The server did not answer. Please try again.';
}

async function settingsAdmin() {
  const admin = await getAdmin();
  if (!admin) redirect('/login');
  return can(admin, 'settings') ? admin : null;
}

/** Saves both home page sections. The editor sends its whole state as JSON in `payload`. */
export async function saveHomeShowcase(_prev: ActionState, form: FormData): Promise<ActionState> {
  const admin = await settingsAdmin();
  if (!admin) return { error: 'You do not have access to this section.' };
  let body: unknown;
  try {
    body = JSON.parse(String(form.get('payload') ?? ''));
  } catch {
    return { error: 'Something went wrong reading the form. Reload the page and try again.' };
  }
  try {
    await adminSend('PUT', '/home-showcase', body, admin.email);
  } catch (error) {
    return { error: errorMessage(error) };
  }
  refresh();
  return { done: Date.now() };
}

/** Uploads one client logo and returns its address for the editor to add to the list. */
export async function uploadClientLogo(form: FormData): Promise<{ url?: string; error?: string }> {
  const admin = await settingsAdmin();
  if (!admin) return { error: 'You do not have access to this section.' };
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose a logo file.' };
  if (!LOGO_TYPES.has(file.type)) return { error: 'Use a PNG, JPG or WebP logo.' };
  if (file.size > MAX_LOGO_BYTES) return { error: 'Use a logo under 2 MB.' };
  try {
    const base64 = Buffer.from(await file.arrayBuffer()).toString('base64');
    return await adminSend<{ url: string }>('POST', '/home-showcase/logos', { contentType: file.type, base64 }, admin.email);
  } catch (error) {
    return { error: errorMessage(error) };
  }
}
