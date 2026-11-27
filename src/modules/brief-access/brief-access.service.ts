import type { Types } from 'mongoose';
import { isDuplicateKey } from '../../lib/errors.js';
import { PAYING_STATUSES, SubscriptionModel } from '../billing/billing.model.js';
import { CompanyModel } from '../companies/company.model.js';
import { LeadModel } from '../leads/lead.model.js';
import { BriefQuotaModel } from './brief-quota.model.js';

/** Briefs a company on the free profile can read in full, in total (not per month). */
export const FREE_BRIEFS = 5;

export interface BriefAccessDto {
  /** On the Verified plan: every brief, with the client's email and phone. */
  paid: boolean;
  freeLimit: number;
  /** Free briefs already received (never more than the limit). */
  used: number;
  remaining: number;
  /** Briefs kept for the company that open once it joins the Verified plan. */
  locked: number;
}

/**
 * Who may read a project brief in full.
 *
 * - A company on the Verified plan gets every brief and the client's contact details.
 * - A free company gets its first FREE_BRIEFS briefs in full, without the client's email or phone
 *   (it answers through Accelfied Messages). Later briefs are still saved and still emailed,
 *   but locked: the company sees the service and budget, and the rest opens once it pays.
 */
export class BriefAccessService {
  /**
   * Paying for the Verified plan. The badge also needs our document check, so a company
   * that paid and is still in review already gets unlimited briefs.
   */
  async isPaid(companyId: Types.ObjectId): Promise<boolean> {
    const [company, paying] = await Promise.all([
      CompanyModel.findById(companyId, { verified: 1 }).lean<{ verified?: boolean }>(),
      SubscriptionModel.exists({ companyId, product: { $ne: 'sponsor' }, status: { $in: PAYING_STATUSES } }),
    ]);
    return company?.verified === true || Boolean(paying);
  }

  /**
   * Called once for each new brief, before it is shown or emailed. Returns whether the
   * brief is locked. A paying company never uses up a free place.
   */
  async decide(companyId: Types.ObjectId, leadId: Types.ObjectId): Promise<{ paid: boolean; locked: boolean }> {
    if (await this.isPaid(companyId)) return { paid: true, locked: false };
    await this.ensureQuota(companyId, leadId);
    const took = await BriefQuotaModel.findOneAndUpdate({ _id: companyId, used: { $lt: FREE_BRIEFS } }, { $inc: { used: 1 } }).lean();
    return { paid: false, locked: !took };
  }

  async status(companyId: Types.ObjectId): Promise<BriefAccessDto> {
    const [paid, quota, locked] = await Promise.all([
      this.isPaid(companyId),
      BriefQuotaModel.findById(companyId).lean<{ used: number }>(),
      LeadModel.countDocuments({ companyId, locked: true, status: { $ne: 'spam' } }),
    ]);
    // A company that has had no brief since the limit began has no quota yet: count its earlier briefs.
    const used = Math.min(FREE_BRIEFS, quota ? quota.used : await this.earlierBriefs(companyId));
    return { paid, freeLimit: FREE_BRIEFS, used, remaining: FREE_BRIEFS - used, locked: paid ? 0 : locked };
  }

  /** Of these briefs, the ones the company may not read yet. Empty for a paying company. */
  async lockedAmong(companyId: Types.ObjectId, leadIds: Types.ObjectId[]): Promise<Set<string>> {
    if (!leadIds.length) return new Set();
    const rows = await LeadModel.find({ _id: { $in: leadIds }, companyId, locked: true }, { _id: 1 }).lean<Array<{ _id: Types.ObjectId }>>();
    if (!rows.length || (await this.isPaid(companyId))) return new Set();
    return new Set(rows.map((row) => row._id.toString()));
  }

  /** Briefs from before the limit count toward it, so the first quota starts from them. */
  private async ensureQuota(companyId: Types.ObjectId, current: Types.ObjectId): Promise<void> {
    if (await BriefQuotaModel.exists({ _id: companyId })) return;
    const earlier = await this.earlierBriefs(companyId, current);
    try {
      await BriefQuotaModel.updateOne({ _id: companyId }, { $setOnInsert: { used: earlier } }, { upsert: true });
    } catch (error) {
      // Two first briefs at once: the other one made it.
      if (!isDuplicateKey(error)) throw error;
    }
  }

  private earlierBriefs(companyId: Types.ObjectId, except?: Types.ObjectId): Promise<number> {
    return LeadModel.countDocuments({ companyId, locked: { $ne: true }, ...(except ? { _id: { $ne: except } } : {}) });
  }
}
