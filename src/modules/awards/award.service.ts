import type { PipelineStage } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { CompanyModel } from '../companies/company.model.js';

/**
 * "Top {service} company" awards, earned from published reviews only.
 *
 * A company qualifies for a service when that service is at least `minServiceShare`
 * percent of its work and it has `minReviews` or more published reviews averaging
 * `minRating` or higher. Qualifying companies are ranked by the same Bayesian
 * rankScore the directory uses; the top `topN` per service and city, and per service
 * and country, get the award. Nothing here is paid for or set by hand.
 */
export const AWARD_RULES = { minReviews: 5, minRating: 4.5, minServiceShare: 20, topN: 10 } as const;

export interface CompanyAward {
  service: string;
  serviceName: string;
  scope: 'city' | 'country';
  /** City name as the company typed it (first seen), empty for country awards. */
  city: string;
  countryCode: string;
  /** 1-based position among qualifying companies in this service and place. */
  rank: number;
  year: number;
}

const TTL_SECONDS = 3_600;
/** In-process copy so a server without Redis does not run the aggregate on every request. */
const MEMO_MS = 2 * 60_000;

interface AwardRow {
  _id: { service: string; city?: string; countryCode: string };
  serviceName: string;
  city?: string;
  slugs: string[];
}

/** Calendar year in India Standard Time, the year printed on awards. */
export function awardYear(now = new Date()): number {
  return new Date(now.getTime() + 330 * 60_000).getUTCFullYear();
}

export class AwardService {
  private memo: { version: string; at: number; bySlug: Map<string, CompanyAward[]> } | null = null;

  constructor(private readonly cache: Cache) {}

  async forCompany(slug: string): Promise<CompanyAward[]> {
    const bySlug = await this.all();
    return bySlug.get(slug) ?? [];
  }

  private async all(): Promise<Map<string, CompanyAward[]>> {
    const version = String(await this.cache.version('companies'));
    if (this.memo && this.memo.version === version && Date.now() - this.memo.at < MEMO_MS) return this.memo.bySlug;
    const entries = await this.cache.wrap(`awards:${version}:${awardYear()}`, TTL_SECONDS, () => this.compute());
    const bySlug = new Map(entries);
    this.memo = { version, at: Date.now(), bySlug };
    return bySlug;
  }

  private async compute(): Promise<Array<[string, CompanyAward[]]>> {
    const year = awardYear();
    // round(average, 1) >= 4.5, matching how ratings are shown.
    const minAverage = AWARD_RULES.minRating - 0.05;
    const base: PipelineStage[] = [
      { $match: { status: 'published', 'rating.count': { $gte: AWARD_RULES.minReviews }, 'rating.average': { $gte: minAverage } } },
      { $project: { slug: 1, rankScore: 1, services: 1, locations: { city: 1, countryCode: 1 } } },
      { $unwind: '$services' },
      { $match: { 'services.percent': { $gte: AWARD_RULES.minServiceShare } } },
      { $unwind: '$locations' },
      {
        $project: {
          slug: 1,
          rankScore: 1,
          service: '$services.slug',
          serviceName: '$services.name',
          city: { $trim: { input: '$locations.city' } },
          cityKey: { $toLower: { $trim: { input: '$locations.city' } } },
          countryCode: { $toUpper: '$locations.countryCode' },
        },
      },
    ];
    const ranked = (groupId: Record<string, string>, dedupeId: Record<string, string>): PipelineStage.FacetPipelineStage[] => [
      // A company with two offices in one place counts once.
      { $group: { _id: { company: '$_id', ...dedupeId }, slug: { $first: '$slug' }, rankScore: { $first: '$rankScore' }, serviceName: { $first: '$serviceName' }, city: { $first: '$city' } } },
      { $sort: { rankScore: -1 as const, '_id.company': -1 as const } },
      { $group: { _id: groupId, serviceName: { $first: '$serviceName' }, city: { $first: '$city' }, slugs: { $push: '$slug' } } },
      { $project: { serviceName: 1, city: 1, slugs: { $slice: ['$slugs', AWARD_RULES.topN] } } },
    ];
    const [result] = await CompanyModel.aggregate<{ city: AwardRow[]; country: AwardRow[] }>([
      ...base,
      {
        $facet: {
          city: ranked({ service: '$_id.service', city: '$_id.cityKey', countryCode: '$_id.countryCode' }, { service: '$service', cityKey: '$cityKey', countryCode: '$countryCode' }),
          country: ranked({ service: '$_id.service', countryCode: '$_id.countryCode' }, { service: '$service', countryCode: '$countryCode' }),
        },
      },
    ]).allowDiskUse(true);

    const bySlug = new Map<string, CompanyAward[]>();
    const add = (rows: AwardRow[], scope: CompanyAward['scope']) => {
      for (const row of rows) {
        row.slugs.forEach((slug, index) => {
          const award: CompanyAward = {
            service: row._id.service,
            serviceName: row.serviceName,
            scope,
            city: scope === 'city' ? (row.city ?? '') : '',
            countryCode: row._id.countryCode,
            rank: index + 1,
            year,
          };
          const list = bySlug.get(slug) ?? [];
          list.push(award);
          bySlug.set(slug, list);
        });
      }
    };
    add(result?.country ?? [], 'country');
    add(result?.city ?? [], 'city');
    for (const list of bySlug.values()) {
      // Country awards first, then the best rank, then by name for a stable order.
      list.sort((a, b) => (a.scope === b.scope ? 0 : a.scope === 'country' ? -1 : 1) || a.rank - b.rank || a.serviceName.localeCompare(b.serviceName));
    }
    return [...bySlug.entries()];
  }
}
