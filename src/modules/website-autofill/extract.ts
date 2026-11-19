import { parse, type HTMLElement } from 'node-html-parser';

/** What one web page says about the company, read from its HTML. */
export interface PageFacts {
  url: string;
  title: string;
  metaDescription: string;
  ogTitle: string;
  ogSiteName: string;
  ogDescription: string;
  h1: string;
  /** Logo candidates, best first, as absolute URLs. */
  logos: string[];
  /** og:image and similar: often a banner, used only when nothing better exists. */
  shareImages: string[];
  org: OrgData;
  /** Same-site links with their text, for finding the about and contact pages. */
  links: Array<{ href: string; text: string }>;
  emails: string[];
  phones: string[];
  socials: Partial<Record<SocialKey, string>>;
  /** Readable text of the page, collapsed and shortened. */
  text: string;
  /** Longer paragraphs, in page order, for a description. */
  paragraphs: string[];
}

export interface OrgData {
  name?: string;
  description?: string;
  logo?: string;
  foundingYear?: number;
  telephone?: string;
  email?: string;
  city?: string;
  region?: string;
  country?: string;
  employees?: number;
  sameAs: string[];
}

export const SOCIAL_KEYS = ['linkedin', 'facebook', 'instagram', 'x', 'youtube'] as const;
export type SocialKey = (typeof SOCIAL_KEYS)[number];

const SOCIAL_HOSTS: Record<SocialKey, string[]> = {
  linkedin: ['linkedin.com'],
  facebook: ['facebook.com', 'fb.com'],
  instagram: ['instagram.com'],
  x: ['x.com', 'twitter.com'],
  youtube: ['youtube.com', 'youtu.be'],
};

const MAX_TEXT = 16_000;

/** Decodes a page body using the charset from the header or the page itself. */
export function decodeHtml(body: Buffer, contentType: string): string {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  const head = body.subarray(0, 2048).toString('latin1');
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  const label = (fromHeader || fromMeta || 'utf-8').toLowerCase();
  try {
    return new TextDecoder(label).decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
}

export function extractPage(html: string, pageUrl: string): PageFacts {
  const root = parse(html, { blockTextElements: { script: true, style: false, noscript: false, pre: true } });
  const base = baseUrl(root, pageUrl);
  const abs = (value: string | undefined) => absolute(value, base);
  const meta = (key: string) =>
    clean(
      root.querySelector(`meta[property="${key}"]`)?.getAttribute('content') ??
        root.querySelector(`meta[name="${key}"]`)?.getAttribute('content') ??
        '',
    );

  const org = readJsonLd(root, abs);

  const logos: string[] = [];
  if (org.logo) logos.push(org.logo);
  for (const img of root.querySelectorAll('header img, nav img, a[href="/"] img, img')) {
    const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
    const hint = `${img.getAttribute('class') ?? ''} ${img.getAttribute('id') ?? ''} ${img.getAttribute('alt') ?? ''} ${src}`.toLowerCase();
    if (src && !src.startsWith('data:') && /logo/.test(hint)) push(logos, abs(src));
    if (logos.length >= 4) break;
  }
  const icons = root
    .querySelectorAll('link[rel]')
    .filter((link) => /(apple-touch-icon|icon)/i.test(link.getAttribute('rel') ?? ''))
    .map((link) => ({ href: abs(link.getAttribute('href')), size: Number(/(\d+)x\d+/.exec(link.getAttribute('sizes') ?? '')?.[1] ?? 0), apple: /apple/i.test(link.getAttribute('rel') ?? '') }))
    .filter((icon) => icon.href)
    .sort((a, b) => Number(b.apple) - Number(a.apple) || b.size - a.size);
  for (const icon of icons) push(logos, icon.href);

  const shareImages: string[] = [];
  push(shareImages, abs(meta('og:image') || meta('twitter:image')));

  const host = hostOf(pageUrl);
  const links: Array<{ href: string; text: string }> = [];
  const emails: string[] = [];
  const phones: string[] = [];
  const socials: Partial<Record<SocialKey, string>> = {};
  for (const anchor of root.querySelectorAll('a[href]')) {
    const raw = (anchor.getAttribute('href') ?? '').trim();
    if (/^mailto:/i.test(raw)) {
      push(emails, cleanEmail(decodeURIComponent(raw.slice(7).split('?')[0] ?? '')));
      continue;
    }
    if (/^tel:/i.test(raw)) {
      push(phones, cleanPhone(decodeURIComponent(raw.slice(4))));
      continue;
    }
    const href = abs(raw);
    if (!href) continue;
    const social = socialKey(href);
    if (social && !socials[social] && isProfileLink(href)) {
      socials[social] = toHttps(href);
      continue;
    }
    if (hostOf(href) === host && links.length < 300) links.push({ href, text: clean(anchor.text).slice(0, 80) });
  }
  for (const link of org.sameAs) {
    const social = socialKey(link);
    if (social && !socials[social] && isProfileLink(link)) socials[social] = toHttps(link);
  }

  for (const node of root.querySelectorAll('script, style, noscript, svg, template, iframe')) node.remove();
  const paragraphs: string[] = [];
  for (const p of root.querySelectorAll('p')) {
    const value = clean(p.text);
    if (value.length >= 80 && value.length <= 700 && !/(cookie|copyright|all rights reserved|privacy policy)/i.test(value)) push(paragraphs, value);
    if (paragraphs.length >= 6) break;
  }
  const text = clean(root.querySelector('body')?.structuredText ?? root.structuredText ?? '').slice(0, MAX_TEXT);
  if (org.email) push(emails, cleanEmail(org.email));
  for (const match of text.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,24}/gi)) push(emails, cleanEmail(match[0]));
  if (org.telephone) push(phones, cleanPhone(org.telephone));
  for (const match of text.matchAll(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b|\+\d{1,3}[\s-]?\(?\d{2,4}\)?[\s-]?\d{3,4}[\s-]?\d{3,4}/g)) {
    push(phones, cleanPhone(match[0]));
  }

  return {
    url: pageUrl,
    title: clean(root.querySelector('title')?.text ?? ''),
    metaDescription: meta('description'),
    ogTitle: meta('og:title'),
    ogSiteName: meta('og:site_name'),
    ogDescription: meta('og:description') || meta('twitter:description'),
    h1: clean(root.querySelector('h1')?.text ?? ''),
    logos,
    shareImages,
    org,
    links,
    emails: emails.filter(Boolean).slice(0, 10),
    phones: phones.filter((phone) => phone.replace(/\D/g, '').length >= 8).slice(0, 10),
    socials,
    text,
    paragraphs,
  };
}

function readJsonLd(root: HTMLElement, abs: (value: string | undefined) => string): OrgData {
  const org: OrgData = { sameAs: [] };
  const nodes: unknown[] = [];
  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      collect(JSON.parse(script.rawText.trim()), nodes, 0);
    } catch {
      // Broken JSON-LD is common; skip it.
    }
  }
  const isOrg = (type: unknown) =>
    (Array.isArray(type) ? type : [type]).some((t) => typeof t === 'string' && /(Organization|Corporation|LocalBusiness|ProfessionalService|Company|Store|Agency)$/i.test(t));
  const ranked = nodes.filter((node): node is Record<string, unknown> => isRecord(node) && isOrg(node['@type']));
  // WebSite and WebPage nodes still carry useful names when no organisation is described.
  for (const node of ranked) {
    org.name ??= str(node.name) || str(node.legalName) || undefined;
    org.description ??= str(node.description) || undefined;
    const logo = node.logo ?? node.image;
    org.logo ??= abs(typeof logo === 'string' ? logo : isRecord(logo) ? str(logo.url) || str(logo.contentUrl) : undefined) || undefined;
    const founded = /\b(18|19|20)\d{2}\b/.exec(str(node.foundingDate))?.[0];
    if (founded) org.foundingYear ??= Number(founded);
    org.telephone ??= str(node.telephone) || undefined;
    org.email ??= str(node.email).replace(/^mailto:/i, '') || undefined;
    const address = Array.isArray(node.address) ? node.address[0] : node.address;
    if (isRecord(address)) {
      org.city ??= str(address.addressLocality) || undefined;
      org.region ??= str(address.addressRegion) || undefined;
      const country = address.addressCountry;
      org.country ??= (isRecord(country) ? str(country.name) : str(country)) || undefined;
    }
    const employees = node.numberOfEmployees;
    const count = Number(isRecord(employees) ? (employees.value ?? employees.maxValue ?? employees.minValue) : employees);
    if (Number.isFinite(count) && count > 0) org.employees ??= count;
    const sameAs = Array.isArray(node.sameAs) ? node.sameAs : [node.sameAs];
    for (const link of sameAs) if (typeof link === 'string') push(org.sameAs, link);
  }
  return org;
}

function collect(value: unknown, out: unknown[], depth: number): void {
  if (depth > 4 || out.length > 50) return;
  if (Array.isArray(value)) {
    for (const item of value) collect(item, out, depth + 1);
    return;
  }
  if (!isRecord(value)) return;
  out.push(value);
  if (value['@graph']) collect(value['@graph'], out, depth + 1);
  for (const key of ['publisher', 'author', 'provider', 'brand', 'parentOrganization', 'mainEntity', 'about']) {
    if (value[key]) collect(value[key], out, depth + 1);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === 'string' ? clean(value) : typeof value === 'number' ? String(value) : '';
}

/** Collapses whitespace and decodes the few entities that survive parsing. */
export function clean(value: string): string {
  return value
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/[​-‍﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function baseUrl(root: HTMLElement, pageUrl: string): string {
  const href = root.querySelector('base[href]')?.getAttribute('href');
  try {
    return href ? new URL(href, pageUrl).toString() : pageUrl;
  } catch {
    return pageUrl;
  }
}

function absolute(value: string | undefined, base: string): string {
  if (!value) return '';
  try {
    const url = new URL(value.trim(), base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

export function hostOf(value: string): string {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function socialKey(href: string): SocialKey | null {
  const host = hostOf(href);
  for (const key of SOCIAL_KEYS) if (SOCIAL_HOSTS[key].some((h) => host === h || host.endsWith(`.${h}`))) return key;
  return null;
}

/** Skips share buttons and intent links, keeping links to the company's own page. */
function isProfileLink(href: string): boolean {
  try {
    const url = new URL(href);
    const path = url.pathname.toLowerCase();
    if (path === '/' || path === '') return false;
    return !/(sharer|share|intent|dialog|plugins|hashtag|watch\b|embed|\/p\/|\/reel\/|\/status\/|\/posts?\/)/.test(path) && !url.searchParams.has('u');
  } catch {
    return false;
  }
}

function toHttps(href: string): string {
  const url = new URL(href);
  url.protocol = 'https:';
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|ref|fbclid|igsh)/i.test(key)) url.searchParams.delete(key);
  return url.toString().replace(/\/$/, '');
}

function cleanEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}$/.test(email)) return '';
  // Image file names like logo@2x.png look like emails.
  if (/\.(png|jpe?g|gif|webp|svg|css|js)$/.test(email) || /(sentry|wixpress|example\.com|domain\.com|yourdomain)/.test(email)) return '';
  return email;
}

function cleanPhone(value: string): string {
  const phone = value.replace(/[^\d+()\s-]/g, '').replace(/\s+/g, ' ').trim();
  return phone.length <= 30 ? phone : '';
}

function push(list: string[], value: string | undefined): void {
  if (value && !list.includes(value)) list.push(value);
}
