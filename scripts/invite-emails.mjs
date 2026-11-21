#!/usr/bin/env node
/**
 * Finds a public contact email for each company in a daily invite list.
 * Run by .github/workflows/send-invites.yml on the GitHub runner (cloud sessions cannot
 * reach company websites):
 *   node scripts/invite-emails.mjs content/invites/2026-11-21.csv /tmp/ready.csv
 *
 * Input CSV: company,website[,city,service] (an optional email column is used as is).
 * Output CSV: email,company,website,city, one row per company where an email was found on the
 * company's own site (home page, then its contact/about pages) and the email's domain has a
 * mail server. The repository is public, so the log prints hosts and counts, never emails.
 */
import { promises as dns } from 'node:dns';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/gi;
const FREE_MAIL = new Set(['gmail.com', 'yahoo.com', 'yahoo.in', 'yahoo.co.in', 'outlook.com', 'hotmail.com', 'rediffmail.com', 'live.com', 'icloud.com', 'zoho.com', 'zohomail.in', 'protonmail.com', 'proton.me']);
/** Never write to these. */
const BLOCKED_LOCAL = /^(no-?reply|do-?not-?reply|example|test|user|username|name|email|your-?email|abuse|postmaster|webmaster|privacy|legal|dpo|grievance|unsubscribe|bounce|mailer-daemon)$/;
const BLOCKED_DOMAIN = /(^|\.)(example\.(com|org)|domain\.com|email\.com|sentry\.io|sentry-next\.wixpress\.com|wixpress\.com|wix\.com|godaddy\.com|yoursite\.com|yourdomain\.com|company\.com|mysite\.com|sentry\.wixpress\.com|w3\.org|schema\.org)$/;
/** Inboxes that read a listing invite, best first. Job and support inboxes are a last resort. */
const PREFERRED = ['info', 'contact', 'sales', 'hello', 'business', 'enquiry', 'enquiries', 'inquiry', 'bd', 'bizdev', 'marketing', 'connect', 'partners', 'partnership', 'mail', 'office', 'admin'];
const LAST_RESORT = /^(hr|careers?|jobs?|recruit(ment|ing)?|hiring|resume|cv|support|help(desk)?|billing|accounts?)$/;
const ASSET = /\.(png|jpe?g|gif|svg|webp|avif|ico|css|js|woff2?)$/i;
const CONTACT_LINK = /contact|about|reach|get-in-touch|enquir|inquir|connect/i;

export function hostOf(website) {
  try {
    const url = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`);
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Emails behind Cloudflare's email protection are hex encoded in data-cfemail or /cdn-cgi/l/email-protection#... */
export function decodeCfEmail(hex) {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length < 4 || hex.length % 2) return '';
  const key = parseInt(hex.slice(0, 2), 16);
  let out = '';
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return out;
}

/** Every plausible email address on a page, lower case and de-duplicated. */
export function extractEmails(html) {
  const found = new Set();
  const text = html
    .replace(/&#64;|&#x40;|\s*\[\s*at\s*\]\s*|\s*\(\s*at\s*\)\s*/gi, '@')
    .replace(/&#46;|\s*\[\s*dot\s*\]\s*|\s*\(\s*dot\s*\)\s*/gi, '.')
    .replace(/%40/g, '@');
  for (const match of text.matchAll(/(?:data-cfemail="|email-protection#)([0-9a-f]+)/gi)) {
    const email = decodeCfEmail(match[1]);
    if (email) found.add(email.toLowerCase());
  }
  for (const match of text.matchAll(EMAIL)) found.add(match[0].toLowerCase().replace(/^[._-]+|[._-]+$/g, ''));
  return [...found].filter(isUsable);
}

function isUsable(email) {
  const [local, domain] = email.split('@');
  if (!local || !domain || email.length > 80) return false;
  if (ASSET.test(email) || /\d+x\d*$/.test(local) || /^[0-9a-f]{16,}$/i.test(local)) return false;
  if (BLOCKED_LOCAL.test(local) || BLOCKED_DOMAIN.test(domain)) return false;
  return domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.');
}

function sameSite(domain, host) {
  const base = (value) => value.split('.').slice(-3).join('.');
  return domain === host || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`) || base(domain) === base(host);
}

/** The best inbox for a company: its own domain before free mail, a sales-type inbox before a job inbox. */
export function pickEmail(emails, host) {
  const score = (email) => {
    const [local, domain] = email.split('@');
    let points = 0;
    if (sameSite(domain, host)) points += 100;
    else if (FREE_MAIL.has(domain)) points += 20;
    else return -1; // someone else's address, such as a theme author or a partner
    const rank = PREFERRED.indexOf(local);
    if (rank >= 0) points += 40 - rank;
    if (LAST_RESORT.test(local)) points -= 90;
    return points;
  };
  return emails
    .map((email) => ({ email, points: score(email) }))
    .filter((row) => row.points >= 0)
    .sort((a, b) => b.points - a.points || a.email.localeCompare(b.email))[0]?.email ?? '';
}

/** Links on the page that likely lead to a contact or about page on the same site. */
export function contactLinks(html, pageUrl) {
  const links = new Set();
  for (const match of html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
    if (!CONTACT_LINK.test(match[1])) continue;
    try {
      const url = new URL(match[1], pageUrl);
      if (/^https?:$/.test(url.protocol) && hostOf(url.href) === hostOf(pageUrl)) links.add(url.href.split('#')[0]);
    } catch {
      // not a URL
    }
  }
  return [...links].slice(0, 4);
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  const [header = [], ...body] = rows;
  const keys = header.map((key) => key.trim().toLowerCase());
  return body.map((values) => Object.fromEntries(keys.map((key, index) => [key, (values[index] ?? '').trim()])));
}

export function toCsv(rows, columns) {
  const cell = (value) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return [columns.join(','), ...rows.map((row) => columns.map((column) => cell(String(row[column] ?? ''))).join(','))].join('\n') + '\n';
}

async function fetchPage(url) {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(12_000),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; AccelfiedBot/1.0; +https://www.accelfied.com)', accept: 'text/html,*/*;q=0.5' },
    });
    if (!res.ok || !/text\/html|text\/plain/i.test(res.headers.get('content-type') ?? 'text/html')) return null;
    return { url: res.url || url, html: (await res.text()).slice(0, 1_500_000) };
  } catch {
    return null;
  }
}

async function hasMailServer(domain) {
  try {
    return (await dns.resolveMx(domain)).length > 0;
  } catch {
    return false;
  }
}

/** Visits the home page and, when needed, the contact and about pages. */
export async function findEmail(website, load = fetchPage) {
  const home = /^https?:\/\//i.test(website) ? website : `https://${website}`;
  const host = hostOf(home);
  if (!host) return { email: '', reason: 'bad website' };
  const seen = new Set();
  const emails = new Set();
  const queue = [home];
  let reached = false;
  while (queue.length && seen.size < 6) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    const page = await load(url);
    if (!page) continue;
    reached = true;
    for (const email of extractEmails(page.html)) emails.add(email);
    const best = pickEmail([...emails], host);
    if (best && sameSite(best.split('@')[1], host) && !LAST_RESORT.test(best.split('@')[0])) return { email: best };
    if (url === home) {
      const base = page.url.replace(/\/+$/, '');
      queue.push(...contactLinks(page.html, page.url), `${base}/contact`, `${base}/contact-us`);
    }
  }
  const email = pickEmail([...emails], host);
  return email ? { email } : { email: '', reason: reached ? 'no email on site' : 'site not reachable' };
}

async function main([input, output]) {
  if (!input || !output) throw new Error('Usage: invite-emails.mjs <list.csv> <ready.csv>');
  const rows = parseCsv(await readFile(input, 'utf8'));
  const seenHosts = new Set();
  const work = [];
  for (const row of rows) {
    const company = row.company || row.companyname || row.name || '';
    const website = row.website || '';
    const host = hostOf(website);
    if (!company || !host || seenHosts.has(host)) continue;
    seenHosts.add(host);
    work.push({ company, website: /^https?:\/\//i.test(website) ? website : `https://${website}`, host, city: row.city || '', email: (row.email || '').toLowerCase() });
  }
  const ready = [];
  let next = 0;
  const worker = async () => {
    while (next < work.length) {
      const row = work[next++];
      let { email } = row;
      let reason = '';
      if (!email) ({ email, reason } = await findEmail(row.website));
      if (email && !(await hasMailServer(email.split('@')[1]))) { reason = 'email domain has no mail server'; email = ''; }
      if (email) {
        ready.push({ email, company: row.company, website: row.website, city: row.city });
        console.log(`FOUND ${row.host}`);
      } else console.log(`NOEMAIL ${row.host} (${reason})`);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  // Keep the order of the input file, so the most relevant companies are invited first.
  const order = new Map(work.map((row, index) => [row.host, index]));
  ready.sort((a, b) => order.get(hostOf(a.website)) - order.get(hostOf(b.website)));
  await writeFile(output, toCsv(ready, ['email', 'company', 'website', 'city']));
  console.log(`COMPANIES ${work.length} WITH_EMAIL ${ready.length}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
