import type { Types } from 'mongoose';
import { toPage, type Page } from '../../lib/request.js';
import { UserModel } from '../auth/user.model.js';
import { InvoiceModel, PAYING_STATUSES, SubscriptionModel, VerificationModel, type Invoice } from '../billing/billing.model.js';
import { ClaimModel } from '../claims/claim.model.js';
import { CompanyModel } from '../companies/company.model.js';
import { LeadModel } from '../leads/lead.model.js';
import { ReviewModel } from '../reviews/review.model.js';
import { ReviewReportModel } from '../reviews/review-report.model.js';

export interface AdminOverview {
  queues: { companies: number; reviews: number; claims: number; verifications: number; leads: number; reports: number };
  totals: { publishedCompanies: number; verifiedCompanies: number; publishedReviews: number; users: number; payingCompanies: number };
  revenue: { monthTotal: number; monthTaxable: number; monthInvoices: number; allTimeTotal: number };
}

const IST_OFFSET = 5.5 * 3600_000;

/** First moment of the current month in IST, as a UTC date. */
function startOfIstMonth(now = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - IST_OFFSET);
}

/** Read-only numbers for the admin panel's home and payments pages. */
export class AdminInsightsService {
  async overview(): Promise<AdminOverview> {
    const monthStart = startOfIstMonth();
    const [companies, reviews, claims, verifications, leads, reports, publishedCompanies, verifiedCompanies, publishedReviews, users, payingCompanies, month, allTime] =
      await Promise.all([
        CompanyModel.countDocuments({ status: 'pending' }),
        ReviewModel.countDocuments({ status: 'pending' }),
        ClaimModel.countDocuments({ status: 'pending' }),
        VerificationModel.countDocuments({ status: 'pending' }),
        LeadModel.countDocuments({ status: 'new' }),
        ReviewReportModel.countDocuments({ status: 'open' }),
        CompanyModel.countDocuments({ status: 'published' }),
        CompanyModel.countDocuments({ status: 'published', verified: true }),
        ReviewModel.countDocuments({ status: 'published' }),
        UserModel.estimatedDocumentCount(),
        SubscriptionModel.countDocuments({ status: { $in: PAYING_STATUSES }, product: { $ne: 'sponsor' } }),
        InvoiceModel.aggregate<{ total: number; taxable: number; count: number }>([
          { $match: { paidAt: { $gte: monthStart } } },
          { $group: { _id: null, total: { $sum: '$total' }, taxable: { $sum: '$taxable' }, count: { $sum: 1 } } },
        ]),
        InvoiceModel.aggregate<{ total: number }>([{ $group: { _id: null, total: { $sum: '$total' } } }]),
      ]);
    return {
      queues: { companies, reviews, claims, verifications, leads, reports },
      totals: { publishedCompanies, verifiedCompanies, publishedReviews, users, payingCompanies },
      revenue: {
        monthTotal: month[0]?.total ?? 0,
        monthTaxable: month[0]?.taxable ?? 0,
        monthInvoices: month[0]?.count ?? 0,
        allTimeTotal: allTime[0]?.total ?? 0,
      },
    };
  }

  /** Adds each row's company name and slug, for queues that store only the company id. */
  async withCompanies<T extends { companyId?: Types.ObjectId | null }>(page: Page<T>): Promise<Page<T & { company: { slug: string; name: string } | null }>> {
    const ids = [...new Set(page.items.flatMap((row) => (row.companyId ? [row.companyId.toString()] : [])))];
    const companies = ids.length
      ? await CompanyModel.find({ _id: { $in: ids } }, { slug: 1, name: 1 }).lean<Array<{ _id: Types.ObjectId; slug: string; name: string }>>()
      : [];
    const byId = new Map(companies.map((c) => [c._id.toString(), { slug: c.slug, name: c.name }]));
    return { ...page, items: page.items.map((row) => ({ ...row, company: (row.companyId && byId.get(row.companyId.toString())) || null })) };
  }

  /** Every payment, newest first, with the company it belongs to. */
  async payments(page: number, limit: number): Promise<Page<Invoice & { company: { slug: string; name: string } | null }>> {
    const [rows, total] = await Promise.all([
      InvoiceModel.find().sort({ paidAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean<Invoice[]>(),
      InvoiceModel.estimatedDocumentCount(),
    ]);
    return this.withCompanies(toPage(rows, total, page, limit));
  }
}
