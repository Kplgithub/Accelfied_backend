import type { MailMessage } from '../../lib/mailer.js';

/** How many daily reminders a company gets after leaving a checkout (kapil, 2026-11-28). */
export const REMINDER_COUNT = 14;

export type ReminderProduct = 'verified' | 'sponsor' | 'blog-post';

export interface ReminderInput {
  step: number;
  to: string;
  firstName?: string;
  companyName: string;
  /** What they left in checkout. */
  item: { product: ReminderProduct; title: string; price: string; per: string; note: string };
  /** "26 Nov", in IST: the day they pressed Pay. */
  startedOn: string;
  /** For the Verified plan: the other interval, such as "Or choose yearly: $59 a year". */
  alternative?: string;
  /** The last try was refused by the bank. */
  failed: boolean;
  freeLimit: number;
  freeUsed: number;
  /** Briefs saved for the company that open once it pays. */
  waiting: number;
  /** The company is already on the Verified plan (it left a sponsored place or blog post). */
  verified: boolean;
  payUrl: string;
  siteUrl: string;
  dashboardUrl: string;
  profileUrl: string;
  stopUrl: string;
  /** Where replies go; without one the "reply to this email" line is left out. */
  replyTo?: string;
}

const BRAND = '#C7362F';
const INK = '#17313B';
const ACCENT = '#1B7499';
const PAPER = '#F7F9FA';
const SOFT = '#5b6b72';
const FAINT = '#75878f';
const LINE = '#e3e8ea';
const FONT = 'Arial,Helvetica,sans-serif';
const SERIF = "Georgia,'Times New Roman',serif";

/** Only features that are built and switched on. */
const PERKS: Record<ReminderProduct, Array<[string, string]>> = {
  verified: [
    ['Unlimited project briefs', ', with each client’s email and phone'],
    ['Show at the top', ': Verified companies are listed above the rest on every city and service page'],
    ['The Verified badge', ' on your profile and in every list'],
    ['A blog post about your company', ', written by our team'],
  ],
  sponsor: [
    ['A place at the top', ' of the directory page you picked, above every other company'],
    ['Only 3 places per page', ', so buyers see you first'],
    ['Cancel any time', ' from your dashboard'],
  ],
  'blog-post': [
    ['Your post on the Accelfied blog', ', read by companies looking for a partner'],
    ['A link to your profile', ' from the post'],
    ['Checked by our team', ' within 72 hours of payment'],
  ],
};

const SUBJECTS: Array<(i: ReminderInput) => string> = [
  (i) => `${i.companyName}, you missed your payment`,
  (i) => `Your ${i.item.title} is still waiting, ${i.companyName}`,
  (i) => (i.verified ? `Finish your payment, ${i.companyName}` : `${i.companyName}, unlock unlimited project briefs`),
];

const esc = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function reminderSubject(input: ReminderInput): string {
  if (input.step >= REMINDER_COUNT) return `Last reminder: your ${input.item.title}`;
  return SUBJECTS[(Math.max(1, input.step) - 1) % SUBJECTS.length]!(input);
}

function briefsLine(input: ReminderInput): { count: number | null; text: string } | null {
  if (input.verified) return null;
  if (input.waiting > 0) {
    return {
      count: input.waiting,
      text: `project ${input.waiting === 1 ? 'brief is' : 'briefs are'} locked for you. Clients sent ${input.waiting === 1 ? 'it' : 'them'} to ${input.companyName}. Their contact details open the moment you join the Verified plan.`,
    };
  }
  if (input.freeUsed >= input.freeLimit) return { count: null, text: `You have used all ${input.freeLimit} free project briefs. New briefs stay locked until you join the Verified plan.` };
  return { count: null, text: `You have used ${input.freeUsed} of your ${input.freeLimit} free project briefs. The Verified plan gives you unlimited briefs.` };
}

/** The daily "you missed your payment" email: a designed layout, like the review and badge emails. */
export function checkoutReminderEmail(input: ReminderInput): MailMessage {
  const subject = reminderSubject(input);
  const last = input.step >= REMINDER_COUNT;
  const verb = input.item.product === 'blog-post' ? 'Pay for your post' : input.item.product === 'sponsor' ? 'Get your sponsored place' : 'Get Verified';
  const heading = last ? `Last reminder, ${input.companyName}` : `You missed your payment, ${input.companyName}`;
  const lead = input.failed
    ? `You pressed ${verb} on ${input.startedOn}, but your bank did not accept the payment. Your ${input.item.title} is saved. It takes one minute to try again.`
    : `You pressed ${verb} on ${input.startedOn}, but the payment was not finished. Your ${input.item.title} is saved. It takes one minute to finish.`;
  const briefs = briefsLine(input);
  const button = input.item.product === 'verified' ? 'Pay now and unlock briefs' : 'Pay now';
  const perks = PERKS[input.item.product];
  const greeting = input.firstName ? `Hi ${input.firstName},` : 'Hello,';
  const help = `Card did not work? Most Indian cards need "international payments" switched on in your bank app for dollar payments. Switch it on and try again${input.replyTo ? ', or reply to this email and we will help' : ''}.`;
  const footer = `You got this because someone at ${input.companyName} pressed a payment button on Accelfied and did not finish. We send one note a day, for up to ${REMINDER_COUNT} days, and stop as soon as you pay.`;

  const text = [
    heading,
    '',
    greeting,
    lead,
    '',
    `Waiting in your cart: ${input.item.title}, ${input.item.price} ${input.item.per} (${input.item.note})`,
    ...(briefs ? ['', `${briefs.count ?? ''} ${briefs.text}`.trim()] : []),
    '',
    `${button}: ${input.payUrl}`,
    ...(input.alternative ? [input.alternative] : []),
    '',
    'What you get the moment you pay:',
    ...perks.map(([bold, rest]) => `- ${bold}${rest}`),
    '',
    help,
    '',
    `Go to your dashboard: ${input.dashboardUrl}`,
    `See your profile on Accelfied: ${input.profileUrl}`,
    '',
    'Accelfied team',
    input.siteUrl,
    '',
    `${footer} Stop these reminders: ${input.stopUrl}`,
  ].join('\n');

  const check = `<span style="display:inline-block;width:20px;height:20px;border-radius:10px;background:${ACCENT};color:#ffffff;font-family:${FONT};font-size:12px;font-weight:700;line-height:20px;text-align:center">&#10003;</span>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#e9eef0">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(`Finish in one minute. ${input.item.title}: ${input.item.price} ${input.item.per}, GST included.`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e9eef0"><tr><td align="center" style="padding:24px 12px 30px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden">
<tr><td style="background:${INK};padding:18px 24px 6px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td><a href="${esc(input.siteUrl)}"><img src="${esc(`${input.siteUrl}/email-logo-light.png`)}" width="151" height="36" alt="Accelfied" style="display:block;border:0;outline:none;width:151px;height:36px;color:#ffffff;font-family:${FONT};font-size:20px;font-weight:700"></a></td>
<td align="right"><a href="${esc(input.siteUrl)}" style="font-family:${FONT};font-size:13px;color:#8ccbe2;text-decoration:none;font-weight:700">Visit Accelfied &rarr;</a></td>
</tr></table></td></tr>
<tr><td style="background:${INK};padding:14px 24px 30px">
<p style="margin:0 0 10px;font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:#f0a531">${input.failed ? 'Payment did not go through' : 'Payment not completed'}</p>
<h1 style="margin:0;font-family:${SERIF};font-size:30px;line-height:1.2;color:#ffffff;font-weight:600">${esc(heading)}</h1>
<p style="margin:14px 0 0;font-family:${FONT};font-size:15px;line-height:1.6;color:#c9d6db">${esc(greeting)}</p>
<p style="margin:6px 0 0;font-family:${FONT};font-size:15px;line-height:1.6;color:#c9d6db">${esc(lead)}</p>
</td></tr>
<tr><td style="padding:24px 24px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:14px;border-collapse:separate"><tr>
<td style="padding:16px 18px"><p style="margin:0;font-family:${FONT};font-size:12px;color:${FAINT}">Waiting in your cart</p>
<p style="margin:4px 0 0;font-family:${FONT};font-size:18px;font-weight:700;color:${INK}">${esc(input.item.title)}</p>
<p style="margin:2px 0 0;font-family:${FONT};font-size:13px;color:${SOFT}">${esc(input.item.note)}</p></td>
<td align="right" style="padding:16px 18px;white-space:nowrap"><p style="margin:0;font-family:${SERIF};font-size:28px;font-weight:700;color:${INK}">${esc(input.item.price)}</p>
<p style="margin:0;font-family:${FONT};font-size:12px;color:${FAINT}">${esc(input.item.per)}, GST incl.</p></td>
</tr></table></td></tr>
${
  briefs
    ? `<tr><td style="padding:16px 24px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbeceb;border-radius:14px"><tr>
${briefs.count !== null ? `<td width="56" align="center" style="padding:16px 0 16px 16px;font-family:${SERIF};font-size:34px;font-weight:700;color:${BRAND}">${briefs.count}</td>` : ''}
<td style="padding:16px 18px;font-family:${FONT};font-size:14px;line-height:1.55;color:${INK}">${esc(briefs.text)}</td>
</tr></table></td></tr>`
    : ''
}
<tr><td align="center" style="padding:24px 24px 8px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-radius:999px;background:${BRAND}" bgcolor="${BRAND}">
<a href="${esc(input.payUrl)}" style="display:inline-block;padding:15px 32px;border-radius:999px;font-family:${FONT};font-size:16px;font-weight:700;color:#ffffff;text-decoration:none">${esc(button)} &rarr;</a>
</td></tr></table>
${input.alternative ? `<p style="margin:10px 0 0;font-family:${FONT};font-size:12.5px;color:${FAINT}">${esc(input.alternative)}</p>` : ''}
</td></tr>
<tr><td style="padding:20px 24px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER};border-radius:14px"><tr><td style="padding:18px 20px">
<p style="margin:0 0 10px;font-family:${FONT};font-size:15px;font-weight:700;color:${INK}">What you get the moment you pay</p>
<table role="presentation" cellpadding="0" cellspacing="0">${perks
    .map(
      ([bold, rest]) =>
        `<tr><td valign="top" style="padding:5px 10px 5px 0">${check}</td><td style="padding:5px 0;font-family:${FONT};font-size:14px;line-height:1.5;color:${INK}"><b>${esc(bold)}</b>${esc(rest)}</td></tr>`,
    )
    .join('')}</table>
</td></tr></table></td></tr>
<tr><td style="padding:18px 24px 26px"><p style="margin:0;font-family:${FONT};font-size:13px;line-height:1.6;color:${SOFT}">${esc(help)}</p></td></tr>
<tr><td align="center" style="background:${PAPER};border-top:1px solid ${LINE};padding:18px 24px">
<a href="${esc(input.dashboardUrl)}" style="font-family:${FONT};font-size:13px;font-weight:700;color:${ACCENT};text-decoration:none">Go to your dashboard</a>
<span style="color:#c9d4d9">&nbsp;&middot;&nbsp;</span>
<a href="${esc(input.profileUrl)}" style="font-family:${FONT};font-size:13px;font-weight:700;color:${ACCENT};text-decoration:none">See your profile on Accelfied</a>
</td></tr>
</table>
<p style="max-width:560px;margin:14px auto 0;font-family:${FONT};font-size:12px;line-height:1.6;color:#7a888e;text-align:center">${esc(footer)} <a href="${esc(input.stopUrl)}" style="color:#7a888e;text-decoration:underline">Stop these reminders</a></p>
</td></tr></table>
</body></html>`;

  return { to: input.to, subject, text, html, replyTo: input.replyTo || undefined };
}
