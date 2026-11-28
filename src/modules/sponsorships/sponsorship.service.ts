import { Types } from 'mongoose';
import type { Cache } from '../../lib/cache.js';
import { conflict, notFound } from '../../lib/errors.js';
import { slugify } from '../../lib/request.js';
import type { WebsiteNotifier } from '../../lib/website.js';
import { PAYING_STATUSES, SubscriptionModel, type Subscription, type SubscriptionStatus } from '../billing/billing.model.js';
import { CURRENCIES, DEFAULT_CURRENCY, planDto, type BillingService, type Currency, type PlanDto } from '../billing/billing.service.js';
import { SUMMARY_PROJECTION, toSummary, type CompanySummaryDto } from '../companies/company.dto.js';
import { CompanyModel, type Company } from '../companies/company.model.js';

/** Sponsored places on one directory page. */
export const MAX_SPONSORS_PER_PAGE = 3;
/** A place is held this long for a company that opened checkout but has not paid yet. */
const CHECKOUT_HOLD_MS = 30 * 60_000;
const PUBLIC_TTL_SECONDS = 300;
/** A company with many services and cities still gets a short list. */
const MAX_OPTIONS = 80;

export interface SponsorPage {
  service: string;
  /** ISO country code, upper case. */
  country?: string;
  city?: string;
}

export interface SponsorOption {
  pageKey: string;
  label: string;
  service: { slug: string; name: string };
  countryCode: string | null;
  country: string | null;
  city: string | null;
  /** Places taken by any company, this one included. */
  taken: number;
  /** This company's latest sponsorship of the page, if any. */
  mine: { status: SubscriptionStatus; currency: Currency; amount: number | null; currentEnd: string | null; cancelAtCycleEnd: boolean } | null;
}

export interface SponsorshipsDto {
  enabled: boolean;
  keyId: string | null;
  /** In dollars, for older websites; `prices` has both currencies. */
  plan: PlanDto;
  prices: Record<Currency, PlanDto>;
  maxPerPage: number;
  /** `countryCode`: head office country, used to pick ₹ or $. */
  company: { name: string; status: string; countryCode: string | null } | null;
  options: SponsorOption[];
}

/** One key per directory page: "web-development", "web-development:IN" or "web-development:IN:pune". */
export function pageKeyFor(page: SponsorPage): string {
  return [page.service, page.country?.toUpperCase(), page.city ? slugify(page.city) : undefined].filter(Boolean).join(':');
}

/** Subscriptions that hold a place: paying ones, and ones whose checkout opened in the last half hour. */
const holdingFilter = (): Record<string, unknown> => ({
  product: 'sponsor',
  $or: [{ status: { $in: PAYING_STATUSES } }, { status: 'created', createdAt: { $gt: new Date(Date.now() - CHECKOUT_HOLD_MS) } }],
});

type OwnedCompany = Pick<Company, '_id' | 'name' | 'status' | 'services' | 'locations'> & { headquarters?: { countryCode?: string } };

/**
 * Sponsored listings: a company pays monthly for one of three places at the
 * top of a directory page (a service, or a service in a country or city).
 * Billing runs the Razorpay subscription; this module decides who shows where.
 */
export class SponsorshipService {
  constructor(
    private readonly cache: Cache,
    private readonly billing: BillingService,
    private readonly website: WebsiteNotifier,
  ) {
    billing.onSponsorChange(async () => this.changed());
  }

  /** The companies sponsoring a page, in the order they started. Cached; billing changes clear it. */
  async forPage(page: SponsorPage): Promise<CompanySummaryDto[]> {
    const pageKey = pageKeyFor(page);
    const version = await this.cache.version('sponsored');
    return this.cache.wrap(`sponsored:${version}:${pageKey}`, PUBLIC_TTL_SECONDS, async () => {
      const subscriptions = await SubscriptionModel.find({ product: 'sponsor', pageKey, status: { $in: PAYING_STATUSES } }, { companyId: 1 })
        .sort({ createdAt: 1 })
        .limit(MAX_SPONSORS_PER_PAGE * 2)
        .lean<Array<{ companyId: Types.ObjectId }>>();
      const ids = [...new Set(subscriptions.map((row) => row.companyId.toString()))];
      if (!ids.length) return [];
      const companies = await CompanyModel.find({ _id: { $in: ids }, status: 'published' }, SUMMARY_PROJECTION).lean<Company[]>();
      const byId = new Map(companies.map((company) => [company._id.toString(), company]));
      return ids.flatMap((id) => (byId.has(id) ? [toSummary(byId.get(id)!)] : [])).slice(0, MAX_SPONSORS_PER_PAGE);
    });
  }

  /** Every page the company can sponsor, with free places and its own sponsorships. */
  async overview(userId: string): Promise<SponsorshipsDto> {
    const [company, all] = await Promise.all([this.ownedCompany(userId), this.billing.planPrices()]);
    const prices = Object.fromEntries(CURRENCIES.map((currency) => [currency, planDto('sponsor-monthly', currency, all['sponsor-monthly'][currency])])) as Record<Currency, PlanDto>;
    const base = { enabled: this.billing.enabled, keyId: this.billing.keyId, plan: prices[DEFAULT_CURRENCY], prices, maxPerPage: MAX_SPONSORS_PER_PAGE };
    if (!company) return { ...base, company: null, options: [] };

    const pages = pagesFor(company);
    const keys = pages.map((page) => page.pageKey);
    const [taken, mine] = await Promise.all([
      SubscriptionModel.aggregate<{ _id: string; count: number }>([
        { $match: { ...holdingFilter(), pageKey: { $in: keys } } },
        { $group: { _id: '$pageKey', count: { $sum: 1 } } },
      ]),
      SubscriptionModel.find({ product: 'sponsor', companyId: company._id }).sort({ createdAt: -1, _id: -1 }).limit(500).lean<Subscription[]>(),
    ]);
    const takenBy = new Map(taken.map((row) => [row._id, row.count]));
    const latest = new Map<string, Subscription>();
    for (const row of mine) if (row.pageKey && !latest.has(row.pageKey)) latest.set(row.pageKey, row);

    // Pages the company sponsors but no longer qualifies for (a city it removed) still show, so it can cancel them.
    for (const [pageKey, row] of latest) {
      if (!keys.includes(pageKey) && PAYING_STATUSES.includes(row.status)) {
        pages.push({ pageKey, label: row.pageLabel ?? pageKey, service: { slug: pageKey.split(':')[0] ?? '', name: row.pageLabel ?? pageKey }, countryCode: null, country: null, city: null });
      }
    }

    return {
      ...base,
      company: { name: company.name, status: company.status, countryCode: company.headquarters?.countryCode ?? null },
      options: pages.map((page) => {
        const own = latest.get(page.pageKey);
        return {
          ...page,
          taken: takenBy.get(page.pageKey) ?? 0,
          mine: own ? { status: own.status, currency: own.currency ?? DEFAULT_CURRENCY, amount: typeof own.amount === 'number' ? own.amount : null, currentEnd: own.currentEnd?.toISOString() ?? null, cancelAtCycleEnd: own.cancelAtCycleEnd } : null,
        };
      }),
    };
  }

  /** Opens checkout for one page, if the company qualifies and a place is free. */
  async start(userId: string, page: SponsorPage, currency: Currency = DEFAULT_CURRENCY, buyerCountry: string | null = null): Promise<{ subscriptionId: string; keyId: string }> {
    const company = await this.ownedCompany(userId);
    if (!company) throw notFound('List your company first.');
    if (company.status !== 'published') throw conflict('Your listing must be live before you can sponsor a page.');
    const pageKey = pageKeyFor(page);
    const option = pagesFor(company).find((candidate) => candidate.pageKey === pageKey);
    if (!option) throw conflict('You can sponsor pages for the services and places on your profile only.');

    const own = await SubscriptionModel.findOne({ product: 'sponsor', companyId: company._id, pageKey }).sort({ createdAt: -1, _id: -1 }).lean<Subscription>();
    if (own && PAYING_STATUSES.includes(own.status)) throw conflict('You already sponsor this page.');
    const holding = own?.status === 'created' && own.createdAt.getTime() > Date.now() - CHECKOUT_HOLD_MS;
    const price = (await this.billing.planPrices())['sponsor-monthly'][currency];
    if (holding && (own.currency ?? DEFAULT_CURRENCY) === currency && (own.amount === undefined || own.amount === price)) {
      return { subscriptionId: own.razorpayId, keyId: this.billing.keyId ?? '' };
    }
    // A checkout this company opened in the other currency does not take a second place from it.
    const taken = await SubscriptionModel.countDocuments({ ...holdingFilter(), pageKey, ...(holding ? { _id: { $ne: own._id } } : {}) });
    if (taken >= MAX_SPONSORS_PER_PAGE) throw conflict(`All ${MAX_SPONSORS_PER_PAGE} sponsored places on this page are taken. Try another page or check back later.`);
    return this.billing.startSubscription(company._id, userId, 'sponsor-monthly', currency, { pageKey, pageLabel: option.label }, buyerCountry);
  }

  async cancel(userId: string, pageKey: string): Promise<void> {
    const company = await this.ownedCompany(userId);
    if (!company) throw notFound('List your company first.');
    const own = await SubscriptionModel.findOne({ product: 'sponsor', companyId: company._id, pageKey }).sort({ createdAt: -1, _id: -1 }).lean<Subscription>();
    if (!own || !PAYING_STATUSES.includes(own.status)) throw conflict('You do not sponsor this page.');
    if (own.cancelAtCycleEnd) return;
    await this.billing.cancelAtPeriodEnd(own);
  }

  /** For the admin: every page with a paying sponsor. */
  async listActive(): Promise<Array<{ pageKey: string; pageLabel: string; company: { slug: string; name: string } | null; status: SubscriptionStatus; currentEnd: string | null; cancelAtCycleEnd: boolean; since: string }>> {
    const rows = await SubscriptionModel.find({ product: 'sponsor', status: { $in: PAYING_STATUSES } }).sort({ pageKey: 1, createdAt: 1 }).limit(1000).lean<Subscription[]>();
    const companies = await CompanyModel.find({ _id: { $in: [...new Set(rows.map((row) => row.companyId.toString()))] } }, { slug: 1, name: 1 }).lean<
      Array<{ _id: Types.ObjectId; slug: string; name: string }>
    >();
    const byId = new Map(companies.map((company) => [company._id.toString(), { slug: company.slug, name: company.name }]));
    return rows.map((row) => ({
      pageKey: row.pageKey ?? '',
      pageLabel: row.pageLabel ?? row.pageKey ?? '',
      company: byId.get(row.companyId.toString()) ?? null,
      status: row.status,
      currentEnd: row.currentEnd?.toISOString() ?? null,
      cancelAtCycleEnd: row.cancelAtCycleEnd,
      since: row.createdAt.toISOString(),
    }));
  }

  private async changed(): Promise<void> {
    await this.cache.bump('sponsored');
    this.website.revalidate(['sponsored']);
  }

  private ownedCompany(userId: string): Promise<OwnedCompany | null> {
    if (!Types.ObjectId.isValid(userId)) return Promise.resolve(null);
    return CompanyModel.findOne({ ownerId: userId, status: { $ne: 'rejected' } }, { name: 1, status: 1, services: 1, locations: 1, 'headquarters.countryCode': 1 })
      .sort({ createdAt: -1 })
      .lean<OwnedCompany>();
  }
}

/** Directory pages the company appears on: each service on its own, in each country, and in each city. */
function pagesFor(company: Pick<Company, 'services' | 'locations'>): Array<Omit<SponsorOption, 'taken' | 'mine'>> {
  const countries = new Map<string, string>();
  const cities = new Map<string, { countryCode: string; country: string; city: string }>();
  for (const location of company.locations) {
    const countryCode = location.countryCode.toUpperCase();
    countries.set(countryCode, location.country);
    const city = location.city.trim();
    if (city) cities.set(`${countryCode}:${slugify(city)}`, { countryCode, country: location.country, city });
  }
  const pages: Array<Omit<SponsorOption, 'taken' | 'mine'>> = [];
  for (const service of company.services) {
    const ref = { slug: service.slug, name: service.name };
    pages.push({ pageKey: pageKeyFor({ service: service.slug }), label: `${service.name}, all locations`, service: ref, countryCode: null, country: null, city: null });
    for (const [countryCode, country] of countries) {
      pages.push({ pageKey: pageKeyFor({ service: service.slug, country: countryCode }), label: `${service.name} in ${country}`, service: ref, countryCode, country, city: null });
    }
    for (const place of cities.values()) {
      pages.push({
        pageKey: pageKeyFor({ service: service.slug, country: place.countryCode, city: place.city }),
        label: `${service.name} in ${place.city}`,
        service: ref,
        countryCode: place.countryCode,
        country: place.country,
        city: place.city,
      });
    }
  }
  return pages.slice(0, MAX_OPTIONS);
}
