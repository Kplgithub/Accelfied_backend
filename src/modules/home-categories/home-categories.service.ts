import type { Cache } from '../../lib/cache.js';
import type { CategoryService } from '../categories/category.service.js';
import { SUMMARY_PROJECTION, toSummary, type CompanySummaryDto } from '../companies/company.dto.js';
import { CompanyModel, searchKeyFor, type Company } from '../companies/company.model.js';
import type { HomeShowcaseService } from '../home-showcase/home-showcase.service.js';

const CACHE_KEY = 'home:top-categories';
const TTL_SECONDS = 300;
/** Most tabs in the home page "top rated" section. */
export const MAX_TABS = 10;
/** Companies in one tab: one full row of cards. */
export const PER_TAB = 3;
/** A category added automatically needs this many live companies, so no tab looks half empty. */
export const MIN_COMPANIES = PER_TAB;
/** Counting stops here: past this, the order between busy categories no longer matters. */
const COUNT_CAP = 500;

export interface TopCategoryDto {
  service: string;
  name: string;
  companies: CompanySummaryDto[];
}

interface Candidate extends TopCategoryDto {
  group: string;
  reviewed: number;
  popular: boolean;
}

/**
 * Tabs for the home page "top rated" section, across many kinds of service. The categories our
 * team picked in the admin panel come first; the rest are filled from services that have enough
 * live companies, taking turns between service groups (development, design, marketing, IT and so
 * on) so the tabs cover different industries. Inside a tab, companies with approved reviews come
 * first. Only live companies that really list the service are shown, and every rating and review
 * count is the company's own published-review figure.
 */
export class HomeCategoriesService {
  constructor(
    private readonly cache: Cache,
    private readonly categories: CategoryService,
    private readonly showcase: HomeShowcaseService,
  ) {}

  list(): Promise<{ heading: string; categories: TopCategoryDto[] }> {
    return this.cache.wrap(CACHE_KEY, TTL_SECONDS, async () => {
      const settings = (await this.showcase.settings()).topRated;
      if (!settings.enabled) return { heading: settings.heading, categories: [] };

      const groups = await this.categories.listGrouped();
      const services = groups.flatMap((group) => group.services.map((service) => ({ ...service, group: group.slug })));
      const bySlug = new Map(services.map((service) => [service.slug, service]));

      // 1. What the team picked, in their order. Pinned companies must offer that service.
      const chosen = settings.categories.filter((entry) => bySlug.has(entry.service)).slice(0, MAX_TABS);
      const picked = await Promise.all(
        chosen.map(async (entry) => ({
          service: entry.service,
          name: entry.label || bySlug.get(entry.service)!.name,
          companies: await this.companiesFor(entry.service, entry.companies),
        })),
      );
      const result: TopCategoryDto[] = picked.filter((entry) => entry.companies.length > 0);
      if (result.length >= MAX_TABS) return { heading: settings.heading, categories: result };

      // 2. Fill the rest from every other service with enough live companies.
      const taken = new Set(chosen.map((entry) => entry.service));
      const candidates = (
        await Promise.all(
          services
            .filter((service) => !taken.has(service.slug))
            .map(async (service): Promise<Candidate> => {
              const [companies, reviewed] = await Promise.all([this.companiesFor(service.slug, []), this.reviewedCount(service.slug)]);
              return { service: service.slug, name: service.name, companies, group: service.group, reviewed, popular: service.popular };
            }),
        )
      ).filter((candidate) => candidate.companies.length >= MIN_COMPANIES);

      for (const candidate of pickAcrossGroups(candidates, groups.map((group) => group.slug), MAX_TABS - result.length)) {
        result.push({ service: candidate.service, name: candidate.name, companies: candidate.companies });
      }
      return { heading: settings.heading, categories: result };
    });
  }

  /**
   * At least PER_TAB live companies (when that many exist) that list the service: pinned ones first (in the admin's order),
   * then the best-ranked companies with approved reviews, then the best-ranked new listings.
   */
  private async companiesFor(service: string, pinned: string[]): Promise<CompanySummaryDto[]> {
    const key = searchKeyFor(service)!;
    const out: Company[] = [];
    if (pinned.length) {
      const rows = await CompanyModel.find({ slug: { $in: pinned }, status: 'published', searchKeys: key }, SUMMARY_PROJECTION).lean<Company[]>();
      const bySlug = new Map(rows.map((row) => [row.slug, row]));
      for (const slug of pinned) {
        const row = bySlug.get(slug);
        if (row) out.push(row);
      }
    }
    // Every pinned company that still qualifies stays (the admin allows up to six), else one row.
    const size = Math.max(PER_TAB, out.length);
    const fill = async (extra: Record<string, unknown>) => {
      if (out.length >= size) return;
      const seen = out.map((row) => row._id);
      const rows = await CompanyModel.find({ status: 'published', searchKeys: key, _id: { $nin: seen }, ...extra }, SUMMARY_PROJECTION)
        .sort({ verified: -1, rankScore: -1, _id: -1 })
        .limit(size - out.length)
        .lean<Company[]>();
      out.push(...rows);
    };
    await fill({ 'rating.count': { $gt: 0 } });
    await fill({});
    return out.map(toSummary);
  }

  private reviewedCount(service: string): Promise<number> {
    return CompanyModel.countDocuments({ status: 'published', searchKeys: searchKeyFor(service), 'rating.count': { $gt: 0 } }, { limit: COUNT_CAP });
  }
}

/**
 * Takes turns between service groups so the tabs span different industries. Inside a group the
 * service with the most reviewed companies goes first, then the team's "popular" services.
 */
export function pickAcrossGroups<T extends { group: string; reviewed: number; popular: boolean }>(candidates: T[], groupOrder: string[], limit: number): T[] {
  if (limit <= 0) return [];
  const queues = new Map<string, T[]>();
  for (const candidate of candidates) {
    const queue = queues.get(candidate.group) ?? [];
    queue.push(candidate);
    queues.set(candidate.group, queue);
  }
  for (const queue of queues.values()) queue.sort((a, b) => b.reviewed - a.reviewed || Number(b.popular) - Number(a.popular));
  const rank = (group: string) => {
    const index = groupOrder.indexOf(group);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  // Groups with more reviewed companies lead each round.
  const order = [...queues.keys()].sort((a, b) => queues.get(b)![0]!.reviewed - queues.get(a)![0]!.reviewed || rank(a) - rank(b));
  const picked: T[] = [];
  while (picked.length < limit) {
    let added = false;
    for (const group of order) {
      const next = queues.get(group)!.shift();
      if (!next) continue;
      picked.push(next);
      added = true;
      if (picked.length >= limit) break;
    }
    if (!added) break;
  }
  return picked;
}
