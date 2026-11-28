import { createHash } from 'node:crypto';
import type { QueryFilter, SortOrder, Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import type { WebsiteNotifier } from '../../lib/website.js';
import { conflict, HttpError, notFound } from '../../lib/errors.js';
import { bigramRegex, fuzzyScore } from '../company-search/company-search.service.js';
import { escapeRegex, slugify, toPage, type Page } from '../../lib/request.js';
import type { CategoryService } from '../categories/category.service.js';
import { BUDGET_UPPER_BOUND } from '../shared/constants.js';
import { SUMMARY_PROJECTION, toProfile, toSummary, type CompanyProfileDto, type CompanySummaryDto } from './company.dto.js';
import { buildSearchKeys, CompanyModel, searchKeyFor, type Company, type CompanyStatus } from './company.model.js';
import type { CompanyApplicationBody, ListCompaniesQuery, PortfolioItemBody, TeamMemberBody, UpdateOwnCompanyBody } from './company.schemas.js';
import type { UserDto } from '../auth/auth.dto.js';
import { UserModel } from '../auth/user.model.js';
import type { NotificationService } from '../notifications/notification.service.js';

const LIST_TTL_SECONDS = 60;
const PROFILE_TTL_SECONDS = 300;
const FACET_TTL_SECONDS = 600;
const MAX_PORTFOLIO_ITEMS = 24;
const MAX_TEAM_MEMBERS = 30;

/** Prior used by the Bayesian ranking: a company with few reviews is pulled toward the mean. */
const RANK_PRIOR_WEIGHT = 5;
const RANK_PRIOR_MEAN = 4;

const SORTS: Record<Exclude<ListCompaniesQuery['sort'], never>, Record<string, SortOrder>> = {
  // Verified companies are listed above the rest, then by rating.
  recommended: { verified: -1, rankScore: -1, _id: -1 },
  rating: { 'rating.average': -1, 'rating.count': -1, _id: -1 },
  reviews: { 'rating.count': -1, _id: -1 },
  newest: { publishedAt: -1, _id: -1 },
};

export interface CountryFacet {
  countryCode: string;
  country: string;
  count: number;
}

export class CompanyService {
  constructor(
    private readonly cache: Cache,
    private readonly categories: CategoryService,
    private readonly website: WebsiteNotifier,
    private readonly notify?: NotificationService,
  ) {}

  async list(query: ListCompaniesQuery): Promise<Page<CompanySummaryDto>> {
    const version = await this.cache.version('companies');
    const key = `companies:list:${version}:${hashKey(query)}`;
    return this.cache.wrap(key, LIST_TTL_SECONDS, async () => {
      const filter = buildFilter(query);
      const skip = (query.page - 1) * query.limit;
      const projection: Record<string, unknown> = { ...SUMMARY_PROJECTION };
      let sort: Record<string, SortOrder | { $meta: 'textScore' }> = SORTS[query.sort];
      if (query.q && query.sort === 'recommended') {
        projection.score = { $meta: 'textScore' };
        sort = { score: { $meta: 'textScore' }, verified: -1, rankScore: -1, _id: -1 };
      }
      const [rows, total] = await Promise.all([
        CompanyModel.find(filter, projection).sort(sort).skip(skip).limit(query.limit).lean<Company[]>(),
        CompanyModel.countDocuments(filter),
      ]);
      if (total === 0 && query.q && query.page === 1) {
        const cleanQ = query.q.replace(/[^a-z0-9 ]/gi, '').trim();
        const pattern = cleanQ.length >= 3 ? bigramRegex(cleanQ) : null;
        if (pattern) {
          const { $text: _text, ...baseFilter } = filter;
          const candidates = await CompanyModel.find({ ...baseFilter, name: pattern }, SUMMARY_PROJECTION)
            .sort({ verified: -1, rankScore: -1 })
            .limit(200)
            .lean<Company[]>();
          const maxDist = cleanQ.length <= 4 ? 1 : cleanQ.length <= 8 ? 2 : 3;
          const matched = candidates
            .map((row) => ({ row, dist: fuzzyScore(cleanQ, row.name) }))
            .filter((item) => item.dist <= maxDist)
            .sort((a, b) => a.dist - b.dist || Number(b.row.verified === true) - Number(a.row.verified === true) || (b.row.rankScore ?? 0) - (a.row.rankScore ?? 0))
            .map((item) => item.row);
          if (matched.length) return toPage(matched.slice(0, query.limit).map(toSummary), matched.length, 1, query.limit);
        }
      }
      return toPage(rows.map(toSummary), total, query.page, query.limit);
    });
  }

  async getPublished(slug: string): Promise<CompanyProfileDto> {
    const profile = await this.cache.wrap(`companies:profile:${slug}`, PROFILE_TTL_SECONDS, async () => {
      const company = await CompanyModel.findOne(
        { slug, status: 'published' },
        { contact: 0, applicant: 0 },
      ).lean<Company>();
      return company ? toProfile(company) : null;
    });
    if (!profile) throw notFound('Company not found');
    return profile;
  }

  async getIdBySlug(slug: string): Promise<Types.ObjectId> {
    const company = await CompanyModel.findOne({ slug, status: 'published' }, { _id: 1 }).lean<{ _id: Types.ObjectId }>();
    if (!company) throw notFound('Company not found');
    return company._id;
  }

  async publishedSlugs(): Promise<Array<{ slug: string; updatedAt: string }>> {
    const rows = await CompanyModel.find({ status: 'published' }, { _id: 0, slug: 1, updatedAt: 1 })
      .sort({ publishedAt: -1 })
      .limit(50_000)
      .lean<Array<{ slug: string; updatedAt: Date }>>();
    return rows.map((row) => ({ slug: row.slug, updatedAt: row.updatedAt.toISOString() }));
  }

  async countryFacets(service?: string): Promise<CountryFacet[]> {
    const version = await this.cache.version('companies');
    return this.cache.wrap(`companies:facets:countries:${version}:${service ?? 'all'}`, FACET_TTL_SECONDS, async () => {
      const match: QueryFilter<Company> = { status: 'published' };
      if (service) match.searchKeys = searchKeyFor(service);
      return CompanyModel.aggregate<CountryFacet>([
        { $match: match },
        { $unwind: '$locations' },
        { $group: { _id: { companyId: '$_id', code: '$locations.countryCode' }, country: { $first: '$locations.country' } } },
        { $group: { _id: '$_id.code', country: { $first: '$country' }, count: { $sum: 1 } } },
        { $sort: { count: -1, _id: 1 } },
        { $limit: 100 },
        { $project: { _id: 0, countryCode: '$_id', country: 1, count: 1 } },
      ]);
    });
  }

  async stats(): Promise<{ companies: number; reviews: number }> {
    return this.cache.wrap('companies:stats', FACET_TTL_SECONDS, async () => {
      const [row] = await CompanyModel.aggregate<{ companies: number; reviews: number }>([
        { $match: { status: 'published' } },
        { $group: { _id: null, companies: { $sum: 1 }, reviews: { $sum: '$rating.count' } } },
        { $project: { _id: 0, companies: 1, reviews: 1 } },
      ]);
      return row ?? { companies: 0, reviews: 0 };
    });
  }

  async apply(body: CompanyApplicationBody, owner: UserDto): Promise<{ id: string; slug: string; status: CompanyStatus }> {
    if (await CompanyModel.exists({ ownerId: owner.id, status: { $ne: 'rejected' } })) {
      throw conflict('Your account already manages a company listing');
    }
    const services = await Promise.all(
      body.services.map(async (service) => {
        const name = await this.categories.nameOf(service.slug);
        if (!name) throw new HttpError(400, 'VALIDATION_ERROR', `Unknown service: ${service.slug}`);
        return { slug: service.slug, name, percent: service.percent };
      }),
    );

    const website = normaliseWebsite(body.website);
    const duplicate = await CompanyModel.exists({ website, status: { $ne: 'rejected' } });
    if (duplicate) throw conflict('A company with this website is already listed or under review');

    const slug = await this.uniqueSlug(body.name);
    const locations = [body.headquarters, ...body.otherLocations];
    const company = await CompanyModel.create({
      slug,
      name: body.name,
      tagline: body.tagline,
      description: body.description,
      website,
      logoUrl: body.logoUrl,
      foundedYear: body.foundedYear,
      teamSize: body.teamSize,
      hourlyRate: body.hourlyRate,
      minProjectSize: body.minProjectSize,
      headquarters: body.headquarters,
      locations,
      searchKeys: buildSearchKeys(services, locations),
      services: services.sort((a, b) => b.percent - a.percent),
      industries: body.industries,
      contact: { email: body.contactEmail, phone: body.contactPhone },
      ownerId: owner.id,
      applicant: { name: `${owner.firstName} ${owner.lastName}`, email: owner.email, jobTitle: body.applicant.jobTitle },
      status: 'pending',
    });
    return { id: company._id.toString(), slug: company.slug, status: company.status };
  }

  /** The newest listing an account manages, in any status. */
  async getOwned(ownerId: string): Promise<OwnedCompanyDto | null> {
    const company = await CompanyModel.findOne({ ownerId }).sort({ createdAt: -1 }).lean<Company>();
    return company ? toOwned(company) : null;
  }

  async getOwnedId(ownerId: string): Promise<Types.ObjectId | null> {
    const company = await CompanyModel.findOne({ ownerId, status: { $ne: 'rejected' } }, { _id: 1 })
      .sort({ createdAt: -1 })
      .lean<{ _id: Types.ObjectId }>();
    return company?._id ?? null;
  }

  async ownerOf(companyId: Types.ObjectId): Promise<string | null> {
    const company = await CompanyModel.findById(companyId, { ownerId: 1 }).lean<{ ownerId?: Types.ObjectId }>();
    return company?.ownerId?.toString() ?? null;
  }

  async updateOwned(ownerId: string, body: UpdateOwnCompanyBody): Promise<OwnedCompanyDto> {
    const company = await CompanyModel.findOneAndUpdate(
      { ownerId, status: { $ne: 'rejected' } },
      {
        $set: {
          tagline: body.tagline,
          description: body.description,
          logoUrl: body.logoUrl,
          'contact.email': body.contactEmail,
          'contact.phone': body.contactPhone,
          clients: body.clients,
          ...(body.socials ? { socials: body.socials } : {}),
        },
      },
      { sort: { createdAt: -1 }, returnDocument: 'after' },
    ).lean<Company>();
    if (!company) throw notFound('You do not have a company listing yet');
    await this.invalidate(company.slug);
    return toOwned(company);
  }

  async addPortfolioItem(ownerId: string, item: PortfolioItemBody): Promise<OwnedCompanyDto> {
    if (item.serviceSlug && !(await this.categories.exists(item.serviceSlug))) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Unknown service');
    }
    const company = await CompanyModel.findOneAndUpdate(
      { ownerId, status: { $ne: 'rejected' }, [`portfolio.${MAX_PORTFOLIO_ITEMS - 1}`]: { $exists: false } },
      { $push: { portfolio: item } },
      { sort: { createdAt: -1 }, returnDocument: 'after' },
    ).lean<Company>();
    if (!company) throw new HttpError(400, 'VALIDATION_ERROR', `You can add up to ${MAX_PORTFOLIO_ITEMS} portfolio items`);
    await this.invalidate(company.slug);
    return toOwned(company);
  }

  async removePortfolioItem(ownerId: string, itemId: string): Promise<OwnedCompanyDto> {
    const company = await CompanyModel.findOneAndUpdate(
      { ownerId, status: { $ne: 'rejected' } },
      { $pull: { portfolio: { _id: itemId } } },
      { sort: { createdAt: -1 }, returnDocument: 'after' },
    ).lean<Company>();
    if (!company) throw notFound('You do not have a company listing yet');
    await this.invalidate(company.slug);
    return toOwned(company);
  }

  async addTeamMember(ownerId: string, member: TeamMemberBody): Promise<OwnedCompanyDto> {
    const company = await CompanyModel.findOneAndUpdate(
      { ownerId, status: { $ne: 'rejected' }, [`team.${MAX_TEAM_MEMBERS - 1}`]: { $exists: false } },
      { $push: { team: member } },
      { sort: { createdAt: -1 }, returnDocument: 'after' },
    ).lean<Company>();
    if (!company) throw new HttpError(400, 'VALIDATION_ERROR', `You can add up to ${MAX_TEAM_MEMBERS} team members`);
    await this.invalidate(company.slug);
    return toOwned(company);
  }

  async removeTeamMember(ownerId: string, memberId: string): Promise<OwnedCompanyDto> {
    const company = await CompanyModel.findOneAndUpdate(
      { ownerId, status: { $ne: 'rejected' } },
      { $pull: { team: { _id: memberId } } },
      { sort: { createdAt: -1 }, returnDocument: 'after' },
    ).lean<Company>();
    if (!company) throw notFound('You do not have a company listing yet');
    await this.invalidate(company.slug);
    return toOwned(company);
  }

  /** Hands a listing to a new owner after our team approved their claim. */
  async transferOwnership(companyId: Types.ObjectId, ownerId: Types.ObjectId): Promise<void> {
    const company = await CompanyModel.findOneAndUpdate({ _id: companyId }, { $set: { ownerId } }, { projection: { slug: 1 } }).lean<{ slug: string }>();
    if (company) await this.invalidate(company.slug);
  }

  /** The Verified badge follows the paid plan; billing turns it on and off. */
  async setVerified(companyId: Types.ObjectId, verified: boolean): Promise<void> {
    const company = await CompanyModel.findOneAndUpdate({ _id: companyId, verified: !verified }, { $set: { verified } }, { projection: { slug: 1, name: 1, ownerId: 1, contact: 1 } }).lean<Company>();
    if (!company) return;
    await this.invalidate(company.slug);
    // Only the change from off to on sends the email, so it goes out once per badge.
    if (verified && this.notify) {
      const owner = await this.ownerContact(company);
      if (owner) this.notify.companyVerified(owner, company.name, company.slug);
    }
  }

  async summaryForAdmin(companyId: Types.ObjectId): Promise<{ slug: string; name: string; website: string } | null> {
    return CompanyModel.findById(companyId, { _id: 0, slug: 1, name: 1, website: 1 }).lean<{ slug: string; name: string; website: string }>();
  }

  /** `countryCode` is the head office's, the first hint for which currency to show the company. */
  async ownedBasics(ownerId: string): Promise<{ _id: Types.ObjectId; name: string; status: CompanyStatus; verified: boolean; countryCode: string | null } | null> {
    const row = await CompanyModel.findOne({ ownerId, status: { $ne: 'rejected' } }, { name: 1, status: 1, verified: 1, 'headquarters.countryCode': 1 })
      .sort({ createdAt: -1 })
      .lean<{ _id: Types.ObjectId; name: string; status: CompanyStatus; verified: boolean; headquarters?: { countryCode?: string } }>();
    if (!row) return null;
    const { headquarters, ...basics } = row;
    return { ...basics, countryCode: headquarters?.countryCode?.toUpperCase() ?? null };
  }

  async listByStatus(status: CompanyStatus, page: number, limit: number): Promise<Page<Company>> {
    const filter = { status };
    const [rows, total] = await Promise.all([
      CompanyModel.find(filter)
        .sort({ createdAt: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<Company[]>(),
      CompanyModel.countDocuments(filter),
    ]);
    return toPage(rows, total, page, limit);
  }

  async setStatus(id: string, status: CompanyStatus, verified?: boolean, note = ''): Promise<void> {
    const update: Partial<Company> = { status };
    if (verified !== undefined) update.verified = verified;
    const company = await CompanyModel.findById(id, { slug: 1, name: 1, status: 1, publishedAt: 1, ownerId: 1, contact: 1 }).lean<Company>();
    if (!company) throw notFound('Company not found');
    if (status === 'published' && !company.publishedAt) update.publishedAt = new Date();
    await CompanyModel.updateOne({ _id: id }, { $set: update });
    await this.invalidate(company.slug);
    if (status !== company.status && status !== 'pending') {
      const owner = await this.ownerContact(company);
      if (owner) this.notify?.listingDecision(owner, company.name, company.slug, status, note);
    }
  }

  /** Who hears about a listing: its owner's account, or the listing's contact email if it has no owner. */
  async ownerContact(company: { ownerId?: Types.ObjectId | null; contact?: { email?: string } | null }): Promise<{ email: string; firstName?: string } | null> {
    if (company.ownerId) {
      const user = await UserModel.findById(company.ownerId, { email: 1, firstName: 1 }).lean<{ email: string; firstName: string }>();
      if (user) return user;
    }
    return company.contact?.email ? { email: company.contact.email } : null;
  }

  async ownerContactById(companyId: Types.ObjectId): Promise<{ email: string; firstName?: string } | null> {
    const company = await CompanyModel.findById(companyId, { ownerId: 1, contact: 1 }).lean<Company>();
    return company ? this.ownerContact(company) : null;
  }

  /**
   * Rebuild a company's rating from its published reviews. Called whenever a
   * review is published, rejected or removed, so the shown numbers always match
   * the reviews on the page.
   */
  async recomputeRating(companyId: Types.ObjectId, reviews: ReviewRatingSource): Promise<void> {
    const stats = await reviews.aggregateForCompany(companyId);
    const count = stats?.count ?? 0;
    const average = stats?.average ?? 0;
    const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const bucket of stats?.buckets ?? []) {
      if (bucket.star >= 1 && bucket.star <= 5) distribution[bucket.star as 1 | 2 | 3 | 4 | 5] = bucket.count;
    }
    const rankScore =
      count === 0 ? 0 : (count * average + RANK_PRIOR_WEIGHT * RANK_PRIOR_MEAN) / (count + RANK_PRIOR_WEIGHT);

    const company = await CompanyModel.findOneAndUpdate(
      { _id: companyId },
      {
        $set: {
          rating: {
            average,
            count,
            quality: stats?.quality ?? 0,
            schedule: stats?.schedule ?? 0,
            cost: stats?.cost ?? 0,
            willingToRefer: stats?.willingToRefer ?? 0,
            distribution,
          },
          rankScore,
        },
      },
      { projection: { slug: 1 }, returnDocument: 'after' },
    ).lean<{ slug: string }>();
    if (company) await this.invalidate(company.slug);
  }

  private async invalidate(slug: string): Promise<void> {
    this.website.revalidate(['companies', 'reviews', `company:${slug}`]);
    await Promise.all([
      this.cache.del(`companies:profile:${slug}`, 'companies:stats'),
      this.cache.bump('companies'),
    ]);
  }

  private async uniqueSlug(name: string): Promise<string> {
    const base = slugify(name) || 'company';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = attempt === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 7)}`;
      if (!(await CompanyModel.exists({ slug: candidate }))) return candidate;
    }
    throw conflict('Could not create a unique profile address, please try again');
  }
}

export interface ReviewRatingSource {
  aggregateForCompany(companyId: Types.ObjectId): Promise<{
    count: number;
    average: number;
    quality: number;
    schedule: number;
    cost: number;
    willingToRefer: number;
    buckets: Array<{ star: number; count: number }>;
  } | null>;
}

function buildFilter(query: ListCompaniesQuery): QueryFilter<Company> {
  const filter: QueryFilter<Company> = { status: 'published' };
  const searchKey = searchKeyFor(query.service, query.country);
  if (searchKey) filter.searchKeys = searchKey;
  if (query.city) {
    const location: Record<string, unknown> = { city: new RegExp(`^${escapeRegex(query.city)}$`, 'i') };
    if (query.country) location.countryCode = query.country;
    filter.locations = { $elemMatch: location };
  }
  if (query.budget) filter.minProjectSize = { $lte: BUDGET_UPPER_BOUND[query.budget] };
  if (query.hourlyRate?.length) filter.hourlyRate = { $in: query.hourlyRate };
  if (query.teamSize?.length) filter.teamSize = { $in: query.teamSize };
  if (query.industry) filter.industries = query.industry;
  if (query.minRating !== undefined) filter['rating.average'] = { $gte: query.minRating };
  if (query.verified !== undefined) filter.verified = query.verified;
  if (query.q) filter.$text = { $search: query.q };
  return filter;
}

export interface OwnedCompanyDto extends CompanyProfileDto {
  status: CompanyStatus;
  contact: { email: string; phone: string };
  createdAt: string;
}

function toOwned(company: Company): OwnedCompanyDto {
  return {
    ...toProfile(company),
    status: company.status,
    contact: { email: company.contact?.email ?? '', phone: company.contact?.phone ?? '' },
    createdAt: (company as Company & { createdAt: Date }).createdAt.toISOString(),
  };
}

function hashKey(value: unknown): string {
  return createHash('sha1').update(JSON.stringify(value)).digest('hex');
}

function normaliseWebsite(input: string): string {
  const url = new URL(input);
  url.hash = '';
  url.search = '';
  return `${url.protocol}//${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, '')}`;
}
