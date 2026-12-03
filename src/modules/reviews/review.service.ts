import { Types, type SortOrder } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { conflict, HttpError, isDuplicateKey, notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import type { CategoryService } from '../categories/category.service.js';
import type { CompanyService, ReviewRatingSource } from '../companies/company.service.js';
import { PUBLIC_PROJECTION, toReviewDto, type ReviewDto } from './review.dto.js';
import { hasActiveReview } from './review-duplicate.js';
import { ReviewModel, type Review, type ReviewStatus } from './review.model.js';
import type { CreateReviewBody, ListReviewsQuery } from './review.schemas.js';
import type { UserDto } from '../auth/auth.dto.js';
import { CompanyModel } from '../companies/company.model.js';
import type { NotificationService } from '../notifications/notification.service.js';

const LIST_TTL_SECONDS = 120;

const SORTS: Record<ListReviewsQuery['sort'], Record<string, SortOrder>> = {
  newest: { publishedAt: -1, _id: -1 },
  highest: { 'ratings.overall': -1, publishedAt: -1, _id: -1 },
  lowest: { 'ratings.overall': 1, publishedAt: -1, _id: -1 },
};

export class ReviewService implements ReviewRatingSource {
  constructor(
    private readonly cache: Cache,
    private readonly companies: CompanyService,
    private readonly categories: CategoryService,
    private readonly notify?: NotificationService,
    private readonly invites?: { markReviewed(token: string, companyId: Types.ObjectId, reviewId: Types.ObjectId): Promise<boolean> },
  ) {}

  async listForCompany(slug: string, query: ListReviewsQuery): Promise<Page<ReviewDto>> {
    const companyId = await this.companies.getIdBySlug(slug);
    const version = await this.cache.version(`reviews:${companyId}`);
    const key = `reviews:list:${companyId}:${version}:${query.sort}:${query.rating ?? ''}:${query.service ?? ''}:${query.page}:${query.limit}`;
    return this.cache.wrap(key, LIST_TTL_SECONDS, async () => {
      const filter: Record<string, unknown> = { companyId, status: 'published' };
      if (query.rating) filter['ratings.overall'] = query.rating;
      if (query.service) filter['project.serviceSlug'] = query.service;
      const [rows, total] = await Promise.all([
        ReviewModel.find(filter, PUBLIC_PROJECTION)
          .sort(SORTS[query.sort])
          .skip((query.page - 1) * query.limit)
          .limit(query.limit)
          .lean<Review[]>(),
        ReviewModel.countDocuments(filter),
      ]);
      return toPage(rows.map(toReviewDto), total, query.page, query.limit);
    });
  }

  /** Latest published reviews across all companies, for the home page. */
  async recent(limit: number): Promise<Array<ReviewDto & { company: { slug: string; name: string } }>> {
    const version = await this.cache.version('reviews:recent');
    return this.cache.wrap(`reviews:recent:${version}:${limit}`, LIST_TTL_SECONDS, async () => {
      const rows = await ReviewModel.find({ status: 'published' }, PUBLIC_PROJECTION).sort({ publishedAt: -1, _id: -1 }).limit(limit).lean<Review[]>();
      const companies = await CompanyModel.find(
        { _id: { $in: rows.map((row) => row.companyId) }, status: 'published' },
        { slug: 1, name: 1 },
      ).lean<Array<{ _id: Types.ObjectId; slug: string; name: string }>>();
      const byId = new Map(companies.map((company) => [company._id.toString(), { slug: company.slug, name: company.name }]));
      return rows.flatMap((row) => {
        const company = byId.get(row.companyId.toString());
        return company ? [{ ...toReviewDto(row), company }] : [];
      });
    });
  }

  async create(body: CreateReviewBody, author: UserDto, ipHash: string): Promise<{ id: string; status: ReviewStatus }> {
    const companyId = await this.companies.getIdBySlug(body.companySlug);
    if ((await this.companies.ownerOf(companyId)) === author.id) {
      throw new HttpError(403, 'FORBIDDEN', 'You cannot review a company you manage');
    }
    const serviceName = await this.categories.nameOf(body.project.serviceSlug);
    if (!serviceName) throw new HttpError(400, 'VALIDATION_ERROR', 'Unknown service');

    if (await hasActiveReview(companyId, author.id, author.email)) throw conflict('You have already reviewed this company');

    try {
      const review = await ReviewModel.create({
        companyId,
        authorUserId: author.id,
        reviewer: { ...body.reviewer, email: author.email },
        project: {
          title: body.project.title,
          serviceSlug: body.project.serviceSlug,
          serviceName,
          budget: body.project.budget,
          startedOn: monthToDate(body.project.startedOn),
          endedOn: body.project.endedOn ? monthToDate(body.project.endedOn) : undefined,
          ongoing: body.project.ongoing,
        },
        ratings: body.ratings,
        content: body.content,
        status: 'pending',
        ipHash,
      });
      if (body.invite && this.invites && (await this.invites.markReviewed(body.invite, companyId, review._id))) {
        await ReviewModel.updateOne({ _id: review._id }, { $set: { invited: true } });
      }
      return { id: review._id.toString(), status: review.status };
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict('You have already reviewed this company');
      throw error;
    }
  }

  /** Whether this account already has a pending or published review for the company. */
  async hasReviewed(slug: string, author: UserDto): Promise<boolean> {
    return hasActiveReview(await this.companies.getIdBySlug(slug), author.id, author.email);
  }

  /** One of the account's own reviews, with the fields the edit form needs. Null when it is not theirs. */
  async getOwn(id: string, author: UserDto): Promise<OwnReviewDto | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const review = await ReviewModel.findOne({ _id: id, authorUserId: author.id }, { ipHash: 0, moderationNote: 0 }).lean<Review>();
    if (!review) return null;
    const company = await CompanyModel.findById(review.companyId, { slug: 1, name: 1 }).lean<{ slug: string; name: string }>();
    if (!company) return null;
    return {
      ...toReviewDto(review),
      status: review.status,
      company: { slug: company.slug, name: company.name },
      // The author sees their own answers, even when the review is anonymous in public.
      reviewer: {
        name: review.reviewer.name,
        jobTitle: review.reviewer.jobTitle,
        companyName: review.reviewer.companyName,
        industry: review.reviewer.industry,
        companySize: review.reviewer.companySize,
        location: review.reviewer.location,
      },
      anonymous: review.reviewer.anonymous,
      ongoing: review.project.ongoing,
      startedOn: review.project.startedOn.toISOString().slice(0, 7),
      endedOn: review.project.endedOn ? review.project.endedOn.toISOString().slice(0, 7) : null,
    };
  }

  /**
   * Lets a client change their own pending or published review. The edited review goes back
   * to the team for a check, so nothing reaches the public profile unchecked.
   */
  async updateOwn(id: string, body: CreateReviewBody, author: UserDto): Promise<{ id: string; status: ReviewStatus }> {
    if (!Types.ObjectId.isValid(id)) throw notFound('Review not found');
    const existing = await ReviewModel.findOne({ _id: id, authorUserId: author.id }, { status: 1, companyId: 1 }).lean<Pick<Review, '_id' | 'status' | 'companyId'>>();
    if (!existing) throw notFound('Review not found');
    if (existing.status === 'rejected') throw conflict('This review was declined and cannot be edited. You can write a new one.');
    const serviceName = await this.categories.nameOf(body.project.serviceSlug);
    if (!serviceName) throw new HttpError(400, 'VALIDATION_ERROR', 'Unknown service');

    await ReviewModel.updateOne(
      { _id: id },
      {
        $set: {
          reviewer: { ...body.reviewer, email: author.email },
          project: {
            title: body.project.title,
            serviceSlug: body.project.serviceSlug,
            serviceName,
            budget: body.project.budget,
            startedOn: monthToDate(body.project.startedOn),
            endedOn: body.project.endedOn ? monthToDate(body.project.endedOn) : undefined,
            ongoing: body.project.ongoing,
          },
          ratings: body.ratings,
          content: body.content,
          status: 'pending',
          verified: false,
        },
        $unset: { publishedAt: '' },
      },
    );
    if (existing.status === 'published') {
      await this.companies.recomputeRating(existing.companyId, this);
      await Promise.all([this.cache.bump(`reviews:${existing.companyId}`), this.cache.bump('reviews:recent')]);
    }
    return { id, status: 'pending' };
  }

  async moderate(id: string, status: ReviewStatus, options: { verified?: boolean; note?: string }): Promise<void> {
    if (!Types.ObjectId.isValid(id)) throw notFound('Review not found');
    const update: Record<string, unknown> = { status };
    if (options.verified !== undefined) update.verified = options.verified;
    if (options.note !== undefined) update.moderationNote = options.note;
    if (status === 'published') update.publishedAt = new Date();

    // The document as it was before this change, to tell whether it just went live.
    const review = await ReviewModel.findOneAndUpdate({ _id: id }, { $set: update }, {
      projection: { companyId: 1, status: 1, reviewer: 1, ratings: 1, 'project.title': 1, 'project.serviceName': 1, 'content.results': 1, 'content.solution': 1, verified: 1 },
    }).lean<Pick<Review, '_id' | 'companyId' | 'status' | 'reviewer' | 'ratings' | 'project' | 'content' | 'verified'>>();
    if (!review) throw notFound('Review not found');

    await this.companies.recomputeRating(review.companyId, this);
    await Promise.all([this.cache.bump(`reviews:${review.companyId}`), this.cache.bump('reviews:recent')]);

    if (status === 'published' && review.status !== 'published' && this.notify) {
      const company = await CompanyModel.findById(review.companyId, { name: 1, slug: 1, ownerId: 1, contact: 1 }).lean<{
        name: string;
        slug: string;
        ownerId?: Types.ObjectId;
        contact?: { email: string };
      }>();
      if (company) {
        this.notify.reviewPublished({ email: review.reviewer.email, firstName: review.reviewer.name.split(' ')[0] }, company.name, company.slug);
        const owner = await this.companies.ownerContact(company);
        if (owner) {
          this.notify.newReviewForCompany(owner, company.name, company.slug, {
            id: review._id.toString(),
            ratings: review.ratings,
            projectTitle: review.project.title,
            serviceName: review.project.serviceName ?? '',
            excerpt: review.content?.results || review.content?.solution || '',
            reviewer: review.reviewer.anonymous
              ? [review.reviewer.jobTitle, review.reviewer.industry].filter(Boolean).join(', ')
              : [review.reviewer.name, review.reviewer.jobTitle, review.reviewer.companyName].filter(Boolean).join(', '),
            verified: options.verified ?? review.verified ?? false,
          });
        }
      }
    }
  }

  /** Reviews the account has written, newest first, with the company they are about. */
  async listByAuthor(userId: string, page: number, limit: number): Promise<Page<AuthoredReviewDto>> {
    const filter = { authorUserId: new Types.ObjectId(userId) };
    const [rows, total] = await Promise.all([
      ReviewModel.find(filter, PUBLIC_PROJECTION)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<Review[]>(),
      ReviewModel.countDocuments(filter),
    ]);
    const companies = await CompanyModel.find(
      { _id: { $in: [...new Set(rows.map((row) => row.companyId.toString()))] } },
      { slug: 1, name: 1, status: 1 },
    ).lean<Array<{ _id: Types.ObjectId; slug: string; name: string; status: string }>>();
    const byId = new Map(companies.map((company) => [company._id.toString(), company]));
    const items = rows.map((row) => {
      const company = byId.get(row.companyId.toString());
      return {
        ...toReviewDto(row),
        status: row.status,
        submittedAt: row.createdAt.toISOString(),
        company: company ? { slug: company.slug, name: company.name, published: company.status === 'published' } : null,
      };
    });
    return toPage(items, total, page, limit);
  }

  /** Every review about one company, in every status, for its owner's dashboard. */
  async listForOwnedCompany(companyId: Types.ObjectId, page: number, limit: number): Promise<Page<OwnedReviewDto>> {
    const filter: Record<string, unknown> = { companyId, status: { $in: ['pending', 'published'] } };
    const [rows, total] = await Promise.all([
      ReviewModel.find(filter, PUBLIC_PROJECTION)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<Review[]>(),
      ReviewModel.countDocuments(filter),
    ]);
    return toPage(
      rows.map((row) => ({ ...toReviewDto(row), status: row.status, submittedAt: row.createdAt.toISOString() })),
      total,
      page,
      limit,
    );
  }

  async listByStatus(status: ReviewStatus, page: number, limit: number): Promise<Page<Review>> {
    const filter = { status };
    const [rows, total] = await Promise.all([
      ReviewModel.find(filter)
        .sort({ createdAt: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<Review[]>(),
      ReviewModel.countDocuments(filter),
    ]);
    return toPage(rows, total, page, limit);
  }

  async aggregateForCompany(companyId: Types.ObjectId) {
    const [row] = await ReviewModel.aggregate<{
      count: number;
      average: number;
      quality: number;
      schedule: number;
      cost: number;
      willingToRefer: number;
      buckets: Array<{ star: number; count: number }>;
    }>([
      { $match: { companyId, status: 'published' } },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                average: { $avg: '$ratings.overall' },
                quality: { $avg: '$ratings.quality' },
                schedule: { $avg: '$ratings.schedule' },
                cost: { $avg: '$ratings.cost' },
                willingToRefer: { $avg: '$ratings.willingToRefer' },
              },
            },
          ],
          buckets: [{ $group: { _id: '$ratings.overall', count: { $sum: 1 } } }, { $project: { _id: 0, star: '$_id', count: 1 } }],
        },
      },
      { $project: { totals: { $first: '$totals' }, buckets: 1 } },
      {
        $project: {
          count: { $ifNull: ['$totals.count', 0] },
          average: { $ifNull: ['$totals.average', 0] },
          quality: { $ifNull: ['$totals.quality', 0] },
          schedule: { $ifNull: ['$totals.schedule', 0] },
          cost: { $ifNull: ['$totals.cost', 0] },
          willingToRefer: { $ifNull: ['$totals.willingToRefer', 0] },
          buckets: 1,
        },
      },
    ]);
    return row ?? null;
  }
}

export interface OwnedReviewDto extends ReviewDto {
  status: ReviewStatus;
  submittedAt: string;
}

export interface AuthoredReviewDto extends OwnedReviewDto {
  company: { slug: string; name: string; published: boolean } | null;
}

function monthToDate(month: string): Date {
  return new Date(`${month}-01T00:00:00.000Z`);
}

export interface OwnReviewDto extends ReviewDto {
  status: ReviewStatus;
  company: { slug: string; name: string };
  anonymous: boolean;
  ongoing: boolean;
  startedOn: string;
  endedOn: string | null;
}
