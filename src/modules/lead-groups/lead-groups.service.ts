import type { PipelineStage, Types } from 'mongoose';
import { toPage, type Page } from '../../lib/request.js';
import { CompanyModel } from '../companies/company.model.js';
import { LeadModel, type LeadStatus } from '../leads/lead.model.js';

/**
 * A client sends one brief to each company separately, so the same brief is stored once per
 * company. The admin panel shows and counts it once: same client email, service and text.
 */
const GROUP_KEY = { email: '$contact.email', service: '$serviceSlug', text: '$description' } as const;

export interface LeadGroup {
  /** Id of the newest brief in the group, stable enough for React keys. */
  id: string;
  serviceSlug: string;
  serviceName: string;
  budget: string;
  timeline: string;
  description: string;
  preferredLocation: string;
  contact: { name: string; email: string; phone: string; companyName: string };
  status: LeadStatus;
  /** First and last time it was sent. */
  firstSentAt: string;
  lastSentAt: string;
  /** One entry per company it went to; company is null for an open brief with no company chosen. */
  sentTo: Array<{ leadId: string; company: { slug: string; name: string } | null; removed: boolean; sentAt: string }>;
}

interface GroupRow {
  _id: unknown;
  latest: {
    _id: Types.ObjectId;
    serviceSlug: string;
    serviceName: string;
    budget: string;
    timeline: string;
    description: string;
    preferredLocation?: string;
    contact: { name: string; email: string; phone?: string; companyName?: string };
    status: LeadStatus;
  };
  firstSentAt: Date;
  lastSentAt: Date;
  sentTo: Array<{ leadId: Types.ObjectId; companyId?: Types.ObjectId | null; sentAt: Date }>;
}

/** Client briefs with one status, one row per brief however many companies it went to, newest first. */
export async function listLeadGroups(status: LeadStatus, page: number, limit: number): Promise<Page<LeadGroup>> {
  const pipeline: PipelineStage[] = [
    { $match: { status } },
    { $sort: { createdAt: -1 } },
    {
      $group: {
        _id: GROUP_KEY,
        latest: { $first: '$$ROOT' },
        firstSentAt: { $min: '$createdAt' },
        lastSentAt: { $max: '$createdAt' },
        sentTo: { $push: { leadId: '$_id', companyId: '$companyId', sentAt: '$createdAt' } },
      },
    },
    { $sort: { lastSentAt: -1, 'latest._id': -1 } },
    {
      $facet: {
        items: [
          { $skip: (page - 1) * limit },
          { $limit: limit },
          { $project: { 'latest.ipHash': 0, 'latest.conversationId': 0, 'latest.clientUserId': 0 } },
        ],
        total: [{ $count: 'n' }],
      },
    },
  ];
  const [result] = await LeadModel.aggregate<{ items: GroupRow[]; total: Array<{ n: number }> }>(pipeline).allowDiskUse(true);
  const rows = result?.items ?? [];
  const total = result?.total[0]?.n ?? 0;

  const ids = [...new Set(rows.flatMap((row) => row.sentTo.flatMap((s) => (s.companyId ? [s.companyId.toString()] : []))))];
  const companies = ids.length
    ? await CompanyModel.find({ _id: { $in: ids } }, { slug: 1, name: 1 }).lean<Array<{ _id: Types.ObjectId; slug: string; name: string }>>()
    : [];
  const byId = new Map(companies.map((c) => [c._id.toString(), { slug: c.slug, name: c.name }]));

  const items = rows.map((row): LeadGroup => {
    const l = row.latest;
    return {
      id: l._id.toString(),
      serviceSlug: l.serviceSlug,
      serviceName: l.serviceName,
      budget: l.budget,
      timeline: l.timeline,
      description: l.description,
      preferredLocation: l.preferredLocation ?? '',
      contact: { name: l.contact.name, email: l.contact.email, phone: l.contact.phone ?? '', companyName: l.contact.companyName ?? '' },
      status: l.status,
      firstSentAt: row.firstSentAt.toISOString(),
      lastSentAt: row.lastSentAt.toISOString(),
      sentTo: row.sentTo
        .slice()
        .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())
        .map((s) => {
          const company = s.companyId ? (byId.get(s.companyId.toString()) ?? null) : null;
          return { leadId: s.leadId.toString(), company, removed: Boolean(s.companyId) && !company, sentAt: s.sentAt.toISOString() };
        }),
    };
  });
  return toPage(items, total, page, limit);
}

/** New briefs counted once per client brief; only those sent after `after` when given. */
export async function countNewLeadGroups(after?: Date): Promise<number> {
  const [row] = await LeadModel.aggregate<{ n: number }>([
    { $match: { status: 'new', ...(after ? { createdAt: { $gt: after } } : {}) } },
    { $group: { _id: GROUP_KEY } },
    { $count: 'n' },
  ]).allowDiskUse(true);
  return row?.n ?? 0;
}
