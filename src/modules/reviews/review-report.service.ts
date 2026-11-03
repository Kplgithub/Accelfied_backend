import { Types } from 'mongoose';
import { conflict, isDuplicateKey, notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import type { UserDto } from '../auth/auth.dto.js';
import { CompanyModel } from '../companies/company.model.js';
import { ReviewModel, type Review } from './review.model.js';
import type { ReviewService } from './review.service.js';
import { ReviewReportModel, type ReportReason, type ReportStatus, type ReviewReport } from './review-report.model.js';

/** Anyone signed in can flag a published review; our team upholds (takes it down) or dismisses. */
export class ReviewReportService {
  constructor(private readonly reviews: ReviewService) {}

  async report(reviewId: string, user: UserDto, body: { reason: ReportReason; details: string }): Promise<void> {
    if (!Types.ObjectId.isValid(reviewId)) throw notFound('Review not found');
    const review = await ReviewModel.findOne({ _id: reviewId, status: 'published' }, { companyId: 1 }).lean<Review>();
    if (!review) throw notFound('Review not found');
    const owner = await CompanyModel.exists({ _id: review.companyId, ownerId: user.id });
    try {
      await ReviewReportModel.create({
        reviewId: review._id,
        companyId: review.companyId,
        reporterUserId: user.id,
        reporterEmail: user.email,
        byCompanyOwner: Boolean(owner),
        reason: body.reason,
        details: body.details,
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict('You have already reported this review. Our team is looking at it.');
      throw error;
    }
  }

  async list(status: ReportStatus, page: number, limit: number) {
    const [rows, total] = await Promise.all([
      ReviewReportModel.find({ status }).sort({ createdAt: 1 }).skip((page - 1) * limit).limit(limit).lean<ReviewReport[]>(),
      ReviewReportModel.countDocuments({ status }),
    ]);
    const [reviews, companies] = await Promise.all([
      ReviewModel.find({ _id: { $in: rows.map((row) => row.reviewId) } }, { reviewer: 1, project: 1, ratings: 1, content: 1, status: 1, createdAt: 1 }).lean<Review[]>(),
      CompanyModel.find({ _id: { $in: rows.map((row) => row.companyId) } }, { name: 1, slug: 1 }).lean<Array<{ _id: Types.ObjectId; name: string; slug: string }>>(),
    ]);
    const reviewById = new Map(reviews.map((review) => [review._id.toString(), review]));
    const companyById = new Map(companies.map((company) => [company._id.toString(), { name: company.name, slug: company.slug }]));
    return toPage(
      rows.map((row) => ({ ...row, review: reviewById.get(row.reviewId.toString()) ?? null, company: companyById.get(row.companyId.toString()) ?? null })),
      total,
      page,
      limit,
    ) as Page<ReviewReport & { review: Review | null; company: { name: string; slug: string } | null }>;
  }

  /** Upholding takes the review down; every open report on that review closes with it. */
  async decide(id: string, status: Exclude<ReportStatus, 'open'>, note: string): Promise<void> {
    if (!Types.ObjectId.isValid(id)) throw notFound('Report not found');
    const report = await ReviewReportModel.findOneAndUpdate({ _id: id, status: 'open' }, { $set: { status, reviewNote: note, decidedAt: new Date() } }, { returnDocument: 'after' }).lean<ReviewReport>();
    if (!report) throw notFound('No open report with this id');
    if (status !== 'upheld') return;
    await this.reviews.moderate(report.reviewId.toString(), 'rejected', { note: `Taken down after a report: ${note}`.slice(0, 1000) });
    await ReviewReportModel.updateMany({ reviewId: report.reviewId, status: 'open' }, { $set: { status: 'upheld', reviewNote: note, decidedAt: new Date() } });
  }

  openCount(): Promise<number> {
    return ReviewReportModel.countDocuments({ status: 'open' });
  }
}
