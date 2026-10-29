import type { Types } from 'mongoose';
import { HttpError } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import type { CategoryService } from '../categories/category.service.js';
import type { CompanyService } from '../companies/company.service.js';
import { LeadModel, type Lead, type LeadStatus } from './lead.model.js';
import type { CreateLeadBody } from './lead.schemas.js';

/** Same email can send at most this many requests per day. */
const DAILY_LIMIT_PER_EMAIL = 10;

export class LeadService {
  constructor(
    private readonly companies: CompanyService,
    private readonly categories: CategoryService,
  ) {}

  async create(body: CreateLeadBody, ipHash: string): Promise<{ id: string }> {
    const serviceName = await this.categories.nameOf(body.serviceSlug);
    if (!serviceName) throw new HttpError(400, 'VALIDATION_ERROR', 'Unknown service');

    let companyId: Types.ObjectId | undefined;
    if (body.companySlug) companyId = await this.companies.getIdBySlug(body.companySlug);

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recent = await LeadModel.countDocuments({ 'contact.email': body.contact.email.toLowerCase(), createdAt: { $gte: since } });
    if (recent >= DAILY_LIMIT_PER_EMAIL) {
      throw new HttpError(429, 'TOO_MANY_REQUESTS', 'You have sent many requests today. Please try again tomorrow.');
    }

    const lead = await LeadModel.create({
      companyId,
      serviceSlug: body.serviceSlug,
      serviceName,
      budget: body.budget,
      timeline: body.timeline,
      description: body.description,
      preferredLocation: body.preferredLocation,
      contact: body.contact,
      ipHash,
    });
    return { id: lead._id.toString() };
  }

  async listByStatus(status: LeadStatus, page: number, limit: number): Promise<Page<Lead>> {
    const filter = { status };
    const [rows, total] = await Promise.all([
      LeadModel.find(filter, { ipHash: 0 })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<Lead[]>(),
      LeadModel.countDocuments(filter),
    ]);
    return toPage(rows, total, page, limit);
  }
}
