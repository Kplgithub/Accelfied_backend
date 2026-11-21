import type { MailMessage } from '../../lib/mailer.js';
import type { EmailContent } from './email-layout.js';

const INK = '#17313B';
const SOFT = '#5b6b72';
const LINK = '#1B7499';
const FONT = 'Arial,Helvetica,sans-serif';

/**
 * Builds a plain, personal-looking email: no logo, no coloured card, no big button.
 * Gmail and other inboxes sort designed newsletter-style mail into Promotions, so account
 * emails (codes, password reset, decisions, messages) use this layout to read like a note
 * from a person. The heading is left out: the subject and the first lines already say it.
 */
export function renderPlainEmail(content: EmailContent): MailMessage {
  const textParts = content.paragraphs.flatMap((p) => [p, '']);
  if (content.quote) textParts.push(content.quote.split('\n').map((line) => `> ${line}`).join('\n'), '');
  if (content.button) textParts.push(`${content.button.label}:`, content.button.url, '');
  if (content.footnote) textParts.push(content.footnote, '');
  textParts.push('Accelfied team', 'https://www.accelfied.com');

  const paragraph = (html: string, style = '') => `<p style="margin:0 0 14px;font-family:${FONT};font-size:15px;line-height:1.6;color:${INK};${style}">${html}</p>`;
  const body = [
    ...content.paragraphs.map((p) => paragraph(escapeHtml(p), /^\d{4,8}$/.test(p) ? 'font-size:24px;font-weight:700;letter-spacing:4px' : '')),
    content.quote
      ? `<blockquote style="margin:0 0 14px;padding:2px 0 2px 12px;border-left:3px solid #d5dde0;font-family:${FONT};font-size:15px;line-height:1.6;color:${INK};white-space:pre-wrap">${escapeHtml(content.quote)}</blockquote>`
      : '',
    content.button
      ? paragraph(`<a href="${escapeHtml(content.button.url)}" style="color:${LINK};text-decoration:underline">${escapeHtml(content.button.label)}</a>`)
      : '',
    content.footnote ? paragraph(escapeHtml(content.footnote), `font-size:13px;color:${SOFT}`) : '',
    paragraph('Accelfied team', 'margin:20px 0 0'),
  ].join('\n');

  const html = `<!doctype html><html><body style="margin:0;padding:16px;background:#ffffff">
<div style="max-width:560px">
${body}
</div>
</body></html>`;

  return { to: content.to, subject: content.subject, text: textParts.join('\n'), html, replyTo: content.replyTo };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
