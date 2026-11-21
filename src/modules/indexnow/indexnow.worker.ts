import { randomUUID } from 'node:crypto';
import { Types, type Model } from 'mongoose';
import { BlogPostModel } from '../blog/blog.model.js';
import { CompanyModel } from '../companies/company.model.js';
import type { IndexNowClient } from './indexnow.client.js';
import { IndexNowStateModel, IndexNowUrlModel, type IndexNowState } from './indexnow.model.js';

/**
 * Tells search engines about new and changed public pages through IndexNow, without
 * touching the code that publishes them.
 *
 * Two kinds of source:
 * - Changes: published blog posts and company profiles, read in (updatedAt, _id) order from a
 *   saved position, so every save is picked up once, also after a restart, and nothing slows
 *   down the request that made the change. A page already sent recently is not sent again.
 * - Sitemaps: the website's main and directory sitemaps (service, country, state and city
 *   pages, guides). Only addresses never sent before go out, so a new city page is announced
 *   the first time it appears.
 *
 * Only one API process runs the job at a time (a lease row in MongoDB), and each run sends
 * at most `maxPerRun` URLs per source, so a backlog of millions drains steadily.
 */
export interface IndexNowWorkerOptions {
  /** Time between runs. */
  intervalMs?: number;
  /** A changed page is sent again only when it was last sent longer ago than this. */
  resendAfterMs?: number;
  /** How often the sitemaps are read. */
  sitemapEveryMs?: number;
  /** URLs per source per run. */
  maxPerRun?: number;
  /** Reads the sitemaps. */
  fetchImpl?: typeof fetch;
  log?: (message: string, error?: unknown, details?: Record<string, unknown>) => void;
}

interface ChangeSource {
  name: string;
  model: Model<any>;
  path: (slug: string) => string;
}

const LEASE_ID = 'lease';
const LEASE_MS = 10 * 60_000;
const PAGE = 1_000;
const SITEMAPS = ['/sitemap.xml', '/agencies/sitemap.xml'];
const LOC = /<loc>\s*([^<\s]+)\s*<\/loc>/g;

const SOURCES: ChangeSource[] = [
  { name: 'blog', model: BlogPostModel, path: (slug) => `/blog/${slug}` },
  { name: 'companies', model: CompanyModel, path: (slug) => `/profile/${slug}` },
];

export class IndexNowWorker {
  private readonly owner = randomUUID();
  private readonly intervalMs: number;
  private readonly resendAfterMs: number;
  private readonly sitemapEveryMs: number;
  private readonly maxPerRun: number;
  private readonly fetchImpl: typeof fetch;
  private readonly log: NonNullable<IndexNowWorkerOptions['log']>;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;
  private stopped = false;
  private indexes: Promise<unknown> | null = null;

  constructor(
    private readonly client: IndexNowClient,
    options: IndexNowWorkerOptions = {},
  ) {
    this.intervalMs = options.intervalMs ?? 60_000;
    this.resendAfterMs = options.resendAfterMs ?? 12 * 3_600_000;
    this.sitemapEveryMs = options.sitemapEveryMs ?? 30 * 60_000;
    this.maxPerRun = options.maxPerRun ?? 10_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.log = options.log ?? (() => undefined);
  }

  /** Runs in the background until stop(). The first run waits one interval, so a deploy settles first. */
  start(): void {
    this.stopped = false;
    this.schedule();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.running?.catch(() => undefined);
    await IndexNowStateModel.updateOne({ _id: LEASE_ID, owner: this.owner }, { $set: { leaseUntil: new Date(0) } }).catch(() => undefined);
  }

  /** One pass over every source. Returns how many URLs were sent, or null when another process holds the job. */
  async runOnce(now = new Date()): Promise<{ sent: number } | null> {
    await this.ensureIndexes();
    if (!(await this.takeLease(now))) return null;
    let sent = 0;
    for (const source of SOURCES) sent += await this.runChanges(source, now);
    sent += await this.runSitemaps(now);
    return { sent };
  }

  private schedule(): void {
    if (this.stopped || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.running = this.runOnce()
        .then((result) => {
          if (result?.sent) this.log('IndexNow: sent URLs', undefined, { sent: result.sent });
        })
        .catch((error: unknown) => this.log('IndexNow run failed; will retry', error))
        .finally(() => {
          this.running = null;
          this.schedule();
        });
    }, this.intervalMs);
    this.timer.unref();
  }

  /**
   * Production starts with autoIndex off. The sent-URL list only uses its _id; the
   * company changes query needs (status, updatedAt, _id), built once in the background.
   */
  private ensureIndexes(): Promise<unknown> {
    this.indexes ??= CompanyModel.collection
      .createIndex({ status: 1, updatedAt: 1, _id: 1 }, { name: 'indexnow_changes', background: true })
      .catch((error: unknown) => {
        this.indexes = null;
        this.log('IndexNow: could not build the company changes index', error);
      });
    return this.indexes;
  }

  private async takeLease(now: Date): Promise<boolean> {
    const until = new Date(now.getTime() + LEASE_MS);
    try {
      const row = await IndexNowStateModel.findOneAndUpdate(
        { _id: LEASE_ID, $or: [{ owner: this.owner }, { leaseUntil: { $lte: now } }, { leaseUntil: { $exists: false } }] },
        { $set: { owner: this.owner, leaseUntil: until } },
        { upsert: true, returnDocument: 'after' },
      ).lean<IndexNowState>();
      return row?.owner === this.owner;
    } catch (error) {
      // Another process holds a live lease: the upsert tried to create a second lease row.
      if ((error as { code?: number }).code === 11000) return false;
      throw error;
    }
  }

  private async runChanges(source: ChangeSource, now: Date): Promise<number> {
    const state = await IndexNowStateModel.findById(`changes:${source.name}`).lean<IndexNowState>();
    let at = state?.at ?? new Date(0);
    let lastId = state?.lastId ? new Types.ObjectId(state.lastId) : new Types.ObjectId('000000000000000000000000');
    let sent = 0;
    let read = 0;
    while (read < this.maxPerRun) {
      const rows = await source.model
        .find(
          { status: 'published', $or: [{ updatedAt: { $gt: at } }, { updatedAt: at, _id: { $gt: lastId } }] },
          { slug: 1, updatedAt: 1 },
        )
        .sort({ updatedAt: 1, _id: 1 })
        .limit(PAGE)
        .lean<Array<{ _id: Types.ObjectId; slug: string; updatedAt: Date }>>();
      if (!rows.length) break;
      read += rows.length;
      const urls = rows.map((row) => `${this.client.siteUrl}${source.path(row.slug)}`);
      sent += await this.send(await this.notSentSince(urls, new Date(now.getTime() - this.resendAfterMs)), now);
      const last = rows[rows.length - 1]!;
      at = last.updatedAt;
      lastId = last._id;
      await IndexNowStateModel.updateOne({ _id: `changes:${source.name}` }, { $set: { at, lastId: lastId.toString() } }, { upsert: true });
      if (rows.length < PAGE) break;
    }
    return sent;
  }

  private async runSitemaps(now: Date): Promise<number> {
    const state = await IndexNowStateModel.findById('sitemaps').lean<IndexNowState>();
    if (state?.checkedAt && now.getTime() - state.checkedAt.getTime() < this.sitemapEveryMs) return 0;
    const found = new Set<string>();
    for (const path of SITEMAPS) {
      for (const url of await this.readSitemap(`${this.client.siteUrl}${path}`)) found.add(url);
    }
    let sent = 0;
    const all = [...found];
    for (let i = 0; i < all.length && sent < this.maxPerRun; i += PAGE) {
      sent += await this.send(await this.notSentSince(all.slice(i, i + PAGE), null), now);
    }
    // Leftovers past maxPerRun go out on the next reading.
    if (sent < this.maxPerRun) await IndexNowStateModel.updateOne({ _id: 'sitemaps' }, { $set: { checkedAt: now } }, { upsert: true });
    return sent;
  }

  private async readSitemap(url: string): Promise<string[]> {
    const res = await this.fetchImpl(url, { headers: { accept: 'application/xml' }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Could not read ${url} (HTTP ${res.status})`);
    }
    const xml = await res.text();
    const urls: string[] = [];
    for (const match of xml.matchAll(LOC)) {
      const loc = (match[1] ?? '').replace(/&amp;/g, '&');
      if (this.client.owns(loc)) urls.push(loc);
    }
    return urls;
  }

  /** The URLs never sent, or (with a date) not sent since then. */
  private async notSentSince(urls: string[], since: Date | null): Promise<string[]> {
    const unique = [...new Set(urls)];
    if (!unique.length) return [];
    const filter: Record<string, unknown> = { _id: { $in: unique } };
    if (since) filter.submittedAt = { $gt: since };
    const recent = await IndexNowUrlModel.find(filter, { _id: 1 }).lean<Array<{ _id: string }>>();
    const skip = new Set(recent.map((row) => row._id));
    return unique.filter((url) => !skip.has(url));
  }

  private async send(urls: string[], now: Date): Promise<number> {
    if (!urls.length) return 0;
    await this.client.submit(urls);
    await IndexNowUrlModel.bulkWrite(
      urls.map((url) => ({ updateOne: { filter: { _id: url }, update: { $set: { submittedAt: now } }, upsert: true } })),
      { ordered: false },
    );
    return urls.length;
  }
}
