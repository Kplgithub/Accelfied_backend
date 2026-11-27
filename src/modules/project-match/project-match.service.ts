import { createHash } from 'node:crypto';
import type { Cache } from '../../lib/cache.js';
import { escapeRegex, slugify } from '../../lib/request.js';
import type { CategoryService } from '../categories/category.service.js';
import { type Company, CompanyModel } from '../companies/company.model.js';
import { isPremier } from '../companies/company.dto.js';
import { type BriefReading, readBrief } from './brief-reader.js';

/**
 * "Describe your project" matching for the homepage. Reads the brief with keyword rules
 * (see brief-reader.ts), then ranks published companies on how many of those needs they meet
 * and on their approved reviews. Everything runs on our own data; nothing is sent elsewhere.
 *
 * Each search is at most two indexed queries of a bounded size, and answers are cached by
 * what was understood (not the raw text), so many differently worded briefs share one entry.
 * The cache is namespaced by the companies version, so a published or edited listing shows
 * up on the next search.
 */

export interface MatchedCompany {
  slug: string;
  name: string;
  logoUrl: string;
  city: string;
  verified: boolean;
  premier: boolean;
  hourlyRate: string;
  /** Only from published reviews; `count` is 0 when there are none. */
  rating: { average: number; count: number };
  /** Share of the brief's needs this company meets, 0-100. */
  fit: number;
  /** Plain reasons behind the fit, e.g. "Offers Mobile App Development", "Based in Pune". */
  reasons: string[];
}

export interface MatchResult {
  understood: {
    service: { slug: string; name: string } | null;
    city: string;
    state: string;
    industry: string;
    budget: string;
  };
  companies: MatchedCompany[];
  /** Directory page with every company for this service and place, for "See all". */
  browse: { service: string; city: string } | null;
}

const PROJECTION = {
  slug: 1, name: 1, logoUrl: 1, verified: 1, hourlyRate: 1, minProjectSize: 1, headquarters: 1, locations: 1,
  services: 1, industries: 1, 'rating.average': 1, 'rating.count': 1, rankScore: 1,
} as const;
const CANDIDATES = 40;
const CACHE_TTL_SECONDS = 300;
const round1 = (value: number) => Math.round(value * 10) / 10;

type Row = Pick<Company, '_id' | 'slug' | 'name' | 'logoUrl' | 'verified' | 'hourlyRate' | 'minProjectSize' | 'headquarters' | 'locations' | 'services' | 'industries' | 'rating' | 'rankScore'>;

function placeRegexes(names: string[]): RegExp[] {
  return names.map((name) => new RegExp(`^\\s*${escapeRegex(name)}\\s*$`, 'i'));
}

function inList(city: string | undefined, names: string[]): boolean {
  const key = (city ?? '').trim().toLowerCase();
  return Boolean(key) && names.some((name) => name.toLowerCase() === key);
}

export class ProjectMatchService {
  constructor(
    private readonly cache: Cache,
    private readonly categories: CategoryService,
  ) {}

  async match(brief: string, limit: number): Promise<MatchResult> {
    const services = new Map((await this.categories.listGrouped()).flatMap((group) => group.services.map((s) => [s.slug, s.name] as const)));
    const reading = readBrief(brief, new Set(services.keys()));
    const serviceName = reading.service ? (services.get(reading.service) ?? '') : '';
    const understood: MatchResult['understood'] = {
      service: reading.service ? { slug: reading.service, name: serviceName } : null,
      city: reading.place?.city ?? '',
      state: reading.place?.state?.name ?? '',
      industry: reading.industry ?? '',
      budget: reading.budgetText ?? '',
    };
    if (!reading.service && !reading.place) return { understood, companies: [], browse: null };

    const version = await this.cache.version('companies');
    const key = createHash('sha1')
      .update(JSON.stringify([reading.service, reading.place?.city, reading.place?.state?.slug, reading.industry, reading.budgetUsd, limit]))
      .digest('hex');
    const companies = await this.cache.wrap(`project-match:${version}:${key}`, CACHE_TTL_SECONDS, () => this.rank(reading, serviceName, limit));
    const browse = reading.service ? { service: reading.service, city: reading.place?.city ? slugify(reading.place.city) : '' } : null;
    return { understood, companies, browse };
  }

  private async rank(reading: BriefReading, serviceName: string, limit: number): Promise<MatchedCompany[]> {
    const base: Record<string, unknown> = { status: 'published' };
    if (reading.service) base.searchKeys = `s:${reading.service}`;
    const sort = { verified: -1, rankScore: -1, _id: -1 } as const;
    const place = reading.place;
    const near = place?.city ? place.spellings : (place?.state?.cities ?? []);

    // Companies in the named city (or state) first, then, for a service, the best of the rest of India.
    let rows: Row[] = [];
    if (near.length) {
      rows = await CompanyModel.find({ ...base, locations: { $elemMatch: { city: { $in: placeRegexes(near) } } } }, PROJECTION)
        .sort(sort)
        .limit(CANDIDATES)
        .lean<Row[]>();
    }
    if (reading.service && rows.length < limit) {
      const more = await CompanyModel.find({ ...base, _id: { $nin: rows.map((row) => row._id) } }, PROJECTION)
        .sort(sort)
        .limit(CANDIDATES)
        .lean<Row[]>();
      rows = [...rows, ...more];
    }

    const stateCities = place?.state?.cities ?? [];
    const scored = rows.map((row) => {
      const reasons: string[] = [];
      let earned = 0;
      let possible = 0;
      if (reading.service) {
        possible += 45;
        const line = row.services.find((s) => s.slug === reading.service);
        if (line) {
          // A company that puts more of its work into this service is a closer fit.
          earned += 30 + Math.round((Math.min(line.percent, 100) / 100) * 15);
          reasons.push(`Offers ${serviceName || line.name}`);
        }
      }
      if (place) {
        possible += 25;
        const cities = [row.headquarters?.city, ...row.locations.map((l) => l.city)];
        if (place.city && cities.some((c) => inList(c, place.spellings))) {
          earned += 25;
          reasons.push(`Based in ${place.city}`);
        } else if (cities.some((c) => inList(c, stateCities))) {
          earned += place.city ? 12 : 25;
          reasons.push(`In ${place.state?.name ?? 'the same state'}`);
        }
      }
      if (reading.industry) {
        possible += 10;
        if (row.industries.includes(reading.industry)) {
          earned += 10;
          reasons.push(`Works with ${reading.industry.split(/[,&]/)[0]!.trim().toLowerCase()}`);
        }
      }
      if (reading.budgetUsd !== null) {
        possible += 10;
        if ((row.minProjectSize ?? 0) <= reading.budgetUsd) {
          earned += 10;
          reasons.push('Takes projects of your size');
        }
      }
      // Approved reviews: up to 10 points from the average and how many there are. None counts as 0.
      possible += 10;
      const count = row.rating?.count ?? 0;
      if (count > 0) {
        earned += Math.round(((row.rating?.average ?? 0) / 5) * 6 + (Math.min(count, 20) / 20) * 4);
        reasons.push(`${count} approved review${count === 1 ? '' : 's'}`);
      }
      const fit = Math.min(99, Math.round((earned / possible) * 100));
      return { row, fit, reasons };
    });

    scored.sort(
      (a, b) =>
        b.fit - a.fit ||
        Number(b.row.verified === true) - Number(a.row.verified === true) ||
        (b.row.rankScore ?? 0) - (a.row.rankScore ?? 0) ||
        a.row.name.localeCompare(b.row.name),
    );

    return scored.slice(0, limit).map(({ row, fit, reasons }) => {
      const count = row.rating?.count ?? 0;
      return {
        slug: row.slug,
        name: row.name,
        logoUrl: row.logoUrl ?? '',
        city: row.headquarters?.city ?? '',
        verified: row.verified === true,
        premier: isPremier(row as Company),
        hourlyRate: row.hourlyRate,
        rating: { average: count > 0 ? round1(row.rating?.average ?? 0) : 0, count },
        fit,
        reasons: reasons.slice(0, 3),
      };
    });
  }
}
