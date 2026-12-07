import { randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import type { Mailer } from '../../lib/mailer.js';
import { escapeRegex, toPage, type Page } from '../../lib/request.js';
import { UserModel } from '../auth/user.model.js';
import { CompanyModel } from '../companies/company.model.js';
import { COMPANY_INVITE_STATUSES, CompanyInviteModel, type CompanyInvite, type CompanyInviteStatus } from './company-invite.model.js';
import { renderInviteEmail } from './invite-email.js';
import { SETUP_LINK_DAYS, type InviteProfileService } from './invite-profile.js';
import type { InviteReplyService } from './invite-replies.js';

const DAY = 24 * 60 * 60 * 1000;
/** Days after the previous email that each follow-up goes out. */
const FOLLOW_UP_GAPS_DAYS = [3, 7];
/** How long a worker holds an invite while sending, so two API processes never email the same company twice. */
const LEASE_MS = 10 * 60 * 1000;
/** Emails per worker run. With a run every 5 minutes that is up to 1,200 an hour, which keeps sender reputation safe. */
const BATCH = 100;
const TICK_MS = 5 * 60 * 1000;

export interface NewInvite {
  email: string;
  companyName: string;
  contactName?: string;
  website?: string;
  /** Used for a prepared profile when the website does not name a city. */
  city?: string;
}

export interface InviteDto {
  id: string;
  email: string;
  companyName: string;
  contactName: string;
  website: string;
  companySlug: string;
  status: CompanyInviteStatus;
  sendCount: number;
  maxSends: number;
  lastSentAt: string | null;
  nextSendAt: string | null;
  joinedAt: string | null;
  invitedBy: string;
  clickCount: number;
  firstClickedAt: string | null;
  lastClickedAt: string | null;
  lastClickedLink: string | null;
  lastClickedStep: number | null;
  /** none: plain invite. prepared: live profile + account waiting for a password. active: the company set its password. */
  profile: 'none' | 'prepared' | 'active';
  profileSlug: string;
  replyCount: number;
  lastRepliedAt: string | null;
  /** Newest first. */
  replies: Array<{ from: string; name: string; subject: string; text: string; receivedAt: string }>;
  createdAt: string;
}

export interface InviteSkip {
  line: number;
  email: string;
  reason: string;
}

/**
 * Admin invites to companies: the first email and up to two follow-ups, sent by
 * a small background worker. Follow-ups stop by themselves once the company has
 * an account, claims its listing or unsubscribes. While email sending is off,
 * invites wait in the queue and nothing is marked as sent.
 */
export class CompanyInviteService {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly mailer: Mailer,
    private readonly websiteUrl: string,
    private readonly log: (message: string, error: unknown) => void = () => undefined,
    /** Publishes a profile and makes a password-less account for invites that ask for one. */
    private readonly profiles?: InviteProfileService,
    /** Adds a Reply-To that brings company replies back into admin Invites, once connected. */
    private readonly replies?: InviteReplyService,
  ) {}

  get emailOn(): boolean {
    return this.mailer.delivers !== false;
  }

  async create(invites: NewInvite[], options: { followUps: boolean; actor: string; prepareProfiles?: boolean }): Promise<{ created: number; skipped: InviteSkip[] }> {
    const skipped: InviteSkip[] = [];
    const seen = new Set<string>();
    const rows: Array<NewInvite & { email: string; line: number }> = [];
    invites.forEach((invite, index) => {
      const email = invite.email.trim().toLowerCase();
      if (seen.has(email)) {
        skipped.push({ line: index + 1, email, reason: 'Listed twice in this file' });
        return;
      }
      seen.add(email);
      rows.push({ ...invite, email, line: index + 1 });
    });
    if (rows.length === 0) return { created: 0, skipped };

    const emails = rows.map((row) => row.email);
    const [invited, users] = await Promise.all([
      CompanyInviteModel.find({ email: { $in: emails } }, { email: 1 }).lean<Array<{ email: string }>>(),
      UserModel.find({ email: { $in: emails } }, { email: 1 }).lean<Array<{ email: string }>>(),
    ]);
    const invitedSet = new Set(invited.map((row) => row.email));
    const userSet = new Set(users.map((row) => row.email));
    const listings = await this.unclaimedListings(rows.map((row) => row.website ?? ''));

    const now = new Date();
    const docs: Array<Record<string, unknown> & { email: string }> = [];
    for (const row of rows) {
      if (invitedSet.has(row.email)) {
        skipped.push({ line: row.line, email: row.email, reason: 'Already invited' });
        continue;
      }
      if (userSet.has(row.email)) {
        skipped.push({ line: row.line, email: row.email, reason: 'Already has an Accelfied account' });
        continue;
      }
      const listing = row.website ? listings.get(hostOf(row.website)) : undefined;
      docs.push({
        email: row.email,
        companyName: row.companyName.trim(),
        contactName: (row.contactName ?? '').trim(),
        website: row.website ?? '',
        companyId: listing?._id,
        companySlug: listing?.slug ?? '',
        status: 'queued' as const,
        maxSends: options.followUps ? 1 + FOLLOW_UP_GAPS_DAYS.length : 1,
        nextSendAt: now,
        unsubscribeToken: randomBytes(24).toString('base64url'),
        invitedBy: options.actor,
        city: (row.city ?? '').trim().slice(0, 80),
        // An existing unclaimed listing keeps the claim email; nothing new is made for it.
        prepareProfile: Boolean(options.prepareProfiles && this.profiles && row.website && !listing),
      });
    }
    let created = 0;
    if (docs.length > 0) {
      // ordered: false keeps going past a row that lost a race on the unique email.
      const result = await CompanyInviteModel.insertMany(docs, { ordered: false }).catch((error: { insertedDocs?: unknown[]; writeErrors?: Array<{ index: number }> }) => {
        for (const failure of error.writeErrors ?? []) {
          const doc = docs[failure.index];
          if (doc) skipped.push({ line: rows.find((row) => row.email === doc.email)?.line ?? 0, email: doc.email, reason: 'Already invited' });
        }
        return error.insertedDocs ?? [];
      });
      created = result.length;
    }
    skipped.sort((a, b) => a.line - b.line);
    if (created > 0) this.kick();
    return { created, skipped };
  }

  async list(
    filter: { status?: CompanyInviteStatus; q?: string; clicked?: boolean; replied?: boolean },
    page: number,
    limit: number,
  ): Promise<Page<InviteDto> & { counts: Record<CompanyInviteStatus, number>; clicked: number; replied: number; emailOn: boolean }> {
    const query: Record<string, unknown> = {};
    if (filter.status) query.status = filter.status;
    if (filter.replied !== undefined) query.firstRepliedAt = filter.replied ? { $type: 'date' } : { $not: { $type: 'date' } };
    if (filter.clicked !== undefined) query.firstClickedAt = filter.clicked ? { $type: 'date' } : { $not: { $type: 'date' } };
    if (filter.q) {
      const pattern = new RegExp(escapeRegex(filter.q), 'i');
      query.$or = [{ email: pattern }, { companyName: pattern }];
    }
    const [rows, total, grouped, clicked, replied] = await Promise.all([
      CompanyInviteModel.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean<CompanyInvite[]>(),
      Object.keys(query).length ? CompanyInviteModel.countDocuments(query) : CompanyInviteModel.estimatedDocumentCount(),
      CompanyInviteModel.aggregate<{ _id: CompanyInviteStatus; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      CompanyInviteModel.countDocuments({ firstClickedAt: { $type: 'date' } }),
      CompanyInviteModel.countDocuments({ firstRepliedAt: { $type: 'date' } }),
    ]);
    const counts = Object.fromEntries(COMPANY_INVITE_STATUSES.map((status) => [status, 0])) as Record<CompanyInviteStatus, number>;
    for (const row of grouped) counts[row._id] = row.count;
    return { ...toPage(rows.map(toDto), total, page, limit), counts, clicked, replied, emailOn: this.emailOn };
  }

  /** Sends the next follow-up on the next worker run instead of waiting for its day. */
  async followUpNow(id: string): Promise<boolean> {
    const invite = await CompanyInviteModel.findOne({ _id: id, status: { $in: ['queued', 'sent'] } }).lean<CompanyInvite>();
    if (!invite) return false;
    const maxSends = Math.max(invite.maxSends, Math.min(3, invite.sendCount + 1));
    await CompanyInviteModel.updateOne({ _id: invite._id }, { $set: { nextSendAt: new Date(), maxSends } });
    this.kick();
    return true;
  }

  async stop(id: string): Promise<boolean> {
    const result = await CompanyInviteModel.updateOne({ _id: id, status: { $in: ['queued', 'sent'] } }, { $set: { status: 'stopped' }, $unset: { nextSendAt: 1 } });
    if (result.matchedCount > 0) await this.discardPrepared({ _id: id });
    return result.matchedCount > 0;
  }

  /** Deletes the account made for an invite (the profile stays as an unclaimed listing), unless the company already took it over. */
  private async discardPrepared(filter: Record<string, unknown>): Promise<void> {
    if (!this.profiles) return;
    const invite = await CompanyInviteModel.findOne(filter, { userId: 1, preparedCompanyId: 1, activatedAt: 1 }).lean<CompanyInvite>();
    if (invite?.userId) await this.profiles.discard(invite);
  }

  /** Called when someone sets a password through a reset link: a prepared profile goes to the review queue. */
  async activateUser(userId: Types.ObjectId): Promise<void> {
    await this.profiles?.activate(userId);
  }

  /**
   * Stops the emails to companies that took over their prepared account in a way the auth
   * hook does not see. Only invites still sending are checked.
   */
  async sweepPrepared(now = new Date()): Promise<number> {
    if (!this.profiles) return 0;
    let activated = 0;
    const waiting = await CompanyInviteModel.find(
      { userId: { $exists: true }, activatedAt: { $exists: false }, status: { $in: ['queued', 'sent'] }, nextSendAt: { $type: 'date' } },
      { userId: 1 },
    )
      .limit(5000)
      .lean<CompanyInvite[]>();
    for (const invite of waiting) {
      if ((await this.profiles.isActive(invite.userId!)) && (await this.profiles.activate(invite.userId!, now))) activated += 1;
    }
    return activated;
  }

  async unsubscribe(token: string): Promise<{ companyName: string } | null> {
    const invite = await CompanyInviteModel.findOne({ unsubscribeToken: token }, { companyName: 1, status: 1 }).lean<{ _id: Types.ObjectId; companyName: string; status: CompanyInviteStatus }>();
    if (!invite) return null;
    await this.discardPrepared({ _id: invite._id });
    // Someone who already joined stays "joined"; either way no more emails go out.
    await CompanyInviteModel.updateOne(
      { _id: invite._id },
      invite.status === 'joined' ? { $unset: { nextSendAt: 1 } } : { $set: { status: 'unsubscribed' }, $unset: { nextSendAt: 1 } },
    );
    return { companyName: invite.companyName };
  }

  /** Starts the background sender. Called once by the server, never in tests. */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.kick(), TICK_MS);
    this.timer.unref();
    this.kick();
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  /** Runs the sender now unless a run is already going. */
  private kick(): void {
    if (!this.timer || this.running) return;
    this.running = this.sweepPrepared()
      .then(() => this.sendDue())
      .then(() => undefined)
      .catch((error) => this.log('Company invite run failed', error))
      .finally(() => {
        this.running = null;
      });
  }

  /** Sends every invite and follow-up that is due. Returns how many emails went out. */
  async sendDue(now = new Date()): Promise<number> {
    if (!this.emailOn) return 0;
    let sent = 0;
    for (let i = 0; i < BATCH; i += 1) {
      const invite = await CompanyInviteModel.findOneAndUpdate(
        { nextSendAt: { $lte: now }, status: { $in: ['queued', 'sent'] } },
        { $set: { nextSendAt: new Date(now.getTime() + LEASE_MS) } },
        { sort: { nextSendAt: 1 } },
      ).lean<CompanyInvite>();
      if (!invite) break;
      if (await this.hasJoined(invite)) {
        if (invite.userId) await this.profiles?.activate(invite.userId, now);
        await CompanyInviteModel.updateOne({ _id: invite._id }, { $set: { status: 'joined', joinedAt: now }, $unset: { nextSendAt: 1 } });
        continue;
      }
      if (invite.sendCount >= invite.maxSends) {
        await CompanyInviteModel.updateOne({ _id: invite._id }, { $unset: { nextSendAt: 1 } });
        continue;
      }
      const step = invite.sendCount + 1;
      let setupUrl = '';
      if (this.profiles && invite.prepareProfile && !invite.userId && step === 1) {
        // Reading the website takes a few seconds; the lease above keeps other workers off this invite.
        const result = await this.profiles.prepare(invite).catch((error) => {
          this.log(`Preparing a profile for ${invite.companyName} failed`, error);
          return { kind: 'skip' as const, reason: 'error' };
        });
        if (result.kind === 'later') {
          await CompanyInviteModel.updateOne({ _id: invite._id }, { $set: { nextSendAt: new Date(now.getTime() + 60_000) } });
          continue;
        }
        if (result.kind === 'prepared') {
          const prepared = { userId: result.userId, preparedCompanyId: result.companyId, preparedSlug: result.slug, companySlug: result.slug };
          Object.assign(invite, prepared);
          await CompanyInviteModel.updateOne({ _id: invite._id }, { $set: prepared });
        } else {
          await CompanyInviteModel.updateOne({ _id: invite._id }, { $set: { prepareProfile: false } });
        }
      }
      if (this.profiles && invite.userId) {
        const token = await this.profiles.setupToken(invite.userId, now);
        setupUrl = `${this.websiteUrl.replace(/\/+$/, '')}/reset-password?token=${encodeURIComponent(token)}`;
      }
      const replyTo = this.replies ? await this.replies.replyTo(invite._id) : '';
      try {
        await this.mailer.send({
          ...renderInviteEmail({
            step,
            to: invite.email,
            companyName: invite.companyName,
            contactName: invite.contactName,
            companySlug: invite.companySlug,
            websiteUrl: this.websiteUrl,
            unsubscribeToken: invite.unsubscribeToken,
            setupUrl,
            setupDays: SETUP_LINK_DAYS,
          }),
          ...(replyTo ? { replyTo } : {}),
          priority: 'bulk' as const,
        });
      } catch (error) {
        // Try again on a later run.
        this.log(`Invite email to ${invite.email} failed`, error);
        continue;
      }
      const gap = FOLLOW_UP_GAPS_DAYS[step - 1];
      const more = step < invite.maxSends && gap !== undefined;
      await CompanyInviteModel.updateOne(
        { _id: invite._id, status: { $in: ['queued', 'sent'] } },
        more
          ? { $set: { status: 'sent', sendCount: step, lastSentAt: now, nextSendAt: new Date(now.getTime() + gap * DAY) } }
          : { $set: { status: 'sent', sendCount: step, lastSentAt: now }, $unset: { nextSendAt: 1 } },
      );
      sent += 1;
    }
    return sent;
  }

  /** An account with the invited email exists, or the listing we made for them now has an owner. */
  private async hasJoined(invite: CompanyInvite): Promise<boolean> {
    // The account we prepared exists from the start; it only counts once the company sets a password.
    if (invite.userId) return this.profiles ? this.profiles.isActive(invite.userId) : false;
    if (await UserModel.exists({ email: invite.email })) return true;
    if (invite.companyId && (await CompanyModel.exists({ _id: invite.companyId, ownerId: { $exists: true, $ne: null } }))) return true;
    return false;
  }

  /** Published listings nobody manages yet, by website host. */
  private async unclaimedListings(websites: string[]): Promise<Map<string, { _id: Types.ObjectId; slug: string }>> {
    const hosts = [...new Set(websites.filter(Boolean).map(hostOf).filter(Boolean))];
    if (hosts.length === 0) return new Map();
    const variants = hosts.flatMap((host) => ['https', 'http'].flatMap((protocol) => [`${protocol}://${host}`, `${protocol}://www.${host}`]));
    const rows = await CompanyModel.find(
      { website: { $in: variants }, status: 'published', $or: [{ ownerId: { $exists: false } }, { ownerId: null }] },
      { website: 1, slug: 1 },
    ).lean<Array<{ _id: Types.ObjectId; website: string; slug: string }>>();
    return new Map(rows.map((row) => [hostOf(row.website), { _id: row._id, slug: row.slug }]));
  }
}

function hostOf(website: string): string {
  try {
    const url = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`);
    return url.host.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function toDto(invite: CompanyInvite): InviteDto {
  return {
    id: invite._id.toString(),
    email: invite.email,
    companyName: invite.companyName,
    contactName: invite.contactName,
    website: invite.website,
    companySlug: invite.companySlug,
    status: invite.status,
    sendCount: invite.sendCount,
    maxSends: invite.maxSends,
    lastSentAt: invite.lastSentAt?.toISOString() ?? null,
    nextSendAt: invite.nextSendAt?.toISOString() ?? null,
    joinedAt: invite.joinedAt?.toISOString() ?? null,
    invitedBy: invite.invitedBy,
    clickCount: invite.clickCount ?? 0,
    firstClickedAt: invite.firstClickedAt?.toISOString() ?? null,
    lastClickedAt: invite.lastClickedAt?.toISOString() ?? null,
    lastClickedLink: invite.lastClickedLink ?? null,
    lastClickedStep: invite.lastClickedStep ?? null,
    profile: invite.activatedAt ? 'active' : invite.userId ? 'prepared' : 'none',
    profileSlug: invite.preparedSlug ?? '',
    replyCount: invite.replyCount ?? 0,
    lastRepliedAt: invite.lastRepliedAt?.toISOString() ?? null,
    replies: (invite.replies ?? [])
      .slice()
      .reverse()
      .map((reply) => ({ ...reply, receivedAt: reply.receivedAt.toISOString() })),
    createdAt: invite.createdAt.toISOString(),
  };
}
