import type { Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import type { WebsiteNotifier } from '../../lib/website.js';
import { HttpError, isDuplicateKey } from '../../lib/errors.js';
import { slugify } from '../../lib/request.js';
import { newToken } from '../../lib/tokens.js';
import { PasswordResetModel } from '../auth/session.model.js';
import { UserModel } from '../auth/user.model.js';
import type { CategoryService } from '../categories/category.service.js';
import { buildSearchKeys, CompanyModel } from '../companies/company.model.js';
import { MIN_PROJECT_SIZES, type TeamSize } from '../shared/constants.js';
import type { AutofillDraft } from '../website-autofill/website-autofill.service.js';
import { CompanyInviteModel, type CompanyInvite } from './company-invite.model.js';

/** How long a set-password link in an invite works. Each email carries a fresh one; after that "Forgot password" works too. */
export const SETUP_LINK_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
/** The applicant line on prepared profiles, so admins can tell them from listings a person sent. */
export const PREPARED_BY = 'Prepared by Accelfied from the public website';

export interface ProfileDrafter {
  draft(website: string): Promise<AutofillDraft>;
}

export type PrepareResult =
  | { kind: 'prepared'; userId: Types.ObjectId; companyId: Types.ObjectId; slug: string }
  /** Nothing made: send the plain invite instead. */
  | { kind: 'skip'; reason: string }
  /** The website reader is busy: try this invite again on a later run. */
  | { kind: 'later' };

/**
 * Prepares a company's account and profile before its first invite email, so the company
 * only has to set a password (kapil, 2026-11-21: profiles are public at once).
 * - The profile is published straight away, like a bulk-imported listing, with the invited
 *   account as its owner.
 * - The account has no password, so nobody can sign in to it until the company opens the
 *   set-password link we emailed to its own address, uses "Forgot password" with it, or
 *   signs in with Google or LinkedIn using that address.
 * - If the company unsubscribes or an admin stops the invite before the company took the
 *   account over, the account is deleted and the profile stays as an unclaimed listing that
 *   anyone at the company can claim the usual way.
 */
export class InviteProfileService {
  constructor(
    private readonly drafter: ProfileDrafter,
    private readonly categories: CategoryService,
    private readonly cache?: Cache,
    private readonly website?: WebsiteNotifier,
  ) {}

  async prepare(invite: Pick<CompanyInvite, 'email' | 'companyName' | 'website' | 'city'>): Promise<PrepareResult> {
    if (!invite.website) return { kind: 'skip', reason: 'no website' };
    const host = hostOf(invite.website);
    if (!host) return { kind: 'skip', reason: 'bad website' };
    const variants = ['https', 'http'].flatMap((protocol) => [`${protocol}://${host}`, `${protocol}://${host}/`, `${protocol}://www.${host}`, `${protocol}://www.${host}/`]);
    if (await CompanyModel.exists({ website: { $in: variants }, status: { $ne: 'rejected' } })) return { kind: 'skip', reason: 'already listed' };
    if (await UserModel.exists({ email: invite.email })) return { kind: 'skip', reason: 'has an account' };

    let draft: AutofillDraft;
    try {
      draft = await this.drafter.draft(invite.website);
    } catch (error) {
      if (error instanceof HttpError && error.code === 'BUSY') return { kind: 'later' };
      return { kind: 'skip', reason: 'website not readable' };
    }

    const city = draft.headquarters.city || invite.city || '';
    if (!city) return { kind: 'skip', reason: 'no city' };
    const countryCode = (draft.headquarters.countryCode || 'IN').toUpperCase();
    const headquarters = { city, region: draft.headquarters.region, country: countryName(countryCode), countryCode };

    const names = await this.serviceNames();
    const services = draft.services
      .filter((service) => names.has(service.slug))
      .map((service) => ({ slug: service.slug, name: names.get(service.slug)!, percent: service.percent }))
      .sort((a, b) => b.percent - a.percent);

    let user;
    try {
      user = await UserModel.create({
        email: invite.email,
        // No password: the account opens only through the set-password link sent to this address.
        passwordHash: '',
        firstName: invite.companyName.slice(0, 60),
        lastName: 'Team',
        accountType: 'provider',
      });
    } catch (error) {
      if (isDuplicateKey(error)) return { kind: 'skip', reason: 'has an account' };
      throw error;
    }

    try {
      const company = await CompanyModel.create({
        slug: await uniqueSlug(invite.companyName),
        name: invite.companyName,
        tagline: draft.tagline,
        description: draft.description,
        logoUrl: draft.logoUrl,
        website: draft.website || invite.website,
        foundedYear: draft.foundedYear ?? undefined,
        // Starting values the company checks before sending the profile for review.
        teamSize: (draft.teamSize || '1-9') as TeamSize,
        hourlyRate: '<25',
        minProjectSize: MIN_PROJECT_SIZES[0],
        headquarters,
        locations: [headquarters],
        services,
        searchKeys: buildSearchKeys(services, [headquarters]),
        industries: draft.industries,
        socials: draft.socials,
        contact: { email: invite.email, phone: draft.contactPhone },
        ownerId: user._id,
        applicant: { name: invite.companyName, email: invite.email, jobTitle: PREPARED_BY },
        status: 'published',
        publishedAt: new Date(),
      });
      // A new listing changes directory pages, counts, place pages and sitemaps.
      await Promise.all([this.cache?.bump('companies'), this.cache?.del('companies:stats')]);
      this.website?.revalidate(['companies']);
      return { kind: 'prepared', userId: user._id, companyId: company._id, slug: company.slug };
    } catch (error) {
      await UserModel.deleteOne({ _id: user._id });
      if (isDuplicateKey(error)) return { kind: 'skip', reason: 'could not save profile' };
      throw error;
    }
  }

  /** A fresh set-password link for the account. It opens the website's normal reset-password page. */
  async setupToken(userId: Types.ObjectId, now = new Date()): Promise<string> {
    const { token, hash } = newToken();
    await PasswordResetModel.create({ tokenHash: hash, userId, expiresAt: new Date(now.getTime() + SETUP_LINK_DAYS * DAY) });
    return token;
  }

  /** True once the company set a password or signed in with Google or LinkedIn. */
  async isActive(userId: Types.ObjectId): Promise<boolean> {
    return Boolean(await UserModel.exists({ _id: userId, $or: [{ passwordHash: { $nin: ['', null] } }, { 'identities.0': { $exists: true } }] }));
  }

  /** The company took over its account: the invite stops. Safe to call more than once. Returns true when this call did the work. */
  async activate(userId: Types.ObjectId, now = new Date()): Promise<boolean> {
    const result = await CompanyInviteModel.updateOne(
      { userId, activatedAt: { $exists: false } },
      { $set: { activatedAt: now, status: 'joined', joinedAt: now }, $unset: { nextSendAt: 1 } },
    );
    return result.modifiedCount > 0;
  }

  /**
   * Deletes the account made for an invite, unless the company already took it over. The
   * profile stays public as an unclaimed listing.
   */
  async discard(invite: Pick<CompanyInvite, '_id' | 'userId' | 'preparedCompanyId' | 'activatedAt'>): Promise<boolean> {
    if (!invite.userId || invite.activatedAt) return false;
    if (await this.isActive(invite.userId)) {
      await this.activate(invite.userId);
      return false;
    }
    await Promise.all([
      invite.preparedCompanyId ? CompanyModel.updateOne({ _id: invite.preparedCompanyId, ownerId: invite.userId }, { $unset: { ownerId: 1 } }) : null,
      UserModel.deleteOne({ _id: invite.userId, passwordHash: { $in: ['', null] }, 'identities.0': { $exists: false } }),
      PasswordResetModel.deleteMany({ userId: invite.userId }),
    ]);
    await CompanyInviteModel.updateOne({ _id: invite._id }, { $unset: { userId: 1 } });
    return true;
  }

  private async serviceNames(): Promise<Map<string, string>> {
    const groups = await this.categories.listGrouped();
    return new Map(groups.flatMap((group) => group.services.map((service) => [service.slug, service.name] as const)));
  }
}

async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name) || 'company';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 7)}`;
    if (!(await CompanyModel.exists({ slug: candidate }))) return candidate;
  }
  throw new Error('Could not create a unique profile address');
}

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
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
