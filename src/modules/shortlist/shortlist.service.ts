import { Types } from 'mongoose';
import { HttpError, isDuplicateKey, notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import { SUMMARY_PROJECTION, toSummary, type CompanySummaryDto } from '../companies/company.dto.js';
import { CompanyModel, type Company } from '../companies/company.model.js';
import { ShortlistModel, type ShortlistEntry } from './shortlist.model.js';

const MAX_SAVED = 200;

export interface SavedCompanyDto {
  savedAt: string;
  company: CompanySummaryDto;
}

/** Companies a person saved while comparing. Only live companies are shown. */
export class ShortlistService {
  async add(userId: string, slug: string): Promise<void> {
    const company = await CompanyModel.findOne({ slug, status: 'published' }, { _id: 1 }).lean<{ _id: Types.ObjectId }>();
    if (!company) throw notFound('Company not found');
    const user = new Types.ObjectId(userId);
    if ((await ShortlistModel.countDocuments({ userId: user })) >= MAX_SAVED) {
      throw new HttpError(400, 'VALIDATION_ERROR', `You can save up to ${MAX_SAVED} companies. Remove some first.`);
    }
    try {
      await ShortlistModel.create({ userId: user, companyId: company._id });
    } catch (error) {
      // Saving twice is not an error.
      if (!isDuplicateKey(error)) throw error;
    }
  }

  async remove(userId: string, slug: string): Promise<void> {
    const company = await CompanyModel.findOne({ slug }, { _id: 1 }).lean<{ _id: Types.ObjectId }>();
    if (!company) return;
    await ShortlistModel.deleteOne({ userId: new Types.ObjectId(userId), companyId: company._id });
  }

  /** Slugs of every saved company, so pages can mark them. */
  async slugs(userId: string): Promise<string[]> {
    const entries = await ShortlistModel.find({ userId: new Types.ObjectId(userId) }, { companyId: 1 })
      .sort({ createdAt: -1 })
      .limit(MAX_SAVED)
      .lean<Array<Pick<ShortlistEntry, 'companyId'>>>();
    if (!entries.length) return [];
    const companies = await CompanyModel.find({ _id: { $in: entries.map((e) => e.companyId) }, status: 'published' }, { slug: 1 }).lean<
      Array<{ slug: string }>
    >();
    return companies.map((c) => c.slug);
  }

  async list(userId: string, page: number, limit: number): Promise<Page<SavedCompanyDto>> {
    const filter = { userId: new Types.ObjectId(userId) };
    const [entries, total] = await Promise.all([
      ShortlistModel.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean<ShortlistEntry[]>(),
      ShortlistModel.countDocuments(filter),
    ]);
    const companies = await CompanyModel.find({ _id: { $in: entries.map((e) => e.companyId) }, status: 'published' }, SUMMARY_PROJECTION).lean<Company[]>();
    const byId = new Map(companies.map((c) => [c._id.toString(), c]));
    const items = entries.flatMap((entry) => {
      const company = byId.get(entry.companyId.toString());
      return company ? [{ savedAt: entry.createdAt.toISOString(), company: toSummary(company) }] : [];
    });
    return toPage(items, total, page, limit);
  }
}
