import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import type { MailMessage, Mailer } from '../src/lib/mailer.js';
import { CompanyInviteModel } from '../src/modules/company-invites/company-invite.model.js';
import { InviteReplyService } from '../src/modules/company-invites/invite-replies.js';
import { ADMIN_KEY, setupApp, teardown } from './helpers.js';

class FakeMailer implements Mailer {
  readonly delivers = true;
  sent: MailMessage[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
}

const KEY = InviteReplyService.keyFrom(ADMIN_KEY);
const admin = { 'x-admin-key': ADMIN_KEY, 'x-admin-actor': 'ops@accelfied.test' };
const mailer = new FakeMailer();
const brevoCalls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
let mx: Array<{ exchange: string }> = [];
let app: FastifyInstance;
let services: Services;

const brevoFetch = (async (url: string, init: RequestInit) => {
  brevoCalls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
  if ((init.headers as Record<string, string>)['api-key'] === 'bad-key-0000') return new Response('{"message":"Key not found"}', { status: 401 });
  if ((init.headers as Record<string, string>)['api-key'] === 'blocked-ip-key') {
    return new Response('{"code":"unauthorized","message":"We have detected you are using an unrecognised IP address 142.93.219.133."}', { status: 401 });
  }
  return new Response('{"id":42}', { status: 201 });
}) as unknown as typeof fetch;

beforeAll(async () => {
  ({ app, services } = await setupApp({
    rateLimit: false,
    mailer,
    inboundKey: KEY,
    brevoFetch,
    resolveMx: async () => mx,
    supportEmail: 'team@accelfied.test',
  }));
});

afterAll(async () => {
  await teardown(app, services);
});

function inbound(items: unknown[], key = KEY) {
  return app.inject({ method: 'POST', url: '/v1/webhooks/brevo-inbound', headers: { 'x-inbound-key': key }, payload: { items } });
}

describe('company replies to invite emails', () => {
  it('sends invites without a Reply-To until replies are connected', async () => {
    await app.inject({ method: 'POST', url: '/v1/admin/company-invites', headers: admin, payload: { invites: [{ email: 'hello@first.example', companyName: 'First Co' }] } });
    await services.companyInvites.sendDue(new Date());
    expect(mailer.sent.at(-1)!.replyTo).toBeUndefined();
    const status = await app.inject({ method: 'GET', url: '/v1/admin/invite-replies', headers: admin });
    expect(status.json()).toMatchObject({ connected: false });
  });

  it('only connects once the reply domain points to Brevo, and with a working API key', async () => {
    mx = [{ exchange: 'mx.zoho.in' }];
    const early = await app.inject({ method: 'POST', url: '/v1/admin/invite-replies/connect', headers: admin, payload: { domain: 'reply.accelfied.test', brevoApiKey: 'xkeysib-good-key' } });
    expect(early.statusCode).toBe(400);
    expect(early.json<{ message: string }>().message).toContain('inbound1.sendinblue.com');
    expect(brevoCalls).toHaveLength(0);

    mx = [{ exchange: 'inbound1.sendinblue.com' }, { exchange: 'inbound2.sendinblue.com' }];
    const bad = await app.inject({ method: 'POST', url: '/v1/admin/invite-replies/connect', headers: admin, payload: { domain: 'reply.accelfied.test', brevoApiKey: 'bad-key-0000' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json<{ message: string }>().message).toContain('Key not found');
    expect(bad.json<{ message: string }>().message).toContain('xkeysib-');

    const blocked = await app.inject({ method: 'POST', url: '/v1/admin/invite-replies/connect', headers: admin, payload: { domain: 'reply.accelfied.test', brevoApiKey: 'blocked-ip-key' } });
    expect(blocked.json<{ message: string }>().message).toContain('Authorized IPs');

    const ok = await app.inject({ method: 'POST', url: '/v1/admin/invite-replies/connect', headers: admin, payload: { domain: 'Reply.Accelfied.test', brevoApiKey: 'xkeysib-good-key' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ connected: true, domain: 'reply.accelfied.test' });
    const call = brevoCalls.at(-1)!;
    expect(call.url).toBe('https://api.brevo.com/v3/webhooks');
    expect(call.body).toMatchObject({
      type: 'inbound',
      events: ['inboundEmailProcessed'],
      url: 'https://accelfied.test/api/webhooks/brevo-inbound',
      domain: 'reply.accelfied.test',
      headers: [{ key: 'x-inbound-key', value: KEY }],
    });
  });

  it('puts a per-invite Reply-To on invite emails once connected', async () => {
    await app.inject({ method: 'POST', url: '/v1/admin/company-invites', headers: admin, payload: { invites: [{ email: 'info@bluebay.example', companyName: 'Bluebay Tech' }] } });
    await services.companyInvites.sendDue(new Date());
    const invite = await CompanyInviteModel.findOne({ email: 'info@bluebay.example' }).lean();
    expect(mailer.sent.at(-1)!.replyTo).toBe(`reply+${invite!._id.toString()}@reply.accelfied.test`);
  });

  it('refuses posts without the webhook key', async () => {
    expect((await inbound([], 'wrong')).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/webhooks/brevo-inbound', payload: { items: [] } })).statusCode).toBe(401);
  });

  it('saves a reply on its invite, stops follow-ups, and forwards a copy to the support inbox', async () => {
    const invite = await CompanyInviteModel.findOne({ email: 'info@bluebay.example' }).lean();
    expect(invite!.nextSendAt).toBeInstanceOf(Date);
    const before = mailer.sent.length;
    const res = await inbound([
      {
        From: { Name: 'Asha Rao', Address: 'Asha@Bluebay.example' },
        To: [{ Name: '', Address: `reply+${invite!._id.toString()}@reply.accelfied.test` }],
        Subject: 'Re: Invitation: list Bluebay Tech on Accelfied for free',
        ExtractedMarkdownMessage: 'Thanks! What does the Verified plan cost?',
        RawTextBody: 'Thanks! What does the Verified plan cost?\n\n> On Fri, Accelfied wrote: ...',
        SentAtDate: 'Sat, 21 Nov 2026 12:30:00 +0000',
      },
    ]);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, matched: 1 });

    const saved = await CompanyInviteModel.findById(invite!._id).lean();
    expect(saved!.replyCount).toBe(1);
    expect(saved!.firstRepliedAt).toBeInstanceOf(Date);
    expect(saved!.nextSendAt ?? null).toBeNull();
    expect(saved!.replies![0]).toMatchObject({ from: 'asha@bluebay.example', name: 'Asha Rao', text: 'Thanks! What does the Verified plan cost?' });

    const copy = mailer.sent.slice(before).find((mail) => mail.to === 'team@accelfied.test')!;
    expect(copy.replyTo).toBe('asha@bluebay.example');
    expect(copy.subject).toBe('Reply from Bluebay Tech: Re: Invitation: list Bluebay Tech on Accelfied for free');
    expect(copy.text).toContain('What does the Verified plan cost?');

    const list = await app.inject({ method: 'GET', url: '/v1/admin/company-invites?replied=yes', headers: admin });
    const body = list.json<{ replied: number; total: number; items: Array<{ email: string; replyCount: number; replies: Array<{ text: string }> }> }>();
    expect(body.replied).toBe(1);
    expect(body.total).toBe(1);
    expect(body.items[0]).toMatchObject({ email: 'info@bluebay.example', replyCount: 1 });
    expect(body.items[0]!.replies[0]!.text).toContain('Verified plan');
  });

  it('matches a reply sent straight to us by the sender address, and ignores strangers', async () => {
    const res = await inbound([
      { From: { Address: 'hello@first.example' }, To: [{ Address: 'contact@accelfied.test' }], Subject: 'Not interested', RawHtmlBody: '<p>No thanks.</p><p>Bye</p>' },
      { From: { Address: 'random@spam.example' }, To: [{ Address: 'reply+000000000000000000000000@reply.accelfied.test' }], RawTextBody: 'Buy now' },
    ]);
    expect(res.json()).toMatchObject({ matched: 1 });
    const first = await CompanyInviteModel.findOne({ email: 'hello@first.example' }).lean();
    expect(first!.replies![0]!.text).toBe('No thanks.\n Bye');
  });
});
