import { Types } from 'mongoose';
import { notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import { BlogPostModel, type PostKind, type PostStatus } from '../blog/blog.model.js';
import {
  BlogReadDayModel,
  DEPTH_MARKS,
  DEVICES,
  SOURCES,
  TIME_MARKS,
  type DepthMark,
  type Device,
  type Source,
  type TimeMark,
} from './blog-stats.model.js';

/** One report from a reader's browser. Counts are what changed since its last report. */
export interface ReadEvent {
  slug: string;
  /** True on the first report of a page open: counts one view. */
  first: boolean;
  /** True when this browser had never opened the post before. Only read with `first`. */
  newReader: boolean;
  /** Active reading seconds since the last report. */
  seconds: number;
  /** Scroll milestones newly reached since the last report. */
  depth: DepthMark[];
  /** Time milestones newly reached since the last report. */
  time: TimeMark[];
  device?: Device;
  source?: Source;
}

export interface ReadTotals {
  views: number;
  readers: number;
  seconds: number;
  /** Average active reading time per view, in seconds. */
  avgSeconds: number;
  depth: Record<`p${DepthMark}`, number>;
  time: Record<`s${TimeMark}`, number>;
  devices: Record<Device, number>;
  sources: Record<Source, number>;
}

export interface PostRef {
  _id: string;
  title: string;
  slug: string;
  kind: PostKind;
  status: PostStatus;
  publishedAt: string | null;
}

export interface ReadsSummary {
  days: number;
  from: string;
  to: string;
  totals: ReadTotals;
  series: Array<{ bucket: string; views: number; readers: number; seconds: number }>;
  posts: Page<ReadTotals & { post: PostRef }>;
}

export interface PostReads {
  post: PostRef;
  days: number;
  from: string;
  to: string;
  totals: ReadTotals;
  allTime: Pick<ReadTotals, 'views' | 'readers' | 'seconds' | 'avgSeconds'>;
  series: Array<{ bucket: string; views: number; readers: number; seconds: number; avgSeconds: number }>;
}

export const SORTS = ['views', 'readers', 'seconds', 'avgSeconds', 'finished'] as const;
export type ReadsSort = (typeof SORTS)[number];

type Delta = Record<string, number>;

const IST_OFFSET = 5.5 * 3600_000;
const DAY = 86_400_000;
const FLUSH_MS = 5_000;
/** Above this many buffered post-days the buffer is written at once. */
const MAX_BUFFER = 5_000;
const SLUG_TTL = 10 * 60_000;
const MAX_SLUGS = 20_000;

/** The IST calendar day of a moment, "YYYY-MM-DD". */
export function istDay(at: Date | number = Date.now()): string {
  return new Date(+at + IST_OFFSET).toISOString().slice(0, 10);
}

/** The IST day `n` days before `day`. */
function minusDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10);
}

/** Every counter field of a day document, as dotted paths. */
const COUNTER_PATHS = [
  'views',
  'readers',
  'seconds',
  ...DEPTH_MARKS.map((mark) => `depth.p${mark}`),
  ...TIME_MARKS.map((mark) => `time.s${mark}`),
  ...DEVICES.map((device) => `devices.${device}`),
  ...SOURCES.map((source) => `sources.${source}`),
];
const flat = (path: string) => path.replace('.', '_');

/** `$group` sums for every counter, named with underscores. */
const SUMS = Object.fromEntries(COUNTER_PATHS.map((path) => [flat(path), { $sum: `$${path}` }]));

function toTotals(row: Record<string, number> | undefined): ReadTotals {
  const get = (path: string) => row?.[flat(path)] ?? 0;
  const views = get('views');
  const seconds = get('seconds');
  return {
    views,
    readers: get('readers'),
    seconds,
    avgSeconds: views ? Math.round(seconds / views) : 0,
    depth: Object.fromEntries(DEPTH_MARKS.map((mark) => [`p${mark}`, get(`depth.p${mark}`)])) as ReadTotals['depth'],
    time: Object.fromEntries(TIME_MARKS.map((mark) => [`s${mark}`, get(`time.s${mark}`)])) as ReadTotals['time'],
    devices: Object.fromEntries(DEVICES.map((device) => [device, get(`devices.${device}`)])) as ReadTotals['devices'],
    sources: Object.fromEntries(SOURCES.map((source) => [source, get(`sources.${source}`)])) as ReadTotals['sources'],
  };
}

const SORT_FIELD: Record<ReadsSort, string> = {
  views: 'views',
  readers: 'readers',
  seconds: 'seconds',
  avgSeconds: 'avgSeconds',
  finished: 'depth_p100',
};

/**
 * Blog read tracking. Browsers report reads; this adds them up in memory per
 * post and IST day and writes the sums every few seconds with one bulk write.
 * Several API processes each keep their own buffer, which is safe because every
 * write is an `$inc`.
 */
export class BlogStatsService {
  private buffer = new Map<string, Delta>();
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> = Promise.resolve();
  private slugs = new Map<string, { id: string | null; at: number }>();
  private indexes: Promise<unknown> | null = null;

  constructor(private readonly log: (message: string, error: unknown) => void = () => undefined) {}

  /** Adds one browser report to the buffer. Unknown or unpublished posts are ignored. */
  async record(event: ReadEvent, at = Date.now()): Promise<boolean> {
    this.ensureIndexes();
    const postId = await this.postIdFor(event.slug);
    if (!postId) return false;
    const key = `${postId}|${istDay(at)}`;
    const delta = this.buffer.get(key) ?? {};
    const add = (path: string, by = 1) => {
      if (by > 0) delta[path] = (delta[path] ?? 0) + by;
    };
    if (event.first) {
      add('views');
      if (event.newReader) add('readers');
      if (event.device) add(`devices.${event.device}`);
      if (event.source) add(`sources.${event.source}`);
    }
    add('seconds', event.seconds);
    for (const mark of new Set(event.depth)) add(`depth.p${mark}`);
    for (const mark of new Set(event.time)) add(`time.s${mark}`);
    if (!Object.keys(delta).length) return true;
    this.buffer.set(key, delta);
    if (this.buffer.size >= MAX_BUFFER) void this.flush();
    else this.schedule();
    return true;
  }

  /** Writes everything buffered so far. Safe to call at any time; calls run one after another. */
  flush(): Promise<void> {
    this.flushing = this.flushing.then(() => this.writeBuffer());
    return this.flushing;
  }

  /** Stops the timer and writes what is left. Call on shutdown. */
  async close(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.flush();
  }

  /** Totals, a daily trend and a ranked list of posts for the last `days` IST days. */
  async summary(days: number, page: number, limit: number, sort: ReadsSort = 'views'): Promise<ReadsSummary> {
    this.ensureIndexes();
    const to = istDay();
    const from = minusDays(to, days - 1);
    const match = { day: { $gte: from, $lte: to } };
    const [all, byDay, ranked] = await Promise.all([
      BlogReadDayModel.aggregate<Record<string, number>>([{ $match: match }, { $group: { _id: null, ...SUMS } }]),
      BlogReadDayModel.aggregate<{ _id: string; views: number; readers: number; seconds: number }>([
        { $match: match },
        { $group: { _id: '$day', views: { $sum: '$views' }, readers: { $sum: '$readers' }, seconds: { $sum: '$seconds' } } },
      ]),
      BlogReadDayModel.aggregate<{ rows: Array<Record<string, number> & { _id: Types.ObjectId }>; count: Array<{ n: number }> }>([
        { $match: match },
        { $group: { _id: '$postId', ...SUMS } },
        { $addFields: { avgSeconds: { $cond: [{ $gt: ['$views', 0] }, { $divide: ['$seconds', '$views'] }, 0] } } },
        {
          $facet: {
            rows: [{ $sort: { [SORT_FIELD[sort]]: -1, _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit }],
            count: [{ $count: 'n' }],
          },
        },
      ]),
    ]);
    const rows = ranked[0]?.rows ?? [];
    const posts = await this.postRefs(rows.map((row) => row._id));
    const perDay = new Map(byDay.map((row) => [row._id, row]));
    return {
      days,
      from,
      to,
      totals: toTotals(all[0]),
      series: this.dayRange(from, days).map((bucket) => {
        const row = perDay.get(bucket);
        return { bucket, views: row?.views ?? 0, readers: row?.readers ?? 0, seconds: row?.seconds ?? 0 };
      }),
      posts: toPage(
        rows.flatMap((row) => {
          const post = posts.get(row._id.toString());
          return post ? [{ ...toTotals(row), post }] : [];
        }),
        ranked[0]?.count[0]?.n ?? 0,
        page,
        limit,
      ),
    };
  }

  /** Full detail for one post over the last `days` IST days, plus its all-time numbers. */
  async post(id: string, days: number): Promise<PostReads> {
    const post = (await this.postRefs([new Types.ObjectId(id)])).get(id);
    if (!post) throw notFound('Post not found');
    const postId = new Types.ObjectId(id);
    const to = istDay();
    const from = minusDays(to, days - 1);
    const [range, allTime, byDay] = await Promise.all([
      BlogReadDayModel.aggregate<Record<string, number>>([
        { $match: { postId, day: { $gte: from, $lte: to } } },
        { $group: { _id: null, ...SUMS } },
      ]),
      BlogReadDayModel.aggregate<{ views: number; readers: number; seconds: number }>([
        { $match: { postId } },
        { $group: { _id: null, views: { $sum: '$views' }, readers: { $sum: '$readers' }, seconds: { $sum: '$seconds' } } },
      ]),
      BlogReadDayModel.find({ postId, day: { $gte: from, $lte: to } }, { day: 1, views: 1, readers: 1, seconds: 1 }).lean<
        Array<{ day: string; views: number; readers: number; seconds: number }>
      >(),
    ]);
    const perDay = new Map(byDay.map((row) => [row.day, row]));
    const life = allTime[0] ?? { views: 0, readers: 0, seconds: 0 };
    return {
      post,
      days,
      from,
      to,
      totals: toTotals(range[0]),
      allTime: { views: life.views, readers: life.readers, seconds: life.seconds, avgSeconds: life.views ? Math.round(life.seconds / life.views) : 0 },
      series: this.dayRange(from, days).map((bucket) => {
        const row = perDay.get(bucket);
        const views = row?.views ?? 0;
        const seconds = row?.seconds ?? 0;
        return { bucket, views, readers: row?.readers ?? 0, seconds, avgSeconds: views ? Math.round(seconds / views) : 0 };
      }),
    };
  }

  private dayRange(from: string, days: number): string[] {
    return Array.from({ length: days }, (_, index) => minusDays(from, -index));
  }

  private async postRefs(ids: Types.ObjectId[]): Promise<Map<string, PostRef>> {
    if (!ids.length) return new Map();
    const rows = await BlogPostModel.find({ _id: { $in: ids } }, { title: 1, slug: 1, kind: 1, status: 1, publishedAt: 1 }).lean<
      Array<{ _id: Types.ObjectId; title: string; slug: string; kind: PostKind; status: PostStatus; publishedAt?: Date | null }>
    >();
    return new Map(
      rows.map((row) => [
        row._id.toString(),
        { _id: row._id.toString(), title: row.title, slug: row.slug, kind: row.kind, status: row.status, publishedAt: row.publishedAt?.toISOString() ?? null },
      ]),
    );
  }

  /** Published post id for a slug, remembered for a few minutes (misses too, so junk slugs cost one lookup). */
  private async postIdFor(slug: string): Promise<string | null> {
    const now = Date.now();
    const hit = this.slugs.get(slug);
    if (hit && now - hit.at < SLUG_TTL) return hit.id;
    const row = await BlogPostModel.findOne({ slug, status: 'published' }, { _id: 1 }).lean<{ _id: Types.ObjectId }>();
    if (this.slugs.size >= MAX_SLUGS) this.slugs.clear();
    const id = row?._id.toString() ?? null;
    this.slugs.set(slug, { id, at: now });
    return id;
  }

  /**
   * Production boots with autoIndex off, so this collection builds its own two
   * indexes once per process. createIndexes is a no-op when they already exist.
   */
  private ensureIndexes(): void {
    this.indexes ??= BlogReadDayModel.createIndexes().catch((error) => {
      this.indexes = null;
      this.log('Could not build blog read indexes', error);
    });
  }

  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, FLUSH_MS);
    this.timer.unref();
  }

  private async writeBuffer(): Promise<void> {
    if (!this.buffer.size) return;
    const batch = this.buffer;
    this.buffer = new Map();
    const ops = [...batch].map(([key, $inc]) => {
      const [postId, day] = key.split('|');
      return {
        updateOne: {
          filter: { postId: new Types.ObjectId(postId), day },
          update: { $inc: $inc },
          upsert: true,
        },
      };
    });
    try {
      await BlogReadDayModel.bulkWrite(ops, { ordered: false });
    } catch (error) {
      this.log('Could not save blog read counts; keeping them for the next try', error);
      // Put the counts back so the next flush retries them, unless the buffer is already full.
      for (const [key, delta] of batch) {
        if (this.buffer.size >= MAX_BUFFER) break;
        const current = this.buffer.get(key) ?? {};
        for (const [path, value] of Object.entries(delta)) current[path] = (current[path] ?? 0) + value;
        this.buffer.set(key, current);
      }
      this.schedule();
    }
  }
}
