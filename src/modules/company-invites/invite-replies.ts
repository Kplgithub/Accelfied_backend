import { createHmac, timingSafeEqual } from 'node:crypto';
import { promises as dns } from 'node:dns';
import { Types } from 'mongoose';
import { HttpError } from '../../lib/errors.js';
import type { Mailer } from '../../lib/mailer.js';
import { SettingModel } from '../billing/billing.model.js';
import { CompanyInviteModel } from './company-invite.model.js';

/**
 * Replies to invite emails, through Brevo inbound parsing:
 * 1. Invite emails carry `Reply-To: reply+<invite id>@<reply domain>` once replies are connected.
 * 2. The reply domain's MX records point at Brevo, which turns each reply into JSON and posts it
 *    to https://www.accelfied.com/api/webhooks/brevo-inbound (the website passes it to the API).
 * 3. The API saves the reply on the invite (admin Invites shows it), stops the follow-ups, and
 *    forwards a copy to the support inbox so someone can answer from there.
 */

const SETTING = 'inbound_replies';
/** Brevo's inbound mail servers. */
const BREVO_MX = /(^|\.)(sendinblue\.com|brevo\.com)\.?$/i;
const BREVO_API = 'https://api.brevo.com/v3';
const MAX_REPLIES = 10;
const MAX_TEXT = 4000;
const CACHE_MS = 60_000;

export interface InviteReply {
  from: string;
  name: string;
  subject: string;
  text: string;
  receivedAt: Date;
}

export interface RepliesSetting {
  domain: string;
  connectedAt: Date;
}

/** One parsed email as Brevo posts it. Every field is optional: we read what is there. */
interface InboundItem {
  From?: { Name?: string; Address?: string } | null;
  To?: Array<{ Name?: string; Address?: string }> | null;
  Cc?: Array<{ Name?: string; Address?: string }> | null;
  Recipients?: string[] | null;
  Subject?: string | null;
  ExtractedMarkdownMessage?: string | null;
  RawTextBody?: string | null;
  RawHtmlBody?: string | null;
  SentAtDate?: string | null;
}

export class InviteReplyService {
  private cached: { value: RepliesSetting | null; at: number } | null = null;

  constructor(
    private readonly mailer: Mailer,
    /** Proves a webhook call comes from the Brevo webhook we created. Derived from the admin key. */
    private readonly webhookKey: string,
    private readonly websiteUrl: string,
    private readonly supportEmail = '',
    private readonly fetcher: typeof fetch = fetch,
    private readonly resolveMx: (domain: string) => Promise<Array<{ exchange: string }>> = (domain) => dns.resolveMx(domain),
  ) {}

  /** The key Brevo sends in the x-inbound-key header. Same on every API process, never stored. */
  static keyFrom(adminKey: string): string {
    return createHmac('sha256', adminKey).update('brevo-inbound-replies').digest('hex').slice(0, 40);
  }

  async setting(): Promise<RepliesSetting | null> {
    if (this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.value;
    const row = await SettingModel.findById(SETTING).lean<{ value?: RepliesSetting }>();
    const value = row?.value?.domain ? row.value : null;
    this.cached = { value, at: Date.now() };
    return value;
  }

  /** Reply-To for an invite email, or '' while replies are not connected. */
  async replyTo(inviteId: Types.ObjectId): Promise<string> {
    const setting = await this.setting();
    return setting ? `reply+${inviteId.toString()}@${setting.domain}` : '';
  }

  /**
   * Admin action: checks the domain's MX records point at Brevo, creates the inbound webhook in
   * Brevo with the given API key (used once, not stored), and turns replies on.
   */
  async connect(domainInput: string, brevoApiKey: string): Promise<RepliesSetting> {
    const domain = domainInput.trim().toLowerCase().replace(/\.$/, '');
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) throw new HttpError(400, 'INVALID_DOMAIN', 'Enter a domain such as reply.accelfied.com');
    const mx = await this.resolveMx(domain).catch(() => []);
    if (!mx.some((record) => BREVO_MX.test(record.exchange))) {
      throw new HttpError(
        400,
        'MX_NOT_READY',
        `${domain} does not point to Brevo yet. Add two MX records for it: inbound1.sendinblue.com (priority 10) and inbound2.sendinblue.com (priority 20). DNS changes can take up to an hour.`,
      );
    }
    const res = await this.fetcher(`${BREVO_API}/webhooks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'api-key': brevoApiKey.trim() },
      body: JSON.stringify({
        type: 'inbound',
        events: ['inboundEmailProcessed'],
        url: `${this.websiteUrl.replace(/\/+$/, '')}/api/webhooks/brevo-inbound`,
        domain,
        description: 'Accelfied invite replies',
        headers: [{ key: 'x-inbound-key', value: this.webhookKey }],
      }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!res) throw new HttpError(502, 'BREVO_UNREACHABLE', 'Could not reach Brevo. Please try again.');
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 300);
      if (res.status === 401) {
        // Brevo also answers 401 when the key is fine but our server's IP is not in its Authorized IPs list.
        const reason = brevoMessage(body);
        const ip = /ip/i.test(reason)
          ? ' Add this server\'s IP in Brevo > Security > Authorized IPs (or turn off IP blocking), then try again.'
          : ' Use an API key starting with xkeysib- (SMTP & API > API keys), not the SMTP key.';
        throw new HttpError(400, 'BREVO_KEY', `Brevo refused the request${reason ? `: ${reason}` : ''}.${ip}`);
      }
      // Brevo answers 400 "already exists" when the webhook was made before: that is fine.
      if (!/already exist/i.test(body)) throw new HttpError(400, 'BREVO_ERROR', `Brevo said: ${body || res.status}`);
    }
    const value: RepliesSetting = { domain, connectedAt: new Date() };
    await SettingModel.updateOne({ _id: SETTING }, { $set: { value } }, { upsert: true });
    this.cached = null;
    return value;
  }

  async disconnect(): Promise<void> {
    await SettingModel.deleteOne({ _id: SETTING });
    this.cached = null;
  }

  checkKey(given: unknown): boolean {
    if (typeof given !== 'string') return false;
    const a = Buffer.from(given);
    const b = Buffer.from(this.webhookKey);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** Saves the replies in a Brevo inbound post. Returns how many matched an invite. */
  async receive(payload: unknown, now = new Date()): Promise<number> {
    const items = Array.isArray((payload as { items?: unknown })?.items) ? ((payload as { items: InboundItem[] }).items) : [];
    let matched = 0;
    for (const item of items.slice(0, 50)) {
      if (await this.receiveOne(item, now)) matched += 1;
    }
    return matched;
  }

  private async receiveOne(item: InboundItem, now: Date): Promise<boolean> {
    const from = (item.From?.Address ?? '').trim().toLowerCase();
    if (!from) return false;
    const reply: InviteReply = {
      from,
      name: cut(item.From?.Name ?? '', 120),
      subject: cut(item.Subject ?? '', 300),
      text: cut(bodyText(item), MAX_TEXT),
      receivedAt: validDate(item.SentAtDate) ?? now,
    };

    // The reply address names the invite; otherwise match the sender to the invited email.
    const addresses = [...(item.To ?? []), ...(item.Cc ?? [])].map((to) => to?.Address ?? '').concat(item.Recipients ?? []);
    const id = addresses.map((address) => /reply\+([a-f0-9]{24})@/i.exec(address)?.[1]).find(Boolean);
    const invite =
      (id ? await CompanyInviteModel.findById(new Types.ObjectId(id), { _id: 1, companyName: 1 }).lean<{ _id: Types.ObjectId; companyName: string }>() : null) ??
      (await CompanyInviteModel.findOne({ email: from }, { _id: 1, companyName: 1 }).lean<{ _id: Types.ObjectId; companyName: string }>());
    if (!invite) return false;

    await CompanyInviteModel.updateOne(
      { _id: invite._id },
      {
        $push: { replies: { $each: [reply], $slice: -MAX_REPLIES } },
        $inc: { replyCount: 1 },
        $min: { firstRepliedAt: now },
        $max: { lastRepliedAt: now },
        // A company that answered gets a person, not more automatic follow-ups.
        $unset: { nextSendAt: 1 },
      },
    );
    if (this.supportEmail) {
      await this.mailer
        .send({
          to: this.supportEmail,
          replyTo: from,
          subject: `Reply from ${invite.companyName}: ${reply.subject || '(no subject)'}`,
          text: [
            `${invite.companyName} (${from}) replied to their Accelfied invite. Reply to this email to answer them.`,
            '',
            reply.text || '(empty message)',
          ].join('\n'),
        })
        .catch(() => undefined);
    }
    return true;
  }
}

/** Brevo errors look like {"code":"unauthorized","message":"..."}. */
function brevoMessage(body: string): string {
  try {
    const message = (JSON.parse(body) as { message?: unknown }).message;
    return typeof message === 'string' ? message.slice(0, 200) : '';
  } catch {
    return body.slice(0, 200);
  }
}

function bodyText(item: InboundItem): string {
  const text = item.ExtractedMarkdownMessage || item.RawTextBody || '';
  if (text.trim()) return text.trim();
  return (item.RawHtmlBody ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function cut(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function validDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
