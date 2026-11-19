import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { Cache } from '../../lib/cache.js';
import { HttpError } from '../../lib/errors.js';
import type { CategoryService } from '../categories/category.service.js';
import { INDUSTRIES, type TeamSize } from '../shared/constants.js';
import type { UploadService } from '../uploads/upload.service.js';
import { decodeHtml, extractPage, hostOf, SOCIAL_KEYS, type PageFacts, type SocialKey } from './extract.js';
import {
  countryCode,
  guessDescription,
  guessFoundedYear,
  guessHeadcount,
  guessIndianCity,
  guessName,
  guessServices,
  guessTagline,
  isTeamSize,
  pickEmail,
  regionForCity,
  teamSizeFor,
} from './heuristics.js';
import type { Refined, Refiner } from './refine.js';
import { checkUrl, FetchRefused, type PageFetcher } from './safe-fetch.js';

/** A listing draft read from a company's website. Every field can be empty; the person checks it all before sending. */
export interface AutofillDraft {
  website: string;
  name: string;
  tagline: string;
  description: string;
  logoUrl: string;
  foundedYear: number | null;
  teamSize: TeamSize | '';
  headquarters: { city: string; region: string; countryCode: string };
  services: Array<{ slug: string; percent: number }>;
  industries: string[];
  contactEmail: string;
  contactPhone: string;
  socials: Record<SocialKey, string>;
  /** Which fields came from the website, so the form can point them out. */
  filled: string[];
}

/** Whole job must finish well inside the API's 15 second request limit. */
const BUDGET_MS = 12_500;
const HOME_TIMEOUT_MS = 5_000;
const SUBPAGE_TIMEOUT_MS = 3_500;
const IMAGE_TIMEOUT_MS = 3_000;
const HTML_MAX_BYTES = 1_500_000;
const IMAGE_MAX_BYTES = 3_000_000;
/** Jobs running at once in this process; more get a "busy" answer instead of piling up. */
const MAX_PARALLEL = 12;
const CACHE_SECONDS = 6 * 3600;

const HTML_TYPES = /^(text\/html|application\/xhtml\+xml)/;
const IMAGE_TYPES = /^(image\/|application\/octet-stream|binary\/octet-stream)/;
const ABOUT = /\b(about|who-we-are|company|our-story|team)\b/i;
const CONTACT = /\b(contact|reach-us|get-in-touch|enquiry|inquiry)\b/i;

export class WebsiteAutofillService {
  private running = 0;

  constructor(
    private readonly cache: Cache,
    private readonly categories: CategoryService,
    private readonly uploads: UploadService,
    private readonly fetchPage: PageFetcher,
    private readonly refine: Refiner | null,
    private readonly log?: (message: string, error: unknown) => void,
  ) {}

  /** Normalises what people type ("acme.in", "www.acme.in/") into a full https address. */
  static normalise(input: string): string {
    const trimmed = input.trim();
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let url: URL;
    try {
      url = new URL(withScheme);
    } catch {
      throw new HttpError(400, 'INVALID_WEBSITE', 'Enter your company website, for example https://yourcompany.com');
    }
    if (!url.hostname.includes('.')) throw new HttpError(400, 'INVALID_WEBSITE', 'Enter your company website, for example https://yourcompany.com');
    url.hash = '';
    url.search = '';
    return url.toString();
  }

  async draft(input: string): Promise<AutofillDraft> {
    const website = WebsiteAutofillService.normalise(input);
    const key = `autofill:v1:${createHash('sha256').update(website.replace(/\/$/, '').toLowerCase()).digest('hex').slice(0, 32)}`;
    const cached = await this.cache.get<AutofillDraft>(key);
    if (cached) return cached;

    if (this.running >= MAX_PARALLEL) {
      throw new HttpError(503, 'BUSY', 'Many companies are doing this right now. Please try again in a few seconds.');
    }
    this.running++;
    try {
      const draft = await this.build(website);
      // Sites that could not be read are not cached, so a retry after a fix works at once.
      if (draft.filled.length) await this.cache.set(key, draft, CACHE_SECONDS);
      return draft;
    } finally {
      this.running--;
    }
  }

  private async build(website: string): Promise<AutofillDraft> {
    const started = Date.now();
    const left = () => BUDGET_MS - (Date.now() - started);

    let home: PageFacts;
    try {
      checkUrl(website, this.fetchPage.allowPrivate === true);
      home = await this.readPage(website, HOME_TIMEOUT_MS);
    } catch (error) {
      // http:// sites still exist; try once more without TLS before giving up.
      if (website.startsWith('https://') && !(error instanceof FetchRefused && /public website|login|ports/.test(error.message))) {
        try {
          home = await this.readPage(website.replace(/^https:/, 'http:'), Math.min(HOME_TIMEOUT_MS, left() - 6_000));
        } catch {
          throw this.unreadable(error);
        }
      } else {
        throw this.unreadable(error);
      }
    }

    const subpages = pickSubpages(home);
    const extras = (
      await Promise.allSettled(subpages.map((url) => this.readPage(url, Math.max(500, Math.min(SUBPAGE_TIMEOUT_MS, left() - 4_000)))))
    ).flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
    const pages = [home, ...extras];
    const contact = extras.find((page) => CONTACT.test(page.url));

    const groups = await this.categories.listGrouped();
    const services = groups.flatMap((group) => group.services.map((service) => ({ slug: service.slug, name: service.name })));

    const refineMs = left() - 500;
    const [refined, logoUrl] = await Promise.all([
      this.refine && refineMs >= 2_500
        ? this.refine({
            url: home.url,
            pages: pages.map((page) => ({ url: page.url, title: page.title, description: page.metaDescription || page.ogDescription, text: page.text })),
            services,
            timeoutMs: refineMs,
          })
        : Promise.resolve(null),
      this.importLogo(home, Math.max(500, Math.min(IMAGE_TIMEOUT_MS, left() - 500))),
    ]);

    return this.combine(home, pages, contact, services, refined, logoUrl);
  }

  private combine(
    home: PageFacts,
    pages: PageFacts[],
    contact: PageFacts | undefined,
    services: Array<{ slug: string; name: string }>,
    refined: Refined | null,
    logoUrl: string,
  ): AutofillDraft {
    const allText = pages.map((page) => page.text).join(' \n ');
    const emails = unique(pages.flatMap((page) => page.emails));
    const phones = unique([...(contact?.phones ?? []), ...pages.flatMap((page) => page.phones)]);
    const socials = Object.fromEntries(SOCIAL_KEYS.map((key) => [key, pages.map((page) => page.socials[key]).find(Boolean) ?? ''])) as Record<SocialKey, string>;

    const name = cut(refined?.name || guessName(home), 120);
    const tagline = cut(refined?.tagline || guessTagline(home, name), 160);
    const description = cut(refined && refined.description.length >= 80 ? refined.description : guessDescription(pages.filter((page) => page !== contact)), 5000);

    const knownSlugs = new Set(services.map((service) => service.slug));
    const refinedServices = (refined?.services ?? []).filter((service) => knownSlugs.has(service.slug)).slice(0, 5);
    const serviceList = validSplit(refinedServices) ? refinedServices : guessServices(allText, services);
    const industries = (refined?.industries ?? []).filter((industry) => (INDUSTRIES as readonly string[]).includes(industry)).slice(0, 10);

    const thisYear = new Date().getUTCFullYear();
    const founded = [refined?.foundedYear, home.org.foundingYear, guessFoundedYear(allText)].find(
      (year): year is number => typeof year === 'number' && year >= 1800 && year <= thisYear,
    );
    const teamSize = refined?.teamSize && isTeamSize(refined.teamSize) ? refined.teamSize : teamSizeFor(home.org.employees ?? guessHeadcount(allText));

    // Head office: structured address first, then Claude, then the city named most on the contact and home pages.
    let city = home.org.city ?? '';
    let region = home.org.region ?? '';
    let country = countryCode(home.org.country);
    if (!city && refined?.city) {
      city = refined.city;
      region ||= refined.region;
      country ||= countryCode(refined.countryCode);
    }
    if (!city) {
      const guess = guessIndianCity([contact?.text ?? '', home.text.slice(-3000), allText]);
      if (guess) ({ city, region } = guess);
    }
    if (city && !region) region = regionForCity(city);
    if (city && regionForCity(city)) country ||= 'IN';
    if (!country && (/\.in$/.test(hostOf(home.url)) || phones.some((phone) => /^\+?91/.test(phone.replace(/\s/g, ''))))) country = 'IN';

    const draft: AutofillDraft = {
      website: siteRoot(home.url),
      name,
      tagline,
      description,
      logoUrl,
      foundedYear: founded ?? null,
      teamSize,
      headquarters: { city: cut(city, 80), region: cut(region, 80), countryCode: country },
      services: serviceList,
      industries,
      contactEmail: pickEmail(emails, home.url),
      contactPhone: cut(phones[0] ?? '', 30),
      socials,
      filled: [],
    };
    const filled: string[] = [];
    if (draft.name) filled.push('name');
    if (draft.tagline) filled.push('tagline');
    if (draft.description) filled.push('description');
    if (draft.logoUrl) filled.push('logoUrl');
    if (draft.foundedYear) filled.push('foundedYear');
    if (draft.teamSize) filled.push('teamSize');
    if (draft.headquarters.city) filled.push('headquarters.city');
    if (draft.headquarters.region) filled.push('headquarters.region');
    if (draft.headquarters.countryCode) filled.push('headquarters.countryCode');
    if (draft.services.length) filled.push('services');
    if (draft.industries.length) filled.push('industries');
    if (draft.contactEmail) filled.push('contactEmail');
    if (draft.contactPhone) filled.push('contactPhone');
    for (const key of SOCIAL_KEYS) if (socials[key]) filled.push(`socials.${key}`);
    draft.filled = filled;
    return draft;
  }

  private async readPage(url: string, timeoutMs: number): Promise<PageFacts> {
    const page = await this.fetchPage(url, {
      timeoutMs: Math.max(500, timeoutMs),
      maxBytes: HTML_MAX_BYTES,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      allowTypes: HTML_TYPES,
    });
    return extractPage(decodeHtml(page.body, page.contentType), page.url);
  }

  /** Copies the logo into our own storage as a small WebP, so the profile never depends on their server. */
  private async importLogo(home: PageFacts, timeoutMs: number): Promise<string> {
    const candidates = [...home.logos.slice(0, 3), ...home.shareImages.slice(0, 1)];
    const deadline = Date.now() + timeoutMs;
    for (const url of candidates) {
      const remaining = deadline - Date.now();
      if (remaining < 300) break;
      try {
        const image = await this.fetchPage(url, { timeoutMs: remaining, maxBytes: IMAGE_MAX_BYTES, accept: 'image/*', allowTypes: IMAGE_TYPES, maxRedirects: 2 });
        let body = image.body;
        if (image.contentType.includes('svg') || /^\s*(<\?xml|<svg)/i.test(body.subarray(0, 200).toString('utf8'))) {
          // Drawn to pixels here; no scripts or links in the SVG survive.
          body = await sharp(body, { density: 288, limitInputPixels: 40_000_000 }).resize({ width: 400, height: 400, fit: 'inside' }).png().toBuffer();
        }
        const meta = await sharp(body, { limitInputPixels: 40_000_000 }).metadata();
        if ((meta.width ?? 0) < 48 || (meta.height ?? 0) < 32) continue;
        return (await this.uploads.saveImage(body, 'logo')).url;
      } catch {
        // Try the next candidate.
      }
    }
    return '';
  }

  private unreadable(error: unknown): HttpError {
    if (error instanceof HttpError) return error;
    if (!(error instanceof FetchRefused)) this.log?.('Website autofill: could not read site', error);
    const reason = error instanceof FetchRefused ? error.message : 'We could not open this website.';
    return new HttpError(422, 'WEBSITE_UNREADABLE', `${reason} Check the address, or fill in the details yourself.`);
  }
}

function pickSubpages(home: PageFacts): string[] {
  const choose = (pattern: RegExp) =>
    home.links.find((link) => pattern.test(new URL(link.href).pathname) || pattern.test(link.text))?.href;
  const picks = [choose(CONTACT), choose(ABOUT)].filter((href): href is string => Boolean(href) && href !== home.url);
  return unique(picks).slice(0, 2);
}

function validSplit(services: Array<{ slug: string; percent: number }>): boolean {
  return (
    services.length > 0 &&
    new Set(services.map((s) => s.slug)).size === services.length &&
    services.every((s) => Number.isInteger(s.percent) && s.percent >= 5 && s.percent % 5 === 0) &&
    services.reduce((sum, s) => sum + s.percent, 0) === 100
  );
}

function siteRoot(url: string): string {
  const parsed = new URL(url);
  return `${parsed.protocol}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '')}`;
}

function cut(value: string, max: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= max) return trimmed;
  const slice = trimmed.slice(0, max);
  const stop = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf(' '));
  return (stop > max * 0.6 ? slice.slice(0, stop) : slice).trim();
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}
