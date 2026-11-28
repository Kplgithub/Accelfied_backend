import { Types } from 'mongoose';
import { toPage, type Page } from '../../lib/request.js';
import { UserModel } from '../auth/user.model.js';
import { SettingModel, VerificationModel } from '../billing/billing.model.js';
import { CompanyImportModel } from '../company-import/company-import.model.js';
import { CompanyInviteModel } from '../company-invites/company-invite.model.js';
import { PREPARED_BY } from '../company-invites/invite-profile.js';
import { CompanyModel } from '../companies/company.model.js';
import { PERSONAL_LINK_REF } from '../personal-links/personal-link.service.js';
import { PersonalLinkModel } from '../personal-links/personal-link.model.js';
import { AuditModel } from '../team/team.model.js';
import { COMPANY_SOURCES, CompanyJourneyModel, PersonalLinkSignupModel, type CompanyJourney, type CompanySource } from './company-journey.model.js';

const LISTING_ROUTE = '/v1/admin/companies/:id';
const CHECK_ROUTE = '/v1/admin/verifications/:id';
const CURSOR_KEY = 'company-journeys.cursor';
/** The page rebuilds changed companies when the last run is older than this. */
const STALE_MS = 2 * 60_000;
const BATCH = 500;
/** A link opened this long before the account was made still counts as where it came from. */
const SIGNUP_WINDOW_MS = 60 * 24 * 3600_000;

export const ACCOUNT_FILTERS = ['all', 'created', 'none'] as const;
export const APPROVER_FILTERS = ['all', 'me', 'others', 'none'] as const;
export const BADGE_STATES = ['all', 'verified', 'waiting', 'not'] as const;

export interface JourneyFilter {
  source?: CompanySource;
  account: (typeof ACCOUNT_FILTERS)[number];
  approvedBy: (typeof APPROVER_FILTERS)[number];
  actor: string;
  badge: (typeof BADGE_STATES)[number];
  q?: string;
}

type Log = (message: string, error?: unknown) => void;

/** The admin All companies page: where each company came from, and each step after that. */
export class CompanyJourneyService {
  private running: Promise<void> | null = null;
  private lastRunAt = 0;

  constructor(private readonly log: Log = () => undefined) {}

  /**
   * The website calls this right after a visitor who opened a personal link made an account.
   * Only a fresh account counts, and only once.
   */
  async recordSignup(userId: string, ref: string, now = new Date()): Promise<boolean> {
    if (!PERSONAL_LINK_REF.test(ref) || !Types.ObjectId.isValid(userId)) return false;
    const [user, link] = await Promise.all([
      UserModel.findById(userId, { createdAt: 1 }).lean<{ createdAt: Date }>(),
      PersonalLinkModel.findOne({ ref }, { createdAt: 1 }).lean<{ createdAt: Date }>(),
    ]);
    if (!user || !link) return false;
    // The account must be newer than the link, and not old: someone who already had an account did not join from it.
    if (user.createdAt < link.createdAt || now.getTime() - user.createdAt.getTime() > SIGNUP_WINDOW_MS) return false;
    const result = await PersonalLinkSignupModel.updateOne({ userId: new Types.ObjectId(userId) }, { $setOnInsert: { ref, at: now } }, { upsert: true });
    if (result.upsertedCount) {
      const owned = await CompanyModel.find({ ownerId: userId }, { _id: 1 }).lean<Array<{ _id: Types.ObjectId }>>();
      if (owned.length) await this.build(owned.map((row) => row._id));
    }
    return result.upsertedCount > 0;
  }

  async list(filter: JourneyFilter, page: number, limit: number): Promise<Page<CompanyJourney> & { counts: Record<string, number>; updatedAt: Date | null }> {
    await this.ensureFresh();
    const query: Record<string, unknown> = {};
    if (filter.source) query.source = filter.source;
    if (filter.account === 'created') query.accountAt = { $type: 'date' };
    if (filter.account === 'none') query.accountAt = { $not: { $type: 'date' } };
    const me = filter.actor.trim().toLowerCase();
    if (filter.approvedBy === 'me') query.approvers = me || '__nobody__';
    if (filter.approvedBy === 'others') query.$and = [{ 'approvers.0': { $exists: true } }, { approvers: { $ne: me } }];
    if (filter.approvedBy === 'none') query['approvers.0'] = { $exists: false };
    if (filter.badge === 'verified') query.badge = true;
    if (filter.badge === 'waiting') query['check.status'] = 'pending';
    if (filter.badge === 'not') Object.assign(query, { badge: { $ne: true }, 'check.status': { $ne: 'pending' } });
    if (filter.q) query.nameLower = { $regex: escapeRegex(filter.q.trim().toLowerCase()) };
    const [rows, total, grouped, cursor] = await Promise.all([
      CompanyJourneyModel.find(query).sort({ companyCreatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean<CompanyJourney[]>(),
      CompanyJourneyModel.countDocuments(query),
      CompanyJourneyModel.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$source', n: { $sum: 1 } } }]),
      SettingModel.findById(CURSOR_KEY).lean<{ value?: Date }>(),
    ]);
    const counts: Record<string, number> = { all: 0, ...Object.fromEntries(COMPANY_SOURCES.map((source) => [source, 0])) };
    for (const row of grouped) {
      counts[row._id] = row.n;
      counts.all = (counts.all ?? 0) + row.n;
    }
    return { ...toPage(rows, total, page, limit), counts, updatedAt: cursor?.value ?? null };
  }

  /** Rebuilds changed companies when the last run is old. The first run builds everything and is waited for. */
  async ensureFresh(): Promise<void> {
    if (Date.now() - this.lastRunAt < STALE_MS) return;
    const hasRows = this.lastRunAt > 0 || (await SettingModel.exists({ _id: CURSOR_KEY }));
    const run = this.sync();
    if (!hasRows) await run;
  }

  /** One run at a time. */
  sync(): Promise<void> {
    this.running ??= this.syncOnce()
      .catch((error: unknown) => this.log('Company journeys could not be rebuilt', error))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async syncOnce(): Promise<void> {
    const startedAt = new Date(Date.now() - 5_000);
    this.lastRunAt = Date.now();
    await this.ensureIndexes();
    const cursor = await SettingModel.findById(CURSOR_KEY).lean<{ value?: Date }>();
    const since = cursor?.value ? new Date(cursor.value) : null;
    if (!since) {
      let last: Types.ObjectId | null = null;
      for (;;) {
        const ids: Array<{ _id: Types.ObjectId }> = await CompanyModel.find(last ? { _id: { $gt: last } } : {}, { _id: 1 }).sort({ _id: 1 }).limit(BATCH).lean<Array<{ _id: Types.ObjectId }>>();
        if (!ids.length) break;
        await this.build(ids.map((row) => row._id));
        last = ids[ids.length - 1]!._id;
      }
    } else {
      const ids = await this.changedSince(since);
      for (let i = 0; i < ids.length; i += BATCH) await this.build(ids.slice(i, i + BATCH));
    }
    await SettingModel.updateOne({ _id: CURSOR_KEY }, { $set: { value: startedAt } }, { upsert: true });
    this.lastRunAt = Date.now();
  }

  /** Companies touched by anything the page shows since the last run. */
  private async changedSince(since: Date): Promise<Types.ObjectId[]> {
    const [companies, invites, checks, audits, signups, imports, links] = await Promise.all([
      CompanyModel.find({ updatedAt: { $gte: since } }, { _id: 1 }).lean<Array<{ _id: Types.ObjectId }>>(),
      CompanyInviteModel.find({ updatedAt: { $gte: since } }, { companyId: 1, preparedCompanyId: 1, userId: 1 }).lean<Array<{ companyId?: Types.ObjectId; preparedCompanyId?: Types.ObjectId; userId?: Types.ObjectId }>>(),
      VerificationModel.find({ updatedAt: { $gte: since } }, { companyId: 1 }).lean<Array<{ companyId: Types.ObjectId }>>(),
      AuditModel.find({ at: { $gte: since }, route: { $in: [LISTING_ROUTE, CHECK_ROUTE] } }, { route: 1, targetId: 1 }).lean<Array<{ route: string; targetId: string }>>(),
      PersonalLinkSignupModel.find({ at: { $gte: since } }, { userId: 1 }).lean<Array<{ userId: Types.ObjectId }>>(),
      CompanyImportModel.find({ createdAt: { $gte: since } }, { 'lines.companyId': 1 }).lean<Array<{ lines: Array<{ companyId?: Types.ObjectId }> }>>(),
      PersonalLinkModel.find({ updatedAt: { $gte: since } }, { ref: 1 }).lean<Array<{ ref: string }>>(),
    ]);
    const ids = new Set<string>();
    const add = (id: unknown) => id && ids.add(String(id));
    companies.forEach((row) => add(row._id));
    invites.forEach((row) => [add(row.companyId), add(row.preparedCompanyId)]);
    checks.forEach((row) => add(row.companyId));
    imports.forEach((run) => run.lines.forEach((line) => add(line.companyId)));
    audits.filter((row) => row.route === LISTING_ROUTE).forEach((row) => add(row.targetId));
    const checkIds = audits.filter((row) => row.route === CHECK_ROUTE && Types.ObjectId.isValid(row.targetId)).map((row) => new Types.ObjectId(row.targetId));
    const linkSignups = links.length ? await PersonalLinkSignupModel.find({ ref: { $in: links.map((link) => link.ref) } }, { userId: 1 }).lean<Array<{ userId: Types.ObjectId }>>() : [];
    const owners = [...signups, ...linkSignups].map((row) => row.userId).concat(invites.flatMap((row) => (row.userId ? [row.userId] : [])));
    const [byCheck, byOwner] = await Promise.all([
      checkIds.length ? VerificationModel.find({ _id: { $in: checkIds } }, { companyId: 1 }).lean<Array<{ companyId: Types.ObjectId }>>() : [],
      owners.length ? CompanyModel.find({ ownerId: { $in: owners } }, { _id: 1 }).lean<Array<{ _id: Types.ObjectId }>>() : [],
    ]);
    byCheck.forEach((row) => add(row.companyId));
    byOwner.forEach((row) => add(row._id));
    return [...ids].filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id));
  }

  /** Rebuilds the rows of these companies from the records they came from. */
  async build(ids: Types.ObjectId[]): Promise<void> {
    if (!ids.length) return;
    const companies = await CompanyModel.find(
      { _id: { $in: ids } },
      { name: 1, slug: 1, status: 1, verified: 1, ownerId: 1, createdAt: 1, 'applicant.jobTitle': 1 },
    ).lean<Array<{ _id: Types.ObjectId; name: string; slug: string; status: string; verified?: boolean; ownerId?: Types.ObjectId | null; createdAt: Date; applicant?: { jobTitle?: string } }>>();
    const found = new Set(companies.map((row) => String(row._id)));
    const gone = ids.filter((id) => !found.has(String(id)));
    if (gone.length) await CompanyJourneyModel.deleteMany({ _id: { $in: gone } });
    if (!companies.length) return;

    const companyIds = companies.map((row) => row._id);
    const ownerIds = companies.flatMap((row) => (row.ownerId ? [row.ownerId] : []));
    const idStrings = companyIds.map(String);
    const [invites, imports, owners, signups, checks, listingAudits] = await Promise.all([
      CompanyInviteModel.find(
        { $or: [{ preparedCompanyId: { $in: companyIds } }, { companyId: { $in: companyIds } }, ...(ownerIds.length ? [{ userId: { $in: ownerIds } }] : [])] },
        { companyId: 1, preparedCompanyId: 1, userId: 1, status: 1, sendCount: 1, lastSentAt: 1, createdAt: 1, invitedBy: 1, firstClickedAt: 1, clickCount: 1, activatedAt: 1, joinedAt: 1 },
      ).lean<InviteRow[]>(),
      CompanyImportModel.find({ 'lines.companyId': { $in: companyIds } }, { actor: 1, createdAt: 1, 'lines.companyId': 1 }).lean<Array<{ actor: string; createdAt: Date; lines: Array<{ companyId?: Types.ObjectId }> }>>(),
      ownerIds.length ? UserModel.find({ _id: { $in: ownerIds } }, { createdAt: 1 }).lean<Array<{ _id: Types.ObjectId; createdAt: Date }>>() : [],
      ownerIds.length ? PersonalLinkSignupModel.find({ userId: { $in: ownerIds } }).lean<Array<{ userId: Types.ObjectId; ref: string; at: Date }>>() : [],
      VerificationModel.find({ companyId: { $in: companyIds } }, { companyId: 1, status: 1, submittedAt: 1, decidedAt: 1 }).lean<Array<{ _id: Types.ObjectId; companyId: Types.ObjectId; status: string; submittedAt: Date; decidedAt?: Date | null }>>(),
      AuditModel.find({ route: LISTING_ROUTE, targetId: { $in: idStrings }, method: 'PATCH', 'detail.status': 'published' }, { targetId: 1, actor: 1, at: 1 })
        .sort({ at: -1 })
        .lean<Array<{ targetId: string; actor: string; at: Date }>>(),
    ]);
    const checkAudits = checks.length
      ? await AuditModel.find({ route: CHECK_ROUTE, targetId: { $in: checks.map((row) => String(row._id)) }, method: 'PATCH', 'detail.status': 'approved' }, { targetId: 1, actor: 1, at: 1 })
          .sort({ at: -1 })
          .lean<Array<{ targetId: string; actor: string; at: Date }>>()
      : [];
    const links = signups.length ? await PersonalLinkModel.find({ ref: { $in: signups.map((row) => row.ref) } }, { ref: 1, createdAt: 1, createdBy: 1, firstClickedAt: 1, clickCount: 1 }).lean<LinkRow[]>() : [];

    const firstBy = <T>(rows: T[], key: (row: T) => string) => {
      const map = new Map<string, T>();
      for (const row of rows) if (!map.has(key(row))) map.set(key(row), row);
      return map;
    };
    const listingApproval = firstBy(listingAudits, (row) => row.targetId);
    const checkApproval = firstBy(checkAudits, (row) => row.targetId);
    const checkBy = firstBy(checks, (row) => String(row.companyId));
    const ownerBy = firstBy(owners, (row) => String(row._id));
    const signupBy = firstBy(signups, (row) => String(row.userId));
    const linkBy = firstBy(links, (row) => row.ref);
    const importBy = new Map<string, { actor: string; createdAt: Date }>();
    for (const run of imports) for (const line of run.lines) if (line.companyId && !importBy.has(String(line.companyId))) importBy.set(String(line.companyId), run);
    const inviteFor = (company: { _id: Types.ObjectId; ownerId?: Types.ObjectId | null }) =>
      invites.find((row) => String(row.preparedCompanyId) === String(company._id)) ??
      invites.find((row) => String(row.companyId) === String(company._id)) ??
      (company.ownerId ? invites.find((row) => row.userId && String(row.userId) === String(company.ownerId)) : undefined);

    const now = new Date();
    const writes = companies.map((company) => {
      const id = String(company._id);
      const invite = inviteFor(company);
      const imported = importBy.get(id);
      const signup = company.ownerId ? signupBy.get(String(company.ownerId)) : undefined;
      const link = signup ? linkBy.get(signup.ref) : undefined;
      const owner = company.ownerId ? ownerBy.get(String(company.ownerId)) : undefined;
      const prepared = Boolean(invite?.preparedCompanyId && String(invite.preparedCompanyId) === id) || company.applicant?.jobTitle === PREPARED_BY;
      const inviteCounts = Boolean(invite && (prepared || invite.status === 'joined' || (company.ownerId && invite.userId && String(invite.userId) === String(company.ownerId))));

      let source: CompanySource;
      if (signup && link) source = 'personal';
      else if (invite && inviteCounts) source = 'invite';
      else if (imported) source = 'import';
      else if (company.ownerId && !prepared) source = 'direct';
      else source = 'team';

      // A prepared account exists from the start; the company has it only once it set a password.
      const accountAt = prepared ? (invite?.activatedAt ?? null) : (owner?.createdAt ?? null);
      const listingAudit = listingApproval.get(id);
      const check = checkBy.get(id);
      const checkAudit = check ? checkApproval.get(String(check._id)) : undefined;
      const actor = (value?: string) => (value && value !== 'unknown' ? value : null);
      const listingApprovedBy = actor(listingAudit?.actor);
      const checkApprovedBy = check?.status === 'approved' ? actor(checkAudit?.actor) : null;
      const doc = {
        name: company.name,
        nameLower: company.name.toLowerCase(),
        slug: company.slug,
        status: company.status,
        badge: Boolean(company.verified),
        source,
        companyCreatedAt: company.createdAt,
        link:
          source === 'personal' && link
            ? { sentAt: link.createdAt, sentBy: link.createdBy, openedAt: link.firstClickedAt ?? null, opens: link.clickCount ?? 0, ref: link.ref }
            : source === 'invite' && invite
              ? { sentAt: invite.createdAt, sentBy: invite.invitedBy, emails: invite.sendCount, openedAt: invite.firstClickedAt ?? null, opens: invite.clickCount ?? 0, prepared }
              : source === 'import' && imported
                ? { importedAt: imported.createdAt, importedBy: imported.actor }
                : {},
        accountAt,
        listing: {
          approvedAt: listingAudit?.at ?? null,
          approvedBy: listingApprovedBy,
          direct: !listingAudit && company.status === 'published',
        },
        check: check
          ? { status: check.status, submittedAt: check.submittedAt, decidedAt: check.decidedAt ?? null, approvedBy: checkApprovedBy }
          : { status: 'none' },
        approvers: [...new Set([listingApprovedBy, checkApprovedBy].filter((value): value is string => Boolean(value)))],
        refreshedAt: now,
      };
      return { replaceOne: { filter: { _id: company._id }, replacement: doc, upsert: true } };
    });
    await CompanyJourneyModel.bulkWrite(writes, { ordered: false });
  }

  private indexes: Promise<unknown> | null = null;

  /** Lookups this page needs on other collections. Built once, in the background on large collections. */
  private ensureIndexes(): Promise<unknown> {
    this.indexes ??= Promise.all([
      CompanyJourneyModel.createIndexes(),
      PersonalLinkSignupModel.createIndexes(),
      CompanyModel.collection.createIndex({ updatedAt: 1 }, { name: 'journey_updated' }),
      CompanyInviteModel.collection.createIndex({ preparedCompanyId: 1 }, { name: 'journey_prepared', partialFilterExpression: { preparedCompanyId: { $exists: true } } }),
      CompanyInviteModel.collection.createIndex({ companyId: 1 }, { name: 'journey_company', partialFilterExpression: { companyId: { $exists: true } } }),
      CompanyInviteModel.collection.createIndex({ updatedAt: 1 }, { name: 'journey_updated' }),
      VerificationModel.collection.createIndex({ updatedAt: 1 }, { name: 'journey_updated' }),
      PersonalLinkModel.collection.createIndex({ updatedAt: 1 }, { name: 'journey_updated' }),
      AuditModel.collection.createIndex({ targetId: 1, at: -1 }, { name: 'listing_decisions_target', partialFilterExpression: { route: LISTING_ROUTE } }),
      AuditModel.collection.createIndex({ at: -1, route: 1 }, { name: 'journey_decisions_at', partialFilterExpression: { route: { $in: [LISTING_ROUTE, CHECK_ROUTE] } } }),
    ]).catch((error: unknown) => {
      this.indexes = null;
      this.log('Company journey indexes could not be built', error);
    });
    return this.indexes;
  }
}

interface InviteRow {
  _id: Types.ObjectId;
  companyId?: Types.ObjectId;
  preparedCompanyId?: Types.ObjectId;
  userId?: Types.ObjectId;
  status: string;
  sendCount: number;
  lastSentAt?: Date | null;
  createdAt: Date;
  invitedBy: string;
  firstClickedAt?: Date | null;
  clickCount?: number;
  activatedAt?: Date | null;
  joinedAt?: Date | null;
}

interface LinkRow {
  ref: string;
  createdAt: Date;
  createdBy: string;
  firstClickedAt?: Date | null;
  clickCount?: number;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
