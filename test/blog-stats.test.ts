import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { BlogReadDayModel } from '../src/modules/blog-stats/blog-stats.model.js';
import { istDay } from '../src/modules/blog-stats/blog-stats.service.js';
import { ADMIN_KEY, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
let services: Services;
const admin = { 'x-admin-key': ADMIN_KEY };

beforeAll(async () => {
  ({ app, services } = await setupApp({ rateLimit: false }));
});

afterAll(async () => {
  await teardown(app, services);
});

async function createPost(title: string, status: 'published' | 'draft' = 'published') {
  const res = await app.inject({ method: 'POST', url: '/v1/admin/blog', headers: admin, payload: { title, kind: 'article', body: 'Hello', status } });
  expect(res.statusCode).toBe(201);
  return res.json<{ id: string; slug: string }>();
}

const read = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/v1/blog/reads', payload });

describe('blog read tracking', () => {
  it('istDay uses Indian time', () => {
    // 20:00 UTC on 1 Nov is 01:30 on 2 Nov in IST.
    expect(istDay(Date.UTC(2026, 10, 1, 20, 0))).toBe('2026-11-02');
    expect(istDay(Date.UTC(2026, 10, 1, 18, 0))).toBe('2026-11-01');
  });

  it('adds up reads in batches and reports them per post in the admin', async () => {
    const guide = await createPost('Hiring a mobile app agency in Jaipur');
    const other = await createPost('What a fair web design quote looks like');
    const draft = await createPost('An unfinished draft post', 'draft');

    // Reader one: new to the post, from Google on a phone, reads 70s and finishes.
    expect((await read({ slug: guide.slug, first: true, newReader: true, seconds: 12, depth: [25], time: [10], device: 'mobile', source: 'search' })).statusCode).toBe(204);
    await read({ slug: guide.slug, seconds: 58, depth: [50, 75, 100], time: [30, 60] });
    // Reader two: has read it before, on desktop, leaves after 8s.
    await read({ slug: guide.slug, first: true, newReader: false, seconds: 8, depth: [25], time: [], device: 'desktop', source: 'direct' });
    // One read of the other post.
    await read({ slug: other.slug, first: true, newReader: true, seconds: 40, depth: [25, 50], time: [10, 30], device: 'tablet', source: 'social' });
    // Drafts and unknown posts are ignored, bad input is refused.
    expect((await read({ slug: draft.slug, first: true, seconds: 5 })).statusCode).toBe(204);
    expect((await read({ slug: 'no-such-post', first: true, seconds: 5 })).statusCode).toBe(204);
    expect((await read({ slug: guide.slug, seconds: 5000 })).statusCode).toBe(400);
    expect((await read({ slug: guide.slug, depth: [33] })).statusCode).toBe(400);

    // Nothing is written until the buffer is flushed: one document per post per day.
    expect(await BlogReadDayModel.countDocuments()).toBe(0);
    await services.blogStats.flush();
    expect(await BlogReadDayModel.countDocuments()).toBe(2);

    expect((await app.inject({ url: '/v1/admin/blog-stats' })).statusCode).toBe(401);
    const summary = (await app.inject({ url: '/v1/admin/blog-stats?days=7', headers: admin })).json();
    expect(summary.totals).toMatchObject({ views: 3, readers: 2, seconds: 118, avgSeconds: 39 });
    expect(summary.totals.depth).toEqual({ p25: 3, p50: 2, p75: 1, p100: 1 });
    expect(summary.totals.time).toMatchObject({ s10: 2, s30: 2, s60: 1, s180: 0 });
    expect(summary.totals.devices).toEqual({ mobile: 1, tablet: 1, desktop: 1 });
    expect(summary.totals.sources).toMatchObject({ search: 1, direct: 1, social: 1 });
    expect(summary.series).toHaveLength(7);
    expect(summary.series.at(-1)).toEqual({ bucket: istDay(), views: 3, readers: 2, seconds: 118 });
    expect(summary.posts.total).toBe(2);
    expect(summary.posts.items[0].post.slug).toBe(guide.slug);
    expect(summary.posts.items[0]).toMatchObject({ views: 2, readers: 1, seconds: 78, avgSeconds: 39 });

    const byTime = (await app.inject({ url: '/v1/admin/blog-stats?days=30&sort=avgSeconds', headers: admin })).json();
    expect(byTime.posts.items[0].post.slug).toBe(other.slug);
    expect((await app.inject({ url: '/v1/admin/blog-stats?days=5', headers: admin })).statusCode).toBe(400);

    const detail = (await app.inject({ url: `/v1/admin/blog-stats/${guide.id}?days=30`, headers: admin })).json();
    expect(detail.post.title).toBe('Hiring a mobile app agency in Jaipur');
    expect(detail.totals).toMatchObject({ views: 2, readers: 1, seconds: 78 });
    expect(detail.allTime).toEqual({ views: 2, readers: 1, seconds: 78, avgSeconds: 39 });
    expect(detail.series).toHaveLength(30);
    expect(detail.series.at(-1)).toMatchObject({ views: 2, avgSeconds: 39 });
    expect((await app.inject({ url: `/v1/admin/blog-stats/${draft.id}?days=7`, headers: admin })).json().totals.views).toBe(0);
    expect((await app.inject({ url: '/v1/admin/blog-stats/0123456789abcdef01234567', headers: admin })).statusCode).toBe(404);
  });

  it('keeps adding to the same day document across flushes', async () => {
    const post = await createPost('A post read across two batches');
    await read({ slug: post.slug, first: true, newReader: true, seconds: 20, time: [10] });
    await services.blogStats.flush();
    await read({ slug: post.slug, first: true, newReader: true, seconds: 30, time: [10, 30] });
    await services.blogStats.flush();
    const docs = await BlogReadDayModel.find({ day: istDay() }).lean();
    const row = docs.find((doc) => doc.views === 2 && doc.seconds === 50);
    expect(row?.time).toMatchObject({ s10: 2, s30: 1 });
  });

  it('writes what is still buffered when the app closes', async () => {
    const post = await createPost('A post read just before shutdown');
    await read({ slug: post.slug, first: true, seconds: 9 });
    await services.blogStats.close();
    const docs = await BlogReadDayModel.find({ seconds: 9 }).lean();
    expect(docs).toHaveLength(1);
  });
});
