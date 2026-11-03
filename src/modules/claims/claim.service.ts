import { Types } from 'mongoose';
import { conflict, HttpError, isDuplicateKey, notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import type { UserDto } from '../auth/auth.dto.js';
import { CompanyModel } from '../companies/company.model.js';
import type { CompanyService } from '../companies/company.service.js';
import { ClaimModel, type Claim, type ClaimStatus } from './claim.model.js';
import type { CreateClaimBody } from './claim.schemas.js';

/** Free mail domains can never prove ownership of a company website. */
const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.in', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'proton.me', 'protonmail.com', 'rediffmail.com', 'aol.com', 'zoho.com']);

export interface ClaimDto {
  id: string;
  status: ClaimStatus;
  workEmail: string;
  jobTitle: string;
  reviewNote: string;
  createdAt: string;
  decidedAt: string | null;
  company: { slug: string; name: string } | null;
}

/**
 * The real owner of a listed company asks to manage it. Our team checks the
 * request and, when approved, the listing moves to the claimant's account.
 */
export class ClaimService {
  constructor(private readonly companies: CompanyService) {}

  async create(slug: string, body: CreateClaimBody, user: UserDto): Promise<ClaimDto> {
    const company = await CompanyModel.findOne({ slug, status: 'published' }, { _id: 1, slug: 1, name: 1, website: 1, ownerId: 1 }).lean<{
      _id: Types.ObjectId;
      slug: string;
      name: string;
      website: string;
      ownerId?: Types.ObjectId;
    }>();
    if (!company) throw notFound('Company not found');
    if (company.ownerId?.toString() === user.id) throw conflict('You already manage this company');
    if (await CompanyModel.exists({ ownerId: user.id, status: { $ne: 'rejected' } })) {
      throw conflict('Your account already manages a company. Use a separate account for each company.');
    }

    const domain = body.workEmail.split('@')[1] ?? '';
    const site = websiteDomain(company.website);
    if (FREE_MAIL.has(domain) || !site || !(domain === site || domain.endsWith(`.${site}`) || site.endsWith(`.${domain}`))) {
      throw new HttpError(400, 'VALIDATION_ERROR', `Use your work email at ${site || 'the company domain'} so we can confirm you work there.`);
    }

    try {
      const claim = await ClaimModel.create({
        companyId: company._id,
        userId: user.id,
        workEmail: body.workEmail,
        fullName: `${user.firstName} ${user.lastName}`,
        jobTitle: body.jobTitle,
        phone: body.phone,
        message: body.message,
      });
      return toDto(claim.toObject<Claim>(), company);
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict('You already asked to claim this company. Our team will be in touch.');
      throw error;
    }
  }

  async listMine(userId: string): Promise<ClaimDto[]> {
    const claims = await ClaimModel.find({ userId: new Types.ObjectId(userId) }).sort({ createdAt: -1 }).limit(20).lean<Claim[]>();
    const companies = await CompanyModel.find({ _id: { $in: claims.map((c) => c.companyId) } }, { slug: 1, name: 1 }).lean<
      Array<{ _id: Types.ObjectId; slug: string; name: string }>
    >();
    const byId = new Map(companies.map((company) => [company._id.toString(), company]));
    return claims.map((claim) => toDto(claim, byId.get(claim.companyId.toString()) ?? null));
  }

  async listByStatus(status: ClaimStatus, page: number, limit: number): Promise<Page<Claim & { company: { slug: string; name: string; website: string } | null }>> {
    const filter = { status };
    const [rows, total] = await Promise.all([
      ClaimModel.find(filter).sort({ createdAt: 1 }).skip((page - 1) * limit).limit(limit).lean<Claim[]>(),
      ClaimModel.countDocuments(filter),
    ]);
    const companies = await CompanyModel.find({ _id: { $in: rows.map((r) => r.companyId) } }, { slug: 1, name: 1, website: 1 }).lean<
      Array<{ _id: Types.ObjectId; slug: string; name: string; website: string }>
    >();
    const byId = new Map(companies.map((c) => [c._id.toString(), { slug: c.slug, name: c.name, website: c.website }]));
    return toPage(rows.map((row) => ({ ...row, company: byId.get(row.companyId.toString()) ?? null })), total, page, limit);
  }

  /** Approving moves the listing to the claimant and closes other open claims on it. */
  async decide(id: string, status: Exclude<ClaimStatus, 'pending'>, note = ''): Promise<void> {
    if (!Types.ObjectId.isValid(id)) throw notFound('Claim not found');
    const claim = await ClaimModel.findOneAndUpdate(
      { _id: id, status: 'pending' },
      { $set: { status, reviewNote: note, decidedAt: new Date() } },
      { returnDocument: 'after' },
    ).lean<Claim>();
    if (!claim) throw notFound('No open claim with this id');
    if (status !== 'approved') return;

    await this.companies.transferOwnership(claim.companyId, claim.userId);
    await ClaimModel.updateMany(
      { companyId: claim.companyId, status: 'pending', _id: { $ne: claim._id } },
      { $set: { status: 'rejected', reviewNote: 'Another claim for this company was approved', decidedAt: new Date() } },
    );
  }
}

function toDto(claim: Claim, company: { slug: string; name: string } | null): ClaimDto {
  return {
    id: claim._id.toString(),
    status: claim.status,
    workEmail: claim.workEmail,
    jobTitle: claim.jobTitle,
    reviewNote: claim.reviewNote,
    createdAt: claim.createdAt.toISOString(),
    decidedAt: claim.decidedAt?.toISOString() ?? null,
    company: company ? { slug: company.slug, name: company.name } : null,
  };
}

function websiteDomain(website: string): string {
  try {
    return new URL(website).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}
