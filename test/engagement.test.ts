import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import type { MailMessage } from '../src/lib/mailer.js';
import { MemoryStorage } from '../src/lib/storage.js';
import { ADMIN_KEY, applicationPayload, asUser, reviewPayload, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
let services: Services;
const outbox: MailMessage[] = [];
const storage = new MemoryStorage();
const admin = { 'x-admin-key': ADMIN_KEY };

const mailTo = (to: string, subjectStart: string) => outbox.filter((m) => m.to === to && m.subject.startsWith(subjectStart));
const tokenIn = (mail: MailMessage | undefined, pattern: RegExp) => decodeURIComponent(pattern.exec(mail?.text ?? '')?.[1] ?? '');

let owner: { authorization: string };
let client: { authorization: string };
let slug = '';
let companyId = '';

beforeAll(async () => {
  ({ app, services } = await setupApp({ mailer: { send: async (message) => void outbox.push(message) }, storage }));
  owner = await asUser(app, 'founder@tailwind.example.com', 'provider');
  client = await asUser(app, 'buyer@contoso.example.com');
  const created = await app.inject({
    method: 'POST',
    url: '/v1/companies/applications',
    headers: owner,
    payload: applicationPayload({ name: 'Tailwind Traders', website: 'https://tailwind.example.com' }),
  });
  ({ id: companyId, slug } = created.json<{ id: string; slug: string }>());
});

afterAll(async () => {
  await teardown(app, services);
});

describe('email confirmation', () => {
  it('emails a code on sign up; a confirmation link asked for later still marks the account confirmed', async () => {
    const me = await app.inject({ url: '/v1/auth/me', headers: client });
    expect(me.json<{ user: { emailVerified: boolean } }>().user.emailVerified).toBe(false);
    // Sign up sends a 6-digit code (see email-code.test.ts), not a link.
    expect(outbox.filter((m) => m.to === 'buyer@contoso.example.com' && /^\d{6} is your Accelfied code$/.test(m.subject))).toHaveLength(1);
    expect(mailTo('buyer@contoso.example.com', 'Confirm your email')).toHaveLength(0);

    expect((await app.inject({ method: 'POST', url: '/v1/auth/resend-verification', headers: client })).statusCode).toBe(204);
    const mail = mailTo('buyer@contoso.example.com', 'Confirm your email')[0];
    expect(mail?.html).toContain('Confirm my email');
    const token = tokenIn(mail, /\/verify-email\?token=(\S+)/);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/verify-email', payload: { token: 'wrong-token-123' } })).statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: '/v1/auth/verify-email', payload: { token } });
    expect(ok.statusCode).toBe(200);
    // The session cache is dropped, so the very next request sees the change.
    const after = await app.inject({ url: '/v1/auth/me', headers: client });
    expect(after.json<{ user: { emailVerified: boolean } }>().user.emailVerified).toBe(true);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/verify-email', payload: { token } })).statusCode).toBe(400);
  });

  it('sends a new link on request, at most once a minute', async () => {
    const before = mailTo('founder@tailwind.example.com', 'Confirm your email').length;
    expect((await app.inject({ method: 'POST', url: '/v1/auth/resend-verification', headers: owner })).statusCode).toBe(204);
    expect(mailTo('founder@tailwind.example.com', 'Confirm your email')).toHaveLength(before + 1);
  });
});

describe('listing decisions', () => {
  it('emails the owner when the listing goes live', async () => {
    await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${companyId}`, headers: admin, payload: { status: 'published' } });
    const mail = mailTo('founder@tailwind.example.com', 'Tailwind Traders is live')[0];
    expect(mail?.text).toContain('/dashboard/company/reviews');
  });
});

describe('team and social links', () => {
  it('adds and removes team members and saves social links', async () => {
    const bad = await app.inject({ method: 'POST', url: '/v1/me/company/team', headers: owner, payload: { name: 'Asha Rao', linkedinUrl: 'https://evil.example.com/asha' } });
    expect(bad.statusCode).toBe(400);
    const added = await app.inject({
      method: 'POST',
      url: '/v1/me/company/team',
      headers: owner,
      payload: { name: 'Asha Rao', role: 'Founder', linkedinUrl: 'https://www.linkedin.com/in/asha' },
    });
    expect(added.statusCode).toBe(201);
    const member = added.json<{ company: { team: Array<{ id: string; name: string }> } }>().company.team[0];
    expect(member?.name).toBe('Asha Rao');

    const current = (await app.inject({ url: '/v1/me/company', headers: owner })).json<{ company: { tagline: string; description: string; contact: { email: string; phone: string }; clients: string[] } }>().company;
    const saved = await app.inject({
      method: 'PATCH',
      url: '/v1/me/company',
      headers: owner,
      payload: {
        tagline: current.tagline,
        description: current.description,
        logoUrl: '',
        contactEmail: current.contact.email,
        contactPhone: current.contact.phone,
        clients: current.clients,
        socials: { linkedin: 'https://www.linkedin.com/company/tailwind', x: 'https://x.com/tailwind' },
      },
    });
    expect(saved.statusCode).toBe(200);
    const profile = (await app.inject({ url: `/v1/companies/${slug}` })).json<{ team: unknown[]; socials: { linkedin: string; facebook: string } }>();
    expect(profile.team).toHaveLength(1);
    expect(profile.socials).toMatchObject({ linkedin: 'https://www.linkedin.com/company/tailwind', facebook: '' });

    const removed = await app.inject({ method: 'DELETE', url: `/v1/me/company/team/${member?.id}`, headers: owner });
    expect(removed.json<{ company: { team: unknown[] } }>().company.team).toHaveLength(0);
  });
});

describe('picture uploads', () => {
  const upload = async (body: Buffer, kind = 'logo', headers: Record<string, string> = owner) => {
    const boundary = '----accelfied-test';
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="logo.png"\r\nContent-Type: image/png\r\n\r\n`),
      body,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return app.inject({
      method: 'POST',
      url: `/v1/me/uploads?kind=${kind}`,
      headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
  };

  it('turns a picture into a resized WebP file', async () => {
    const png = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#C7362F' } }).png().toBuffer();
    const res = await upload(png, 'logo');
    expect(res.statusCode).toBe(201);
    const { url, width, height } = res.json<{ url: string; width: number; height: number }>();
    expect(url).toMatch(/^https:\/\/files\.test\/logo\/\d{4}\/\d{2}\/[a-f0-9]{24}\.webp$/);
    expect(Math.max(width, height)).toBe(400);
    const stored = storage.files.get(url.replace('https://files.test/', ''));
    expect((await sharp(stored?.body).metadata()).format).toBe('webp');
  });

  it('refuses files that are not pictures and people who are not signed in', async () => {
    expect((await upload(Buffer.from('<svg onload="alert(1)"></svg>'))).statusCode).toBe(400);
    expect((await upload(Buffer.from('hello'), 'logo', {})).statusCode).toBe(401);
    expect((await upload(Buffer.from('hello'), 'banner')).statusCode).toBe(400);
  });
});

describe('shortlist', () => {
  it('saves, lists and removes companies', async () => {
    expect((await app.inject({ method: 'PUT', url: `/v1/me/shortlist/${slug}` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PUT', url: '/v1/me/shortlist/no-such-company', headers: client })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PUT', url: `/v1/me/shortlist/${slug}`, headers: client })).statusCode).toBe(204);
    // Saving twice is fine.
    expect((await app.inject({ method: 'PUT', url: `/v1/me/shortlist/${slug}`, headers: client })).statusCode).toBe(204);
    expect((await app.inject({ url: '/v1/me/shortlist/slugs', headers: client })).json()).toEqual({ slugs: [slug] });
    const list = (await app.inject({ url: '/v1/me/shortlist', headers: client })).json<{ total: number; items: Array<{ company: { slug: string } }> }>();
    expect(list.total).toBe(1);
    expect(list.items[0]?.company.slug).toBe(slug);
    expect((await app.inject({ method: 'DELETE', url: `/v1/me/shortlist/${slug}`, headers: client })).statusCode).toBe(204);
    expect((await app.inject({ url: '/v1/me/shortlist/slugs', headers: client })).json()).toEqual({ slugs: [] });
    await app.inject({ method: 'PUT', url: `/v1/me/shortlist/${slug}`, headers: client });
  });
});

describe('messages', () => {
  let conversationId = '';

  it('turns a brief into a conversation and emails the company once', async () => {
    const lead = await app.inject({
      method: 'POST',
      url: '/v1/leads',
      headers: client,
      payload: {
        companySlug: slug,
        serviceSlug: 'web-development',
        budget: '10000-49999',
        timeline: '1-3-months',
        description: 'We need a new booking website for our chain of clinics, with online payments and reminders.',
        contact: { name: 'Rahul Mehta', phone: '', companyName: 'Contoso Clinics' },
      },
    });
    expect(lead.statusCode).toBe(201);
    const briefMails = mailTo('founder@tailwind.example.com', 'New project brief');
    expect(briefMails).toHaveLength(1);
    // A free company answers in Accelfied: the client's email is not in the Reply-To.
    expect(briefMails[0]?.replyTo).toBeUndefined();
    expect(briefMails[0]?.text).not.toContain('buyer@contoso.example.com');
    expect(mailTo('founder@tailwind.example.com', 'New message')).toHaveLength(0);

    const inbox = (await app.inject({ url: '/v1/me/conversations?as=company', headers: owner })).json<{ items: Array<{ id: string; unread: number; fromBrief: boolean; client: { name: string } }> }>();
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]).toMatchObject({ unread: 1, fromBrief: true, client: { name: 'Test User' } });
    conversationId = inbox.items[0]!.id;

    const leads = (await app.inject({ url: '/v1/me/company/leads', headers: owner })).json<{ items: Array<{ conversationId: string }> }>();
    expect(leads.items[0]?.conversationId).toBe(conversationId);
  });

  it('lets the company reply, counts unread and emails only when the inbox was clear', async () => {
    expect((await app.inject({ url: '/v1/me/conversations/unread', headers: owner })).json()).toMatchObject({ company: 1 });
    const thread = (await app.inject({ url: `/v1/me/conversations/${conversationId}`, headers: owner })).json<{ messages: Array<{ body: string; mine: boolean }> }>();
    expect(thread.messages[0]?.body).toContain('Project brief: Web Development');
    expect(thread.messages[0]?.mine).toBe(false);
    expect((await app.inject({ url: '/v1/me/conversations/unread', headers: owner })).json()).toMatchObject({ company: 0 });

    const reply = (body: string, headers = owner) => app.inject({ method: 'POST', url: `/v1/me/conversations/${conversationId}/messages`, headers, payload: { body } });
    expect((await reply('Thanks Rahul, can we talk on Monday?')).statusCode).toBe(201);
    expect((await reply('Also sharing a rough plan.')).statusCode).toBe(201);
    expect(mailTo('buyer@contoso.example.com', 'New message from Tailwind Traders')).toHaveLength(1);
    expect((await app.inject({ url: '/v1/me/conversations/unread', headers: client })).json()).toMatchObject({ client: 2 });

    expect((await reply('Monday works.', client)).statusCode).toBe(201);
    expect(mailTo('founder@tailwind.example.com', 'New message from Test User')).toHaveLength(1);
  });

  it('keeps conversations private', async () => {
    const stranger = await asUser(app, 'stranger@fabrikam.example.com');
    expect((await app.inject({ url: `/v1/me/conversations/${conversationId}`, headers: stranger })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/v1/me/conversations/${conversationId}/messages`, headers: stranger, payload: { body: 'hi' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/v1/me/conversations', headers: owner, payload: { companySlug: slug, body: 'Hello me' } })).statusCode).toBe(400);
  });

  it('reuses the same conversation when the client writes from the profile', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/me/conversations', headers: client, payload: { companySlug: slug, body: 'One more question.' } });
    expect(res.json<{ id: string }>().id).toBe(conversationId);
    const thread = (await app.inject({ url: `/v1/me/conversations/${conversationId}`, headers: client })).json<{ messages: unknown[] }>();
    expect(thread.messages).toHaveLength(5);
  });
});

describe('review invites', () => {
  let token = '';

  it('emails a past client a link to review the company', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/me/company/review-invites',
      headers: owner,
      payload: { name: 'Meera Shah', email: 'Meera@Litware.example.com', note: 'Thanks for the great project!' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ invite: { sendCount: 1, status: 'sent' } });
    const mail = mailTo('meera@litware.example.com', 'Tailwind Traders asked for your review')[0];
    expect(mail?.text).toContain('Thanks for the great project!');
    token = tokenIn(mail, /invite=(\S+)/);
    expect((await app.inject({ url: `/v1/review-invites/${token}` })).json()).toEqual({ invite: { companySlug: slug, name: 'Meera Shah' } });

    // A reminder only after a week.
    const again = await app.inject({ method: 'POST', url: '/v1/me/company/review-invites', headers: owner, payload: { name: 'Meera Shah', email: 'meera@litware.example.com' } });
    expect(again.statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: '/v1/me/company/review-invites', headers: owner, payload: { name: 'Me', email: 'founder@tailwind.example.com' } })).statusCode).toBe(400);
  });

  it('marks the invite and the review when the client reviews through the link', async () => {
    const reviewer = await asUser(app, 'meera@litware.example.com');
    const payload = { ...reviewPayload(slug, { email: 'meera@litware.example.com', overall: 4 }), invite: token };
    expect((await app.inject({ method: 'POST', url: '/v1/reviews', headers: reviewer, payload })).statusCode).toBe(201);
    const invites = (await app.inject({ url: '/v1/me/company/review-invites', headers: owner })).json<{ items: Array<{ status: string }> }>();
    expect(invites.items[0]?.status).toBe('reviewed');
    expect((await app.inject({ url: `/v1/review-invites/${token}` })).statusCode).toBe(404);

    const queue = (await app.inject({ url: '/v1/admin/reviews', headers: admin })).json<{ items: Array<{ _id: string; invited: boolean }> }>();
    expect(queue.items[0]?.invited).toBe(true);
    await app.inject({ method: 'PATCH', url: `/v1/admin/reviews/${queue.items[0]?._id}`, headers: admin, payload: { status: 'published' } });
    expect(mailTo('meera@litware.example.com', 'Your review of Tailwind Traders is live')).toHaveLength(1);
    expect(mailTo('founder@tailwind.example.com', 'New 4.0 star review')).toHaveLength(1);
  });
});

describe('company analytics', () => {
  it('counts list appearances with position, profile opens, website clicks, briefs and saves', async () => {
    const track = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/v1/track', payload });
    expect((await track({ type: 'impressions', page: '/agencies/web-development/india?page=2', items: [{ slug, position: 3 }, { slug: 'unknown-co', position: 4 }] })).statusCode).toBe(204);
    await track({ type: 'impressions', page: '/agencies/web-development/india/', items: [{ slug, position: 1 }] });
    await track({ type: 'view', slug, from: '/agencies/web-development/india' });
    await track({ type: 'view', slug });
    await track({ type: 'website', slug });
    expect((await track({ type: 'view', slug: 'Bad Slug!' })).statusCode).toBe(400);
    await services.companyStats.flush();

    const res = await app.inject({ url: '/v1/me/company/analytics?days=7', headers: owner });
    expect(res.statusCode).toBe(200);
    const stats = res.json<{
      totals: Record<string, number>;
      series: Array<{ day: string; views: number }>;
      pages: Array<{ page: string; impressions: number; avgPosition: number; views: number }>;
    }>();
    expect(stats.totals).toEqual({ impressions: 2, views: 2, websiteClicks: 1, leads: 1, shortlists: 1 });
    expect(stats.series).toHaveLength(7);
    expect(stats.pages).toEqual([{ page: '/agencies/web-development/india', impressions: 2, avgPosition: 2, views: 1 }]);
    expect((await app.inject({ url: '/v1/me/company/analytics', headers: client })).statusCode).toBe(404);
  });
});

describe('contact form', () => {
  it('saves messages for the admin panel', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/contact',
      payload: { name: 'Priya Nair', email: 'priya@fourthcoffee.example.com', topic: 'listing', message: 'How do I add a second office to my listing?' },
    });
    expect(res.statusCode).toBe(204);
    expect((await app.inject({ method: 'POST', url: '/v1/contact', payload: { name: 'Bot', email: 'bot@spam.example.com', topic: 'other', message: 'Buy cheap things now', companyFax: 'x' } })).statusCode).toBe(400);
    const list = (await app.inject({ url: '/v1/admin/contact-messages', headers: admin })).json<{ items: Array<{ _id: string; name: string }> }>();
    expect(list.items[0]?.name).toBe('Priya Nair');
    expect((await app.inject({ method: 'PATCH', url: `/v1/admin/contact-messages/${list.items[0]?._id}`, headers: admin, payload: { status: 'done' } })).statusCode).toBe(204);
    expect((await app.inject({ url: '/v1/admin/contact-messages', headers: admin })).json<{ total: number }>().total).toBe(0);
  });
});
