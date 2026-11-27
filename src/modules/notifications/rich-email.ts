import type { MailMessage } from '../../lib/mailer.js';

/**
 * A designed email for moments worth celebrating or selling: a review that went live,
 * the Verified badge, and the Verified plan reminders. Account emails keep the plain
 * layout (plain-email.ts) so inboxes treat them as personal mail.
 *
 * Built with tables and inline styles only, so it renders the same in Gmail, Outlook and phone apps.
 * Every text field is plain text and is escaped.
 */
export interface RichEmail {
  to: string;
  subject: string;
  /** Short grey line inbox apps show next to the subject. */
  preheader: string;
  /** Small label above the heading, such as "Review verified". */
  eyebrow?: string;
  heading: string;
  paragraphs: string[];
  /** Big star rating block, for review emails. */
  stars?: { rating: number; caption?: string };
  /** Label and value rows, such as a review's part scores. */
  details?: Array<{ label: string; value: string; stars?: number }>;
  quote?: { text: string; by?: string };
  /** Ticked list, such as what the Verified plan adds. */
  checklist?: { title?: string; items: string[] };
  /** A highlighted price or fact strip. */
  highlight?: { title: string; text: string };
  button?: { label: string; url: string };
  /** Text link under the button. */
  secondary?: { label: string; url: string };
  footnote?: string;
  /** Small print at the very bottom, such as why they got this email, with an optional "stop" link. */
  footer?: { text: string; link?: { label: string; url: string } };
  replyTo?: string;
}

const BRAND = '#C7362F';
const BRAND_DARK = '#A62B25';
const INK = '#17313B';
const ACCENT = '#1B7499';
const PAPER = '#F7F9FA';
const SOFT = '#5b6b72';
const LINE = '#e3e8ea';
const GOLD = '#F2A900';
const EMPTY_STAR = '#D5DDE0';
const FONT = 'Arial,Helvetica,sans-serif';

/** Stars as text, so they show even when images are blocked. Never rounds up past the real score: 4.5 shows four stars. */
export function starText(rating: number): string {
  const full = Math.max(0, Math.min(5, Math.floor(rating + 0.25)));
  return `${'★'.repeat(full)}${'☆'.repeat(5 - full)}`;
}

function starHtml(rating: number, size: number): string {
  const full = Math.max(0, Math.min(5, Math.floor(rating + 0.25)));
  const star = (on: boolean) => `<span style="color:${on ? GOLD : EMPTY_STAR};font-size:${size}px;line-height:1;letter-spacing:2px">&#9733;</span>`;
  return Array.from({ length: 5 }, (_, index) => star(index < full)).join('');
}

const ratingLabel = (rating: number) => (Number.isInteger(rating) ? `${rating}.0` : rating.toFixed(1));

/** `site` is the website address; the logo is served from it as /email-logo.png (email apps block SVG). */
export function renderRichEmail(email: RichEmail, site: string): MailMessage {
  return { to: email.to, subject: email.subject, text: textVersion(email), html: htmlVersion(email, site.replace(/\/+$/, '')), replyTo: email.replyTo };
}

function textVersion(email: RichEmail): string {
  const parts: string[] = [email.heading, ''];
  for (const p of email.paragraphs) parts.push(p, '');
  if (email.stars) parts.push(`${starText(email.stars.rating)}  ${ratingLabel(email.stars.rating)} / 5${email.stars.caption ? `  ${email.stars.caption}` : ''}`, '');
  if (email.details?.length) {
    for (const row of email.details) parts.push(`${row.label}: ${row.stars !== undefined ? `${starText(row.stars)} ` : ''}${row.value}`);
    parts.push('');
  }
  if (email.quote) parts.push(email.quote.text.split('\n').map((line) => `> ${line}`).join('\n'), ...(email.quote.by ? [`  ${email.quote.by}`] : []), '');
  if (email.checklist) {
    if (email.checklist.title) parts.push(email.checklist.title);
    for (const item of email.checklist.items) parts.push(`- ${item}`);
    parts.push('');
  }
  if (email.highlight) parts.push(`${email.highlight.title}: ${email.highlight.text}`, '');
  if (email.button) parts.push(`${email.button.label}:`, email.button.url, '');
  if (email.secondary) parts.push(`${email.secondary.label}: ${email.secondary.url}`, '');
  if (email.footnote) parts.push(email.footnote, '');
  parts.push('Accelfied team', 'https://www.accelfied.com');
  if (email.footer) parts.push('', email.footer.text + (email.footer.link ? ` ${email.footer.link.label}: ${email.footer.link.url}` : ''));
  return parts.join('\n');
}

function htmlVersion(email: RichEmail, site: string): string {
  const logo = `<img src="${esc(`${site}/email-logo.png`)}" width="151" height="36" alt="Accelfied" style="display:block;border:0;outline:none;width:151px;height:36px">`;
  const p = (text: string) => `<p style="margin:0 0 14px;font-family:${FONT};font-size:15px;line-height:1.65;color:${INK}">${esc(text)}</p>`;

  const eyebrow = email.eyebrow
    ? `<p style="margin:0 0 10px;font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:${BRAND}">${esc(email.eyebrow)}</p>`
    : '';

  const stars = email.stars
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 20px;background:#FFF8E6;border:1px solid #F7E2A8;border-radius:14px"><tr><td align="center" style="padding:20px 16px">
<div>${starHtml(email.stars.rating, 30)}</div>
<p style="margin:10px 0 0;font-family:${FONT};font-size:26px;font-weight:700;color:${INK}">${esc(ratingLabel(email.stars.rating))}<span style="font-size:15px;font-weight:400;color:${SOFT}"> / 5</span></p>
${email.stars.caption ? `<p style="margin:4px 0 0;font-family:${FONT};font-size:13px;color:${SOFT}">${esc(email.stars.caption)}</p>` : ''}
</td></tr></table>`
    : '';

  const details = email.details?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;border:1px solid ${LINE};border-radius:12px;border-collapse:separate">${email.details
        .map(
          (row, index) =>
            `<tr><td style="padding:11px 16px;font-family:${FONT};font-size:14px;color:${SOFT};${index ? `border-top:1px solid ${LINE};` : ''}">${esc(row.label)}</td><td align="right" style="padding:11px 16px;font-family:${FONT};font-size:14px;font-weight:600;color:${INK};${index ? `border-top:1px solid ${LINE};` : ''}">${row.stars !== undefined ? `${starHtml(row.stars, 14)}&nbsp; ` : ''}${esc(row.value)}</td></tr>`,
        )
        .join('')}</table>`
    : '';

  const quote = email.quote
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px"><tr><td style="padding:16px 18px;border-left:4px solid ${BRAND};background:${PAPER};border-radius:0 12px 12px 0">
<p style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:1.6;font-style:italic;color:${INK};white-space:pre-wrap">&ldquo;${esc(email.quote.text)}&rdquo;</p>
${email.quote.by ? `<p style="margin:10px 0 0;font-family:${FONT};font-size:13px;color:${SOFT}">${esc(email.quote.by)}</p>` : ''}
</td></tr></table>`
    : '';

  const checklist = email.checklist
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:${PAPER};border-radius:14px"><tr><td style="padding:18px 20px">
${email.checklist.title ? `<p style="margin:0 0 10px;font-family:${FONT};font-size:15px;font-weight:700;color:${INK}">${esc(email.checklist.title)}</p>` : ''}
<table role="presentation" cellpadding="0" cellspacing="0">${email.checklist.items
        .map(
          (item) =>
            `<tr><td valign="top" style="padding:5px 10px 5px 0"><span style="display:inline-block;width:20px;height:20px;border-radius:10px;background:${ACCENT};color:#ffffff;font-family:${FONT};font-size:12px;font-weight:700;line-height:20px;text-align:center">&#10003;</span></td><td style="padding:5px 0;font-family:${FONT};font-size:14px;line-height:1.5;color:${INK}">${esc(item)}</td></tr>`,
        )
        .join('')}</table>
</td></tr></table>`
    : '';

  const highlight = email.highlight
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;background:${INK};border-radius:14px"><tr><td style="padding:18px 20px">
<p style="margin:0;font-family:${FONT};font-size:18px;font-weight:700;color:#ffffff">${esc(email.highlight.title)}</p>
<p style="margin:4px 0 0;font-family:${FONT};font-size:14px;line-height:1.5;color:#c9d6db">${esc(email.highlight.text)}</p>
</td></tr></table>`
    : '';

  const button = email.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 18px"><tr><td style="border-radius:999px;background:${BRAND}" bgcolor="${BRAND}"><a href="${esc(email.button.url)}" style="display:inline-block;padding:14px 28px;border-radius:999px;border:1px solid ${BRAND_DARK};font-family:${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none">${esc(email.button.label)} &rarr;</a></td></tr></table>`
    : '';
  const secondary = email.secondary
    ? `<p style="margin:0 0 16px;font-family:${FONT};font-size:14px"><a href="${esc(email.secondary.url)}" style="color:${ACCENT};text-decoration:underline">${esc(email.secondary.label)}</a></p>`
    : '';
  const footnote = email.footnote ? `<p style="margin:0;font-family:${FONT};font-size:13px;line-height:1.6;color:${SOFT}">${esc(email.footnote)}</p>` : '';
  const footer = email.footer
    ? `<p style="max-width:560px;margin:14px auto 0;font-family:${FONT};font-size:12px;line-height:1.6;color:#7a888e;text-align:center">${esc(email.footer.text)}${
        email.footer.link ? ` <a href="${esc(email.footer.link.url)}" style="color:#7a888e;text-decoration:underline">${esc(email.footer.link.label)}</a>` : ''
      }</p>`
    : '';

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(email.subject)}</title></head>
<body style="margin:0;padding:0;background:${PAPER}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${PAPER}">${esc(email.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER};padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#ffffff;border-radius:18px;border:1px solid ${LINE};overflow:hidden">
<tr><td style="height:6px;background:${BRAND};font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td style="padding:22px 30px 0;font-family:${FONT}">
${logo}
</td></tr>
<tr><td style="padding:24px 30px 30px">
${eyebrow}
<h1 style="margin:0 0 16px;font-family:${FONT};font-size:24px;line-height:1.3;font-weight:700;color:${INK}">${esc(email.heading)}</h1>
${email.paragraphs.map(p).join('\n')}
${stars}${details}${quote}${checklist}${highlight}${button}${secondary}${footnote}
<p style="margin:22px 0 0;font-family:${FONT};font-size:14px;color:${INK}">Accelfied team</p>
</td></tr></table>
<p style="margin:16px 0 0;font-family:${FONT};font-size:12px;color:#7a888e">Accelfied &middot; Find companies by real client reviews &middot; <a href="https://www.accelfied.com" style="color:#7a888e">accelfied.com</a></p>
${footer}
</td></tr></table></body></html>`;
}

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
