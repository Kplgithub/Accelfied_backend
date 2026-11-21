'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { adminSend, ApiError } from '@/lib/api';
import { can, getAdmin, type Admin } from '@/lib/auth';

export interface InviteState {
  error?: string;
  created?: number;
  skipped?: Array<{ line: number; email: string; reason: string }>;
  emailOn?: boolean;
  done?: number;
}

interface InviteRow {
  email: string;
  companyName: string;
  website: string;
}

/** Same cap as the API per request; bigger lists are sent in parts. */
const CHUNK = 500;
const MAX_ROWS = 5_000;
const MAX_BYTES = 900 * 1024;

const text = (form: FormData, key: string, max = 300) => String(form.get(key) ?? '').trim().slice(0, max);

async function withAdmin(work: (admin: Admin) => Promise<InviteState>): Promise<InviteState> {
  const admin = await getAdmin();
  if (!admin) redirect('/login');
  if (!can(admin, 'companies')) return { error: 'You do not have access to this section.' };
  try {
    const state = await work(admin);
    refresh();
    return { ...state, done: Date.now() };
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) {
      const issue = error.issues[0];
      return { error: issue ? `${issue.path ? `${issue.path}: ` : ''}${issue.message}` : error.message };
    }
    console.error('Company invite failed', error);
    return { error: 'The server did not answer. Please try again.' };
  }
}

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** `rows[i].line` is the row number the admin sees in their file. */
async function send(rows: Array<InviteRow & { line: number }>, followUps: boolean, admin: Admin, skipped: NonNullable<InviteState['skipped']> = []): Promise<InviteState> {
  let created = 0;
  let emailOn = true;
  for (let start = 0; start < rows.length; start += CHUNK) {
    const result = await adminSend<{ created: number; skipped: Array<{ line: number; email: string; reason: string }>; emailOn: boolean }>(
      'POST',
      '/company-invites',
      { invites: rows.slice(start, start + CHUNK).map((row) => ({ email: row.email, companyName: row.companyName, website: row.website })), followUps },
      admin.email,
    );
    created += result.created;
    emailOn = result.emailOn;
    skipped.push(...result.skipped.map((item) => ({ ...item, line: rows[start + item.line - 1]?.line ?? item.line })));
  }
  skipped.sort((a, b) => a.line - b.line);
  return { created, skipped, emailOn };
}

export async function inviteOne(_prev: InviteState, form: FormData): Promise<InviteState> {
  const row = {
    email: text(form, 'email', 200),
    companyName: text(form, 'companyName', 120),
    website: text(form, 'website', 300),
  };
  if (!row.email || !row.companyName) return { error: 'Enter the email and the company name.' };
  if (!EMAIL.test(row.email)) return { error: 'Enter a valid email address.' };
  return withAdmin((admin) => send([{ ...row, line: 1 }], form.get('followUps') === 'on', admin));
}

export async function inviteMany(_prev: InviteState, form: FormData): Promise<InviteState> {
  const file = form.get('file');
  let csv = String(form.get('csv') ?? '');
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_BYTES) return { error: 'The file is too big. Split it into files of up to 5,000 rows.' };
    csv = await file.text();
  }
  const parsed = parseInviteCsv(csv);
  if ('error' in parsed) return { error: parsed.error };
  if (parsed.rows.length > MAX_ROWS) return { error: `This list has ${parsed.rows.length} rows. Split it into files of up to ${MAX_ROWS}.` };
  // Rows that cannot be sent are reported next to the others instead of failing the whole file.
  const skipped: NonNullable<InviteState['skipped']> = [];
  const good: Array<InviteRow & { line: number }> = [];
  parsed.rows.forEach((row, index) => {
    const line = index + 1;
    if (!EMAIL.test(row.email)) skipped.push({ line, email: row.email || '(empty)', reason: 'Not a valid email address' });
    else if (row.companyName.length < 2) skipped.push({ line, email: row.email, reason: 'Company name is missing' });
    else good.push({ ...row, line });
  });
  if (good.length === 0) return { created: 0, skipped, done: Date.now() };
  return withAdmin((admin) => send(good, form.get('followUps') === 'on', admin, skipped));
}

export async function followUpInvite(_prev: InviteState, form: FormData): Promise<InviteState> {
  const id = text(form, 'id', 24);
  if (!/^[a-f\d]{24}$/i.test(id)) return { error: 'Unknown invite.' };
  const action = form.get('action') === 'stop' ? 'stop' : 'follow-up';
  return withAdmin(async (admin) => {
    await adminSend('POST', `/company-invites/${id}/${action}`, undefined, admin.email);
    return {};
  });
}

const HEADERS: Record<string, keyof InviteRow> = {
  email: 'email',
  'e-mail': 'email',
  'work email': 'email',
  company: 'companyName',
  'company name': 'companyName',
  companyname: 'companyName',
  website: 'website',
  url: 'website',
  site: 'website',
};
const DEFAULT_ORDER: Array<keyof InviteRow> = ['email', 'companyName', 'website'];

/** Reads a CSV with columns email, company, website (header row optional, any order when present; other columns such as name are ignored). */
function parseInviteCsv(input: string): { rows: InviteRow[] } | { error: string } {
  const lines = parseCsv(input.replace(/^﻿/, '')).filter((cells) => cells.some((cell) => cell.trim()));
  if (lines.length === 0) return { error: 'Choose a CSV file or paste the list first.' };
  const first = lines[0]!.map((cell) => cell.trim().toLowerCase());
  const hasHeader = first.some((cell) => HEADERS[cell]);
  const columns = hasHeader ? first.map((cell) => HEADERS[cell]) : DEFAULT_ORDER;
  if (hasHeader && (!columns.includes('email') || !columns.includes('companyName'))) {
    return { error: 'The header row needs at least "email" and "company" columns.' };
  }
  const rows = (hasHeader ? lines.slice(1) : lines).map((cells) => {
    const row: InviteRow = { email: '', companyName: '', website: '' };
    cells.forEach((cell, index) => {
      const key = columns[index];
      if (key) row[key] = cell.trim().slice(0, key === 'website' ? 300 : 200);
    });
    return row;
  });
  if (rows.length === 0) return { error: 'The file only has a header row.' };
  return { rows };
}

function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]!;
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',' || char === ';' || char === '\t') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export interface RepliesState {
  error?: string;
  connected?: boolean;
  domain?: string;
}

/** Turns on company replies: the API checks the domain's MX records and creates the Brevo webhook. The key is not saved. */
export async function connectReplies(_prev: RepliesState, form: FormData): Promise<RepliesState> {
  const domain = text(form, 'domain', 200) || 'reply.accelfied.com';
  const brevoApiKey = text(form, 'brevoApiKey', 300);
  if (!brevoApiKey) return { error: 'Paste a Brevo API key.' };
  const admin = await getAdmin();
  if (!admin) redirect('/login');
  if (!can(admin, 'companies')) return { error: 'You do not have access to this section.' };
  try {
    const result = await adminSend<{ connected: boolean; domain: string }>('POST', '/invite-replies/connect', { domain, brevoApiKey }, admin.email);
    refresh();
    return { connected: result.connected, domain: result.domain };
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) return { error: error.message };
    console.error('Connect replies failed', error);
    return { error: 'The server did not answer. Please try again.' };
  }
}
