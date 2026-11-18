import type { QueryFilter, SortOrder } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { escapeRegex, toPage, type Page } from '../../lib/request.js';
import { SUMMARY_PROJECTION, toSummary, type CompanySummaryDto } from '../companies/company.dto.js';
import { CompanyModel, searchKeyFor, type Company } from '../companies/company.model.js';
import { INDIAN_STATES, stateBySlug, stateKeys } from './indian-states.js';

const STATES_TTL_SECONDS = 3_600;
const LIST_TTL_SECONDS = 60;

/** One service offered in one Indian state by at least one published company. Ratings come from published reviews only. */
export interface StatePlace {
  service: string;
  serviceName: string;
  state: string;
  stateSlug: string;
  companies: number;
  reviews: number;
  /** Review-weighted average of the companies' ratings, 0 when there are no reviews. */
  rating: number;
}

export const STATE_SORTS = ['recommended', 'rating', 'reviews', 'newest'] as const;

const SORTS: Record<(typeof STATE_SORTS)[number], Record<string, SortOrder>> = {
  recommended: { verified: -1, rankScore: -1, _id: -1 },
  rating: { 'rating.average': -1, 'rating.count': -1, _id: -1 },
  reviews: { 'rating.count': -1, _id: -1 },
  newest: { publishedAt: -1, _id: -1 },
};

interface StateRow {
  _id: { service: string; state: string };
  serviceName: string;
  companies: number;
  reviews: number;
  ratingSum: number;
}

/**
 * State pages for India ("Top web development companies in Rajasthan"). Kept apart from the
 * country and city places: a location belongs to a state when its city is one of that state's
 * known cities or its region names the state (see indian-states.ts). A company with offices in
 * two cities of one state counts once.
 */
export class SeoStatesService {
  constructor(private readonly cache: Cache) {}

  async statePlaces(): Promise<StatePlace[]> {
    const version = await this.cache.version('companies');
    return this.cache.wrap(`seo:states:${version}`, STATES_TTL_SECONDS, async () => {
      const rows = await CompanyModel.aggregate<StateRow>([
        { $match: { status: 'published', 'locations.countryCode': 'IN' } },
        { $project: { services: { slug: 1, name: 1 }, locations: { city: 1, region: 1, countryCode: 1 }, rating: { average: 1, count: 1 } } },
        { $unwind: '$locations' },
        { $match: { 'locations.countryCode': 'IN' } },
        { $addFields: { state: stateSwitch() } },
        { $match: { state: { $ne: null } } },
        { $group: { _id: { company: '$_id', state: '$state' }, services: { $first: '$services' }, rating: { $first: '$rating' } } },
        { $unwind: '$services' },
        {
          $group: {
            _id: { service: '$services.slug', state: '$_id.state' },
            serviceName: { $first: '$services.name' },
            companies: { $sum: 1 },
            reviews: { $sum: '$rating.count' },
            ratingSum: { $sum: { $multiply: ['$rating.average', '$rating.count'] } },
          },
        },
        { $sort: { companies: -1 } },
      ]).allowDiskUse(true);
      return rows.map((row) => ({
        service: row._id.service,
        serviceName: row.serviceName,
        state: stateBySlug(row._id.state)!.name,
        stateSlug: row._id.state,
        companies: row.companies,
        reviews: row.reviews,
        rating: row.reviews > 0 ? Math.round((row.ratingSum / row.reviews) * 10) / 10 : 0,
      }));
    });
  }

  /** Published companies offering a service in a state, in the same shape and order as the directory. Null for an unknown state. */
  async companies(query: { state: string; service: string; sort: (typeof STATE_SORTS)[number]; page: number; limit: number }): Promise<Page<CompanySummaryDto> | null> {
    const state = stateBySlug(query.state);
    if (!state) return null;
    const version = await this.cache.version('companies');
    const key = `seo:states:list:${version}:${query.state}:${query.service}:${query.sort}:${query.page}:${query.limit}`;
    return this.cache.wrap(key, LIST_TTL_SECONDS, async () => {
      const { cities, regions } = stateKeys(state);
      const filter: QueryFilter<Company> = {
        status: 'published',
        searchKeys: searchKeyFor(query.service, 'IN'),
        locations: { $elemMatch: { countryCode: 'IN', $or: [{ city: anyOf(cities) }, { region: anyOf(regions) }] } },
      };
      const [rows, total] = await Promise.all([
        CompanyModel.find(filter, SUMMARY_PROJECTION)
          .sort(SORTS[query.sort])
          .skip((query.page - 1) * query.limit)
          .limit(query.limit)
          .lean<Company[]>(),
        CompanyModel.countDocuments(filter),
      ]);
      return toPage(rows.map(toSummary), total, query.page, query.limit);
    });
  }
}

/** Case-insensitive whole-value match on any of the names, ignoring surrounding spaces. */
function anyOf(names: string[]): RegExp {
  return new RegExp(`^\\s*(?:${names.map(escapeRegex).join('|')})\\s*$`, 'i');
}

/** Aggregation expression giving a location's state slug, or null when neither its city nor its region is known. */
function stateSwitch(): Record<string, unknown> {
  const city = { $toLower: { $trim: { input: { $ifNull: ['$locations.city', ''] } } } };
  const region = { $toLower: { $trim: { input: { $ifNull: ['$locations.region', ''] } } } };
  return {
    $switch: {
      branches: INDIAN_STATES.map((state) => {
        const { cities, regions } = stateKeys(state);
        return { case: { $or: [{ $in: [city, cities] }, { $in: [region, regions] }] }, then: state.slug };
      }),
      default: null,
    },
  };
}
