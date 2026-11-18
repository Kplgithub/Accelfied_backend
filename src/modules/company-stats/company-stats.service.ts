import { Types } from 'mongoose';
import { CompanyModel } from '../companies/company.model.js';
import { istDay } from '../blog-stats/blog-stats.service.js';
import { LeadModel } from '../leads/lead.model.js';
import { ShortlistModel } from '../shortlist/shortlist.model.js';
import { CompanyPageDayModel, CompanyStatDayModel } from './company-stats.model.js';

export type TrackEvent =
  | { type: 'impressions'; page: string; items: Array<{ slug: string; position: number }> }
  | { type: 'view'; slug: string; from?: string }
  | { type: 'website'; slug: string };

export interface CompanyAnalytics {
  days: number;
  from: string;
  to: string;
  totals: { impressions: number; views: number; websiteClicks: number; leads: number; shortlists: number };
  series: Array<{ day: string; impressions: number; views: number; websiteClicks: number; leads: number }>;
  pages: Array<{ page: string; impressions: number; avgPosition: number; views: number }>;
}

type Delta = Record<string, number>;

const DAY = 86_400_000;
const FLUSH_MS = 5_000;
const MAX_BUFFER = 10_000;
const SLUG_TTL = 10 * 60_000;
const MAX_SLUGS = 50_000;
const MAX_PAGES = 50;

function minusDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - n * DAY).toISOString().slice(0, 10);
}

/** Start of an IST day as a real moment. */
function istStart(day: string): Date {
  return new Date(`${day}T00:00:00+05:30`);
}

/** Keeps the path only, drops queries and trailing slashes, so one page is one row. */
export function normalisePage(input: string): string {
  const path = input.split(/[?#]/)[0] ?? '';
  const clean = `/${path.replace(/^\/+/, '').replace(/\/+$/, '')}`.toLowerCase();
  return /^\/[a-z0-9/_-]{0,200}$/.test(clean) ? clean : '';
}

/**
 * How companies are seen on Accelfied: list appearances (with position),
 * profile opens and website clicks, per IST day. Browsers report events; they
 * are added up in memory and written every few seconds with one bulk `$inc`,
 * so several API processes can run side by side.
 */
export class CompanyStatsService {
  private days = new Map<string, Delta>();
  private pages = new Map<string, Delta>();
  private timer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> = Promise.resolve();
  private slugs = new Map<string, { id: string | null; at: number }>();

  constructor(private readonly log: (message: string, error: unknown) => void = () => undefined) {}

  async record(event: TrackEvent, at = Date.now()): Promise<void> {
    const day = istDay(at);
    if (event.type === 'impressions') {
      const page = normalisePage(event.page);
      const ids = await this.idsFor(event.items.map((item) => item.slug));
      for (const item of event.items) {
        const id = ids.get(item.slug);
        if (!id) continue;
        this.add(this.days, `${id}|${day}`, 'impressions');
        if (page) {
          this.add(this.pages, `${id}|${day}|${page}`, 'impressions');
          this.add(this.pages, `${id}|${day}|${page}`, 'positionSum', item.position);
        }
      }
    } else {
      const id = (await this.idsFor([event.slug])).get(event.slug);
      if (!id) return;
      if (event.type === 'view') {
        this.add(this.days, `${id}|${day}`, 'views');
        const from = event.from ? normalisePage(event.from) : '';
        if (from) this.add(this.pages, `${id}|${day}|${from}`, 'views');
      } else {
        this.add(this.days, `${id}|${day}`, 'websiteClicks');
      }
    }
    if (this.days.size + this.pages.size >= MAX_BUFFER) void this.flush();
    else this.schedule();
  }

  flush(): Promise<void> {
    this.flushing = this.flushing.then(() => this.write());
    return this.flushing;
  }

  async close(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.flush();
  }

  /** The owner's view of their company over the last `days` IST days. */
  async summary(companyId: Types.ObjectId, days: number): Promise<CompanyAnalytics> {
    const to = istDay();
    const from = minusDays(to, days - 1);
    const range = { $gte: istStart(from), $lt: new Date(istStart(to).getTime() + DAY) };
    const [dayRows, pageRows, leadRows, shortlists] = await Promise.all([
      CompanyStatDayModel.find({ companyId, day: { $gte: from, $lte: to } }, { _id: 0, day: 1, impressions: 1, views: 1, websiteClicks: 1 }).lean<
        Array<{ day: string; impressions: number; views: number; websiteClicks: number }>
      >(),
      CompanyPageDayModel.aggregate<{ _id: string; impressions: number; positionSum: number; views: number }>([
        { $match: { companyId, day: { $gte: from, $lte: to } } },
        { $group: { _id: '$page', impressions: { $sum: '$impressions' }, positionSum: { $sum: '$positionSum' }, views: { $sum: '$views' } } },
        { $sort: { impressions: -1, views: -1, _id: 1 } },
        { $limit: MAX_PAGES },
      ]),
      LeadModel.aggregate<{ _id: string; count: number }>([
        { $match: { companyId, createdAt: range } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: '+05:30' } }, count: { $sum: 1 } } },
      ]),
      ShortlistModel.countDocuments({ companyId, createdAt: range }),
    ]);
    const perDay = new Map(dayRows.map((row) => [row.day, row]));
    const leadsPerDay = new Map(leadRows.map((row) => [row._id, row.count]));
    const series = Array.from({ length: days }, (_, index) => {
      const day = minusDays(from, -index);
      const row = perDay.get(day);
      return {
        day,
        impressions: row?.impressions ?? 0,
        views: row?.views ?? 0,
        websiteClicks: row?.websiteClicks ?? 0,
        leads: leadsPerDay.get(day) ?? 0,
      };
    });
    const sum = (key: 'impressions' | 'views' | 'websiteClicks' | 'leads') => series.reduce((total, row) => total + row[key], 0);
    return {
      days,
      from,
      to,
      totals: { impressions: sum('impressions'), views: sum('views'), websiteClicks: sum('websiteClicks'), leads: sum('leads'), shortlists },
      series,
      pages: pageRows.map((row) => ({
        page: row._id,
        impressions: row.impressions,
        avgPosition: row.impressions ? Math.round((row.positionSum / row.impressions) * 10) / 10 : 0,
        views: row.views,
      })),
    };
  }

  private add(buffer: Map<string, Delta>, key: string, field: string, by = 1): void {
    const delta = buffer.get(key) ?? {};
    delta[field] = (delta[field] ?? 0) + by;
    buffer.set(key, delta);
  }

  /** Live company ids for slugs, remembered for a few minutes (misses too). */
  private async idsFor(slugs: string[]): Promise<Map<string, string>> {
    const now = Date.now();
    const result = new Map<string, string>();
    const missing: string[] = [];
    for (const slug of new Set(slugs)) {
      const hit = this.slugs.get(slug);
      if (hit && now - hit.at < SLUG_TTL) {
        if (hit.id) result.set(slug, hit.id);
      } else {
        missing.push(slug);
      }
    }
    if (missing.length) {
      const rows = await CompanyModel.find({ slug: { $in: missing }, status: 'published' }, { slug: 1 }).lean<Array<{ _id: Types.ObjectId; slug: string }>>();
      const found = new Map(rows.map((row) => [row.slug, row._id.toString()]));
      if (this.slugs.size + missing.length > MAX_SLUGS) this.slugs.clear();
      for (const slug of missing) {
        const id = found.get(slug) ?? null;
        this.slugs.set(slug, { id, at: now });
        if (id) result.set(slug, id);
      }
    }
    return result;
  }

  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, FLUSH_MS);
    this.timer.unref();
  }

  private async write(): Promise<void> {
    if (!this.days.size && !this.pages.size) return;
    const days = this.days;
    const pages = this.pages;
    this.days = new Map();
    this.pages = new Map();
    const dayOps = [...days].map(([key, $inc]) => {
      const [companyId, day] = key.split('|');
      return { updateOne: { filter: { companyId: new Types.ObjectId(companyId), day }, update: { $inc }, upsert: true } };
    });
    const pageOps = [...pages].map(([key, $inc]) => {
      const [companyId, day, page] = key.split('|');
      return { updateOne: { filter: { companyId: new Types.ObjectId(companyId), day, page }, update: { $inc }, upsert: true } };
    });
    const results = await Promise.allSettled([
      dayOps.length ? CompanyStatDayModel.bulkWrite(dayOps, { ordered: false }) : Promise.resolve(null),
      pageOps.length ? CompanyPageDayModel.bulkWrite(pageOps, { ordered: false }) : Promise.resolve(null),
    ]);
    const putBack = (failed: Map<string, Delta>, into: Map<string, Delta>) => {
      for (const [key, delta] of failed) {
        if (into.size >= MAX_BUFFER) break;
        const current = into.get(key) ?? {};
        for (const [field, value] of Object.entries(delta)) current[field] = (current[field] ?? 0) + value;
        into.set(key, current);
      }
    };
    if (results[0].status === 'rejected') {
      this.log('Could not save company stats; keeping them for the next try', results[0].reason);
      putBack(days, this.days);
    }
    if (results[1].status === 'rejected') {
      this.log('Could not save company page stats; keeping them for the next try', results[1].reason);
      putBack(pages, this.pages);
    }
    if (this.days.size || this.pages.size) this.schedule();
  }
}
