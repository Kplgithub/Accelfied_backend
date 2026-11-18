import { Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { conflict, HttpError, isDuplicateKey, notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import type { WebsiteNotifier } from '../../lib/website.js';
import { CompanyModel } from '../companies/company.model.js';
import { BlogPostModel, type BlogPost, type PostKind, type PostStatus } from './blog.model.js';
import type { PostBody } from './blog.schemas.js';

type CompanyCard = { slug: string; name: string; logoUrl: string; verified: boolean };

export interface PostCardDto {
  slug: string;
  title: string;
  excerpt: string;
  coverUrl: string;
  kind: PostKind;
  company: CompanyCard | null;
  interviewee: { name: string; role: string };
  tags: string[];
  authorName: string;
  publishedAt: string;
  readMinutes: number;
}

export interface PostDto extends PostCardDto {
  body: string;
  seoTitle: string;
  seoDescription: string;
  updatedAt: string;
}

const CARD_FIELDS = { body: 0, seoTitle: 0, seoDescription: 0, updatedBy: 0 } as const;
const TTL = 300;

/** Blog posts: our articles, posts naming a company, and personal interviews. */
export class BlogService {
  constructor(
    private readonly cache: Cache,
    private readonly website: WebsiteNotifier,
  ) {}

  async list(filter: { kind?: PostKind; company?: string }, page: number, limit: number): Promise<Page<PostCardDto>> {
    const version = await this.cache.version('blog');
    const key = `blog:list:${version}:${filter.kind ?? ''}:${filter.company ?? ''}:${page}:${limit}`;
    return this.cache.wrap(key, TTL, async () => {
      const query: Record<string, unknown> = { status: 'published' };
      if (filter.kind) query.kind = filter.kind;
      if (filter.company) {
        const company = await CompanyModel.findOne({ slug: filter.company, status: 'published' }, { _id: 1 }).lean<{ _id: Types.ObjectId }>();
        if (!company) return toPage([], 0, page, limit);
        query.companyId = company._id;
      }
      const [rows, total] = await Promise.all([
        BlogPostModel.find(query, CARD_FIELDS).sort({ publishedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean<BlogPost[]>(),
        BlogPostModel.countDocuments(query),
      ]);
      const companies = await this.companyCards(rows);
      return toPage(rows.map((row) => toCard(row, companies)), total, page, limit);
    });
  }

  async get(slug: string): Promise<PostDto> {
    const version = await this.cache.version('blog');
    const post = await this.cache.wrap(`blog:post:${version}:${slug}`, TTL, async () => {
      const row = await BlogPostModel.findOne({ slug, status: 'published' }).lean<BlogPost>();
      if (!row) return null;
      const companies = await this.companyCards([row]);
      return {
        ...toCard(row, companies),
        body: row.body,
        seoTitle: row.seoTitle,
        seoDescription: row.seoDescription,
        updatedAt: row.updatedAt.toISOString(),
      } satisfies PostDto;
    });
    if (!post) throw notFound('Post not found');
    return post;
  }

  sitemap(): Promise<Array<{ slug: string; updatedAt: string }>> {
    return this.cache.wrap('blog:sitemap', TTL, async () => {
      const rows = await BlogPostModel.find({ status: 'published' }, { slug: 1, updatedAt: 1 }).sort({ publishedAt: -1 }).limit(50_000).lean<BlogPost[]>();
      return rows.map((row) => ({ slug: row.slug, updatedAt: row.updatedAt.toISOString() }));
    });
  }

  // ---- Admin ----

  async adminList(filter: { status?: PostStatus; kind?: PostKind; q?: string }, page: number, limit: number) {
    const query: Record<string, unknown> = {};
    if (filter.status) query.status = filter.status;
    if (filter.kind) query.kind = filter.kind;
    if (filter.q) query.title = { $regex: escapeRegex(filter.q), $options: 'i' };
    const [rows, total] = await Promise.all([
      BlogPostModel.find(query, { body: 0 }).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean<BlogPost[]>(),
      BlogPostModel.countDocuments(query),
    ]);
    const companies = await this.companyCards(rows);
    return toPage(
      rows.map((row) => ({ ...row, company: row.companyId ? (companies.get(row.companyId.toString()) ?? null) : null })),
      total,
      page,
      limit,
    );
  }

  async adminGet(id: string) {
    if (!Types.ObjectId.isValid(id)) throw notFound('Post not found');
    const row = await BlogPostModel.findById(id).lean<BlogPost>();
    if (!row) throw notFound('Post not found');
    const companies = await this.companyCards([row]);
    return { ...row, company: row.companyId ? (companies.get(row.companyId.toString()) ?? null) : null };
  }

  async create(body: PostBody, actor: string): Promise<{ id: string; slug: string }> {
    const { companySlug, ...fields } = await this.fields(body);
    const slug = await this.uniqueSlug(body.slug || body.title);
    try {
      const post = await BlogPostModel.create({
        ...fields,
        slug,
        publishedAt: body.status === 'published' ? new Date() : undefined,
        updatedBy: actor,
      });
      await this.changed([slug], companySlug);
      return { id: post._id.toString(), slug };
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict('Another post already uses this address.');
      throw error;
    }
  }

  async update(id: string, body: PostBody, actor: string): Promise<{ id: string; slug: string }> {
    if (!Types.ObjectId.isValid(id)) throw notFound('Post not found');
    const current = await BlogPostModel.findById(id, { slug: 1, publishedAt: 1, companyId: 1 }).lean<BlogPost>();
    if (!current) throw notFound('Post not found');
    const { companySlug, ...fields } = await this.fields(body);
    const slug = body.slug && body.slug !== current.slug ? await this.uniqueSlug(body.slug, id) : current.slug;
    const { companyId, ...rest } = fields;
    // A post with no company clears the field; MongoDB rejects $set and $unset on the same path.
    const set: Record<string, unknown> = { ...rest, ...(companyId ? { companyId } : {}), slug, updatedBy: actor };
    // The first publish date stays, so links and sort order do not jump.
    if (body.status === 'published' && !current.publishedAt) set.publishedAt = new Date();
    const unset = companyId ? {} : { companyId: 1 };
    try {
      await BlogPostModel.updateOne({ _id: id }, { $set: set, $unset: unset });
    } catch (error) {
      if (isDuplicateKey(error)) throw conflict('Another post already uses this address.');
      throw error;
    }
    const oldCompany = current.companyId ? await this.companySlug(current.companyId) : '';
    await this.changed([current.slug, slug], companySlug, oldCompany);
    return { id, slug };
  }

  async remove(id: string): Promise<void> {
    if (!Types.ObjectId.isValid(id)) throw notFound('Post not found');
    const post = await BlogPostModel.findByIdAndDelete(id, { projection: { slug: 1, companyId: 1 } }).lean<BlogPost>();
    if (!post) throw notFound('Post not found');
    await this.changed([post.slug], post.companyId ? await this.companySlug(post.companyId) : '');
  }

  private async fields(body: PostBody) {
    let companyId: Types.ObjectId | null = null;
    let companySlug = '';
    if (body.kind !== 'article') {
      if (!body.companySlug) throw new HttpError(400, 'VALIDATION_ERROR', 'Choose the company this post is about');
      const company = await CompanyModel.findOne({ slug: body.companySlug }, { _id: 1, slug: 1 }).lean<{ _id: Types.ObjectId; slug: string }>();
      if (!company) throw new HttpError(400, 'VALIDATION_ERROR', 'No company with this profile address');
      companyId = company._id;
      companySlug = company.slug;
    }
    if (body.kind === 'interview' && !body.interviewee.name) throw new HttpError(400, 'VALIDATION_ERROR', 'Add the name of the person interviewed');
    const words = body.body.trim().split(/\s+/).filter(Boolean).length;
    return {
      title: body.title,
      excerpt: body.excerpt,
      body: body.body,
      coverUrl: body.coverUrl,
      kind: body.kind,
      companyId,
      companySlug,
      interviewee: body.interviewee,
      tags: [...new Set(body.tags.map((tag) => tag.toLowerCase()))],
      authorName: body.authorName,
      seoTitle: body.seoTitle,
      seoDescription: body.seoDescription,
      status: body.status,
      readMinutes: Math.max(1, Math.round(words / 200)),
    };
  }

  private async changed(slugs: string[], ...companySlugs: string[]) {
    const tags = ['blog', ...new Set(slugs.map((slug) => `blog:${slug}`))];
    for (const slug of new Set(companySlugs.filter(Boolean))) tags.push(`company:${slug}`);
    this.website.revalidate(tags);
    await Promise.all([this.cache.bump('blog'), this.cache.del('blog:sitemap')]);
  }

  private async companySlug(id: Types.ObjectId): Promise<string> {
    return (await CompanyModel.findById(id, { slug: 1 }).lean<{ slug: string }>())?.slug ?? '';
  }

  private async companyCards(rows: Array<{ companyId?: Types.ObjectId | null }>): Promise<Map<string, CompanyCard>> {
    const ids = [...new Set(rows.flatMap((row) => (row.companyId ? [row.companyId.toString()] : [])))];
    if (!ids.length) return new Map();
    const companies = await CompanyModel.find({ _id: { $in: ids } }, { slug: 1, name: 1, logoUrl: 1, verified: 1 }).lean<
      Array<CompanyCard & { _id: Types.ObjectId }>
    >();
    return new Map(companies.map((c) => [c._id.toString(), { slug: c.slug, name: c.name, logoUrl: c.logoUrl, verified: c.verified }]));
  }

  private async uniqueSlug(source: string, exceptId?: string): Promise<string> {
    const base =
      source
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 90) || 'post';
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const slug = attempt === 0 ? base : `${base}-${attempt + 1}`;
      const clash = await BlogPostModel.exists(exceptId ? { slug, _id: { $ne: exceptId } } : { slug });
      if (!clash) return slug;
    }
    return `${base}-${Date.now().toString(36)}`;
  }
}

function toCard(row: BlogPost, companies: Map<string, CompanyCard>): PostCardDto {
  return {
    slug: row.slug,
    title: row.title,
    excerpt: row.excerpt,
    coverUrl: row.coverUrl,
    kind: row.kind,
    company: row.companyId ? (companies.get(row.companyId.toString()) ?? null) : null,
    interviewee: row.interviewee ?? { name: '', role: '' },
    tags: row.tags,
    authorName: row.authorName,
    publishedAt: (row.publishedAt ?? row.createdAt).toISOString(),
    readMinutes: row.readMinutes,
  };
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 100);
}
