import type { Cache } from '../../lib/cache.js';
import { HttpError } from '../../lib/errors.js';
import type { WebsiteNotifier } from '../../lib/website.js';
import { SettingModel } from '../billing/billing.model.js';
import type { CategoryService } from '../categories/category.service.js';
import { SUMMARY_PROJECTION, toSummary, type CompanySummaryDto } from '../companies/company.dto.js';
import { CompanyModel, type Company } from '../companies/company.model.js';
import type { UploadService } from '../uploads/upload.service.js';
import { homeShowcaseBody, MAX_CATEGORIES, MAX_PER_CATEGORY, type HomeShowcaseSettings } from './home-showcase.schemas.js';

const SETTING_KEY = 'home.showcase';
const CACHE_KEY = 'home:showcase';
const TTL_SECONDS = 300;
/** Tabs shown when the admin has not picked any categories yet. */
const AUTO_CATEGORIES = 5;
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;

export interface ShowcaseCategoryDto {
  service: string;
  name: string;
  companies: CompanySummaryDto[];
}

export interface HomeShowcaseDto {
  topRated: { heading: string; categories: ShowcaseCategoryDto[] };
  clientLogos: { heading: string; logos: HomeShowcaseSettings['clientLogos']['logos'] };
}

/**
 * Home page sections the admin controls: the top-rated companies per category and the
 * "trusted by" client logos. Ratings and review counts always come from the company's
 * published-review aggregates, never from these settings.
 */
export class HomeShowcaseService {
  constructor(
    private readonly cache: Cache,
    private readonly categories: CategoryService,
    private readonly uploads: UploadService,
    private readonly website: WebsiteNotifier,
  ) {}

  async settings(): Promise<HomeShowcaseSettings> {
    const row = await SettingModel.findById(SETTING_KEY).lean<{ value?: unknown }>();
    const parsed = homeShowcaseBody.safeParse(row?.value ?? {});
    return parsed.success ? parsed.data : homeShowcaseBody.parse({});
  }

  /** For the admin: the settings plus name and status of every pinned company, including ones no longer live. */
  async adminView() {
    const settings = await this.settings();
    const slugs = [...new Set(settings.topRated.categories.flatMap((entry) => entry.companies))];
    const companies = slugs.length
      ? await CompanyModel.find({ slug: { $in: slugs } }, { _id: 0, slug: 1, name: 1, status: 1, verified: 1 }).lean<Array<{ slug: string; name: string; status: string; verified: boolean }>>()
      : [];
    return { settings, companies };
  }

  async save(input: HomeShowcaseSettings): Promise<void> {
    const services = new Set<string>();
    for (const entry of input.topRated.categories) {
      if (services.has(entry.service)) throw new HttpError(400, 'VALIDATION_ERROR', `${entry.service} is added twice`);
      services.add(entry.service);
      if (!(await this.categories.exists(entry.service))) throw new HttpError(400, 'VALIDATION_ERROR', `Unknown service: ${entry.service}`);
    }
    const pinned = [...new Set(input.topRated.categories.flatMap((entry) => entry.companies))];
    if (pinned.length) {
      const rows = await CompanyModel.find({ slug: { $in: pinned }, status: 'published' }, { slug: 1 }).lean<Array<{ slug: string }>>();
      const live = new Set(rows.map((row) => row.slug));
      const missing = pinned.filter((slug) => !live.has(slug));
      if (missing.length) throw new HttpError(400, 'VALIDATION_ERROR', `Only live companies can be shown: ${missing.join(', ')}`);
    }
    const value = {
      ...input,
      topRated: { ...input.topRated, categories: input.topRated.categories.map((entry) => ({ ...entry, companies: [...new Set(entry.companies)] })) },
    };
    await SettingModel.updateOne({ _id: SETTING_KEY }, { $set: { value } }, { upsert: true });
    await this.cache.del(CACHE_KEY);
    this.website.revalidate(['home-showcase']);
  }

  /** Public data for the home page. Categories without a single company to show are left out. */
  showcase(): Promise<HomeShowcaseDto> {
    return this.cache.wrap(CACHE_KEY, TTL_SECONDS, async () => {
      const settings = await this.settings();
      const groups = await this.categories.listGrouped();
      const services = groups.flatMap((group) => group.services);
      const nameOf = new Map(services.map((service) => [service.slug, service.name]));

      let categories: ShowcaseCategoryDto[] = [];
      if (settings.topRated.enabled) {
        const chosen = settings.topRated.categories.filter((entry) => nameOf.has(entry.service));
        if (chosen.length) {
          const filled = await Promise.all(
            chosen.map(async (entry) => ({
              service: entry.service,
              name: entry.label || nameOf.get(entry.service)!,
              companies: entry.companies.length ? await this.pinned(entry.companies) : await this.topIn(entry.service),
            })),
          );
          categories = filled.filter((entry) => entry.companies.length > 0);
        } else {
          // Nothing picked yet: popular services that already have rated companies.
          const popular = services.filter((service) => service.popular).slice(0, MAX_CATEGORIES * 2);
          const filled = await Promise.all(popular.map(async (service) => ({ service: service.slug, name: service.name, companies: await this.topIn(service.slug) })));
          categories = filled.filter((entry) => entry.companies.length > 0).slice(0, AUTO_CATEGORIES);
        }
      }

      return {
        topRated: { heading: settings.topRated.heading, categories },
        clientLogos: { heading: settings.clientLogos.heading, logos: settings.clientLogos.enabled ? settings.clientLogos.logos : [] },
      };
    });
  }

  /** Stores an uploaded client logo as a re-encoded WebP and returns its address. */
  async uploadLogo(input: { contentType: string; base64: string }): Promise<{ url: string }> {
    const buffer = Buffer.from(input.base64, 'base64');
    if (!buffer.length) throw new HttpError(400, 'VALIDATION_ERROR', 'Choose a picture to upload');
    if (buffer.length > MAX_LOGO_BYTES) throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Use a logo under 2 MB');
    const { url } = await this.uploads.saveImage(buffer, 'logo');
    return { url };
  }

  /** Highest-ranked live companies in a service that have at least one published review. */
  private async topIn(service: string): Promise<CompanySummaryDto[]> {
    const rows = await CompanyModel.find({ status: 'published', searchKeys: `s:${service}`, 'rating.count': { $gt: 0 } }, SUMMARY_PROJECTION)
      .sort({ verified: -1, rankScore: -1, _id: -1 })
      .limit(MAX_PER_CATEGORY)
      .lean<Company[]>();
    return rows.map(toSummary);
  }

  /** Pinned companies that are still live, in the admin's order. */
  private async pinned(slugs: string[]): Promise<CompanySummaryDto[]> {
    const rows = await CompanyModel.find({ slug: { $in: slugs }, status: 'published' }, SUMMARY_PROJECTION).lean<Company[]>();
    const bySlug = new Map(rows.map((row) => [row.slug, row]));
    return slugs.flatMap((slug) => {
      const row = bySlug.get(slug);
      return row ? [toSummary(row)] : [];
    });
  }
}
