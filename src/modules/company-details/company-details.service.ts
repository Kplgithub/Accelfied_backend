import { Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { HttpError, notFound } from '../../lib/errors.js';
import type { WebsiteNotifier } from '../../lib/website.js';
import type { CategoryService } from '../categories/category.service.js';
import { buildSearchKeys, CompanyModel, type Company } from '../companies/company.model.js';
import { ReviewModel } from '../reviews/review.model.js';
import { PROJECT_BUDGETS } from '../shared/constants.js';
import { CompanyDetailsModel, type CompanyDetails } from './company-details.model.js';
import {
  MAX_AWARDS,
  MAX_PACKAGES,
  type AwardBody,
  type BasicsBody,
  type ClientFocusBody,
  type LocationsBody,
  type PackageBody,
  type ServicesBody,
} from './company-details.schemas.js';

const PUBLIC_TTL_SECONDS = 300;

export interface PackageDto {
  id: string;
  title: string;
  serviceSlug: string;
  serviceName: string;
  description: string;
  tiers: Array<{ name: 'Starter' | 'Growth' | 'Scale'; price: number; duration: string; summary: string }>;
  features: Array<{ label: string; values: string[] }>;
  status: 'published' | 'hidden';
}

export interface CompanyDetailsDto {
  clientFocus: { small: number; midmarket: number; enterprise: number };
  awards: Array<{ id: string; title: string; url: string; year: number | null }>;
  packages: PackageDto[];
}

export interface PublicCompanyDetailsDto extends CompanyDetailsDto {
  /** From published reviews only: how many reviews named each budget band. */
  pricing: { reviewBudgets: Array<{ budget: string; count: number }>; mostCommonBudget: string | null };
}

const TIER_NAMES = ['Starter', 'Growth', 'Scale'] as const;

function toDto(details: Pick<CompanyDetails, 'clientFocus' | 'awards' | 'packages'> | null, onlyPublished = false): CompanyDetailsDto {
  if (!details) return { clientFocus: { small: 0, midmarket: 0, enterprise: 0 }, awards: [], packages: [] };
  return {
    clientFocus: {
      small: details.clientFocus?.small ?? 0,
      midmarket: details.clientFocus?.midmarket ?? 0,
      enterprise: details.clientFocus?.enterprise ?? 0,
    },
    awards: details.awards.map((award) => ({ id: award._id.toString(), title: award.title, url: award.url, year: award.year ?? null })),
    packages: details.packages
      .filter((item) => !onlyPublished || item.status === 'published')
      .map((item) => ({
        id: item._id.toString(),
        title: item.title,
        serviceSlug: item.serviceSlug,
        serviceName: item.serviceName,
        description: item.description,
        tiers: item.tiers.map((tier, index) => ({ name: TIER_NAMES[index] ?? 'Scale', price: tier.price, duration: tier.duration, summary: tier.summary })),
        features: item.features.map((feature) => ({ label: feature.label, values: feature.values })),
        status: item.status,
      })),
  };
}

/**
 * The Edit Profile sections a company owner fills in from the dashboard:
 * basics, service focus, industries, locations, client focus, awards and packages.
 */
export class CompanyDetailsService {
  constructor(
    private readonly cache: Cache,
    private readonly categories: CategoryService,
    private readonly website: WebsiteNotifier,
  ) {}

  async getOwned(ownerId: string): Promise<CompanyDetailsDto> {
    const company = await this.owned(ownerId);
    const details = await CompanyDetailsModel.findOne({ companyId: company._id }).lean<CompanyDetails>();
    return toDto(details);
  }

  async getPublic(slug: string): Promise<PublicCompanyDetailsDto> {
    return this.cache.wrap(`company-details:${slug}`, PUBLIC_TTL_SECONDS, async () => {
      const company = await CompanyModel.findOne({ slug, status: 'published' }, { _id: 1 }).lean<{ _id: Types.ObjectId }>();
      if (!company) throw notFound('Company not found');
      const [details, budgets] = await Promise.all([
        CompanyDetailsModel.findOne({ companyId: company._id }).lean<CompanyDetails>(),
        ReviewModel.aggregate<{ _id: string; count: number }>([
          { $match: { companyId: company._id, status: 'published' } },
          { $group: { _id: '$project.budget', count: { $sum: 1 } } },
        ]),
      ]);
      const order = PROJECT_BUDGETS as readonly string[];
      const reviewBudgets = budgets
        .map((row) => ({ budget: row._id, count: row.count }))
        .sort((a, b) => order.indexOf(a.budget) - order.indexOf(b.budget));
      const top = [...reviewBudgets].sort((a, b) => b.count - a.count || order.indexOf(a.budget) - order.indexOf(b.budget))[0];
      return { ...toDto(details, true), pricing: { reviewBudgets, mostCommonBudget: top?.budget ?? null } };
    });
  }

  async updateBasics(ownerId: string, body: BasicsBody): Promise<void> {
    const company = await this.owned(ownerId);
    const update: Record<string, unknown> = {
      $set: { teamSize: body.teamSize, hourlyRate: body.hourlyRate, minProjectSize: body.minProjectSize },
    };
    if (body.foundedYear) (update.$set as Record<string, unknown>).foundedYear = body.foundedYear;
    else update.$unset = { foundedYear: 1 };
    await CompanyModel.updateOne({ _id: company._id }, update);
    await this.invalidate(company.slug);
  }

  async updateServices(ownerId: string, body: ServicesBody): Promise<void> {
    const company = await this.owned(ownerId);
    const services = await Promise.all(
      body.services.map(async (service) => {
        const name = await this.categories.nameOf(service.slug);
        if (!name) throw new HttpError(400, 'VALIDATION_ERROR', `Unknown service: ${service.slug}`);
        return { slug: service.slug, name, percent: service.percent };
      }),
    );
    services.sort((a, b) => b.percent - a.percent);
    await CompanyModel.updateOne(
      { _id: company._id },
      { $set: { services, searchKeys: buildSearchKeys(services, company.locations) } },
    );
    await this.invalidate(company.slug);
  }

  async updateIndustries(ownerId: string, industries: string[]): Promise<void> {
    const company = await this.owned(ownerId);
    await CompanyModel.updateOne({ _id: company._id }, { $set: { industries } });
    await this.invalidate(company.slug);
  }

  async updateLocations(ownerId: string, body: LocationsBody): Promise<void> {
    const company = await this.owned(ownerId);
    const seen = new Set<string>();
    const locations = [body.headquarters, ...body.otherLocations].filter((location) => {
      const key = `${location.city.toLowerCase()}|${location.countryCode}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    await CompanyModel.updateOne(
      { _id: company._id },
      { $set: { headquarters: body.headquarters, locations, searchKeys: buildSearchKeys(company.services, locations) } },
    );
    await this.invalidate(company.slug);
  }

  async updateClientFocus(ownerId: string, body: ClientFocusBody): Promise<CompanyDetailsDto> {
    const company = await this.owned(ownerId);
    const details = await CompanyDetailsModel.findOneAndUpdate(
      { companyId: company._id },
      { $set: { clientFocus: body } },
      { upsert: true, returnDocument: 'after' },
    ).lean<CompanyDetails>();
    await this.invalidate(company.slug);
    return toDto(details);
  }

  async addAward(ownerId: string, body: AwardBody): Promise<CompanyDetailsDto> {
    const company = await this.owned(ownerId);
    await CompanyDetailsModel.updateOne({ companyId: company._id }, { $setOnInsert: { companyId: company._id } }, { upsert: true });
    const details = await CompanyDetailsModel.findOneAndUpdate(
      { companyId: company._id, [`awards.${MAX_AWARDS - 1}`]: { $exists: false } },
      { $push: { awards: { title: body.title, url: body.url, ...(body.year ? { year: body.year } : {}) } } },
      { returnDocument: 'after' },
    ).lean<CompanyDetails>();
    if (!details) throw new HttpError(400, 'VALIDATION_ERROR', `You can add up to ${MAX_AWARDS} awards`);
    await this.invalidate(company.slug);
    return toDto(details);
  }

  async removeAward(ownerId: string, id: string): Promise<CompanyDetailsDto> {
    const company = await this.owned(ownerId);
    const details = await CompanyDetailsModel.findOneAndUpdate(
      { companyId: company._id },
      { $pull: { awards: { _id: new Types.ObjectId(id) } } },
      { returnDocument: 'after' },
    ).lean<CompanyDetails>();
    await this.invalidate(company.slug);
    return toDto(details);
  }

  async savePackage(ownerId: string, body: PackageBody, id?: string): Promise<CompanyDetailsDto> {
    const company = await this.owned(ownerId);
    if (!company.services.some((service) => service.slug === body.serviceSlug)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Pick one of the services on your profile');
    }
    const serviceName = company.services.find((service) => service.slug === body.serviceSlug)?.name ?? body.serviceSlug;
    const item = { ...body, serviceName };
    let details: CompanyDetails | null;
    if (id) {
      details = await CompanyDetailsModel.findOneAndUpdate(
        { companyId: company._id, 'packages._id': new Types.ObjectId(id) },
        { $set: Object.fromEntries(Object.entries(item).map(([key, value]) => [`packages.$.${key}`, value])) },
        { returnDocument: 'after' },
      ).lean<CompanyDetails>();
      if (!details) throw notFound('Package not found');
    } else {
      await CompanyDetailsModel.updateOne({ companyId: company._id }, { $setOnInsert: { companyId: company._id } }, { upsert: true });
      details = await CompanyDetailsModel.findOneAndUpdate(
        { companyId: company._id, [`packages.${MAX_PACKAGES - 1}`]: { $exists: false } },
        { $push: { packages: item } },
        { returnDocument: 'after' },
      ).lean<CompanyDetails>();
      if (!details) throw new HttpError(400, 'VALIDATION_ERROR', `You can add up to ${MAX_PACKAGES} packages`);
    }
    await this.invalidate(company.slug);
    return toDto(details);
  }

  async removePackage(ownerId: string, id: string): Promise<CompanyDetailsDto> {
    const company = await this.owned(ownerId);
    const details = await CompanyDetailsModel.findOneAndUpdate(
      { companyId: company._id },
      { $pull: { packages: { _id: new Types.ObjectId(id) } } },
      { returnDocument: 'after' },
    ).lean<CompanyDetails>();
    await this.invalidate(company.slug);
    return toDto(details);
  }

  /** The newest listing the account manages that is not rejected, like the rest of the dashboard. */
  private async owned(ownerId: string): Promise<Pick<Company, '_id' | 'slug' | 'services' | 'locations'>> {
    const company = await CompanyModel.findOne({ ownerId, status: { $ne: 'rejected' } }, { slug: 1, services: 1, locations: 1 })
      .sort({ createdAt: -1 })
      .lean<Pick<Company, '_id' | 'slug' | 'services' | 'locations'>>();
    if (!company) throw notFound('You do not have a company listing yet');
    return company;
  }

  private async invalidate(slug: string): Promise<void> {
    this.website.revalidate(['companies', 'reviews', `company:${slug}`]);
    await Promise.all([this.cache.del(`companies:profile:${slug}`, `company-details:${slug}`, 'companies:stats'), this.cache.bump('companies')]);
  }
}
