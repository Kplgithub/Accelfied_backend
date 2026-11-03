import type { Cache } from '../../lib/cache.js';
import { slugify } from '../../lib/request.js';
import { CompanyModel } from '../companies/company.model.js';

const PLACES_TTL_SECONDS = 3_600;
const SITEMAP_TTL_SECONDS = 3_600;
/** Below Google's 50,000 URL limit per sitemap file. */
export const SITEMAP_PAGE_SIZE = 40_000;
/** Hard cap so the payload stays bounded as the directory grows. */
const MAX_PLACES = 50_000;

/**
 * One service offered in one country, or in one city of that country, by at
 * least one published company. Ratings are rolled up from the companies'
 * published-review ratings, so they are always real.
 */
export interface ServicePlace {
  service: string;
  serviceName: string;
  countryCode: string;
  country: string;
  /** Empty for a country-wide entry. */
  city: string;
  citySlug: string;
  companies: number;
  reviews: number;
  /** Review-weighted average of the companies' ratings, 0 when there are no reviews. */
  rating: number;
}

interface PlaceRow {
  _id: { service: string; countryCode: string; cityKey?: string };
  serviceName: string;
  country: string;
  city?: string;
  companies: number;
  reviews: number;
  ratingSum: number;
}

/**
 * Feeds the website's location landing pages ("Top web development companies
 * in Delhi") and their sitemap. Built with one aggregation per level and
 * cached, because the result only changes when listings change.
 */
export class SeoService {
  constructor(private readonly cache: Cache) {}

  async servicePlaces(): Promise<ServicePlace[]> {
    const version = await this.cache.version('companies');
    return this.cache.wrap(`seo:places:${version}`, PLACES_TTL_SECONDS, async () => {
      const [countries, cities] = await Promise.all([this.aggregate(false), this.aggregate(true)]);
      return [...countries, ...cities]
        .map((row) => toPlace(row))
        .filter((place) => !place.city || place.citySlug)
        .sort((a, b) => b.companies - a.companies || a.service.localeCompare(b.service) || a.citySlug.localeCompare(b.citySlug))
        .slice(0, MAX_PLACES);
    });
  }

  /**
   * One sitemap file worth of published profiles. Ordered oldest first, so a
   * company keeps its place in the same file as new companies are added.
   */
  async sitemapCompanies(page: number): Promise<{ items: Array<{ slug: string; updatedAt: string }>; total: number; pageSize: number }> {
    const version = await this.cache.version('companies');
    return this.cache.wrap(`seo:sitemap:companies:${version}:${page}`, SITEMAP_TTL_SECONDS, async () => {
      const [rows, total] = await Promise.all([
        CompanyModel.find({ status: 'published' }, { _id: 0, slug: 1, updatedAt: 1 })
          .sort({ publishedAt: 1, _id: 1 })
          .skip(page * SITEMAP_PAGE_SIZE)
          .limit(SITEMAP_PAGE_SIZE)
          .lean<Array<{ slug: string; updatedAt: Date }>>(),
        CompanyModel.countDocuments({ status: 'published' }),
      ]);
      return {
        items: rows.map((row) => ({ slug: row.slug, updatedAt: row.updatedAt.toISOString() })),
        total,
        pageSize: SITEMAP_PAGE_SIZE,
      };
    });
  }

  private aggregate(byCity: boolean): Promise<PlaceRow[]> {
    const placeKey = byCity
      ? { countryCode: { $toUpper: '$locations.countryCode' }, cityKey: { $toLower: { $trim: { input: '$locations.city' } } } }
      : { countryCode: { $toUpper: '$locations.countryCode' } };
    return CompanyModel.aggregate<PlaceRow>([
      { $match: { status: 'published' } },
      { $project: { services: { slug: 1, name: 1 }, locations: { city: 1, country: 1, countryCode: 1 }, rating: { average: 1, count: 1 } } },
      { $unwind: '$locations' },
      // A company with two offices in the same place counts once.
      {
        $group: {
          _id: { company: '$_id', ...placeKey },
          country: { $first: '$locations.country' },
          city: { $first: { $trim: { input: '$locations.city' } } },
          services: { $first: '$services' },
          rating: { $first: '$rating' },
        },
      },
      { $unwind: '$services' },
      {
        $group: {
          _id: { service: '$services.slug', countryCode: '$_id.countryCode', ...(byCity ? { cityKey: '$_id.cityKey' } : {}) },
          serviceName: { $first: '$services.name' },
          country: { $first: '$country' },
          ...(byCity ? { city: { $first: '$city' } } : {}),
          companies: { $sum: 1 },
          reviews: { $sum: '$rating.count' },
          ratingSum: { $sum: { $multiply: ['$rating.average', '$rating.count'] } },
        },
      },
      { $sort: { companies: -1 } },
      { $limit: MAX_PLACES },
    ]).allowDiskUse(true);
  }
}

function toPlace(row: PlaceRow): ServicePlace {
  const city = row.city ?? '';
  return {
    service: row._id.service,
    serviceName: row.serviceName,
    countryCode: row._id.countryCode,
    country: row.country,
    city,
    citySlug: city ? slugify(city) : '',
    companies: row.companies,
    reviews: row.reviews,
    rating: row.reviews > 0 ? Math.round((row.ratingSum / row.reviews) * 10) / 10 : 0,
  };
}
