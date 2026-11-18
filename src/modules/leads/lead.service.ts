import { Types, type QueryFilter } from 'mongoose';
import { HttpError } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import type { CategoryService } from '../categories/category.service.js';
import type { CompanyService } from '../companies/company.service.js';
import { LeadModel, type Lead, type LeadStatus } from './lead.model.js';
import type { CreateLeadBody } from './lead.schemas.js';
import type { UserDto } from '../auth/auth.dto.js';
import { CompanyModel } from '../companies/company.model.js';
import type { MessageService } from '../messages/message.service.js';
import type { NotificationService } from '../notifications/notification.service.js';
import { budgetLabel, timelineLabel } from '../shared/labels.js';

/** Same email can send at most this many requests per day. */
const DAILY_LIMIT_PER_EMAIL = 10;

export class LeadService {
  constructor(
    private readonly companies: CompanyService,
    private readonly categories: CategoryService,
    private readonly messages?: MessageService,
    private readonly notify?: NotificationService,
  ) {}

  async create(body: CreateLeadBody, client: UserDto, ipHash: string): Promise<{ id: string }> {
    const serviceName = await this.categories.nameOf(body.serviceSlug);
    if (!serviceName) throw new HttpError(400, 'VALIDATION_ERROR', 'Unknown service');

    let companyId: Types.ObjectId | undefined;
    if (body.companySlug) companyId = await this.companies.getIdBySlug(body.companySlug);

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recent = await LeadModel.countDocuments({ clientUserId: client.id, createdAt: { $gte: since } });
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
      clientUserId: client.id,
      contact: { ...body.contact, email: client.email },
      ipHash,
    });
    if (companyId) await this.deliverToCompany(lead.toObject<Lead>(), companyId, client);
    return { id: lead._id.toString() };
  }

  /** Opens a conversation with the company and emails its owner. A failure here never loses the brief. */
  private async deliverToCompany(lead: Lead, companyId: Types.ObjectId, client: UserDto): Promise<void> {
    let conversationId: string | undefined;
    if (this.messages) {
      const text = [
        `Project brief: ${lead.serviceName}`,
        `Budget: ${budgetLabel(lead.budget)}`,
        `Start: ${timelineLabel(lead.timeline)}`,
        lead.preferredLocation ? `Preferred location: ${lead.preferredLocation}` : '',
        '',
        lead.description,
      ]
        .filter((line, index, all) => line !== '' || all[index - 1] !== '')
        .join('\n');
      conversationId = await this.messages.startFromLead(new Types.ObjectId(client.id), companyId, lead._id, `Brief: ${lead.serviceName}`, text);
      await LeadModel.updateOne({ _id: lead._id }, { $set: { conversationId } });
    }
    const [owner, company] = await Promise.all([
      this.companies.ownerContactById(companyId),
      CompanyModel.findById(companyId, { name: 1 }).lean<{ name: string }>(),
    ]);
    if (owner && company) {
      this.notify?.newLead(
        owner,
        company.name,
        {
          serviceName: lead.serviceName,
          budget: budgetLabel(lead.budget),
          description: lead.description,
          clientName: lead.contact?.name || `${client.firstName} ${client.lastName}`,
          clientEmail: client.email,
        },
        conversationId,
      );
    }
  }

  /** Quote requests the account has sent, with the company each was addressed to. */
  async listByClient(userId: string, page: number, limit: number): Promise<Page<ClientLeadDto>> {
    const filter = { clientUserId: new Types.ObjectId(userId) };
    const [rows, total] = await Promise.all([
      LeadModel.find(filter, { ipHash: 0 })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<Lead[]>(),
      LeadModel.countDocuments(filter),
    ]);
    const companyIds = [...new Set(rows.flatMap((row) => (row.companyId ? [row.companyId.toString()] : [])))];
    const companies = await CompanyModel.find({ _id: { $in: companyIds } }, { slug: 1, name: 1 }).lean<
      Array<{ _id: Types.ObjectId; slug: string; name: string }>
    >();
    const byId = new Map(companies.map((company) => [company._id.toString(), company]));
    const items = rows.map((row) => {
      const company = row.companyId ? byId.get(row.companyId.toString()) : undefined;
      return { ...toLeadDto(row), company: company ? { slug: company.slug, name: company.name } : null };
    });
    return toPage(items, total, page, limit);
  }

  /** Requests addressed to one company, for its owner's dashboard. */
  async listForCompany(companyId: Types.ObjectId, page: number, limit: number): Promise<Page<LeadDto>> {
    const filter: QueryFilter<Lead> = { companyId, status: { $ne: 'spam' } };
    const [rows, total] = await Promise.all([
      LeadModel.find(filter, { ipHash: 0 })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<Lead[]>(),
      LeadModel.countDocuments(filter),
    ]);
    return toPage(rows.map(toLeadDto), total, page, limit);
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

export interface LeadDto {
  id: string;
  serviceSlug: string;
  serviceName: string;
  budget: string;
  timeline: string;
  description: string;
  preferredLocation: string;
  contact: { name: string; email: string; phone: string; companyName: string };
  status: string;
  conversationId: string | null;
  createdAt: string;
}

export interface ClientLeadDto extends LeadDto {
  company: { slug: string; name: string } | null;
}

function toLeadDto(lead: Lead): LeadDto {
  return {
    id: lead._id.toString(),
    serviceSlug: lead.serviceSlug,
    serviceName: lead.serviceName,
    budget: lead.budget,
    timeline: lead.timeline,
    description: lead.description,
    preferredLocation: lead.preferredLocation,
    contact: {
      name: lead.contact?.name ?? '',
      email: lead.contact?.email ?? '',
      phone: lead.contact?.phone ?? '',
      companyName: lead.contact?.companyName ?? '',
    },
    status: lead.status,
    conversationId: lead.conversationId?.toString() ?? null,
    createdAt: lead.createdAt.toISOString(),
  };
}
