import { Types } from 'mongoose';
import { z } from 'zod';
import type { Cache } from '../../lib/cache.js';
import { HttpError } from '../../lib/errors.js';
import type { WebsiteNotifier } from '../../lib/website.js';
import { SettingModel } from '../billing/billing.model.js';
import { SUMMARY_PROJECTION, toSummary, type CompanySummaryDto } from '../companies/company.dto.js';
import { CompanyModel, type Company } from '../companies/company.model.js';

const seoEntry = z.object({ title: z.string().trim().max(70).default(''), description: z.string().trim().max(170).default('') });

/** Settings the admin can change without a release. */
export const siteSettingsBody = z.object({
  announcement: z
    .object({
      active: z.boolean().default(false),
      text: z.string().trim().max(160).default(''),
      linkLabel: z.string().trim().max(40).default(''),
      href: z
        .string()
        .trim()
        .max(300)
        .refine((value) => value === '' || value.startsWith('/') || /^https:\/\//.test(value), 'Use a site path like /get-verified or a full https:// address')
        .default(''),
    })
    .default({ active: false, text: '', linkLabel: '', href: '' }),
  contact: z
    .object({
      email: z.string().trim().max(200).default(''),
      phone: z.string().trim().max(40).default(''),
      address: z.string().trim().max(300).default(''),
    })
    .default({ email: '', phone: '', address: '' }),
  /** Business details printed on the legal pages (privacy, terms, refunds). */
  legal: z
    .object({
      companyName: z.string().trim().max(160).default(''),
      grievanceOfficer: z.string().trim().max(120).default(''),
      grievanceEmail: z.string().trim().max(200).default(''),
      jurisdictionCity: z.string().trim().max(80).default(''),
      updatedOn: z
        .string()
        .trim()
        .refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value), 'Use YYYY-MM-DD')
        .default(''),
    })
    .default({ companyName: '', grievanceOfficer: '', grievanceEmail: '', jurisdictionCity: '', updatedOn: '' }),
  seo: z
    .object({
      home: seoEntry.default({ title: '', description: '' }),
      services: seoEntry.default({ title: '', description: '' }),
      agencies: seoEntry.default({ title: '', description: '' }),
      blog: seoEntry.default({ title: '', description: '' }),
      getVerified: seoEntry.default({ title: '', description: '' }),
    })
    .default({
      home: { title: '', description: '' },
      services: { title: '', description: '' },
      agencies: { title: '', description: '' },
      blog: { title: '', description: '' },
      getVerified: { title: '', description: '' },
    }),
});
export type SiteSettings = z.infer<typeof siteSettingsBody>;

const SITE_KEY = 'site.settings';
const FEATURED_KEY = 'site.featuredCompanies';
const MAX_FEATURED = 12;

/** Site settings and the companies our team features on the home page. */
export class SiteService {
  constructor(
    private readonly cache: Cache,
    private readonly website: WebsiteNotifier,
  ) {}

  settings(): Promise<SiteSettings> {
    return this.cache.wrap('site:settings', 300, async () => {
      const row = await SettingModel.findById(SITE_KEY).lean<{ value?: unknown }>();
      return siteSettingsBody.parse(row?.value ?? {});
    });
  }

  async saveSettings(settings: SiteSettings): Promise<void> {
    await SettingModel.updateOne({ _id: SITE_KEY }, { $set: { value: settings } }, { upsert: true });
    await this.cache.del('site:settings');
    this.website.revalidate(['site']);
  }

  revalidate(): void {
    this.website.revalidate(['site']);
  }

  /** Featured companies that are live, in the order the admin chose. */
  featured(): Promise<CompanySummaryDto[]> {
    return this.cache.wrap('site:featured', 300, async () => {
      const ids = await this.featuredIds();
      if (!ids.length) return [];
      const rows = await CompanyModel.find({ _id: { $in: ids }, status: 'published' }, SUMMARY_PROJECTION).lean<Company[]>();
      const byId = new Map(rows.map((row) => [row._id.toString(), row]));
      return ids.flatMap((id) => {
        const row = byId.get(id);
        return row ? [toSummary(row)] : [];
      });
    });
  }

  /** For the admin: featured ids with name and status, including ones no longer live. */
  async featuredForAdmin() {
    const ids = await this.featuredIds();
    const rows = await CompanyModel.find({ _id: { $in: ids } }, { name: 1, slug: 1, status: 1, verified: 1 }).lean<
      Array<{ _id: Types.ObjectId; name: string; slug: string; status: string; verified: boolean }>
    >();
    const byId = new Map(rows.map((row) => [row._id.toString(), row]));
    return ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  }

  async setFeatured(slugs: string[]): Promise<void> {
    const unique = [...new Set(slugs)].slice(0, MAX_FEATURED);
    const rows = await CompanyModel.find({ slug: { $in: unique }, status: 'published' }, { slug: 1 }).lean<Array<{ _id: Types.ObjectId; slug: string }>>();
    const bySlug = new Map(rows.map((row) => [row.slug, row._id.toString()]));
    const missing = unique.filter((slug) => !bySlug.has(slug));
    if (missing.length) throw new HttpError(400, 'VALIDATION_ERROR', `Only live companies can be featured: ${missing.join(', ')}`);
    await SettingModel.updateOne({ _id: FEATURED_KEY }, { $set: { value: unique.map((slug) => bySlug.get(slug)) } }, { upsert: true });
    await this.cache.del('site:featured');
    this.website.revalidate(['featured']);
  }

  private async featuredIds(): Promise<string[]> {
    const row = await SettingModel.findById(FEATURED_KEY).lean<{ value?: unknown }>();
    return Array.isArray(row?.value) ? (row.value as unknown[]).map(String) : [];
  }
}
