import { CompanyInviteModel, type CompanyInvite } from './company-invite.model.js';

/** The two links in an invite email: the main button and "see the profile" (claim emails only). */
export const INVITE_LINKS = ['join', 'profile'] as const;
export type InviteLink = (typeof INVITE_LINKS)[number];

/** Where an invite opens a fresh visitor when the link is old, wrong or the API is busy. */
export const INVITE_FALLBACK_PATH = '/join?as=provider';

/**
 * Link checkers in company mail systems (Outlook Safe Links and the like) open every link
 * within seconds of delivery. A click this soon after we sent the email is almost always one
 * of them, so it is not counted.
 */
const SCANNER_WINDOW_MS = 20_000;

/** Where a link in the email really goes, with the campaign tags the analytics already use. */
export function inviteTargetPath(companySlug: string, link: InviteLink, step: number): string {
  const track = `utm_source=company_invite&utm_medium=email&utm_campaign=invite_${Math.min(Math.max(step, 1), 3)}`;
  const claim = Boolean(companySlug);
  if (link === 'profile' && claim) return `/profile/${encodeURIComponent(companySlug)}?${track}`;
  const next = claim ? `/claim/${encodeURIComponent(companySlug)}` : '/get-listed';
  return `/join?as=provider&next=${encodeURIComponent(next)}&${track}`;
}

/** The address printed in the email. The website records the click, then sends the visitor on. */
export function trackedInviteUrl(websiteUrl: string, token: string, link: InviteLink, step: number): string {
  return `${websiteUrl.replace(/\/+$/, '')}/api/invite/${encodeURIComponent(token)}?l=${link}&s=${step}`;
}

/**
 * Notes a click on an invite link and answers with the page it leads to.
 * `record: false` only looks up the page (link checkers, HEAD requests).
 * Returns null for a token we do not know.
 */
export async function openInviteLink(
  token: string,
  link: InviteLink,
  step: number,
  options: { record: boolean; now?: Date },
): Promise<{ path: string } | null> {
  const invite = await CompanyInviteModel.findOne({ unsubscribeToken: token }, { companySlug: 1, lastSentAt: 1 }).lean<
    Pick<CompanyInvite, '_id' | 'companySlug' | 'lastSentAt'>
  >();
  if (!invite) return null;
  const now = options.now ?? new Date();
  const tooSoon = invite.lastSentAt && now.getTime() - invite.lastSentAt.getTime() < SCANNER_WINDOW_MS;
  if (options.record && !tooSoon) {
    await CompanyInviteModel.updateOne(
      { _id: invite._id },
      {
        $inc: { clickCount: 1 },
        $min: { firstClickedAt: now },
        $max: { lastClickedAt: now },
        $set: { lastClickedLink: link, lastClickedStep: step },
      },
    );
  }
  return { path: inviteTargetPath(invite.companySlug, link, step) };
}
