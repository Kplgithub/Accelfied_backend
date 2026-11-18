'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { adminSend, ApiError } from '@/lib/api';
import { can, getAdmin } from '@/lib/auth';

export interface ImportLine {
  line: number;
  name: string;
  website: string;
  result: 'ready' | 'created' | 'duplicate' | 'invalid';
  message: string;
  slug: string;
  estimated: string[];
}

export interface ImportState {
  error?: string;
  mode?: 'preview' | 'import';
  id?: string;
  total?: number;
  created?: number;
  skipped?: number;
  lines?: ImportLine[];
  /** The checked file, so "Import" after "Check" does not need it chosen again. */
  text?: string;
}

/** Same cap as the API. */
const MAX_ROWS = 200;
const MAX_BYTES = 900 * 1024;

/** Reads the uploaded .json file, or the pasted text, into a list of companies. */
async function readCompanies(form: FormData): Promise<{ companies: unknown[]; text: string } | { error: string }> {
  const file = form.get('file');
  let text = String(form.get('text') ?? '').trim();
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_BYTES) return { error: 'The file is too big. Split it into files of up to 200 companies.' };
    text = (await file.text()).trim();
  }
  if (!text) return { error: 'Choose a .json file or paste the list first.' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: 'This is not valid JSON. Use the import file exactly as it was given to you.' };
  }
  const companies = Array.isArray(data) ? data : (data as { companies?: unknown })?.companies;
  if (!Array.isArray(companies) || companies.length === 0) return { error: 'No companies found. The file should hold a "companies" list.' };
  if (companies.length > MAX_ROWS) return { error: `This file has ${companies.length} companies. Split it into files of up to ${MAX_ROWS}.` };
  return { companies, text };
}

export async function runImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const admin = await getAdmin();
  if (!admin) redirect('/login');
  if (!can(admin, 'companies')) return { error: 'You do not have access to this section.' };

  const read = await readCompanies(form);
  if ('error' in read) return { error: read.error };
  const mode = form.get('mode') === 'import' ? 'import' : 'preview';
  const publish = form.get('publish') === 'on';

  try {
    const summary =
      mode === 'import'
        ? await adminSend<Omit<ImportState, 'mode'>>('POST', '/company-imports', { companies: read.companies, publish }, admin.email)
        : await adminSend<Omit<ImportState, 'mode'>>('POST', '/company-imports/preview', { companies: read.companies, publish }, admin.email);
    if (mode === 'import') refresh();
    return { ...summary, mode, text: mode === 'preview' ? read.text : undefined };
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) {
      const issue = error.issues[0];
      return { error: issue ? `${issue.path ? `${issue.path}: ` : ''}${issue.message}` : error.message };
    }
    console.error('Company import failed', error);
    return { error: 'The server did not answer. Please try again.' };
  }
}
