import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BlogPostModel } from '../src/modules/blog/blog.model.js';
import { setupApp, teardown } from './helpers.js';

let app: FastifyInstance;

beforeAll(async () => {
  ({ app } = await setupApp());
  const day = (n: number) => new Date(Date.UTC(2026, 10, n));
  await BlogPostModel.create([
    { slug: 'web-cost', title: 'Website cost', kind: 'article', status: 'published', tags: ['Cost guide', 'Web development', 'India'], publishedAt: day(18) },
    { slug: 'web-pune', title: 'Top web companies in Pune', kind: 'article', status: 'published', tags: ['Top companies', 'Pune', 'Web development'], publishedAt: day(10) },
    { slug: 'web-draft', title: 'Draft', kind: 'article', status: 'draft', tags: ['Web development'], publishedAt: day(20) },
    { slug: 'web-feature', title: 'Company feature', kind: 'company-feature', status: 'published', tags: ['Web development'], publishedAt: day(21) },
    { slug: 'seo-cost', title: 'SEO cost', kind: 'article', status: 'published', tags: ['SEO'], publishedAt: day(22) },
  ]);
});
afterAll(() => teardown(app));

describe('GET /v1/blog-related', () => {
  it('returns only published articles that share a tag, best match first', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/blog-related?tags=web%20development,pune&limit=3' });
    expect(res.statusCode).toBe(200);
    const slugs = res.json<{ items: Array<{ slug: string }> }>().items.map((post) => post.slug);
    expect(slugs).toEqual(['web-pune', 'web-cost']);
  });

  it('returns nothing when no post matches, and rejects bad input', async () => {
    const none = await app.inject({ method: 'GET', url: '/v1/blog-related?tags=Blockchain' });
    expect(none.json<{ items: unknown[] }>().items).toEqual([]);
    expect((await app.inject({ method: 'GET', url: '/v1/blog-related' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/v1/blog-related?tags=a,b,c,d,e,f' })).statusCode).toBe(400);
  });
});
