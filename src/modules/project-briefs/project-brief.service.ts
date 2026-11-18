import { Types } from 'mongoose';
import { HttpError, notFound } from '../../lib/errors.js';
import type { UserDto } from '../auth/auth.dto.js';
import type { CategoryService } from '../categories/category.service.js';
import { toSummary, type CompanySummaryDto } from '../companies/company.dto.js';
import { CompanyModel, type Company } from '../companies/company.model.js';
import { CompanyDetailsModel, type CompanyDetails } from '../company-details/company-details.model.js';
import { LeadModel } from '../leads/lead.model.js';
import type { LeadService } from '../leads/lead.service.js';
import { ReviewModel } from '../reviews/review.model.js';
import { BUDGET_UPPER_BOUND } from '../shared/constants.js';
import { budgetLabel, timelineLabel } from '../shared/labels.js';
import { ProjectBriefModel, type ProjectBrief } from './project-brief.model.js';
import { MAX_SEND, type CreateBriefBody, type SendBriefBody, type UpdateBriefBody } from './project-brief.schemas.js';

const DEFAULT_QUESTIONS = [
  'Can you share two or three similar projects you have delivered?',
  'What would your process and timeline look like for this project?',
  'How do you price this kind of work, and what do you need from us for an estimate?',
  'Who from your team would work on this project?',
];

const DEFAULT_DELIVERABLES = [
  'A clear project plan with milestones and dates',
  'Regular progress updates and one point of contact',
  'Handover of all files, code and access at the end of the project',
];

export interface BriefDto {
  id: string;
  serviceSlug: string;
  serviceName: string;
  goal: string;
  locationPreference: ProjectBrief['locationPreference'];
  countries: string[];
  nearCity: string;
  website: string;
  companyName: string;
  about: string;
  employees: string;
  budget: string;
  timeline: string;
  introduction: string;
  objectives: string[];
  deliverables: string[];
  questions: string[];
  additionalRequirements: string;
  status: 'draft' | 'sent';
  sentCount: number;
  sentAt: string | null;
  createdAt: string;
}

export interface BriefProviderDto {
  company: CompanySummaryDto;
  /** Does the company's minimum project size fit this brief's budget? */
  budgetFit: 'fits' | 'above';
  /** Price range from the company's published packages for this service, in USD. */
  estimate: { from: number; to: number } | null;
  /** Newest published review for this service (or any service), shortened. */
  reviewSnippet: { text: string; rating: number; projectTitle: string } | null;
  serviceReviewCount: number;
  conversationId: string | null;
}

function toDto(brief: ProjectBrief): BriefDto {
  return {
    id: brief._id.toString(),
    serviceSlug: brief.serviceSlug,
    serviceName: brief.serviceName,
    goal: brief.goal,
    locationPreference: brief.locationPreference,
    countries: brief.countries,
    nearCity: brief.nearCity,
    website: brief.website,
    companyName: brief.companyName,
    about: brief.about,
    employees: brief.employees,
    budget: brief.budget,
    timeline: brief.timeline,
    introduction: brief.introduction,
    objectives: brief.objectives,
    deliverables: brief.deliverables,
    questions: brief.questions,
    additionalRequirements: brief.additionalRequirements,
    status: brief.status,
    sentCount: brief.sentTo.length,
    sentAt: brief.sentAt ? brief.sentAt.toISOString() : null,
    createdAt: brief.createdAt.toISOString(),
  };
}

/** Sentences from the client's own words, used as the first draft of the objectives. */
export function objectivesFrom(goal: string): string[] {
  const sentences = goal
    .split(/(?<=[.!?])\s+|\n+/)
    .map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((line) => line.length >= 12);
  const list = (sentences.length ? sentences : [goal.trim()]).slice(0, 5).map((line) => line.slice(0, 300));
  return [...new Set(list)];
}

export function introductionFrom(body: Pick<CreateBriefBody, 'companyName' | 'about' | 'employees' | 'goal' | 'website'>, serviceName: string): string {
  const who = body.companyName ? `We are ${body.companyName}` : 'We are';
  const size = body.employees ? `, a team of ${body.employees} people` : '';
  const site = body.website ? ` (${body.website})` : '';
  const opening = body.companyName || body.employees ? `${who}${site}${size}, looking for a ${serviceName} partner.` : `We are looking for a ${serviceName} partner.`;
  return [opening, body.about, body.goal].filter(Boolean).join('\n\n').slice(0, 3000);
}

export class ProjectBriefService {
  constructor(
    private readonly categories: CategoryService,
    private readonly leads: LeadService,
  ) {}

  async create(user: UserDto, body: CreateBriefBody): Promise<BriefDto> {
    const serviceName = await this.categories.nameOf(body.serviceSlug);
    if (!serviceName) throw new HttpError(400, 'VALIDATION_ERROR', 'Unknown service');
    const recent = await ProjectBriefModel.countDocuments({ clientUserId: user.id, createdAt: { $gte: new Date(Date.now() - 86_400_000) } });
    if (recent >= 20) throw new HttpError(429, 'TOO_MANY_REQUESTS', 'You have started many briefs today. Please try again tomorrow.');
    const brief = await ProjectBriefModel.create({
      ...body,
      clientUserId: user.id,
      serviceName,
      introduction: introductionFrom(body, serviceName),
      objectives: objectivesFrom(body.goal),
      deliverables: [`${serviceName} work that meets the goals above`, ...DEFAULT_DELIVERABLES],
      questions: DEFAULT_QUESTIONS,
    });
    return toDto(brief.toObject<ProjectBrief>());
  }

  async list(userId: string): Promise<BriefDto[]> {
    const briefs = await ProjectBriefModel.find({ clientUserId: userId }).sort({ createdAt: -1 }).limit(50).lean<ProjectBrief[]>();
    return briefs.map(toDto);
  }

  async get(userId: string, id: string): Promise<{ brief: BriefDto; providers: BriefProviderDto[]; suggestions: BriefProviderDto[] }> {
    const brief = await this.owned(userId, id);
    const sentIds = brief.sentTo.map((row) => row.companyId);
    const [sent, matches] = await Promise.all([
      CompanyModel.find({ _id: { $in: sentIds }, status: 'published' }).lean<Company[]>(),
      this.matches(brief, sentIds, MAX_SEND),
    ]);
    const order = new Map(sentIds.map((companyId, index) => [companyId.toString(), index]));
    sent.sort((a, b) => (order.get(a._id.toString()) ?? 0) - (order.get(b._id.toString()) ?? 0));
    const conversations = await this.conversationIds(brief);
    const [providers, suggestions] = await Promise.all([this.compare(brief, sent, conversations), this.compare(brief, matches, new Map())]);
    return { brief: toDto(brief), providers, suggestions };
  }

  async update(userId: string, id: string, body: UpdateBriefBody): Promise<BriefDto> {
    const brief = await ProjectBriefModel.findOneAndUpdate(
      { _id: this.objectId(id), clientUserId: userId },
      { $set: body },
      { returnDocument: 'after' },
    ).lean<ProjectBrief>();
    if (!brief) throw notFound('Brief not found');
    return toDto(brief);
  }

  async send(user: UserDto, id: string, body: SendBriefBody, ipHash: string): Promise<{ sent: number }> {
    const brief = await this.owned(user.id, id);
    const already = brief.sentTo.map((row) => row.companyId);
    if (already.length >= MAX_SEND * 3) throw new HttpError(400, 'VALIDATION_ERROR', 'This brief has already gone to the most companies we allow.');
    let targets: Array<Pick<Company, '_id' | 'slug'>>;
    if (body.companySlugs.length) {
      targets = await CompanyModel.find({ slug: { $in: body.companySlugs }, status: 'published', _id: { $nin: already } }, { slug: 1 }).lean<
        Array<Pick<Company, '_id' | 'slug'>>
      >();
    } else {
      targets = await this.matches(brief, already, MAX_SEND);
    }
    if (!targets.length) throw new HttpError(400, 'VALIDATION_ERROR', 'No new matching companies to send this brief to yet.');

    const description = this.briefText(brief);
    const delivered: ProjectBrief['sentTo'] = [];
    for (const company of targets.slice(0, MAX_SEND)) {
      try {
        const lead = await this.leads.create(
          {
            companySlug: company.slug,
            serviceSlug: brief.serviceSlug,
            budget: brief.budget,
            timeline: brief.timeline,
            description,
            preferredLocation: this.locationText(brief),
            contact: { name: body.contactName, phone: body.contactPhone, companyName: brief.companyName },
          },
          user,
          ipHash,
        );
        delivered.push({ companyId: company._id, leadId: new Types.ObjectId(lead.id), sentAt: new Date() });
      } catch (error) {
        // The daily limit stops the rest; keep what already went out.
        if (error instanceof HttpError && error.statusCode === 429 && delivered.length) break;
        if (!delivered.length) throw error;
        break;
      }
    }
    await ProjectBriefModel.updateOne(
      { _id: brief._id },
      { $push: { sentTo: { $each: delivered } }, $set: { status: 'sent', sentAt: brief.sentAt ?? new Date() } },
    );
    return { sent: delivered.length };
  }

  /** Published companies that offer the service, in the client's preferred countries, best first. */
  private async matches(brief: ProjectBrief, exclude: Types.ObjectId[], limit: number): Promise<Company[]> {
    const keys =
      brief.locationPreference === 'any' || !brief.countries.length
        ? [`s:${brief.serviceSlug}`]
        : brief.countries.map((code) => `sc:${brief.serviceSlug}:${code}`);
    const base: Record<string, unknown> = { status: 'published', searchKeys: { $in: keys }, _id: { $nin: exclude } };
    const sort = { verified: -1, rankScore: -1, _id: -1 } as const;
    const fitting = await CompanyModel.find({ ...base, minProjectSize: { $lte: BUDGET_UPPER_BOUND[brief.budget] } })
      .sort(sort)
      .limit(limit)
      .lean<Company[]>();
    if (fitting.length >= limit) return fitting;
    const more = await CompanyModel.find({ ...base, _id: { $nin: [...exclude, ...fitting.map((c) => c._id)] } })
      .sort(sort)
      .limit(limit - fitting.length)
      .lean<Company[]>();
    return [...fitting, ...more];
  }

  private async compare(brief: ProjectBrief, companies: Company[], conversations: Map<string, string>): Promise<BriefProviderDto[]> {
    if (!companies.length) return [];
    const ids = companies.map((company) => company._id);
    const [details, latest, counts] = await Promise.all([
      CompanyDetailsModel.find({ companyId: { $in: ids } }, { companyId: 1, packages: 1 }).lean<Array<Pick<CompanyDetails, 'companyId' | 'packages'>>>(),
      ReviewModel.aggregate<{ _id: Types.ObjectId; results: string; rating: number; title: string }>([
        { $match: { companyId: { $in: ids }, status: 'published' } },
        { $sort: { publishedAt: -1 } },
        {
          $group: {
            _id: '$companyId',
            results: { $first: '$content.results' },
            rating: { $first: '$ratings.overall' },
            title: { $first: '$project.title' },
          },
        },
      ]),
      ReviewModel.aggregate<{ _id: Types.ObjectId; count: number }>([
        { $match: { companyId: { $in: ids }, status: 'published', 'project.serviceSlug': brief.serviceSlug } },
        { $group: { _id: '$companyId', count: { $sum: 1 } } },
      ]),
    ]);
    const detailsBy = new Map(details.map((row) => [row.companyId.toString(), row]));
    const latestBy = new Map(latest.map((row) => [row._id.toString(), row]));
    const countBy = new Map(counts.map((row) => [row._id.toString(), row.count]));
    const bound = BUDGET_UPPER_BOUND[brief.budget];
    return companies.map((company) => {
      const id = company._id.toString();
      const packages = (detailsBy.get(id)?.packages ?? []).filter((item) => item.status === 'published' && item.serviceSlug === brief.serviceSlug);
      const prices = packages.flatMap((item) => item.tiers.map((tier) => tier.price));
      const review = latestBy.get(id);
      const text = review?.results ?? '';
      return {
        company: toSummary(company),
        budgetFit: company.minProjectSize <= bound ? 'fits' : 'above',
        estimate: prices.length ? { from: Math.min(...prices), to: Math.max(...prices) } : null,
        reviewSnippet: review ? { text: text.length > 280 ? `${text.slice(0, 277).trimEnd()}…` : text, rating: review.rating, projectTitle: review.title } : null,
        serviceReviewCount: countBy.get(id) ?? 0,
        conversationId: conversations.get(id) ?? null,
      };
    });
  }

  private async conversationIds(brief: ProjectBrief): Promise<Map<string, string>> {
    const leadIds = brief.sentTo.map((row) => row.leadId).filter((value): value is Types.ObjectId => Boolean(value));
    if (!leadIds.length) return new Map();
    const rows = await LeadModel.find({ _id: { $in: leadIds } }, { companyId: 1, conversationId: 1 }).lean<
      Array<{ companyId?: Types.ObjectId | null; conversationId?: Types.ObjectId | null }>
    >();
    return new Map(
      rows.filter((row) => row.companyId && row.conversationId).map((row) => [row.companyId!.toString(), row.conversationId!.toString()]),
    );
  }

  private briefText(brief: ProjectBrief): string {
    const list = (title: string, items: string[]) => (items.length ? `${title}\n${items.map((item) => `- ${item}`).join('\n')}` : '');
    return [
      brief.introduction,
      list('Objectives', brief.objectives),
      list('Key deliverables', brief.deliverables),
      list('Questions for you', brief.questions),
      brief.additionalRequirements ? `Additional requirements\n${brief.additionalRequirements}` : '',
      `Budget: ${budgetLabel(brief.budget)}. Start: ${timelineLabel(brief.timeline)}.`,
    ]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 5000);
  }

  private locationText(brief: ProjectBrief): string {
    if (brief.locationPreference === 'countries') return `Companies in ${brief.countries.join(', ')}`.slice(0, 120);
    if (brief.locationPreference === 'near') return `Near ${brief.nearCity || 'me'}, for in-person work`.slice(0, 120);
    return '';
  }

  private async owned(userId: string, id: string): Promise<ProjectBrief> {
    const brief = await ProjectBriefModel.findOne({ _id: this.objectId(id), clientUserId: userId }).lean<ProjectBrief>();
    if (!brief) throw notFound('Brief not found');
    return brief;
  }

  private objectId(id: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(id)) throw notFound('Brief not found');
    return new Types.ObjectId(id);
  }
}
