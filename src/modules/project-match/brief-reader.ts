import { INDIAN_STATES } from '../seo-states/indian-states.js';

/**
 * Reads a short project brief written in plain words ("I need a mobile app for my clinic in Pune,
 * budget 2 lakh") and picks out the service, place, industry and budget it mentions.
 *
 * Pure keyword rules, no outside service: fast, free and the same answer every time.
 */

/**
 * Words and phrases that point to a service, keyed by the service slug. Longer phrases win over shorter ones;
 * a phrase starting with `~` is a loose hint ("leads", "app") that only counts when nothing more specific is named.
 */
export const SERVICE_WORDS: Record<string, string[]> = {
  'ecommerce-development': ['ecommerce', 'e-commerce', 'e commerce', 'online store', 'online shop', 'shopify', 'woocommerce', 'magento', 'marketplace', 'sell online', 'store website'],
  'mobile-app-development': ['mobile app', 'android app', 'ios app', 'iphone app', 'android', 'ios', 'flutter', 'react native', '~app'],
  'web-development': ['website', 'web app', 'web application', 'web development', 'web portal', '~portal', 'wordpress', 'landing page', '~site'],
  'web-design': ['web design', 'website design', 'website redesign', '~redesign'],
  'custom-software-development': ['custom software', '~software', 'erp', 'crm', 'saas', 'billing software', 'inventory software', 'school management', 'hospital management'],
  'ux-ui-design': ['ui/ux', 'ux/ui', 'ui ux', 'ux design', 'ui design', 'user interface', 'user experience', 'app design'],
  branding: ['branding', 'brand identity', 'rebrand', 'brand name'],
  'logo-design': ['logo'],
  'graphic-design': ['graphic design', 'brochure', 'packaging design', '~poster'],
  'video-production': ['video', 'explainer', 'animation', 'ad film', 'corporate film'],
  'product-design': ['product design', 'industrial design'],
  seo: ['seo', 'search engine optimization', 'google ranking', 'rank on google', 'rank higher', 'first page of google', 'organic traffic'],
  'digital-marketing': ['digital marketing', 'online marketing', '~marketing', '~more leads', '~leads', '~more customers', '~growth'],
  'social-media-marketing': ['social media', 'instagram', 'facebook page', 'linkedin page', 'youtube channel', 'influencer'],
  ppc: ['google ads', 'ppc', 'paid ads', 'meta ads', 'facebook ads', 'pay per click', 'adwords'],
  'content-marketing': ['content writing', 'content marketing', 'blog posts', 'copywriting'],
  'email-marketing': ['email marketing', 'newsletter', 'email campaign'],
  'public-relations': ['public relations', 'pr agency', 'press release', 'media coverage'],
  'software-testing': ['software testing', '~testing', 'qa', 'quality assurance', 'test automation'],
  'machine-learning': ['machine learning', 'artificial intelligence', 'ai', 'chatbot', 'computer vision', 'llm'],
  'blockchain-development': ['blockchain', 'web3', 'smart contract', 'crypto', 'nft'],
  'game-development': ['~game', 'gaming app', 'unity'],
  'iot-development': ['iot', 'smart device', '~sensor'],
  'ar-vr-development': ['augmented reality', 'virtual reality', 'ar/vr', 'metaverse'],
  cybersecurity: ['cybersecurity', 'cyber security', 'security audit', 'penetration testing', 'vapt'],
  'cloud-consulting': ['~cloud', 'aws', 'azure', 'google cloud', 'devops', 'server migration'],
  'it-staff-augmentation': ['hire developers', 'dedicated developer', 'dedicated developers', 'staff augmentation', 'remote developers'],
  'it-managed-services': ['it support', 'managed it', 'network setup', 'it maintenance'],
  'data-analytics': ['data analytics', 'dashboard', 'power bi', 'business intelligence', '~reports'],
  bpo: ['bpo', 'back office', 'data entry', '~outsourcing'],
  'call-centers': ['call center', 'call centre', 'customer support team', 'telecalling'],
  accounting: ['accounting', 'bookkeeping', 'gst filing', 'tax filing', 'accountant'],
  staffing: ['recruitment', 'staffing', 'hiring agency', '~placement'],
  translation: ['translation', 'localization', 'localisation', '~translate'],
  legal: ['~legal', 'lawyer', 'trademark', 'contract drafting'],
};

/** Industries a brief may mention, mapped to the industry names companies pick on their profile. */
export const INDUSTRY_WORDS: Record<string, string[]> = {
  'Healthcare & medical': ['clinic', 'hospital', 'doctor', 'dental', 'dentist', 'health', 'healthcare', 'medical', 'pharma', 'pharmacy', 'patients', 'diagnostic', 'ayurveda'],
  Education: ['school', 'coaching', 'college', 'university', 'edtech', 'education', 'institute', 'tuition', 'students', 'courses'],
  Retail: ['retail', 'saree', 'fashion', 'clothing', 'apparel', 'boutique', 'jewellery', 'jewelry', 'grocery', 'kirana', 'furniture'],
  'Real estate': ['real estate', 'property', 'builder', 'builders', 'construction', 'interior'],
  'Financial services': ['fintech', 'bank', 'banking', 'loan', 'loans', 'insurance', 'finance', 'nbfc', 'trading', 'wealth'],
  'Hospitality & leisure': ['hotel', 'restaurant', 'cafe', 'travel', 'tourism', 'resort', 'homestay', 'food delivery'],
  'Supply chain, logistics & transport': ['logistics', 'transport', 'courier', 'delivery', 'fleet', 'warehouse', 'shipping'],
  Manufacturing: ['factory', 'manufacturing', 'manufacturer', 'industrial', 'textile'],
  Legal: ['law firm', 'advocate', 'legal firm'],
  'Non-profit': ['ngo', 'non-profit', 'nonprofit', 'charity', 'trust'],
  Automotive: ['car', 'cars', 'automobile', 'vehicle', 'bike', 'ev'],
  'Arts, entertainment & music': ['music', 'film', 'event', 'events', 'wedding'],
  Gaming: ['gaming'],
  'Consumer products': ['d2c', 'fmcg', 'consumer brand', 'cosmetics', 'skincare'],
};

/** Other spellings people type for the same city. The first name is the one shown back. */
const CITY_SPELLINGS: string[][] = [
  ['Bengaluru', 'Bangalore'],
  ['Mumbai', 'Bombay'],
  ['Gurugram', 'Gurgaon'],
  ['Kochi', 'Cochin'],
  ['Vadodara', 'Baroda'],
  ['Chennai', 'Madras'],
  ['Mysuru', 'Mysore'],
  ['Mangaluru', 'Mangalore'],
  ['Thiruvananthapuram', 'Trivandrum'],
  ['Kozhikode', 'Calicut'],
  ['Panaji', 'Panjim'],
  ['Hubballi', 'Hubli'],
  ['Belagavi', 'Belgaum'],
  ['Prayagraj', 'Allahabad'],
  ['Puducherry', 'Pondicherry'],
  ['Visakhapatnam', 'Vizag'],
  ['Tiruchirappalli', 'Trichy'],
  ['Kolkata', 'Calcutta'],
  ['Mohali', 'SAS Nagar'],
  ['Delhi', 'New Delhi'],
];

/** Rupees per US dollar, used only to compare a budget typed in rupees with company minimums (kept in $). */
export const INR_PER_USD = 85;

export interface PlaceMatch {
  /** City as shown back, e.g. "Bengaluru". Empty when only a state was named. */
  city: string;
  /** Every spelling to look for in company locations. */
  spellings: string[];
  /** State the city is in, or the state that was named. */
  state: { slug: string; name: string; cities: string[] } | null;
}

export interface BriefReading {
  service: string | null;
  place: PlaceMatch | null;
  industry: string | null;
  /** Budget in US dollars, rounded, when the brief gives one. */
  budgetUsd: number | null;
  /** The budget as typed, e.g. "₹2 lakh", for showing back. */
  budgetText: string | null;
}

function clean(text: string): string {
  return ` ${text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}$₹/&.,+-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
}

/** Position of a whole word or phrase in the cleaned text, or -1. */
function findPhrase(haystack: string, phrase: string): number {
  const escaped = phrase.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|[\\s,.])${escaped}(?=$|[\\s,.])`, 'u').exec(haystack);
  return match ? match.index : -1;
}

interface Hit<K> {
  key: K;
  length: number;
  at: number;
}

/** The key whose longest phrase appears in the text. Ties go to the one mentioned first. */
function bestHit<K>(text: string, table: Array<[K, string[]]>): K | null {
  let best: Hit<K> | null = null;
  for (const [key, phrases] of table) {
    for (const phrase of phrases) {
      const loose = phrase.startsWith('~');
      const at = findPhrase(text, loose ? phrase.slice(1) : phrase);
      if (at < 0) continue;
      const hit = { key, length: loose ? 1 : phrase.length, at };
      if (!best || hit.length > best.length || (hit.length === best.length && hit.at < best.at)) best = hit;
    }
  }
  return best?.key ?? null;
}

interface CityEntry {
  city: string;
  spellings: string[];
  state: PlaceMatch['state'];
}

const CITY_TABLE: CityEntry[] = (() => {
  const bySpelling = new Map<string, string[]>();
  for (const group of CITY_SPELLINGS) for (const name of group) bySpelling.set(name.toLowerCase(), group);
  const entries = new Map<string, CityEntry>();
  for (const state of INDIAN_STATES) {
    const stateInfo = { slug: state.slug, name: state.name, cities: state.cities };
    for (const name of state.cities) {
      const group = bySpelling.get(name.toLowerCase()) ?? [name];
      const canonical = group[0]!;
      const entry = entries.get(canonical.toLowerCase()) ?? { city: canonical, spellings: [...group], state: stateInfo };
      if (!entry.spellings.some((s) => s.toLowerCase() === name.toLowerCase())) entry.spellings.push(name);
      entries.set(canonical.toLowerCase(), entry);
    }
  }
  return [...entries.values()];
})();

function readPlace(text: string): PlaceMatch | null {
  const city = bestHit(
    text,
    CITY_TABLE.map((entry) => [entry, entry.spellings] as [CityEntry, string[]]),
  );
  if (city) return { city: city.city, spellings: city.spellings, state: city.state };
  const state = bestHit(
    text,
    INDIAN_STATES.map((entry) => [entry, [entry.name, ...entry.aliases.filter((alias) => alias.length > 2)]] as [typeof entry, string[]]),
  );
  if (state) return { city: '', spellings: [], state: { slug: state.slug, name: state.name, cities: state.cities } };
  return null;
}

const MONEY =
  /(?:(\$|usd|us\$|₹|rs\.?|inr|rupees?)\s*([\d][\d,]*(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|l|cr|crores?|m|million)?(?![a-z])|([\d][\d,]*(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|cr|crores?|m|million)?\s*(\$|usd|dollars?|₹|rs\.?|inr|rupees?)(?![a-z])|([\d][\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|crores?)(?![a-z]))/i;

function multiplier(unit: string | undefined): number {
  const u = (unit ?? '').toLowerCase();
  if (u === 'k' || u === 'thousand') return 1_000;
  if (u.startsWith('lakh') || u.startsWith('lac') || u === 'l') return 100_000;
  if (u === 'cr' || u.startsWith('crore')) return 10_000_000;
  if (u === 'm' || u === 'million') return 1_000_000;
  return 1;
}

function readBudget(raw: string): { usd: number; text: string } | null {
  const match = MONEY.exec(raw);
  if (!match) return null;
  const [text, curA, numA, unitA, numB, unitB, curB, numC, unitC] = match;
  const currency = (curA ?? curB ?? 'rupees').toLowerCase();
  const amount = Number((numA ?? numB ?? numC ?? '').replace(/,/g, '')) * multiplier(unitA ?? unitB ?? unitC);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const rupees = /₹|rs|inr|rupee/.test(currency);
  const usd = Math.round(rupees ? amount / INR_PER_USD : amount);
  if (usd < 50 || usd > 50_000_000) return null;
  return { usd, text: text.trim() };
}

export function readBrief(brief: string, activeServices?: ReadonlySet<string>): BriefReading {
  const text = clean(brief.slice(0, 600));
  const table = Object.entries(SERVICE_WORDS).filter(([slug]) => !activeServices || activeServices.has(slug));
  const budget = readBudget(brief.slice(0, 600));
  return {
    service: bestHit(text, table),
    place: readPlace(text),
    industry: bestHit(text, Object.entries(INDUSTRY_WORDS)),
    budgetUsd: budget?.usd ?? null,
    budgetText: budget?.text ?? null,
  };
}
