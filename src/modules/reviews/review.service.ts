import { Types, type SortOrder } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { conflict, HttpError, notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import type { CategoryService } from '../categories/category.service.js';
import type { CompanyService, ReviewRatingSource } from '../companies/company.service.js';
import { PUBLIC_PROJECTION, toReviewDto, type ReviewDto } from './review.dto.js';
import { ReviewModel, type Review, type ReviewStatus } from './review.model.js';
import type { CreateReviewBody, ListReviewsQuery } from './review.schemas.js';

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

  async create(body: CreateReviewBody, ipHash: string): Promise<{ id: string; status: ReviewStatus }> {
    const companyId = await this.companies.getIdBySlug(body.companySlug);
    const serviceName = await this.categories.nameOf(body.project.serviceSlug);
    if (!serviceName) throw new HttpError(400, 'VALIDATION_ERROR', 'Unknown service');

    try {
      const review = await ReviewModel.create({
        companyId,
        reviewer: body.reviewer,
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
      return { id: review._id.toString(), status: review.status };
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict('You have already reviewed this company');
      throw error;
    }
  }

  async moderate(id: string, status: ReviewStatus, options: { verified?: boolean; note?: string }): Promise<void> {
    if (!Types.ObjectId.isValid(id)) throw notFound('Review not found');
    const update: Record<string, unknown> = { status };
    if (options.verified !== undefined) update.verified = options.verified;
    if (options.note !== undefined) update.moderationNote = options.note;
    if (status === 'published') update.publishedAt = new Date();

    const review = await ReviewModel.findOneAndUpdate({ _id: id }, { $set: update }, { projection: { companyId: 1 } }).lean<
      Pick<Review, '_id' | 'companyId'>
    >();
    if (!review) throw notFound('Review not found');

    await this.companies.recomputeRating(review.companyId, this);
    await this.cache.bump(`reviews:${review.companyId}`);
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

function monthToDate(month: string): Date {
  return new Date(`${month}-01T00:00:00.000Z`);
}

function isDuplicateKey(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code: unknown }).code === 11000;
}
