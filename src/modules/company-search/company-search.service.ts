import type { Cache } from '../../lib/cache.js';
import { CompanyModel } from '../companies/company.model.js';

/**
 * Typeahead search for companies by name, used by the website's search boxes.
 *
 * Two indexed passes, so it stays fast with millions of listings:
 * 1. Names that start with what was typed, through a case-insensitive
 *    (collation) index on `name`. The range `[q, q + U+FFFF)` is an index
 *    range scan: U+FFFF has the highest weight in the Unicode collation, so
 *    it closes off every name that starts with `q`.
 * 2. When that leaves room, whole words anywhere in the name, through the
 *    existing `company_text` index.
 * Answers are cached for a short while, so popular prefixes skip MongoDB.
 */
export const NAME_COLLATION = { locale: 'en', strength: 2 } as const;

// Declared here with the feature it serves; `npm run db:indexes` (and tests)
// sync it like every other index on the companies collection.
CompanyModel.schema.index({ status: 1, name: 1 }, { collation: NAME_COLLATION, name: 'company_name_prefix' });

export interface CompanySuggestion {
  slug: string;
  name: string;
  logoUrl: string;
  city: string;
  country: string;
  verified: boolean;
  /** Only from published reviews; `count` is 0 when there are none. */
  rating: { average: number; count: number };
}

const PROJECTION = { slug: 1, name: 1, logoUrl: 1, verified: 1, headquarters: 1, 'rating.average': 1, 'rating.count': 1, rankScore: 1 } as const;
const PREFIX_SCAN = 40;
const CACHE_TTL_SECONDS = 120;
const MAX_QUERY = 60;

interface Row {
  _id: unknown;
  slug: string;
  name: string;
  logoUrl?: string;
  verified?: boolean;
  headquarters?: { city?: string; country?: string };
  rating?: { average?: number; count?: number };
  rankScore?: number;
}

/** Trims, folds runs of spaces and drops control characters. Returns '' for unusable input. */
export function normaliseQuery(input: string): string {
  return input
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUERY);
}

function toSuggestion(row: Row): CompanySuggestion {
  const count = row.rating?.count ?? 0;
  return {
    slug: row.slug,
    name: row.name,
    logoUrl: row.logoUrl ?? '',
    city: row.headquarters?.city ?? '',
    country: row.headquarters?.country ?? '',
    verified: row.verified === true,
    rating: { average: count > 0 ? Math.round((row.rating?.average ?? 0) * 10) / 10 : 0, count },
  };
}

export class CompanySearchService {
  constructor(private readonly cache: Cache) {}

  async suggest(rawQuery: string, limit: number): Promise<CompanySuggestion[]> {
    const q = normaliseQuery(rawQuery);
    if (!q) return [];
    return this.cache.wrap(`company-suggest:${limit}:${q.toLowerCase()}`, CACHE_TTL_SECONDS, () => this.load(q, limit));
  }

  private async load(q: string, limit: number): Promise<CompanySuggestion[]> {
    // Alphabetical prefix matches, then the best ranked of them first.
    const prefix = await CompanyModel.find({ status: 'published', name: { $gte: q, $lt: `${q}\uffff` } }, PROJECTION)
      .collation(NAME_COLLATION)
      .sort({ name: 1 })
      .limit(PREFIX_SCAN)
      .lean<Row[]>();
    prefix.sort((a, b) => Number(b.verified === true) - Number(a.verified === true) || (b.rankScore ?? 0) - (a.rankScore ?? 0) || a.name.localeCompare(b.name));
    const results = prefix.slice(0, limit);
    if (results.length >= limit) return results.map(toSuggestion);

    // Whole words inside the name ("ocean" finds "Blue Ocean Labs"). Only words of 3+ letters, so
    // a short half-typed word does not run a broad text search on every key press.
    const words = q.split(' ').filter((word) => word.length >= 3);
    if (words.length) {
      const seen = new Set(results.map((row) => String(row._id)));
      const text = await CompanyModel.find(
        { $text: { $search: words.map((word) => word.replace(/["\\-]/g, '')).join(' ') }, status: 'published' },
        { ...PROJECTION, score: { $meta: 'textScore' } },
      )
        .sort({ score: { $meta: 'textScore' }, rankScore: -1 })
        .limit(limit + seen.size)
        .lean<Row[]>();
      for (const row of text) {
        if (results.length >= limit) break;
        if (!seen.has(String(row._id))) results.push(row);
      }
    }
    return results.map(toSuggestion);
  }
}
