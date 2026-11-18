import type { MailMessage } from '../../lib/mailer.js';

export interface EmailContent {
  to: string;
  subject: string;
  /** Short line shown before the body. */
  heading: string;
  /** Plain paragraphs. Never HTML: they are escaped. */
  paragraphs: string[];
  /** Optional quoted block, for example a client's message. */
  quote?: string;
  button?: { label: string; url: string };
  /** Small print under the button. */
  footnote?: string;
  replyTo?: string;
}

const BRAND = '#C7362F';
const INK = '#17313B';
const PAPER = '#F7F9FA';

/**
 * Builds the plain text and branded HTML versions of one email.
 * `logoUrl` is a hosted PNG of the logo (email apps block SVG); without it the header shows the name as text.
 */
export function renderEmail(content: EmailContent, logoUrl?: string): MailMessage {
  const textParts = [content.heading, '', ...content.paragraphs.flatMap((p) => [p, ''])];
  if (content.quote) textParts.push(content.quote.split('\n').map((line) => `> ${line}`).join('\n'), '');
  if (content.button) textParts.push(`${content.button.label}: ${content.button.url}`, '');
  if (content.footnote) textParts.push(content.footnote, '');
  textParts.push('Accelfied');

  const paragraphs = content.paragraphs
    .map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:${INK}">${escapeHtml(p)}</p>`)
    .join('');
  const quote = content.quote
    ? `<div style="margin:4px 0 18px;padding:12px 16px;border-left:3px solid ${BRAND};background:${PAPER};font-size:14px;line-height:1.6;color:${INK};white-space:pre-wrap">${escapeHtml(content.quote)}</div>`
    : '';
  const button = content.button
    ? `<p style="margin:22px 0"><a href="${escapeAttr(content.button.url)}" style="display:inline-block;padding:12px 22px;border-radius:999px;background:${BRAND};color:#ffffff;font-weight:600;font-size:15px;text-decoration:none">${escapeHtml(content.button.label)}</a></p>`
    : '';
  const footnote = content.footnote
    ? `<p style="margin:0;font-size:13px;line-height:1.6;color:#5b6b72">${escapeHtml(content.footnote)}</p>`
    : '';

  const header = logoUrl
    ? `<img src="${escapeAttr(logoUrl)}" width="151" height="36" alt="Accelfied" style="display:block;border:0;outline:none;width:151px;height:36px">`
    : 'Accelfied';

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:${PAPER}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER};padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;border:1px solid #e3e8ea">
<tr><td style="padding:20px 28px;border-bottom:1px solid #eef1f2;font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:700;color:${INK}">${header}</td></tr>
<tr><td style="padding:26px 28px;font-family:Arial,Helvetica,sans-serif">
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.35;color:${INK}">${escapeHtml(content.heading)}</h1>
${paragraphs}${quote}${button}${footnote}
</td></tr></table>
<p style="margin:16px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#7a888e">Accelfied · Find companies by real client reviews</p>
</td></tr></table></body></html>`;

  return { to: content.to, subject: content.subject, text: textParts.join('\n'), html, replyTo: content.replyTo };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function escapeAttr(value: string): string {
  return escapeHtml(value);
}
