import type { Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { slugify, type Page } from '../../lib/request.js';
import type { WebsiteNotifier } from '../../lib/website.js';
import type { CategoryService } from '../categories/category.service.js';
import { buildSearchKeys, CompanyModel } from '../companies/company.model.js';
import { CompanyImportModel, type CompanyImport, type ImportResult } from './company-import.model.js';
import { importRow, type ImportRow } from './company-import.schemas.js';

export interface ImportLine {
  line: number;
  name: string;
  website: string;
  result: ImportResult | 'ready';
  message: string;
  slug: string;
  estimated: string[];
}

export interface ImportSummary {
  id?: string;
  total: number;
  created: number;
  skipped: number;
  lines: ImportLine[];
}

export interface ImportRunDto {
  id: string;
  actor: string;
  publish: boolean;
  total: number;
  created: number;
  skipped: number;
  createdAt: string;
}

interface CheckedLine {
  line: ImportLine;
  row?: ImportRow;
  website?: string;
  companyId?: Types.ObjectId;
}

/**
 * Adds many companies at once from a researched list. Every listing starts
 * unclaimed (no owner) so the real owner can claim it with their work email,
 * and starts with no rating: ratings only ever come from published reviews.
 */
export class CompanyImportService {
  constructor(
    private readonly cache: Cache,
    private readonly categories: CategoryService,
    private readonly website: WebsiteNotifier,
  ) {}

  /** Checks a file without saving anything: which lines would be added, and why the others would not. */
  async preview(rows: unknown[]): Promise<ImportSummary> {
    const checked = await this.check(rows);
    const lines = checked.map((item) => item.line);
    const ready = lines.filter((line) => line.result === 'ready').length;
    return { total: lines.length, created: ready, skipped: lines.length - ready, lines };
  }

  async run(rows: unknown[], options: { publish: boolean; actor: string }): Promise<ImportSummary> {
    const checked = await this.check(rows);
    const serviceNames = await this.serviceNames();
    const now = new Date();

    for (const item of checked) {
      if (!item.row || !item.website) continue;
      const row = item.row;
      const services = row.services
        .map((service) => ({ slug: service.slug, name: serviceNames.get(service.slug) ?? service.slug, percent: service.percent }))
        .sort((a, b) => b.percent - a.percent);
      const locations = [row.headquarters, ...row.otherLocations];
      try {
        const company = await CompanyModel.create({
          slug: await this.uniqueSlug(row.name),
          name: row.name,
          tagline: row.tagline,
          description: row.description,
          website: item.website,
          logoUrl: row.logoUrl,
          foundedYear: row.foundedYear,
          teamSize: row.teamSize,
          hourlyRate: row.hourlyRate,
          minProjectSize: row.minProjectSize,
          headquarters: row.headquarters,
          locations,
          searchKeys: buildSearchKeys(services, locations),
          services,
          industries: row.industries,
          socials: row.socials,
          contact: { email: row.contactEmail, phone: row.contactPhone },
          applicant: { name: 'Accelfied team', email: options.actor || 'admin@accelfied.com', jobTitle: 'Added by bulk import' },
          status: options.publish ? 'published' : 'pending',
          publishedAt: options.publish ? now : undefined,
        });
        item.line.result = 'created';
        item.line.slug = company.slug;
        item.companyId = company._id;
      } catch (error) {
        item.line.result = 'invalid';
        item.line.message = error instanceof Error ? error.message.slice(0, 300) : 'Could not save this company';
      }
    }

    const lines = checked.map((item) => item.line);
    const created = lines.filter((line) => line.result === 'created').length;
    const record = await CompanyImportModel.create({
      actor: options.actor,
      publish: options.publish,
      total: lines.length,
      created,
      skipped: lines.length - created,
      lines: checked.map((item) => ({ ...item.line, companyId: item.companyId, sources: item.row?.sources ?? [] })),
    });

    if (created > 0) {
      // New listings change directory pages, counts, place pages and sitemaps.
      await Promise.all([this.cache.bump('companies'), this.cache.del('companies:stats')]);
      this.website.revalidate(['companies']);
    }
    return { id: record._id.toString(), total: lines.length, created, skipped: lines.length - created, lines };
  }

  async list(page: number, limit: number): Promise<Page<ImportRunDto>> {
    const [rows, total] = await Promise.all([
      CompanyImportModel.find({}, { lines: 0 })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<CompanyImport[]>(),
      CompanyImportModel.estimatedDocumentCount(),
    ]);
    return {
      items: rows.map((row) => ({
        id: row._id.toString(),
        actor: row.actor,
        publish: row.publish,
        total: row.total,
        created: row.created,
        skipped: row.skipped,
        createdAt: row.createdAt.toISOString(),
      })),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async get(id: string): Promise<(ImportRunDto & { lines: Array<ImportLine & { sources: string[] }> }) | null> {
    const row = await CompanyImportModel.findById(id).lean<CompanyImport>();
    if (!row) return null;
    return {
      id: row._id.toString(),
      actor: row.actor,
      publish: row.publish,
      total: row.total,
      created: row.created,
      skipped: row.skipped,
      createdAt: row.createdAt.toISOString(),
      lines: row.lines.map((line) => ({
        line: line.line,
        name: line.name ?? '',
        website: line.website ?? '',
        result: line.result as ImportResult,
        message: line.message ?? '',
        slug: line.slug ?? '',
        estimated: line.estimated ?? [],
        sources: line.sources ?? [],
      })),
    };
  }

  /** Validates every row and finds websites that are already listed, in the file or in the directory. */
  private async check(rows: unknown[]): Promise<CheckedLine[]> {
    const serviceNames = await this.serviceNames();
    const checked: CheckedLine[] = rows.map((raw, index) => {
      const loose = (raw ?? {}) as { name?: unknown; website?: unknown };
      const line: ImportLine = {
        line: index + 1,
        name: typeof loose.name === 'string' ? loose.name.slice(0, 120) : '',
        website: typeof loose.website === 'string' ? loose.website.slice(0, 300) : '',
        result: 'ready',
        message: '',
        slug: '',
        estimated: [],
      };
      const parsed = importRow.safeParse(raw);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        line.result = 'invalid';
        line.message = issue ? `${issue.path.join('.') || 'row'}: ${issue.message}` : 'Invalid row';
        return { line };
      }
      const unknown = parsed.data.services.find((service) => !serviceNames.has(service.slug));
      if (unknown) {
        line.result = 'invalid';
        line.message = `services: unknown service "${unknown.slug}"`;
        return { line };
      }
      let website: string;
      try {
        website = normaliseWebsite(parsed.data.website);
      } catch {
        line.result = 'invalid';
        line.message = 'website: not a valid address';
        return { line };
      }
      line.website = website;
      line.estimated = parsed.data.estimated;
      return { line, row: parsed.data, website };
    });

    // The same company twice in one file: keep the first.
    const seen = new Map<string, number>();
    for (const item of checked) {
      if (!item.website) continue;
      const host = hostOf(item.website);
      const first = seen.get(host);
      if (first !== undefined) {
        markDuplicate(item, `Same website as line ${first} in this file`);
      } else {
        seen.set(host, item.line.line);
      }
    }

    // Already in the directory (any status except rejected), matched with and without www.
    const candidates = checked.filter((item) => item.website);
    if (candidates.length > 0) {
      const variants = candidates.flatMap((item) => websiteVariants(hostOf(item.website!)));
      const existing = await CompanyModel.find({ website: { $in: variants }, status: { $ne: 'rejected' } }, { website: 1, slug: 1 }).lean<
        Array<{ website: string; slug: string }>
      >();
      const byHost = new Map(existing.map((company) => [hostOf(company.website), company.slug]));
      for (const item of candidates) {
        const slug = byHost.get(hostOf(item.website!));
        if (slug) {
          markDuplicate(item, `Already listed (profile: ${slug})`);
          item.line.slug = slug;
        }
      }
    }
    return checked;
  }

  private async serviceNames(): Promise<Map<string, string>> {
    const groups = await this.categories.listGrouped();
    return new Map(groups.flatMap((group) => group.services.map((service) => [service.slug, service.name] as const)));
  }

  private async uniqueSlug(name: string): Promise<string> {
    const base = slugify(name) || 'company';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = attempt === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 7)}`;
      if (!(await CompanyModel.exists({ slug: candidate }))) return candidate;
    }
    throw new Error('Could not create a unique profile address');
  }
}

function markDuplicate(item: CheckedLine, message: string): void {
  item.line.result = 'duplicate';
  item.line.message = message;
  item.line.estimated = [];
  item.row = undefined;
  item.website = undefined;
}

/** Same shape the listing form stores, so duplicates match. */
function normaliseWebsite(input: string): string {
  const url = new URL(input);
  url.hash = '';
  url.search = '';
  return `${url.protocol}//${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, '')}`;
}

function hostOf(website: string): string {
  try {
    return new URL(website).host.toLowerCase().replace(/^www\./, '');
  } catch {
    return website.toLowerCase();
  }
}

function websiteVariants(host: string): string[] {
  return ['https', 'http'].flatMap((protocol) => [`${protocol}://${host}`, `${protocol}://www.${host}`]);
}
