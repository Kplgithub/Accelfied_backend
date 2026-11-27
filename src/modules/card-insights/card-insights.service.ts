import { Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { CompanyModel } from '../companies/company.model.js';
import { ReviewModel } from '../reviews/review.model.js';

/** Most companies one listing request may ask about (a directory page shows 12, a place page up to 50). */
export const MAX_CARD_IDS = 50;
const TTL_SECONDS = 600;
const QUOTE_CHARS = 320;
const MAX_NAMES = 6;

/**
 * Extra facts a listing card shows under a company, built only from published reviews and the
 * company's own profile. A field is null (or the list empty) when there is no real data for it,
 * so the card simply leaves that part out.
 */
export interface CardInsightDto {
  /** The newest published review's results, in the reviewer's own words. */
  quote: { text: string; author: string } | null;
  /** The service most of the published reviews are about. */
  topService: { name: string; reviews: number } | null;
  /** Industries the company lists on its profile. */
  industries: { count: number; names: string[] };
  /** Average cost score from published reviews (1 to 5). */
  costRating: number | null;
  /** Where the reviewing clients are based, as they wrote it. */
  clientLocations: { count: number; names: string[] };
}

interface ReviewRollup {
  _id: Types.ObjectId;
  latest: { results: string; jobTitle: string; companyName: string; industry: string; anonymous: boolean };
  services: string[];
  locations: string[];
}

const round1 = (value: number) => Math.round(value * 10) / 10;

function clip(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= QUOTE_CHARS) return clean;
  const cut = clean.slice(0, QUOTE_CHARS);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), QUOTE_CHARS - 40)).trimEnd()}…`;
}

function authorLine(latest: ReviewRollup['latest']): string {
  if (latest.anonymous) return [latest.jobTitle, latest.industry && `${latest.industry} company`].filter(Boolean).join(', ');
  return [latest.jobTitle, latest.companyName].filter(Boolean).join(', ');
}

function topService(names: string[]): CardInsightDto['topService'] {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  let best: CardInsightDto['topService'] = null;
  for (const [name, reviews] of counts) if (!best || reviews > best.reviews) best = { name, reviews };
  return best;
}

export class CardInsightsService {
  constructor(private readonly cache: Cache) {}

  /** Insights for published companies, keyed by company id. Unknown or hidden ids are left out. */
  async forCompanies(ids: string[]): Promise<Record<string, CardInsightDto>> {
    const unique = [...new Set(ids)].filter((id) => Types.ObjectId.isValid(id)).slice(0, MAX_CARD_IDS);
    if (!unique.length) return {};
    const result: Record<string, CardInsightDto> = {};
    const missing: string[] = [];
    const cached = await Promise.all(unique.map((id) => this.cache.get<CardInsightDto>(`card-insights:${id}`)));
    unique.forEach((id, index) => {
      const hit = cached[index];
      if (hit) result[id] = hit;
      else missing.push(id);
    });
    if (missing.length) {
      const fresh = await this.load(missing);
      for (const [id, insight] of Object.entries(fresh)) {
        result[id] = insight;
        await this.cache.set(`card-insights:${id}`, insight, TTL_SECONDS);
      }
    }
    return result;
  }

  private async load(ids: string[]): Promise<Record<string, CardInsightDto>> {
    const objectIds = ids.map((id) => new Types.ObjectId(id));
    const [companies, rollups] = await Promise.all([
      CompanyModel.find({ _id: { $in: objectIds }, status: 'published' }, { industries: 1, 'rating.count': 1, 'rating.cost': 1 }).lean<
        Array<{ _id: Types.ObjectId; industries?: string[]; rating?: { count?: number; cost?: number } }>
      >(),
      ReviewModel.aggregate<ReviewRollup>([
        { $match: { companyId: { $in: objectIds }, status: 'published' } },
        { $sort: { publishedAt: -1, _id: -1 } },
        {
          $group: {
            _id: '$companyId',
            latest: {
              $first: {
                results: '$content.results',
                jobTitle: '$reviewer.jobTitle',
                companyName: '$reviewer.companyName',
                industry: '$reviewer.industry',
                anonymous: '$reviewer.anonymous',
              },
            },
            services: { $push: '$project.serviceName' },
            locations: { $addToSet: '$reviewer.location' },
          },
        },
      ]),
    ]);
    const byCompany = new Map(rollups.map((row) => [row._id.toString(), row]));
    const out: Record<string, CardInsightDto> = {};
    for (const company of companies) {
      const id = company._id.toString();
      const rollup = byCompany.get(id);
      const industries = (company.industries ?? []).filter(Boolean);
      const locations = (rollup?.locations ?? []).map((place) => place.trim()).filter(Boolean).sort();
      const reviewCount = company.rating?.count ?? 0;
      out[id] = {
        quote: rollup?.latest.results ? { text: clip(rollup.latest.results), author: authorLine(rollup.latest) } : null,
        topService: rollup ? topService(rollup.services.filter(Boolean)) : null,
        industries: { count: industries.length, names: industries.slice(0, MAX_NAMES) },
        costRating: reviewCount > 0 && company.rating?.cost ? round1(company.rating.cost) : null,
        clientLocations: { count: locations.length, names: locations.slice(0, MAX_NAMES) },
      };
    }
    return out;
  }
}
