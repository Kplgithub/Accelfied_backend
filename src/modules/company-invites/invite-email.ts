import type { MailMessage } from '../../lib/mailer.js';
import { trackedInviteUrl } from './company-invite-clicks.js';

const BRAND = '#C7362F';
const INK = '#17313B';
const ACCENT = '#1B7499';
const PAPER = '#F7F9FA';
const MUTED = '#5b6b72';

export interface InviteEmailInput {
  /** 1 is the first invite, 2 and 3 are follow-ups. */
  step: number;
  to: string;
  companyName: string;
  contactName: string;
  /** Set when we already made an unclaimed listing for the company. */
  companySlug: string;
  websiteUrl: string;
  unsubscribeToken: string;
  /**
   * Set when we prepared a hidden profile and an account for the company: the button then
   * opens the set-password page for that account instead of the join page.
   */
  setupUrl?: string;
  /** How many days the set-password link works. */
  setupDays?: number;
}

const BENEFITS = [
  ['A free company profile', 'Show your services, hourly rate, team size, locations and past work in one place.'],
  ['Reviews from your real clients', 'Invite past clients to review you. Every review is checked before it goes live.'],
  ['Project briefs from buyers', 'Clients looking for a partner can send their brief straight to you.'],
  ['Found on city and service pages', 'Appear where businesses search, such as web development companies in your city.'],
] as const;

/** The invite and its two follow-ups, in Accelfied's email style, with a plain text version for every one. */
export function renderInviteEmail(input: InviteEmailInput): MailMessage {
  const site = input.websiteUrl.replace(/\/+$/, '');
  const prepared = Boolean(input.setupUrl);
  const claim = !prepared && Boolean(input.companySlug);
  // Both links pass through the website so the admin panel can show who clicked. The real
  // destinations (with the campaign tags) are in inviteTargetPath.
  const ctaUrl = prepared ? input.setupUrl! : trackedInviteUrl(site, input.unsubscribeToken, 'join', input.step);
  const profileUrl = claim ? trackedInviteUrl(site, input.unsubscribeToken, 'profile', input.step) : '';
  const unsubscribeUrl = `${site}/unsubscribe?token=${encodeURIComponent(input.unsubscribeToken)}`;
  const company = input.companyName;
  // We usually only know the company, not the person, so every email greets the company.
  const hello = `Hi ${company},`;
  const cta = prepared ? 'Set my password' : claim ? 'Claim my free profile' : 'Create my free listing';
  const days = input.setupDays ?? 30;
  const stopLabel = prepared ? 'Stop these emails and delete the prepared profile' : 'Stop these emails';
  const signIn = `Your sign-in email is ${input.to}. The button works for ${days} days; after that use "Forgot password" on the sign-in page.`;

  let subject: string;
  let heading: string;
  let paragraphs: string[];
  let showBenefits = true;

  if (prepared) {
    if (input.step <= 1) {
      subject = `${company}, your free Accelfied profile is ready`;
      heading = `We have set up a free profile for ${company}`;
      paragraphs = [
        hello,
        `Accelfied helps businesses find IT, design and marketing companies by reading real reviews from past clients. To save you time, we have prepared a profile for ${company} from the public details on your website, and made an account for this email address.`,
        'The profile is not public yet. Set a password, check the details, change anything that is not right and send it for review. Nothing goes live until you do.',
        signIn,
      ];
    } else if (input.step === 2) {
      subject = `Re: your ${company} profile on Accelfied`;
      heading = 'Your profile is waiting for you';
      paragraphs = [
        hello,
        `A few days ago we prepared a free Accelfied profile for ${company}. It stays hidden until you set a password and check it.`,
        'Companies that list early collect reviews first, and reviews are what buyers look at before they get in touch.',
        signIn,
      ];
    } else {
      subject = `Last note about the ${company} profile`;
      heading = 'This is our last email about this';
      showBenefits = false;
      paragraphs = [
        hello,
        `We will not email you about this again. If nobody sets a password within ${days} days, we delete the hidden profile and the account we made for ${company}.`,
        'If someone else at your company handles marketing, feel free to forward this to them.',
        signIn,
      ];
    }
  } else if (input.step <= 1) {
    if (claim) {
      subject = `${company} is on Accelfied. Claim your profile`;
      heading = `${company} already has a profile on Accelfied`;
      paragraphs = [
        hello,
        `Accelfied helps businesses find IT, design and marketing companies by reading real reviews from past clients. We have added a basic profile for ${company} using the public details on your website.`,
        'Claim it for free with your work email. You can then correct anything, add your logo and portfolio, and start collecting reviews from your clients.',
      ];
    } else {
      subject = `Invitation: list ${company} on Accelfied for free`;
      heading = `Clients are comparing companies like ${company}`;
      paragraphs = [
        hello,
        `Accelfied helps businesses find IT, design and marketing companies by reading real reviews from past clients. We would like ${company} to be part of it.`,
        'Listing is free and takes about five minutes. Here is what you get:',
      ];
    }
  } else if (input.step === 2) {
    subject = claim ? `Re: your ${company} profile on Accelfied` : `Re: ${company} on Accelfied`;
    heading = 'Just checking you saw this';
    paragraphs = [
      hello,
      claim
        ? `A few days ago we let you know that ${company} has a profile on Accelfied. Right now it only has the basics, and it is not yet managed by your team.`
        : `A few days ago we invited ${company} to list on Accelfied, the directory where businesses pick partners by real client reviews.`,
      claim
        ? 'Claiming it is free. Once it is yours you can update the details and ask your happy clients for reviews, which is what buyers look at first.'
        : 'Companies that list early collect reviews first, and reviews are what buyers look at before they get in touch.',
    ];
  } else {
    subject = claim ? `Last note about the ${company} profile` : `Last note from Accelfied`;
    heading = 'This is our last email about this';
    showBenefits = false;
    paragraphs = [
      hello,
      claim
        ? `We will not email you about the ${company} profile again. It stays on Accelfied, and you can claim it whenever you like with your work email.`
        : `We will not email you about this again. If you would like ${company} to be found by clients who are ready to hire, your free listing is one click away.`,
      'If someone else at your company handles marketing, feel free to forward this to them.',
    ];
  }

  const text = [
    heading,
    '',
    ...paragraphs.flatMap((p) => [p, '']),
    ...(showBenefits ? BENEFITS.flatMap(([title, body]) => [`- ${title}: ${body}`]).concat('') : []),
    `${cta}: ${ctaUrl}`,
    ...(profileUrl ? ['', `See the profile: ${profileUrl}`] : []),
    '',
    'Team Accelfied',
    '',
    `You received this because we think ${company} would be a good fit for Accelfied. ${stopLabel}: ${unsubscribeUrl}`,
  ].join('\n');

  const p = (value: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.65;color:${INK}">${escapeHtml(value)}</p>`;
  const benefits = showBenefits
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 8px">${BENEFITS.map(
        ([title, body]) => `<tr>
<td width="30" valign="top" style="padding:8px 0"><span style="display:inline-block;width:22px;height:22px;border-radius:999px;background:#E8F2F6;color:${ACCENT};font-size:13px;line-height:22px;text-align:center;font-weight:700">&#10003;</span></td>
<td valign="top" style="padding:8px 0;font-family:Arial,Helvetica,sans-serif"><strong style="display:block;font-size:15px;color:${INK}">${escapeHtml(title)}</strong><span style="font-size:14px;line-height:1.55;color:${MUTED}">${escapeHtml(body)}</span></td>
</tr>`,
      ).join('')}</table>`
    : '';
  const profileLink = profileUrl
    ? `<p style="margin:0 0 6px;font-size:14px;color:${MUTED}">Or <a href="${escapeAttr(profileUrl)}" style="color:${ACCENT}">see the profile as it is now</a>.</p>`
    : '';

  const html = `<!doctype html><html><head><meta name="color-scheme" content="light"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:${PAPER}">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(paragraphs[1] ?? heading)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER};padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#ffffff;border-radius:16px;border:1px solid #e3e8ea;overflow:hidden">
<tr><td style="height:4px;background:${BRAND};font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td style="padding:22px 30px;border-bottom:1px solid #eef1f2"><img src="${escapeAttr(`${site}/email-logo.png`)}" width="151" height="36" alt="Accelfied" style="display:block;border:0;outline:none;width:151px;height:36px"></td></tr>
<tr><td style="padding:28px 30px 8px;font-family:Arial,Helvetica,sans-serif">
<h1 style="margin:0 0 18px;font-size:22px;line-height:1.3;color:${INK}">${escapeHtml(heading)}</h1>
${paragraphs.map(p).join('')}
${benefits}
<p style="margin:22px 0 14px"><a href="${escapeAttr(ctaUrl)}" style="display:inline-block;padding:14px 26px;border-radius:999px;background:${BRAND};color:#ffffff;font-weight:700;font-size:15px;text-decoration:none">${escapeHtml(cta)} &rarr;</a></p>
${profileLink}
<p style="margin:18px 0 24px;font-size:14px;line-height:1.6;color:${MUTED}">Free to join. No card needed.<br>Team Accelfied</p>
</td></tr></table>
<p style="max-width:540px;margin:16px auto 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:#7a888e">You received this because we think ${escapeHtml(company)} would be a good fit for Accelfied, a directory of companies rated by their clients. <a href="${escapeAttr(unsubscribeUrl)}" style="color:#7a888e">${escapeHtml(stopLabel)}</a>.</p>
</td></tr></table></body></html>`;

  return { to: input.to, subject, text, html };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function escapeAttr(value: string): string {
  return escapeHtml(value);
}
