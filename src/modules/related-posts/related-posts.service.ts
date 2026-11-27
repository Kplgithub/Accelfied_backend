import type { Cache } from '../../lib/cache.js';
import { BlogPostModel, type BlogPost } from '../blog/blog.model.js';
import { escapeRegex } from '../blog/blog.service.js';

export const MAX_RELATED_TAGS = 5;
const TTL = 300;
/** How many recent matching posts are scored before the best few are picked. */
const POOL = 40;

export interface RelatedPostDto {
  slug: string;
  title: string;
  excerpt: string;
  coverUrl: string;
  tags: string[];
  publishedAt: string;
  readMinutes: number;
}

/**
 * Published articles that share a tag with a listing page ("Web development", "Pune"). A post that matches
 * more of the page's tags ranks higher, then the newest wins. Only real matches come back, never filler.
 */
export class RelatedPostsService {
  constructor(private readonly cache: Cache) {}

  async find(tags: string[], limit: number): Promise<RelatedPostDto[]> {
    const wanted = [...new Set(tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))].slice(0, MAX_RELATED_TAGS);
    if (!wanted.length) return [];
    const version = await this.cache.version('blog');
    const key = `blog:related:${version}:${wanted.join('|')}:${limit}`;
    return this.cache.wrap(key, TTL, async () => {
      const rows = await BlogPostModel.find(
        { status: 'published', kind: 'article', tags: { $in: wanted.map((tag) => new RegExp(`^${escapeRegex(tag)}$`, 'i')) } },
        { slug: 1, title: 1, excerpt: 1, coverUrl: 1, tags: 1, publishedAt: 1, createdAt: 1, readMinutes: 1 },
      )
        .sort({ publishedAt: -1, _id: -1 })
        .limit(POOL)
        .lean<BlogPost[]>();
      const score = (row: BlogPost) => row.tags.filter((tag) => wanted.includes(tag.toLowerCase())).length;
      return rows
        .map((row, index) => ({ row, index, score: score(row) }))
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .slice(0, limit)
        .map(({ row }) => ({
          slug: row.slug,
          title: row.title,
          excerpt: row.excerpt,
          coverUrl: row.coverUrl,
          tags: row.tags,
          publishedAt: (row.publishedAt ?? row.createdAt).toISOString(),
          readMinutes: row.readMinutes,
        }));
    });
  }
}
