import { Types, type PipelineStage } from 'mongoose';
import { toPage, type Page } from '../../lib/request.js';
import { SubscriptionModel, VerificationModel, type SubscriptionStatus } from '../billing/billing.model.js';
import { CompanyModel, type Company } from '../companies/company.model.js';
import { AuditModel } from '../team/team.model.js';

/** The admin route that approves or rejects a Verified check; every call is in the activity log with the admin's email. */
const DECISION_ROUTE = '/v1/admin/verifications/:id';
/** The admin route that puts a listing live ("Approve and put live" in Listings). */
const LISTING_ROUTE = '/v1/admin/companies/:id';

export const APPROVED_BY = ['all', 'me', 'others'] as const;
export type ApprovedBy = (typeof APPROVED_BY)[number];
/** Live listings: also "direct", for listings that went live without an admin approval (invite profiles, imports). */
export const LISTING_BY = ['all', 'me', 'others', 'direct'] as const;
export type ListingBy = (typeof LISTING_BY)[number];
export const BADGE_FILTERS = ['all', 'live', 'off'] as const;
export type BadgeFilter = (typeof BADGE_FILTERS)[number];

export interface ApprovedCheck {
  _id: Types.ObjectId;
  legalName: string;
  gstin: string;
  registrationNumber: string;
  pan: string;
  address: string;
  status: 'approved';
  reviewNote: string;
  submittedAt: Date;
  decidedAt: Date | null;
  company: { slug: string; name: string; website: string; city: string; region: string } | null;
  badgeLive: boolean;
  subscriptionStatus: SubscriptionStatus | null;
  /** Email of the admin who approved it, from the activity log. Null when the log has no entry for it. */
  approvedBy: string | null;
  approvedAt: Date | null;
}

/**
 * Approved Verified checks with who approved them and when, so an admin can see
 * the companies they verified themselves. Reads the activity log; it writes nothing.
 */
export class VerifiedApprovalsService {
  private indexes: Promise<unknown> | null = null;

  /** Small partial indexes over only the Verified-check decisions in the activity log. */
  ensureIndexes(): Promise<unknown> {
    this.indexes ??= Promise.all([
      AuditModel.collection.createIndex({ targetId: 1, at: -1 }, { name: 'verification_decisions_target', partialFilterExpression: { route: DECISION_ROUTE } }),
      AuditModel.collection.createIndex({ actor: 1, at: -1 }, { name: 'verification_decisions_actor', partialFilterExpression: { route: DECISION_ROUTE } }),
      AuditModel.collection.createIndex({ targetId: 1, at: -1 }, { name: 'listing_decisions_target', partialFilterExpression: { route: LISTING_ROUTE } }),
      AuditModel.collection.createIndex({ actor: 1, at: -1 }, { name: 'listing_decisions_actor', partialFilterExpression: { route: LISTING_ROUTE } }),
    ]).catch(() => {
      this.indexes = null;
    });
    return this.indexes;
  }

  async list(filter: { approvedBy: ApprovedBy; actor: string; badge: BadgeFilter }, page: number, limit: number): Promise<Page<ApprovedCheck>> {
    await this.ensureIndexes();
    const match: Record<string, unknown> = { status: 'approved' };
    const actor = filter.actor.trim().toLowerCase();
    if (filter.approvedBy !== 'all') {
      const mine = actor ? await this.approvedIdsBy(actor) : [];
      match._id = filter.approvedBy === 'me' ? { $in: mine } : { $nin: mine };
    }
    const pipeline: PipelineStage[] = [
      { $match: match },
      { $lookup: { from: 'companies', localField: 'companyId', foreignField: '_id', as: 'company', pipeline: [{ $project: { slug: 1, name: 1, website: 1, verified: 1, headquarters: 1 } }] } },
      { $set: { company: { $first: '$company' } } },
    ];
    if (filter.badge !== 'all') pipeline.push({ $match: { 'company.verified': filter.badge === 'live' ? true : { $ne: true } } });
    pipeline.push(
      { $sort: { decidedAt: -1, _id: -1 } },
      { $facet: { rows: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'n' }] } },
    );
    const [result] = await VerificationModel.aggregate<{ rows: RawRow[]; total: Array<{ n: number }> }>(pipeline);
    const rows = result?.rows ?? [];
    const [approvals, subscriptions] = await Promise.all([this.approvals(rows.map((row) => String(row._id))), this.subscriptions(rows.map((row) => row.companyId))]);
    const items = rows.map((row): ApprovedCheck => {
      const approval = approvals.get(String(row._id));
      const company = row.company;
      return {
        _id: row._id,
        legalName: row.legalName,
        gstin: row.gstin ?? '',
        registrationNumber: row.registrationNumber ?? '',
        pan: row.pan,
        address: row.address,
        status: 'approved',
        reviewNote: row.reviewNote ?? '',
        submittedAt: row.submittedAt,
        decidedAt: row.decidedAt ?? null,
        company: company
          ? { slug: company.slug, name: company.name, website: company.website ?? '', city: company.headquarters?.city ?? '', region: company.headquarters?.region ?? '' }
          : null,
        badgeLive: Boolean(company?.verified),
        subscriptionStatus: subscriptions.get(String(row.companyId)) ?? null,
        approvedBy: approval?.actor && approval.actor !== 'unknown' ? approval.actor : null,
        approvedAt: approval?.at ?? row.decidedAt ?? null,
      };
    });
    return toPage(items, result?.total[0]?.n ?? 0, page, limit);
  }

  /**
   * Live listings with the admin who put each one live. "me" and "others" list only
   * listings an admin approved; listings that went live another way (imports, invite
   * profiles) show under "all" with no approver.
   */
  async listings(filter: { approvedBy: ListingBy; actor: string }, page: number, limit: number): Promise<Page<Company & { approvedBy: string | null; approvedAt: Date | null }>> {
    await this.ensureIndexes();
    const actor = filter.actor.trim().toLowerCase();
    const query: Record<string, unknown> = { status: 'published' };
    if (filter.approvedBy !== 'all') {
      const approved = { route: LISTING_ROUTE, method: 'PATCH', 'detail.status': 'published' };
      const toIds = (ids: string[]) => ids.filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id));
      if (filter.approvedBy === 'direct') {
        query._id = { $nin: toIds(await AuditModel.distinct('targetId', approved)) };
      } else {
        const mine: string[] = actor ? await AuditModel.distinct('targetId', { ...approved, actor }) : [];
        const mineSet = new Set(mine);
        const ids = filter.approvedBy === 'me' ? mine : (await AuditModel.distinct('targetId', { ...approved, actor: { $ne: actor } })).filter((id: string) => !mineSet.has(id));
        query._id = { $in: toIds(ids) };
      }
    }
    const sort: Record<string, 1 | -1> = filter.approvedBy === 'all' ? { createdAt: 1 } : { publishedAt: -1, _id: -1 };
    const [rows, total] = await Promise.all([
      CompanyModel.find(query).sort(sort).skip((page - 1) * limit).limit(limit).lean<Company[]>(),
      CompanyModel.countDocuments(query),
    ]);
    const approvals = await this.latest(LISTING_ROUTE, 'published', rows.map((row) => String(row._id)));
    const items = rows.map((row) => {
      const approval = approvals.get(String(row._id));
      // approvedBy null + approvedAt set: approved, but the log has no admin email. Both null: went live directly.
      return { ...row, approvedBy: approval?.actor && approval.actor !== 'unknown' ? approval.actor : null, approvedAt: approval?.at ?? null };
    });
    return toPage(items, total, page, limit);
  }

  /** Verification ids this admin approved. One approval per check, so the list stays small. */
  private async approvedIdsBy(actor: string): Promise<Types.ObjectId[]> {
    const ids: string[] = await AuditModel.distinct('targetId', { route: DECISION_ROUTE, actor, method: 'PATCH', 'detail.status': 'approved' });
    return ids.filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id));
  }

  /** The latest approval in the log for each check on the page. */
  private approvals(ids: string[]): Promise<Map<string, { actor: string; at: Date }>> {
    return this.latest(DECISION_ROUTE, 'approved', ids);
  }

  /** The latest logged change to `status` on each record, from one admin route. */
  private async latest(route: string, status: string, ids: string[]): Promise<Map<string, { actor: string; at: Date }>> {
    if (ids.length === 0) return new Map();
    const entries = await AuditModel.find({ route, targetId: { $in: ids }, method: 'PATCH', 'detail.status': status }, { targetId: 1, actor: 1, at: 1 })
      .sort({ at: -1 })
      .lean<Array<{ targetId: string; actor: string; at: Date }>>();
    const map = new Map<string, { actor: string; at: Date }>();
    for (const entry of entries) if (!map.has(entry.targetId)) map.set(entry.targetId, { actor: entry.actor, at: entry.at });
    return map;
  }

  /** Each company's latest Verified plan status (sponsored places are a separate product). */
  private async subscriptions(companyIds: Types.ObjectId[]): Promise<Map<string, SubscriptionStatus>> {
    if (companyIds.length === 0) return new Map();
    const rows = await SubscriptionModel.aggregate<{ _id: Types.ObjectId; status: SubscriptionStatus }>([
      { $match: { companyId: { $in: companyIds }, product: { $ne: 'sponsor' } } },
      { $sort: { companyId: 1, createdAt: -1, _id: -1 } },
      { $group: { _id: '$companyId', status: { $first: '$status' } } },
    ]);
    return new Map(rows.map((row) => [String(row._id), row.status]));
  }
}

interface RawRow {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  legalName: string;
  gstin?: string;
  registrationNumber?: string;
  pan: string;
  address: string;
  reviewNote?: string;
  submittedAt: Date;
  decidedAt?: Date | null;
  company?: { slug: string; name: string; website?: string; verified?: boolean; headquarters?: { city?: string; region?: string } };
}
