#!/usr/bin/env node
/**
 * Adds the day's company invites through the admin API, on the server itself.
 * Run by .github/workflows/send-invites.yml after invite-emails.mjs found the emails:
 *   node --env-file=.env send-invites.mjs ready.csv
 *
 * ready.csv: email,company,website. Before adding anything it skips companies that
 * already manage a listing on Accelfied and companies (by website) that were invited
 * before under another email. The API itself skips emails that were invited before or
 * that have an account. The invite worker on the server then sends the emails.
 *
 * Email budget: the mail plan allows a fixed number of emails a day (Brevo free: 300).
 * New invites are capped so that new invites + follow-ups due in the next 24 hours stay
 * within INVITE_DAILY_BUDGET (default 250, which leaves room for sign-in codes and other
 * site mail). INVITE_LIMIT caps new invites per run (default 100).
 * INVITE_FOLLOW_UPS=false sends the first email only.
 * INVITE_PREPARE_PROFILES=false sends plain invites. By default the server publishes a
 * profile and makes a password-less account for each company and the email carries a
 * set-password link (see src/modules/company-invites/invite-profile.ts).
 * The log prints hosts and counts only, never email addresses.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { hostOf, parseCsv } from './invite-emails.mjs';

const port = process.env.PORT || '4000';
const key = process.env.ADMIN_API_KEY;
if (!key) throw new Error('ADMIN_API_KEY is not set');
const api = process.env.INVITE_API_URL || `http://127.0.0.1:${port}/v1`;
const headers = { 'content-type': 'application/json', 'x-admin-key': key, 'x-admin-actor': 'daily-invites' };
const limit = positive(process.env.INVITE_LIMIT, 100);
const budget = positive(process.env.INVITE_DAILY_BUDGET, 250);
const followUps = process.env.INVITE_FOLLOW_UPS !== 'false';
const prepareProfiles = process.env.INVITE_PREPARE_PROFILES !== 'false';
const DAY = 24 * 60 * 60 * 1000;
/** For now only companies outside these cities are invited (kapil, 2026-11-21). */
const SKIP_CITIES = /\bjaipur\b/i;
/**
 * Companies that asked not to be contacted, as SHA-256 of the website host (the repo is public,
 * so names are not written here). Checked against both the website and the email domain.
 */
const DO_NOT_CONTACT = new Set(['94c183f15d02f9ddd1d9f937f343241b63a6b59f6cb3a03bb371a87b8221476f']);
const blocked = (host) => Boolean(host) && DO_NOT_CONTACT.has(createHash('sha256').update(host).digest('hex'));
const MAX_PAGES = 2000;
/** Same rule as the admin API (company-invite.routes.ts), so one bad address cannot fail the whole batch. */
const validEmail = z.string().trim().toLowerCase().email().max(200);

function positive(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

async function call(method, path, body) {
  const res = await fetch(`${api}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function* pages(path) {
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const data = await call('GET', `${path}${path.includes('?') ? '&' : '?'}page=${page}&limit=100`);
    const items = data.items ?? data.data ?? [];
    yield* items;
    if (items.length < 100) return;
  }
}

/** Websites of companies whose listing already has an owner. */
async function managedHosts() {
  const hosts = new Set();
  for (const status of ['published', 'pending']) {
    for await (const company of pages(`/admin/companies?status=${status}`)) {
      if (company.ownerId && company.website) hosts.add(hostOf(company.website));
    }
  }
  return hosts;
}

/** Websites invited before, and how many follow-ups the worker sends in the next 24 hours. */
async function inviteHistory(now) {
  const hosts = new Set();
  let dueSoon = 0;
  for await (const invite of pages('/admin/company-invites')) {
    if (invite.website) hosts.add(hostOf(invite.website));
    const next = invite.nextSendAt ? Date.parse(invite.nextSendAt) : NaN;
    if (['queued', 'sent'].includes(invite.status) && next <= now + DAY && invite.sendCount < invite.maxSends) dueSoon += 1;
  }
  return { hosts, dueSoon };
}

const [file] = process.argv.slice(2);
if (!file) throw new Error('Usage: send-invites.mjs <ready.csv>');
const rows = parseCsv(await readFile(file, 'utf8')).filter((row) => row.email && row.company);
const now = Date.now();
const [managed, history] = await Promise.all([managedHosts(), inviteHistory(now)]);

const picked = [];
const counts = { managed: 0, invitedBefore: 0, skippedCity: 0, doNotContact: 0, badEmail: 0 };
const seenHosts = new Set();
for (const row of rows) {
  const host = hostOf(row.website);
  const email = validEmail.safeParse(row.email);
  if (!email.success) { counts.badEmail += 1; console.log(`SKIP ${host} (invalid email)`); continue; }
  row.email = email.data;
  const mailHost = String(row.email).split('@')[1]?.trim().toLowerCase().replace(/^www\./, '') ?? '';
  if (blocked(host) || blocked(mailHost)) { counts.doNotContact += 1; console.log('SKIP (do not contact)'); continue; }
  if (SKIP_CITIES.test(row.city ?? '')) { counts.skippedCity += 1; console.log(`SKIP ${host} (city not targeted)`); continue; }
  if (host && managed.has(host)) { counts.managed += 1; console.log(`SKIP ${host} (already manages a listing)`); continue; }
  if (host && (history.hosts.has(host) || seenHosts.has(host))) { counts.invitedBefore += 1; console.log(`SKIP ${host} (invited before)`); continue; }
  if (host) seenHosts.add(host);
  picked.push({ email: row.email, companyName: row.company.slice(0, 120), website: row.website, city: (row.city ?? '').slice(0, 80) });
}

const room = Math.max(0, budget - history.dueSoon);
const allowed = Math.min(limit, room);
const batch = picked.slice(0, allowed);
console.log(`PREPARE_PROFILES ${prepareProfiles}`);
console.log(`READY ${rows.length} NEW ${picked.length} FOLLOW_UPS_NEXT_24H ${history.dueSoon} BUDGET ${budget} ALLOWED ${allowed}`);
if (picked.length > allowed) console.log(`HELD_BACK ${picked.length - allowed} (daily email budget or INVITE_LIMIT)`);

let created = 0;
const reasons = {};
const apiSkipped = new Set();
for (let i = 0; i < batch.length; i += 500) {
  const result = await call('POST', '/admin/company-invites', { invites: batch.slice(i, i + 500), followUps, prepareProfiles });
  created += result.created;
  for (const skip of result.skipped) {
    reasons[skip.reason] = (reasons[skip.reason] ?? 0) + 1;
    apiSkipped.add(skip.email);
  }
  if (result.emailOn === false) console.log('EMAIL_OFF invites are queued until SMTP is set on the server');
}
for (const row of batch) if (!apiSkipped.has(row.email.trim().toLowerCase())) console.log(`INVITED ${hostOf(row.website)}`);
console.log(`CREATED ${created} SKIPPED_BY_API ${JSON.stringify(reasons)} SKIPPED_MANAGED ${counts.managed} SKIPPED_INVITED_BEFORE ${counts.invitedBefore} SKIPPED_CITY ${counts.skippedCity} SKIPPED_DO_NOT_CONTACT ${counts.doNotContact} SKIPPED_BAD_EMAIL ${counts.badEmail}`);
