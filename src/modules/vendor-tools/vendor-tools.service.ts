import { Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { HttpError, notFound } from '../../lib/errors.js';
import type { WebsiteNotifier } from '../../lib/website.js';
import { istDay } from '../blog-stats/blog-stats.service.js';
import { CompanyModel } from '../companies/company.model.js';
import type { CompanyService, OwnedCompanyDto } from '../companies/company.service.js';
import { normalisePage } from '../company-stats/company-stats.service.js';
import { CompanyPageDayModel, CompanyStatDayModel } from '../company-stats/company-stats.model.js';
import { LeadModel } from '../leads/lead.model.js';
import { toReviewDto, type ReviewDto } from '../reviews/review.dto.js';
import { ReviewModel, type Review } from '../reviews/review.model.js';
import { CompanyWorkspaceModel, UserProfileModel, type CompanyWorkspace, type UserProfile } from './vendor-tools.model.js';
import { MAX_SKIPPED, type PortfolioFromProjectBody, type ProfileBody, type ProjectsQuery } from './vendor-tools.schemas.js';

/** What a service line needs before it counts as certified. Every number comes from published reviews. */
export const CERTIFICATION_RULES = { reviews: 3, minRating: 4, months: 24, minShare: 10 } as const;

export interface Certification {
  slug: string;
  name: string;
  share: number;
  qualifyingReviews: number;
  reviewsNeeded: number;
  shareMet: boolean;
  reviewsMet: boolean;
  earned: boolean;
}

export interface WorkspaceDto {
  skippedTasks: string[];
  featuredReviewId: string | null;
  story: string;
}

export interface ProjectCardDto {
  id: string;
  status: Review['status'];
  verified: boolean;
  featured: boolean;
  reviewer: { name: string; jobTitle: string; companyName: string; anonymous: boolean };
  project: { title: string; serviceSlug: string; serviceName: string };
  rating: number;
  createdAt: string;
  publishedAt: string | null;
  portfolioItemId: string | null;
}

export interface ProjectDetailDto extends ProjectCardDto {
  review: ReviewDto;
  moderationNote: string;
  portfolioItem: OwnedCompanyDto['portfolio'][number] | null;
}

export interface PublicExtras {
  story: string;
  featuredReview: ReviewDto | null;
  certifications: Array<{ slug: string; name: string }>;
}

const DAY = 86_400_000;
const EXTRAS_TTL = 300;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const minusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10);
const istStart = (day: string) => new Date(`${day}T00:00:00+05:30`);
const EMPTY_PROFILE: UserProfile = {
  avatarUrl: '', jobTitle: '', companyName: '', contactEmail: '', phone: '', linkedinUrl: '', xUrl: '', location: '', industry: '', headline: '', bio: '',
};

/**
 * The company owner's working tools that came after launch: recommended tasks,
 * service certifications, the projects hub, the pinned review, the team story,
 * longer analytics ranges and the person's own profile. Reads the existing
 * collections and writes only its own, so older modules stay untouched.
 */
export class VendorToolsService {
  constructor(
    private readonly cache: Cache,
    private readonly companies: CompanyService,
    private readonly website: WebsiteNotifier,
  ) {}

  async owned(userId: string): Promise<OwnedCompanyDto> {
    const company = await this.companies.getOwned(userId);
    if (!company || company.status === 'rejected') throw notFound('You do not have a company listing yet');
    return company;
  }

  async workspace(companyId: string): Promise<WorkspaceDto> {
    const doc = await CompanyWorkspaceModel.findOne({ companyId }, { skippedTasks: 1, featuredReviewId: 1, story: 1 }).lean<CompanyWorkspace>();
    return {
      skippedTasks: doc?.skippedTasks ?? [],
      featuredReviewId: doc?.featuredReviewId?.toString() ?? null,
      story: doc?.story ?? '',
    };
  }

  async skipTask(companyId: string, key: string, skip: boolean): Promise<WorkspaceDto> {
    if (skip) {
      // The size guard sits in the filter, so two quick clicks can never grow the list past the cap.
      const res = await CompanyWorkspaceModel.updateOne(
        { companyId, $or: [{ skippedTasks: key }, { [`skippedTasks.${MAX_SKIPPED - 1}`]: { $exists: false } }] },
        { $addToSet: { skippedTasks: key } },
      );
      if (!res.matchedCount) {
        if (await CompanyWorkspaceModel.exists({ companyId })) throw new HttpError(400, 'VALIDATION_ERROR', 'Too many skipped tasks');
        await CompanyWorkspaceModel.updateOne({ companyId }, { $addToSet: { skippedTasks: key } }, { upsert: true });
      }
    } else {
      await CompanyWorkspaceModel.updateOne({ companyId }, { $pull: { skippedTasks: key } });
    }
    return this.workspace(companyId);
  }

  async setFeatured(company: OwnedCompanyDto, reviewId: string | null): Promise<WorkspaceDto> {
    if (reviewId) {
      const ok = await ReviewModel.exists({ _id: reviewId, companyId: company.id, status: 'published' });
      if (!ok) throw new HttpError(400, 'VALIDATION_ERROR', 'Only a published review of your company can be featured');
    }
    await CompanyWorkspaceModel.updateOne(
      { companyId: company.id },
      { $set: { featuredReviewId: reviewId ? new Types.ObjectId(reviewId) : null } },
      { upsert: true },
    );
    await this.changed(company.slug);
    return this.workspace(company.id);
  }

  async setStory(company: OwnedCompanyDto, story: string): Promise<WorkspaceDto> {
    // Keep paragraphs, drop runs of blank lines and stray spaces.
    const clean = story.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    await CompanyWorkspaceModel.updateOne({ companyId: company.id }, { $set: { story: clean } }, { upsert: true });
    await this.changed(company.slug);
    return this.workspace(company.id);
  }

  /** Progress towards a certification for each service line the company lists. */
  async certifications(company: Pick<OwnedCompanyDto, 'id' | 'services'>, now = new Date()): Promise<Certification[]> {
    if (!company.services.length) return [];
    const since = new Date(now);
    since.setUTCMonth(since.getUTCMonth() - CERTIFICATION_RULES.months);
    const rows = await ReviewModel.aggregate<{ _id: string; count: number }>([
      {
        $match: {
          companyId: new Types.ObjectId(company.id),
          status: 'published',
          publishedAt: { $gte: since },
          'ratings.overall': { $gte: CERTIFICATION_RULES.minRating },
        },
      },
      { $group: { _id: '$project.serviceSlug', count: { $sum: 1 } } },
    ]);
    const counts = new Map(rows.map((row) => [row._id, row.count]));
    return company.services.map((service) => {
      const qualifyingReviews = counts.get(service.slug) ?? 0;
      const shareMet = service.percent >= CERTIFICATION_RULES.minShare;
      const reviewsMet = qualifyingReviews >= CERTIFICATION_RULES.reviews;
      return {
        slug: service.slug,
        name: service.name,
        share: service.percent,
        qualifyingReviews,
        reviewsNeeded: Math.max(0, CERTIFICATION_RULES.reviews - qualifyingReviews),
        shareMet,
        reviewsMet,
        earned: shareMet && reviewsMet,
      };
    });
  }

  /** Every review of the company as a project card, with filters, plus the headline counts. */
  async projects(company: OwnedCompanyDto, query: ProjectsQuery) {
    const companyId = new Types.ObjectId(company.id);
    const filter: Record<string, unknown> = { companyId };
    if (query.status) filter.status = query.status;
    if (query.service) filter['project.serviceSlug'] = query.service;
    if (query.q) {
      const pattern = new RegExp(escapeRegex(query.q), 'i');
      filter.$or = [{ 'reviewer.companyName': pattern }, { 'project.title': pattern }, { 'project.serviceName': pattern }, { 'reviewer.name': pattern }];
    }
    const sort: Record<string, 1 | -1> =
      query.sort === 'oldest' ? { createdAt: 1, _id: 1 } : query.sort === 'rating' ? { 'ratings.overall': -1, createdAt: -1 } : { createdAt: -1, _id: -1 };
    const [items, total, statusRows, serviceRows, workspace] = await Promise.all([
      ReviewModel.find(filter, { 'reviewer.email': 0, ipHash: 0, content: 0 })
        .sort(sort)
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean<Review[]>(),
      ReviewModel.countDocuments(filter),
      ReviewModel.aggregate<{ _id: string; count: number }>([{ $match: { companyId } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      ReviewModel.aggregate<{ _id: { slug: string; name: string }; count: number }>([
        { $match: { companyId } },
        { $group: { _id: { slug: '$project.serviceSlug', name: '$project.serviceName' }, count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 50 },
      ]),
      CompanyWorkspaceModel.findOne({ companyId }, { featuredReviewId: 1, portfolioLinks: 1 }).lean<CompanyWorkspace>(),
    ]);
    const statusCount = (status: string) => statusRows.find((row) => row._id === status)?.count ?? 0;
    const links = this.liveLinks(workspace, company);
    const featured = workspace?.featuredReviewId?.toString() ?? null;
    return {
      counts: {
        published: statusCount('published'),
        pending: statusCount('pending'),
        rejected: statusCount('rejected'),
        portfolio: company.portfolio.length,
      },
      services: serviceRows.map((row) => ({ slug: row._id.slug, name: row._id.name, count: row.count })),
      items: items.map((review) => this.card(review, featured, links)),
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  async project(company: OwnedCompanyDto, reviewId: string): Promise<ProjectDetailDto> {
    const [review, workspace] = await Promise.all([
      ReviewModel.findOne({ _id: reviewId, companyId: company.id }, { 'reviewer.email': 0, ipHash: 0 }).lean<Review>(),
      CompanyWorkspaceModel.findOne({ companyId: company.id }, { featuredReviewId: 1, portfolioLinks: 1 }).lean<CompanyWorkspace>(),
    ]);
    if (!review) throw notFound('Project not found');
    const links = this.liveLinks(workspace, company);
    const card = this.card(review, workspace?.featuredReviewId?.toString() ?? null, links);
    return {
      ...card,
      review: toReviewDto(review),
      moderationNote: review.status === 'rejected' ? review.moderationNote : '',
      portfolioItem: card.portfolioItemId ? (company.portfolio.find((item) => item.id === card.portfolioItemId) ?? null) : null,
    };
  }

  /** Turns a reviewed project into a portfolio item, titled and tagged from the review. */
  async addPortfolioFromProject(userId: string, company: OwnedCompanyDto, reviewId: string, body: PortfolioFromProjectBody): Promise<ProjectDetailDto> {
    const review = await ReviewModel.findOne({ _id: reviewId, companyId: company.id }, { project: 1, status: 1 }).lean<Review>();
    if (!review) throw notFound('Project not found');
    if (review.status === 'rejected') throw new HttpError(400, 'VALIDATION_ERROR', 'This project’s review was not approved');
    const existing = await this.project(company, reviewId);
    if (existing.portfolioItem) throw new HttpError(409, 'CONFLICT', 'This project already has a portfolio item');
    const updated = await this.companies.addPortfolioItem(userId, {
      title: review.project.title.slice(0, 120),
      description: body.description,
      imageUrl: body.imageUrl,
      url: body.url,
      serviceSlug: review.project.serviceSlug,
    });
    const item = updated.portfolio.at(-1);
    if (item) {
      await CompanyWorkspaceModel.updateOne(
        { companyId: company.id },
        { $push: { portfolioLinks: { reviewId: review._id, itemId: new Types.ObjectId(item.id) } } },
        { upsert: true },
      );
    }
    return this.project(updated, reviewId);
  }

  /**
   * Analytics over 7 to 365 IST days, with the same-length period before it for
   * change percentages. With `page`, list views and profile opens come from that one page.
   */
  async performance(companyId: string, days: number, rawPage: string) {
    const id = new Types.ObjectId(companyId);
    const page = rawPage ? normalisePage(rawPage) : '';
    const to = istDay();
    const from = minusDays(to, days - 1);
    const prevTo = minusDays(from, 1);
    const prevFrom = minusDays(prevTo, days - 1);
    const range = (a: string, b: string) => ({ $gte: istStart(a), $lt: new Date(istStart(b).getTime() + DAY) });

    const dayTotals = async (a: string, b: string) => {
      if (page) {
        const [row] = await CompanyPageDayModel.aggregate<{ impressions: number; views: number }>([
          { $match: { companyId: id, page, day: { $gte: a, $lte: b } } },
          { $group: { _id: null, impressions: { $sum: '$impressions' }, views: { $sum: '$views' } } },
        ]);
        return { impressions: row?.impressions ?? 0, views: row?.views ?? 0, websiteClicks: null as number | null };
      }
      const [row] = await CompanyStatDayModel.aggregate<{ impressions: number; views: number; websiteClicks: number }>([
        { $match: { companyId: id, day: { $gte: a, $lte: b } } },
        { $group: { _id: null, impressions: { $sum: '$impressions' }, views: { $sum: '$views' }, websiteClicks: { $sum: '$websiteClicks' } } },
      ]);
      return { impressions: row?.impressions ?? 0, views: row?.views ?? 0, websiteClicks: (row?.websiteClicks ?? 0) as number | null };
    };

    const seriesRows = page
      ? CompanyPageDayModel.find({ companyId: id, page, day: { $gte: from, $lte: to } }, { _id: 0, day: 1, impressions: 1, views: 1 }).lean<
          Array<{ day: string; impressions: number; views: number; websiteClicks?: number }>
        >()
      : CompanyStatDayModel.find({ companyId: id, day: { $gte: from, $lte: to } }, { _id: 0, day: 1, impressions: 1, views: 1, websiteClicks: 1 }).lean<
          Array<{ day: string; impressions: number; views: number; websiteClicks?: number }>
        >();

    const [current, previous, rows, pageRows, pageNames, leads, prevLeads] = await Promise.all([
      dayTotals(from, to),
      dayTotals(prevFrom, prevTo),
      seriesRows,
      CompanyPageDayModel.aggregate<{ _id: string; impressions: number; positionSum: number; views: number }>([
        { $match: { companyId: id, day: { $gte: from, $lte: to } } },
        { $group: { _id: '$page', impressions: { $sum: '$impressions' }, positionSum: { $sum: '$positionSum' }, views: { $sum: '$views' } } },
        { $sort: { impressions: -1, views: -1, _id: 1 } },
        { $limit: 200 },
      ]),
      // Pages for the filter: every page the company appeared on in the last year.
      CompanyPageDayModel.aggregate<{ _id: string; impressions: number }>([
        { $match: { companyId: id, day: { $gte: minusDays(to, 364), $lte: to } } },
        { $group: { _id: '$page', impressions: { $sum: '$impressions' } } },
        { $sort: { impressions: -1 } },
        { $limit: 100 },
      ]),
      LeadModel.countDocuments({ companyId: id, createdAt: range(from, to) }),
      LeadModel.countDocuments({ companyId: id, createdAt: range(prevFrom, prevTo) }),
    ]);

    const perDay = new Map(rows.map((row) => [row.day, row]));
    const series = Array.from({ length: days }, (_, index) => {
      const day = minusDays(from, -index);
      const row = perDay.get(day);
      return { day, impressions: row?.impressions ?? 0, views: row?.views ?? 0, websiteClicks: page ? 0 : (row?.websiteClicks ?? 0) };
    });
    return {
      days,
      from,
      to,
      page,
      totals: { ...current, leads: page ? null : leads },
      previous: { ...previous, leads: page ? null : prevLeads },
      series,
      pages: pageRows.map((row) => ({
        page: row._id,
        impressions: row.impressions,
        avgPosition: row.impressions ? Math.round((row.positionSum / row.impressions) * 10) / 10 : 0,
        views: row.views,
      })),
      pageOptions: pageNames.map((row) => row._id),
    };
  }

  /** Shown on the public profile. Cached briefly and cleared when the owner changes it. */
  async publicExtras(slug: string): Promise<PublicExtras | null> {
    return this.cache.wrap(`vendor-extras:${slug}`, EXTRAS_TTL, async () => {
      const company = await CompanyModel.findOne({ slug, status: 'published' }, { _id: 1, services: 1 }).lean<{
        _id: Types.ObjectId;
        services: Array<{ slug: string; name: string; percent: number }>;
      }>();
      if (!company) return null;
      const workspace = await CompanyWorkspaceModel.findOne({ companyId: company._id }, { story: 1, featuredReviewId: 1 }).lean<CompanyWorkspace>();
      const [featured, certifications] = await Promise.all([
        workspace?.featuredReviewId
          ? ReviewModel.findOne({ _id: workspace.featuredReviewId, companyId: company._id, status: 'published' }, { 'reviewer.email': 0, ipHash: 0, moderationNote: 0 }).lean<Review>()
          : null,
        this.certifications({ id: company._id.toString(), services: company.services }),
      ]);
      return {
        story: workspace?.story ?? '',
        featuredReview: featured ? toReviewDto(featured) : null,
        certifications: certifications.filter((item) => item.earned).map(({ slug: service, name }) => ({ slug: service, name })),
      };
    });
  }

  async profile(userId: string): Promise<UserProfile> {
    const doc = await UserProfileModel.findOne({ userId }, { _id: 0, userId: 0, createdAt: 0, updatedAt: 0, __v: 0 }).lean<UserProfile>();
    return { ...EMPTY_PROFILE, ...(doc ?? {}) };
  }

  async saveProfile(userId: string, body: ProfileBody): Promise<UserProfile> {
    await UserProfileModel.updateOne({ userId }, { $set: body }, { upsert: true });
    return this.profile(userId);
  }

  private card(review: Review, featured: string | null, links: Map<string, string>): ProjectCardDto {
    const id = review._id.toString();
    return {
      id,
      status: review.status,
      verified: review.verified,
      featured: featured === id,
      reviewer: {
        name: review.reviewer.name,
        jobTitle: review.reviewer.jobTitle,
        companyName: review.reviewer.companyName,
        anonymous: review.reviewer.anonymous,
      },
      project: { title: review.project.title, serviceSlug: review.project.serviceSlug, serviceName: review.project.serviceName },
      rating: review.ratings.overall,
      createdAt: (review.createdAt ?? new Date()).toISOString(),
      publishedAt: review.publishedAt?.toISOString() ?? null,
      portfolioItemId: links.get(id) ?? null,
    };
  }

  /** Links whose portfolio item still exists (an owner may have deleted it on the portfolio page). */
  private liveLinks(workspace: Pick<CompanyWorkspace, 'portfolioLinks'> | null, company: OwnedCompanyDto): Map<string, string> {
    const items = new Set(company.portfolio.map((item) => item.id));
    const links = new Map<string, string>();
    for (const link of workspace?.portfolioLinks ?? []) {
      const itemId = link.itemId.toString();
      if (items.has(itemId)) links.set(link.reviewId.toString(), itemId);
    }
    return links;
  }

  private async changed(slug: string): Promise<void> {
    this.website.revalidate([`company:${slug}`]);
    await this.cache.del(`vendor-extras:${slug}`);
  }
}
