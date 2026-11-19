import { TEAM_SIZES, type TeamSize } from '../shared/constants.js';
import { INDIAN_STATES } from '../seo-states/indian-states.js';
import { clean, hostOf, type PageFacts } from './extract.js';

/** Extra words that point to each service, keyed by the service's name. The name itself always counts. */
const SERVICE_WORDS: Record<string, string[]> = {
  'Custom Software Development': ['software development', 'custom software', 'saas development', 'erp', 'crm development'],
  'Mobile App Development': ['mobile app', 'android app', 'ios app', 'flutter', 'react native', 'app development'],
  'Web Development': ['web development', 'website development', 'web application', 'laravel', 'node.js', 'php development', 'wordpress development'],
  'Ecommerce Development': ['ecommerce', 'e-commerce', 'shopify', 'woocommerce', 'magento', 'online store'],
  'Software Testing': ['software testing', 'qa testing', 'quality assurance', 'test automation'],
  'Machine Learning': ['machine learning', 'deep learning', 'computer vision', 'nlp'],
  'Blockchain Development': ['blockchain', 'smart contract', 'web3', 'crypto'],
  'Game Development': ['game development', 'unity', 'unreal engine', 'mobile games'],
  'IoT Development': ['iot', 'internet of things'],
  'AR/VR Development': ['augmented reality', 'virtual reality', 'ar/vr', 'metaverse'],
  'UX/UI Design': ['ui/ux', 'ux/ui', 'ui ux', 'user experience', 'user interface'],
  'Web Design': ['web design', 'website design'],
  Branding: ['branding', 'brand identity'],
  'Graphic Design': ['graphic design', 'graphics design'],
  'Logo Design': ['logo design'],
  'Product Design': ['product design'],
  'Video Production': ['video production', 'video editing', 'corporate video', 'ad film'],
  'Digital Marketing': ['digital marketing', 'online marketing', 'performance marketing'],
  'Search Engine Optimization': ['seo', 'search engine optimization', 'search engine optimisation'],
  'Social Media Marketing': ['social media marketing', 'social media management', 'smm', 'instagram marketing'],
  'Content Marketing': ['content marketing', 'content writing', 'copywriting'],
  'Email Marketing': ['email marketing'],
  'Pay Per Click': ['pay per click', 'ppc', 'google ads', 'meta ads', 'paid ads'],
  'Public Relations': ['public relations', 'pr agency', 'media relations'],
  'Marketing Strategy': ['marketing strategy', 'go-to-market'],
  'Media Planning & Buying': ['media planning', 'media buying'],
  'Outdoor Advertising': ['outdoor advertising', 'hoarding', 'billboard'],
  'Creative Agencies': ['creative agency'],
  'Business Process Outsourcing': ['bpo', 'business process outsourcing', 'back office'],
  'Call Centers': ['call center', 'call centre', 'telecalling'],
  Accounting: ['accounting', 'bookkeeping', 'gst filing', 'tax filing'],
  Consulting: ['business consulting', 'management consulting'],
  'Staffing & Recruitment': ['staffing', 'recruitment', 'hiring solutions', 'manpower'],
  Translation: ['translation services', 'localization'],
  'Legal Services': ['legal services', 'law firm', 'advocates'],
  'IT Managed Services': ['managed it', 'it support', 'managed services'],
  Cybersecurity: ['cybersecurity', 'cyber security', 'penetration testing', 'vapt'],
  'Cloud Consulting': ['cloud consulting', 'aws', 'azure', 'google cloud', 'devops'],
  'IT Staff Augmentation': ['staff augmentation', 'hire developers', 'dedicated developers', 'dedicated team'],
  'IT Strategy Consulting': ['it consulting', 'digital transformation', 'it strategy'],
  'Data Analytics': ['data analytics', 'business intelligence', 'power bi', 'data science'],
};

const SPLITS: Record<number, number[]> = { 1: [100], 2: [60, 40], 3: [50, 30, 20] };

export function guessServices(text: string, services: Array<{ slug: string; name: string }>): Array<{ slug: string; percent: number }> {
  const lower = ` ${text.toLowerCase()} `;
  const scored = services
    .map((service) => {
      const words = [service.name.toLowerCase(), ...(SERVICE_WORDS[service.name] ?? [])];
      let score = 0;
      for (const word of words) score += count(lower, word);
      return { slug: service.slug, score };
    })
    .filter((entry) => entry.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  const split = SPLITS[scored.length];
  return split ? scored.map((entry, index) => ({ slug: entry.slug, percent: split[index]! })) : [];
}

function count(text: string, word: string): number {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (text.match(new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'g')) ?? []).length;
}

/** Names that are also common words or surnames, so they only count from an address. */
const AMBIGUOUS_CITIES = new Set(['anand', 'pali', 'puri', 'sagar', 'mandi', 'durg', 'anantapur', 'arrah', 'tura', 'eluru']);

const CITY_INDEX = INDIAN_STATES.flatMap((state) => state.cities.map((city) => ({ city, state: state.name })));

export function guessIndianCity(texts: string[]): { city: string; region: string } | null {
  const tally = new Map<string, { city: string; region: string; score: number }>();
  texts.forEach((text, index) => {
    // Earlier texts (address, contact page) weigh more.
    const weight = texts.length - index;
    for (const { city, state } of CITY_INDEX) {
      if (AMBIGUOUS_CITIES.has(city.toLowerCase())) continue;
      const hits = count(text.toLowerCase(), city.toLowerCase());
      if (!hits) continue;
      const entry = tally.get(city) ?? { city, region: state, score: 0 };
      entry.score += hits * weight;
      tally.set(city, entry);
    }
  });
  const best = [...tally.values()].sort((a, b) => b.score - a.score)[0];
  return best ? { city: best.city, region: best.region } : null;
}

export function regionForCity(city: string): string {
  const lower = city.trim().toLowerCase();
  return CITY_INDEX.find((entry) => entry.city.toLowerCase() === lower)?.state ?? '';
}

const COUNTRY_NAMES: Record<string, string> = {
  india: 'IN', bharat: 'IN', 'united states': 'US', usa: 'US', 'united kingdom': 'GB', uk: 'GB', 'united arab emirates': 'AE', uae: 'AE',
  canada: 'CA', australia: 'AU', singapore: 'SG', germany: 'DE', netherlands: 'NL', ireland: 'IE', france: 'FR', 'new zealand': 'NZ',
};

export function countryCode(value: string | undefined): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (/^[A-Za-z]{2}$/.test(trimmed)) return trimmed.toUpperCase();
  return COUNTRY_NAMES[trimmed.toLowerCase()] ?? '';
}

export function teamSizeFor(people: number | undefined): TeamSize | '' {
  if (!people || !Number.isFinite(people) || people < 1) return '';
  if (people < 10) return '1-9';
  if (people < 50) return '10-49';
  if (people < 250) return '50-249';
  if (people < 1000) return '250-999';
  if (people < 10000) return '1000-9999';
  return '10000+';
}

export function isTeamSize(value: string): value is TeamSize {
  return (TEAM_SIZES as readonly string[]).includes(value);
}

/** "50+ developers", "team of 120 experts" and similar. */
export function guessHeadcount(text: string): number | undefined {
  const match =
    /(?:team of|over|more than)?\s*(\d{1,3}(?:,\d{3})?)\+?\s*(?:employees|team members|professionals|developers|engineers|experts|people|staff)/i.exec(text);
  const value = match ? Number(match[1]!.replace(/,/g, '')) : NaN;
  return Number.isFinite(value) && value > 0 && value < 500_000 ? value : undefined;
}

export function guessFoundedYear(text: string): number | undefined {
  const match = /(?:founded|established|estd\.?|since|incorporated|started)\s*(?:in|on)?\s*((?:19|20)\d{2})\b/i.exec(text);
  const year = match ? Number(match[1]) : NaN;
  return year >= 1900 && year <= new Date().getUTCFullYear() ? year : undefined;
}

const TITLE_SPLIT = /\s+[|\-–—:·•]\s+/;

/** The company name: structured data first, then the site name, then the part of the title that matches the domain. */
export function guessName(home: PageFacts): string {
  if (home.org.name) return home.org.name.slice(0, 120);
  if (home.ogSiteName) return home.ogSiteName.slice(0, 120);
  const domain = hostOf(home.url).split('.')[0] ?? '';
  const parts = (home.title || home.ogTitle).split(TITLE_SPLIT).map(clean).filter(Boolean);
  const squash = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const match = parts.find((part) => squash(part).includes(squash(domain)) || squash(domain).includes(squash(part)));
  const name = match ?? (parts.length > 1 ? parts[parts.length - 1]! : parts[0]) ?? '';
  if (name && name.length <= 60) return name;
  return domain ? domain.charAt(0).toUpperCase() + domain.slice(1) : '';
}

export function guessTagline(home: PageFacts, name: string): string {
  const candidates = [home.h1, ...(home.title || home.ogTitle).split(TITLE_SPLIT).map(clean)];
  const pick = candidates.find(
    (value) => value && value.length >= 12 && value.length <= 160 && value.toLowerCase() !== name.toLowerCase() && !/^(home|welcome)\b/i.test(value),
  );
  return pick ?? '';
}

export function guessDescription(pages: PageFacts[]): string {
  const home = pages[0]!;
  const parts: string[] = [];
  const lead = home.org.description || home.metaDescription || home.ogDescription;
  if (lead) parts.push(lead);
  for (const page of [...pages.slice(1), home]) {
    for (const paragraph of page.paragraphs) {
      if (parts.join(' ').length >= 350) break;
      // Addresses and contact lines belong in other fields.
      if (/@|\+?\d[\d\s-]{7,}\d|\b\d{6}\b/.test(paragraph)) continue;
      if (!parts.some((part) => part.includes(paragraph.slice(0, 40)))) parts.push(paragraph);
    }
  }
  return parts.join(' ').slice(0, 1200).trim();
}

/** The address clients should write to: one on the company's own domain, a sales-type inbox first. */
export function pickEmail(emails: string[], site: string): string {
  const host = hostOf(site);
  const own = emails.filter((email) => host && email.endsWith(`@${host}`));
  const pool = own.length ? own : emails;
  return pool.find((email) => /^(info|contact|hello|sales|business|enquir|inquir|support)/.test(email)) ?? pool[0] ?? '';
}
