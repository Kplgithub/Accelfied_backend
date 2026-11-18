import type { Types } from 'mongoose';
import { conflict, HttpError, notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import { hashToken, newToken } from '../../lib/tokens.js';
import type { UserDto } from '../auth/auth.dto.js';
import { CompanyModel } from '../companies/company.model.js';
import type { NotificationService } from '../notifications/notification.service.js';
import { ReviewInviteModel, type InviteStatus, type ReviewInvite } from './review-invite.model.js';

/** Invites a company can send in any 24 hours. */
const DAILY_LIMIT = 30;
/** The same person can be asked again only after this long. */
const RESEND_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
/** Each person gets at most this many emails from one company. */
const MAX_SENDS = 3;

export interface InviteDto {
  id: string;
  name: string;
  email: string;
  status: InviteStatus;
  sentAt: string;
  sendCount: number;
  /** When the company may send a reminder; null when it cannot. */
  canResendAt: string | null;
}

export interface InviteBody {
  name: string;
  email: string;
  note: string;
}

/** Companies email past clients a link to review them. */
export class ReviewInviteService {
  constructor(private readonly notify?: NotificationService) {}

  async send(owner: UserDto, body: InviteBody): Promise<InviteDto> {
    const company = await CompanyModel.findOne({ ownerId: owner.id, status: { $ne: 'rejected' } }, { name: 1, slug: 1, status: 1 })
      .sort({ createdAt: -1 })
      .lean<{ _id: Types.ObjectId; name: string; slug: string; status: string }>();
    if (!company) throw notFound('You do not have a company listing yet');
    if (company.status !== 'published') throw new HttpError(400, 'VALIDATION_ERROR', 'You can invite clients once your profile is live.');
    if (body.email === owner.email) throw new HttpError(400, 'VALIDATION_ERROR', 'Invite a client, not yourself.');

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    if ((await ReviewInviteModel.countDocuments({ companyId: company._id, sentAt: { $gte: since } })) >= DAILY_LIMIT) {
      throw new HttpError(429, 'TOO_MANY_REQUESTS', `You can send ${DAILY_LIMIT} invites a day. Please try again tomorrow.`);
    }

    const existing = await ReviewInviteModel.findOne({ companyId: company._id, email: body.email }).lean<ReviewInvite>();
    if (existing?.status === 'reviewed') throw conflict(`${existing.name} has already reviewed you.`);
    if (existing && (existing.sendCount >= MAX_SENDS || Date.now() - existing.sentAt.getTime() < RESEND_AFTER_MS)) {
      throw conflict(
        existing.sendCount >= MAX_SENDS
          ? `You already asked ${existing.name} ${MAX_SENDS} times.`
          : `You already invited ${existing.name}. You can send a reminder a week after the last email.`,
      );
    }

    const { token, hash } = newToken();
    const invite = await ReviewInviteModel.findOneAndUpdate(
      { companyId: company._id, email: body.email },
      {
        $set: { name: body.name, note: body.note, tokenHash: hash, sentAt: new Date() },
        $inc: { sendCount: existing ? 1 : 0 },
        $setOnInsert: { companyId: company._id, email: body.email, status: 'sent' },
      },
      { upsert: true, returnDocument: 'after' },
    ).lean<ReviewInvite>();
    this.notify?.reviewInvite({ email: body.email, name: body.name }, company.name, token, company.slug, body.note);
    return toDto(invite!);
  }

  async list(companyId: Types.ObjectId, page: number, limit: number): Promise<Page<InviteDto>> {
    const filter = { companyId };
    const [rows, total] = await Promise.all([
      ReviewInviteModel.find(filter).sort({ sentAt: -1 }).skip((page - 1) * limit).limit(limit).lean<ReviewInvite[]>(),
      ReviewInviteModel.countDocuments(filter),
    ]);
    return toPage(rows.map(toDto), total, page, limit);
  }

  /** What the review form needs from an invite link. Null when the link is unknown or already used. */
  async lookup(token: string): Promise<{ companySlug: string; name: string } | null> {
    const invite = await ReviewInviteModel.findOne({ tokenHash: hashToken(token), status: 'sent' }, { companyId: 1, name: 1 }).lean<ReviewInvite>();
    if (!invite) return null;
    const company = await CompanyModel.findById(invite.companyId, { slug: 1 }).lean<{ slug: string }>();
    return company ? { companySlug: company.slug, name: invite.name } : null;
  }

  /** Called when a review arrives with an invite token. Returns true when it matched this company. */
  async markReviewed(token: string, companyId: Types.ObjectId, reviewId: Types.ObjectId): Promise<boolean> {
    const result = await ReviewInviteModel.updateOne(
      { tokenHash: hashToken(token), companyId, status: 'sent' },
      { $set: { status: 'reviewed', reviewId } },
    );
    return result.modifiedCount === 1;
  }
}

function toDto(invite: ReviewInvite): InviteDto {
  const canResend = invite.status === 'sent' && invite.sendCount < MAX_SENDS;
  return {
    id: invite._id.toString(),
    name: invite.name,
    email: invite.email,
    status: invite.status,
    sentAt: invite.sentAt.toISOString(),
    sendCount: invite.sendCount,
    canResendAt: canResend ? new Date(invite.sentAt.getTime() + RESEND_AFTER_MS).toISOString() : null,
  };
}
