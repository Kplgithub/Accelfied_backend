import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CompanyModel } from '../src/modules/companies/company.model.js';
import { IndexNowClient } from '../src/modules/indexnow/indexnow.client.js';
import { IndexNowStateModel, IndexNowUrlModel } from '../src/modules/indexnow/indexnow.model.js';
import { IndexNowWorker } from '../src/modules/indexnow/indexnow.worker.js';
import { ADMIN_KEY, applicationPayload, postApplication, setupApp, teardown } from './helpers.js';

const SITE = 'https://www.accelfied.com';
const KEY = '90605e152dbd403aca454ffbce0d7244';
const admin = { 'x-admin-key': ADMIN_KEY };

let app: FastifyInstance;

/** Stands in for the IndexNow endpoint and the website's sitemaps. */
function fakeWeb(sitemaps: Record<string, string[]> = {}) {
  const pings: Array<{ host: string; key: string; keyLocation: string; urlList: string[] }> = [];
  let status = 200;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://api.indexnow.org/indexnow') {
      pings.push(JSON.parse(String(init?.body)));
      return new Response(null, { status });
    }
    const path = url.slice(SITE.length);
    const locs = sitemaps[path];
    if (!locs) return new Response('not found', { status: 404 });
    const xml = `<?xml version="1.0"?><urlset>${locs.map((loc) => `<url><loc>${loc}</loc></url>`).join('')}</urlset>`;
    return new Response(xml, { status: 200, headers: { 'content-type': 'application/xml' } });
  }) as typeof fetch;
  return {
    pings,
    fetchImpl,
    setStatus: (next: number) => (status = next),
    sent: () => pings.flatMap((ping) => ping.urlList),
  };
}

function worker(web: ReturnType<typeof fakeWeb>, options: ConstructorParameters<typeof IndexNowWorker>[1] = {}) {
  const client = new IndexNowClient({ siteUrl: SITE, key: KEY }, web.fetchImpl);
  return new IndexNowWorker(client, { fetchImpl: web.fetchImpl, ...options });
}

async function publishCompany(name: string) {
  const created = await postApplication(app, applicationPayload({ name, website: `https://${name.toLowerCase().replace(/\W+/g, '')}.example.com` }));
  expect(created.statusCode).toBe(201);
  const { id, slug } = created.json<{ id: string; slug: string }>();
  const res = await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
  expect(res.statusCode).toBe(204);
  return { id, slug };
}

async function writePost(title: string, status: 'draft' | 'published') {
  const res = await app.inject({ method: 'POST', url: '/v1/admin/blog', headers: admin, payload: { title, kind: 'article', excerpt: 'Short.', body: 'Word '.repeat(300), status } });
  expect(res.statusCode).toBe(201);
  return res.json<{ id: string; slug: string }>();
}

beforeAll(async () => {
  ({ app } = await setupApp({ rateLimit: false }));
});

afterAll(async () => {
  await teardown(app);
});

beforeEach(async () => {
  await Promise.all([IndexNowUrlModel.deleteMany({}), IndexNowStateModel.deleteMany({})]);
});

describe('IndexNow client', () => {
  it('sends the host, key and key file address, and only URLs on the canonical site', async () => {
    const web = fakeWeb();
    const client = new IndexNowClient({ siteUrl: `${SITE}/`, key: KEY }, web.fetchImpl);
    await client.submit([`${SITE}/blog/a`, `${SITE}/blog/a`, 'https://accelfied.com/blog/b', 'https://example.com/x']);
    expect(web.pings).toEqual([{ host: 'www.accelfied.com', key: KEY, keyLocation: `${SITE}/${KEY}.txt`, urlList: [`${SITE}/blog/a`] }]);
  });

  it('splits big lists into requests of 10,000 and throws when IndexNow refuses', async () => {
    const web = fakeWeb();
    const client = new IndexNowClient({ siteUrl: SITE, key: KEY }, web.fetchImpl);
    await client.submit(Array.from({ length: 25_001 }, (_, i) => `${SITE}/profile/c-${i}`));
    expect(web.pings.map((ping) => ping.urlList.length)).toEqual([10_000, 10_000, 5_001]);
    web.setStatus(429);
    await expect(client.submit([`${SITE}/blog/x`])).rejects.toThrow(/HTTP 429/);
  });
});

describe('IndexNow worker', () => {
  it('sends published blog posts and company profiles once, then only what changed', async () => {
    const acme = await publishCompany('Acme Apps');
    const live = await writePost('Website cost in India', 'published');
    const draft = await writePost('A draft nobody sees yet', 'draft');
    await postApplication(app, applicationPayload({ name: 'Pending Labs', website: 'https://pendinglabs.example.com' }));

    const web = fakeWeb();
    const job = worker(web, { sitemapEveryMs: Number.MAX_SAFE_INTEGER });
    // No sitemaps on first read in this test.
    await IndexNowStateModel.create({ _id: 'sitemaps', checkedAt: new Date() });

    const first = await job.runOnce();
    expect(first).toEqual({ sent: 2 });
    expect(web.sent().sort()).toEqual([`${SITE}/blog/${live.slug}`, `${SITE}/profile/${acme.slug}`]);
    expect(web.sent().some((url) => url.includes(draft.slug) || url.includes('pending-labs'))).toBe(false);

    // Nothing changed: nothing is sent.
    expect(await job.runOnce()).toEqual({ sent: 0 });

    // The draft goes live and a new company is approved: only those two go out.
    await app.inject({ method: 'PATCH', url: `/v1/admin/blog/${draft.id}`, headers: admin, payload: { title: 'A draft nobody sees yet', kind: 'article', excerpt: 'Short.', body: 'Word '.repeat(300), status: 'published' } });
    const beta = await publishCompany('Beta Builders');
    web.pings.length = 0;
    expect(await job.runOnce()).toEqual({ sent: 2 });
    expect(web.sent().sort()).toEqual([`${SITE}/blog/${draft.slug}`, `${SITE}/profile/${beta.slug}`]);

    // A page edited again soon after is not sent twice within the resend window.
    await CompanyModel.updateOne({ _id: acme.id }, { $set: { tagline: 'Apps for growing shops' } });
    web.pings.length = 0;
    expect(await job.runOnce()).toEqual({ sent: 0 });

    // After the window it is sent again.
    await CompanyModel.updateOne({ _id: acme.id }, { $set: { tagline: 'Apps for growing stores' } });
    expect(await job.runOnce(new Date(Date.now() + 13 * 3_600_000))).toEqual({ sent: 1 });
    expect(web.sent()).toEqual([`${SITE}/profile/${acme.slug}`]);
  });

  it('keeps its place when IndexNow refuses, and sends the same URLs on the next run', async () => {
    // Start after everything saved so far, to look at the next company only.
    const start = new Date();
    await IndexNowStateModel.create([
      { _id: 'sitemaps', checkedAt: start },
      { _id: 'changes:blog', at: start, lastId: 'ffffffffffffffffffffffff' },
      { _id: 'changes:companies', at: start, lastId: 'ffffffffffffffffffffffff' },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const gamma = await publishCompany('Gamma Grid');
    const web = fakeWeb();
    const job = worker(web, { sitemapEveryMs: Number.MAX_SAFE_INTEGER });

    web.setStatus(503);
    await expect(job.runOnce()).rejects.toThrow(/HTTP 503/);
    expect(await IndexNowUrlModel.countDocuments()).toBe(0);

    web.setStatus(200);
    web.pings.length = 0;
    expect(await job.runOnce()).toEqual({ sent: 1 });
    expect(web.sent()).toEqual([`${SITE}/profile/${gamma.slug}`]);
  });

  it('sends sitemap pages (service, city and state pages) the first time they appear', async () => {
    await IndexNowStateModel.updateOne({ _id: 'changes:blog' }, { $set: { at: new Date(Date.now() + 3_600_000) } }, { upsert: true });
    await IndexNowStateModel.updateOne({ _id: 'changes:companies' }, { $set: { at: new Date(Date.now() + 3_600_000) } }, { upsert: true });
    const sitemaps = {
      '/sitemap.xml': [SITE, `${SITE}/services`, `${SITE}/blog`, 'https://elsewhere.example.com/page'],
      '/agencies/sitemap.xml': [`${SITE}/agencies/web-development`, `${SITE}/agencies/web-development/india/pune`],
    };
    const web = fakeWeb(sitemaps);
    const job = worker(web, { sitemapEveryMs: 30 * 60_000 });

    expect(await job.runOnce()).toEqual({ sent: 5 });
    expect(web.sent()).not.toContain('https://elsewhere.example.com/page');

    // Read again only after 30 minutes; then only the new city page goes out.
    sitemaps['/agencies/sitemap.xml'].push(`${SITE}/agencies/web-development/india/rajasthan`);
    web.pings.length = 0;
    expect(await job.runOnce(new Date(Date.now() + 60_000))).toEqual({ sent: 0 });
    expect(await job.runOnce(new Date(Date.now() + 31 * 60_000))).toEqual({ sent: 1 });
    expect(web.sent()).toEqual([`${SITE}/agencies/web-development/india/rajasthan`]);
  });

  it('runs in one process at a time', async () => {
    await IndexNowStateModel.create({ _id: 'sitemaps', checkedAt: new Date() });
    const web = fakeWeb();
    const first = worker(web, { sitemapEveryMs: Number.MAX_SAFE_INTEGER });
    const second = worker(web, { sitemapEveryMs: Number.MAX_SAFE_INTEGER });
    expect(await first.runOnce()).not.toBeNull();
    expect(await second.runOnce()).toBeNull();
    // A lease left by a stopped process runs out and the other takes over.
    await first.stop();
    expect(await second.runOnce()).not.toBeNull();
    expect(await first.runOnce()).toBeNull();
    expect(await second.runOnce(new Date(Date.now() + 11 * 60_000))).not.toBeNull();
  });
});
