import { Types, type Model } from 'mongoose';
import { notFound } from '../../lib/errors.js';
import { toPage, type Page } from '../../lib/request.js';
import { SessionModel } from '../auth/session.model.js';
import { UserModel, type User, type UserStatus } from '../auth/user.model.js';
import { InvoiceModel, SubscriptionModel, VerificationModel } from '../billing/billing.model.js';
import { BlogPostModel } from '../blog/blog.model.js';
import { escapeRegex } from '../blog/blog.service.js';
import { ClaimModel } from '../claims/claim.model.js';
import { CompanyModel, type Company } from '../companies/company.model.js';
import { LeadModel } from '../leads/lead.model.js';
import { ReviewModel } from '../reviews/review.model.js';
import { AuditModel } from '../team/team.model.js';

const IST = 'Asia/Kolkata';
const IST_OFFSET = 5.5 * 3600_000;

export const EXPORT_TYPES = ['users', 'companies', 'reviews', 'leads', 'payments', 'verifications', 'claims', 'blog', 'activity'] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

export interface Series {
  key: string;
  label: string;
  unit: 'count' | 'cents';
  /** Money series only: amounts are in this currency's smallest unit. */
  currency?: 'USD' | 'INR';
  points: Array<{ bucket: string; value: number }>;
  total: number;
}

/** Search, detail pages, charts and report exports for the admin panel. */
export class AdminConsoleService {
  // ---- People ----

  async users(filter: { q?: string; status?: UserStatus; type?: string }, page: number, limit: number) {
    const query: Record<string, unknown> = {};
    if (filter.status) query.status = filter.status;
    if (filter.type) query.accountType = filter.type;
    if (filter.q) {
      const q = filter.q.trim().toLowerCase();
      // An email prefix uses the unique email index; names fall back to a bounded scan.
      query.$or = q.includes('@')
        ? [{ email: { $regex: `^${escapeRegex(q)}` } }]
        : [{ email: { $regex: `^${escapeRegex(q)}` } }, { firstName: { $regex: `^${escapeRegex(q)}`, $options: 'i' } }, { lastName: { $regex: `^${escapeRegex(q)}`, $options: 'i' } }];
    }
    const filtered = Object.keys(query).length > 0;
    const [rows, total] = await Promise.all([
      UserModel.find(query, { identities: 1, email: 1, firstName: 1, lastName: 1, accountType: 1, status: 1, lastLoginAt: 1, emailVerifiedAt: 1, createdAt: 1, passwordHash: 1 }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean<User[]>(),
      filtered ? UserModel.countDocuments(query).maxTimeMS(5_000) : UserModel.estimatedDocumentCount(),
    ]);
    return toPage(rows.map(toAdminUser), total, page, limit);
  }

  async user(id: string) {
    if (!Types.ObjectId.isValid(id)) throw notFound('Account not found');
    const row = await UserModel.findById(id).lean<User>();
    if (!row) throw notFound('Account not found');
    const [company, reviews, leads, claims, sessions] = await Promise.all([
      CompanyModel.findOne({ ownerId: row._id }, { slug: 1, name: 1, status: 1, verified: 1 }).lean(),
      ReviewModel.find({ authorUserId: row._id }, { 'project.title': 1, status: 1, 'ratings.overall': 1, companyId: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(20).lean(),
      LeadModel.find({ clientUserId: row._id }, { serviceName: 1, status: 1, budget: 1, createdAt: 1, companyId: 1 }).sort({ createdAt: -1 }).limit(20).lean(),
      ClaimModel.find({ userId: row._id }, { companyId: 1, status: 1, workEmail: 1, createdAt: 1 }).sort({ createdAt: -1 }).limit(20).lean(),
      SessionModel.countDocuments({ userId: row._id, expiresAt: { $gt: new Date() } }),
    ]);
    const names = await companyNames([...reviews, ...leads, ...claims].map((item) => item.companyId));
    const withCompany = <T extends { companyId?: Types.ObjectId | null }>(items: T[]) =>
      items.map((item) => ({ ...item, company: item.companyId ? (names.get(item.companyId.toString()) ?? null) : null }));
    return { user: toAdminUser(row), company, reviews: withCompany(reviews), leads: withCompany(leads), claims: withCompany(claims), activeSessions: sessions };
  }

  async companies(filter: { q?: string; status?: string; verified?: boolean }, page: number, limit: number) {
    const query: Record<string, unknown> = {};
    if (filter.status) query.status = filter.status;
    if (filter.verified !== undefined) query.verified = filter.verified;
    if (filter.q) {
      const q = escapeRegex(filter.q.trim());
      query.$or = [{ name: { $regex: `^${q}`, $options: 'i' } }, { slug: { $regex: `^${q.toLowerCase()}` } }, { 'applicant.email': { $regex: `^${q.toLowerCase()}` } }];
    }
    const filtered = Object.keys(query).length > 0;
    const [rows, total] = await Promise.all([
      CompanyModel.find(query, { name: 1, slug: 1, status: 1, verified: 1, headquarters: 1, rating: 1, website: 1, createdAt: 1, 'applicant.email': 1, teamSize: 1 })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      filtered ? CompanyModel.countDocuments(query).maxTimeMS(5_000) : CompanyModel.estimatedDocumentCount(),
    ]);
    return toPage(rows, total, page, limit);
  }

  /** Everything about one company on a single page. */
  async company(id: string) {
    if (!Types.ObjectId.isValid(id)) throw notFound('Company not found');
    const company = await CompanyModel.findById(id, { searchKeys: 0 }).lean<Company>();
    if (!company) throw notFound('Company not found');
    const [owner, reviews, leadCount, leads, subscription, invoices, verification, claims, posts, activity] = await Promise.all([
      company.ownerId ? UserModel.findById(company.ownerId, { email: 1, firstName: 1, lastName: 1, status: 1, createdAt: 1 }).lean() : null,
      ReviewModel.find({ companyId: company._id }, { content: 0 }).sort({ createdAt: -1 }).limit(50).lean(),
      LeadModel.countDocuments({ companyId: company._id }),
      LeadModel.find({ companyId: company._id }, { ipHash: 0 }).sort({ createdAt: -1 }).limit(20).lean(),
      SubscriptionModel.findOne({ companyId: company._id, product: { $ne: 'sponsor' } }).sort({ createdAt: -1, _id: -1 }).lean(),
      InvoiceModel.find({ companyId: company._id }).sort({ paidAt: -1, _id: -1 }).limit(36).lean(),
      VerificationModel.findOne({ companyId: company._id }).lean(),
      ClaimModel.find({ companyId: company._id }).sort({ createdAt: -1 }).limit(20).lean(),
      BlogPostModel.find({ companyId: company._id }, { slug: 1, title: 1, kind: 1, status: 1, publishedAt: 1 }).sort({ updatedAt: -1 }).limit(20).lean(),
      AuditModel.find({ targetId: company._id.toString() }).sort({ at: -1 }).limit(30).lean(),
    ]);
    return { company, owner, reviews, leadCount, leads, subscription, invoices, verification, claims, posts, activity };
  }

  // ---- Charts ----

  /** Daily buckets (IST) up to 90 days, monthly beyond that. */
  async analytics(days: number) {
    const monthly = days > 90;
    const now = new Date();
    const from = monthly ? startOfIstMonth(now, Math.ceil(days / 30) - 1) : startOfIstDay(now, days - 1);
    const format = monthly ? '%Y-%m' : '%Y-%m-%d';
    const buckets = bucketsBetween(from, now, monthly);
    const count = (model: Model<never>, field = 'createdAt', match: Record<string, unknown> = {}) =>
      model.aggregate<{ _id: string; value: number }>([
        { $match: { ...match, [field]: { $gte: from } } },
        { $group: { _id: { $dateToString: { format, date: `$${field}`, timezone: IST } }, value: { $sum: 1 } } },
      ]);
    const revenueIn = (currency: 'USD' | 'INR') =>
      InvoiceModel.aggregate<{ _id: string; value: number }>([
        // Invoices from before dollar prices have no currency: they are in rupees.
        { $match: { paidAt: { $gte: from }, currency: currency === 'USD' ? 'USD' : { $ne: 'USD' } } },
        { $group: { _id: { $dateToString: { format, date: '$paidAt', timezone: IST } }, value: { $sum: '$total' } } },
      ]);
    const [users, companies, reviews, leads, revenue, revenueInr, leadServices, countries, ratings, accountTypes] = await Promise.all([
      count(UserModel as unknown as Model<never>),
      count(CompanyModel as unknown as Model<never>),
      count(ReviewModel as unknown as Model<never>),
      count(LeadModel as unknown as Model<never>),
      revenueIn('USD'),
      revenueIn('INR'),
      LeadModel.aggregate<{ _id: string; value: number }>([
        { $match: { createdAt: { $gte: from } } },
        { $group: { _id: '$serviceName', value: { $sum: 1 } } },
        { $sort: { value: -1 } },
        { $limit: 8 },
      ]),
      CompanyModel.aggregate<{ _id: string; value: number }>([
        { $match: { status: 'published' } },
        { $group: { _id: '$headquarters.country', value: { $sum: 1 } } },
        { $sort: { value: -1 } },
        { $limit: 8 },
      ]),
      ReviewModel.aggregate<{ _id: number; value: number }>([
        { $match: { status: 'published' } },
        { $group: { _id: { $round: ['$ratings.overall', 0] }, value: { $sum: 1 } } },
      ]),
      UserModel.aggregate<{ _id: string; value: number }>([{ $match: { createdAt: { $gte: from } } }, { $group: { _id: '$accountType', value: { $sum: 1 } } }]),
    ]);
    const series = (key: string, label: string, rows: Array<{ _id: string; value: number }>, unit: Series['unit'] = 'count', currency?: Series['currency']): Series => {
      const byBucket = new Map(rows.map((row) => [row._id, row.value]));
      const points = buckets.map((bucket) => ({ bucket, value: byBucket.get(bucket) ?? 0 }));
      return { key, label, unit, ...(currency ? { currency } : {}), points, total: points.reduce((sum, point) => sum + point.value, 0) };
    };
    return {
      days,
      grain: monthly ? 'month' : 'day',
      from: from.toISOString(),
      series: [
        series('users', 'New accounts', users),
        series('companies', 'New listings', companies),
        series('reviews', 'Reviews sent', reviews),
        series('leads', 'Client briefs', leads),
        series('revenue', 'Revenue in $', revenue, 'cents', 'USD'),
        // Only when rupee payments from before dollars-only fall in this range.
        ...(revenueInr.length ? [series('revenue-inr', 'Revenue in ₹', revenueInr, 'cents', 'INR')] : []),
      ],
      breakdowns: {
        leadServices: leadServices.map((row) => ({ label: row._id || 'Other', value: row.value })),
        countries: countries.map((row) => ({ label: row._id || 'Unknown', value: row.value })),
        ratings: [5, 4, 3, 2, 1].map((star) => ({ label: `${star} star`, value: ratings.find((row) => row._id === star)?.value ?? 0 })),
        accountTypes: accountTypes.map((row) => ({ label: row._id === 'provider' ? 'Companies' : 'Clients', value: row.value })),
      },
    };
  }

  // ---- Reports ----

  /**
   * One page of a report, newest first. `after` is the last row id of the previous page,
   * so exports of any size page through an index instead of skipping.
   */
  async export(type: ExportType, range: { from?: Date; to?: Date }, after: string | undefined, limit: number) {
    const spec = EXPORTS[type];
    const query: Record<string, unknown> = {};
    if (range.from || range.to) query[spec.dateField] = { ...(range.from ? { $gte: range.from } : {}), ...(range.to ? { $lt: range.to } : {}) };
    if (after && Types.ObjectId.isValid(after)) query._id = { $lt: new Types.ObjectId(after) };
    const rows = (await (spec.model() as Model<Record<string, unknown>>).find(query, spec.projection ?? {}).sort({ _id: -1 }).limit(limit).lean()) as Array<Record<string, unknown> & { _id: Types.ObjectId }>;
    const names = spec.withCompany ? await companyNames(rows.map((row) => row.companyId as Types.ObjectId | undefined)) : new Map<string, string>();
    return {
      title: spec.title,
      columns: spec.columns.map(([key, label]) => ({ key, label })),
      rows: rows.map((row) => spec.row(row, names.get(String(row.companyId ?? '')) ?? '')),
      next: rows.length === limit ? rows[rows.length - 1]!._id.toString() : null,
    };
  }
}

type Row = Record<string, unknown>;
type Cell = string | number | boolean | null;
interface ExportSpec {
  title: string;
  model: () => unknown;
  dateField: string;
  projection?: Record<string, 0 | 1>;
  withCompany?: boolean;
  columns: Array<[string, string]>;
  row: (row: Row, company: string) => Record<string, Cell>;
}

const get = (row: Row, path: string): unknown => path.split('.').reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as Row)[key] : undefined), row);
const str = (row: Row, path: string) => {
  const value = get(row, path);
  return value === undefined || value === null ? '' : value instanceof Date ? value.toISOString() : String(value);
};
const num = (row: Row, path: string) => Number(get(row, path) ?? 0);
const money = (row: Row, path: string) => Math.round(num(row, path)) / 100;

const EXPORTS: Record<ExportType, ExportSpec> = {
  users: {
    title: 'Accounts',
    model: () => UserModel,
    dateField: 'createdAt',
    projection: { passwordHash: 0, identities: 0 },
    columns: [['createdAt', 'Joined'], ['firstName', 'First name'], ['lastName', 'Last name'], ['email', 'Email'], ['accountType', 'Type'], ['status', 'Status'], ['lastLoginAt', 'Last login']],
    row: (r) => ({ createdAt: str(r, 'createdAt'), firstName: str(r, 'firstName'), lastName: str(r, 'lastName'), email: str(r, 'email'), accountType: str(r, 'accountType'), status: str(r, 'status'), lastLoginAt: str(r, 'lastLoginAt') }),
  },
  companies: {
    title: 'Companies',
    model: () => CompanyModel,
    dateField: 'createdAt',
    projection: { description: 0, portfolio: 0, searchKeys: 0 },
    columns: [['createdAt', 'Listed'], ['name', 'Name'], ['status', 'Status'], ['verified', 'Verified'], ['website', 'Website'], ['city', 'City'], ['country', 'Country'], ['teamSize', 'Team size'], ['hourlyRate', 'Hourly rate (USD)'], ['rating', 'Rating'], ['reviews', 'Reviews'], ['applicant', 'Applicant email'], ['profile', 'Profile slug']],
    row: (r) => ({ createdAt: str(r, 'createdAt'), name: str(r, 'name'), status: str(r, 'status'), verified: Boolean(get(r, 'verified')), website: str(r, 'website'), city: str(r, 'headquarters.city'), country: str(r, 'headquarters.country'), teamSize: str(r, 'teamSize'), hourlyRate: str(r, 'hourlyRate'), rating: num(r, 'rating.average'), reviews: num(r, 'rating.count'), applicant: str(r, 'applicant.email'), profile: str(r, 'slug') }),
  },
  reviews: {
    title: 'Reviews',
    model: () => ReviewModel,
    dateField: 'createdAt',
    projection: { content: 0 },
    withCompany: true,
    columns: [['createdAt', 'Sent'], ['company', 'Company'], ['status', 'Status'], ['overall', 'Overall'], ['quality', 'Quality'], ['schedule', 'Schedule'], ['cost', 'Cost'], ['refer', 'Would refer'], ['project', 'Project'], ['reviewer', 'Reviewer'], ['email', 'Reviewer email'], ['reviewerCompany', 'Reviewer company']],
    row: (r, company) => ({ createdAt: str(r, 'createdAt'), company, status: str(r, 'status'), overall: num(r, 'ratings.overall'), quality: num(r, 'ratings.quality'), schedule: num(r, 'ratings.schedule'), cost: num(r, 'ratings.cost'), refer: num(r, 'ratings.willingToRefer'), project: str(r, 'project.title'), reviewer: str(r, 'reviewer.name'), email: str(r, 'reviewer.email'), reviewerCompany: str(r, 'reviewer.companyName') }),
  },
  leads: {
    title: 'Client briefs',
    model: () => LeadModel,
    dateField: 'createdAt',
    projection: { ipHash: 0 },
    withCompany: true,
    columns: [['createdAt', 'Sent'], ['service', 'Service'], ['company', 'To company'], ['budget', 'Budget (USD)'], ['timeline', 'Start'], ['status', 'Status'], ['name', 'Client'], ['email', 'Email'], ['phone', 'Phone'], ['clientCompany', 'Client company'], ['location', 'Preferred location'], ['description', 'Brief']],
    row: (r, company) => ({ createdAt: str(r, 'createdAt'), service: str(r, 'serviceName'), company, budget: str(r, 'budget'), timeline: str(r, 'timeline'), status: str(r, 'status'), name: str(r, 'contact.name'), email: str(r, 'contact.email'), phone: str(r, 'contact.phone'), clientCompany: str(r, 'contact.companyName'), location: str(r, 'preferredLocation'), description: str(r, 'description') }),
  },
  payments: {
    title: 'Payments (GST)',
    model: () => InvoiceModel,
    dateField: 'paidAt',
    withCompany: true,
    columns: [['paidAt', 'Paid on'], ['number', 'Invoice no.'], ['company', 'Company'], ['billedTo', 'Billed to'], ['gstin', 'Buyer GSTIN'], ['currency', 'Currency'], ['taxable', 'Taxable'], ['cgst', 'CGST'], ['sgst', 'SGST'], ['igst', 'IGST'], ['total', 'Total'], ['payment', 'Razorpay payment']],
    row: (r, company) => ({ paidAt: str(r, 'paidAt'), number: str(r, 'number'), company, billedTo: str(r, 'billedTo.name'), gstin: str(r, 'billedTo.gstin'), currency: str(r, 'currency') || 'INR', taxable: money(r, 'taxable'), cgst: money(r, 'cgst'), sgst: money(r, 'sgst'), igst: money(r, 'igst'), total: money(r, 'total'), payment: str(r, 'razorpayPaymentId') }),
  },
  verifications: {
    title: 'Verified checks',
    model: () => VerificationModel,
    dateField: 'submittedAt',
    withCompany: true,
    columns: [['submittedAt', 'Sent'], ['company', 'Company'], ['status', 'Status'], ['legalName', 'Registered name'], ['gstin', 'GSTIN'], ['pan', 'PAN'], ['registration', 'Registration no.'], ['address', 'Address'], ['decidedAt', 'Decided on'], ['note', 'Note']],
    row: (r, company) => ({ submittedAt: str(r, 'submittedAt'), company, status: str(r, 'status'), legalName: str(r, 'legalName'), gstin: str(r, 'gstin'), pan: str(r, 'pan'), registration: str(r, 'registrationNumber'), address: str(r, 'address'), decidedAt: str(r, 'decidedAt'), note: str(r, 'reviewNote') }),
  },
  claims: {
    title: 'Ownership claims',
    model: () => ClaimModel,
    dateField: 'createdAt',
    withCompany: true,
    columns: [['createdAt', 'Sent'], ['company', 'Company'], ['status', 'Status'], ['name', 'Name'], ['email', 'Work email'], ['jobTitle', 'Job title'], ['phone', 'Phone'], ['decidedAt', 'Decided on'], ['note', 'Note']],
    row: (r, company) => ({ createdAt: str(r, 'createdAt'), company, status: str(r, 'status'), name: str(r, 'fullName'), email: str(r, 'workEmail'), jobTitle: str(r, 'jobTitle'), phone: str(r, 'phone'), decidedAt: str(r, 'decidedAt'), note: str(r, 'reviewNote') }),
  },
  blog: {
    title: 'Blog posts',
    model: () => BlogPostModel,
    dateField: 'createdAt',
    projection: { body: 0 },
    withCompany: true,
    columns: [['createdAt', 'Created'], ['title', 'Title'], ['kind', 'Type'], ['status', 'Status'], ['company', 'Company'], ['publishedAt', 'Published'], ['author', 'Author'], ['slug', 'Address']],
    row: (r, company) => ({ createdAt: str(r, 'createdAt'), title: str(r, 'title'), kind: str(r, 'kind'), status: str(r, 'status'), company, publishedAt: str(r, 'publishedAt'), author: str(r, 'authorName'), slug: str(r, 'slug') }),
  },
  activity: {
    title: 'Admin activity',
    model: () => AuditModel,
    dateField: 'at',
    columns: [['at', 'When'], ['actor', 'Admin'], ['method', 'Action'], ['route', 'What'], ['targetId', 'Record id'], ['detail', 'Details'], ['statusCode', 'Result']],
    row: (r) => ({ at: str(r, 'at'), actor: str(r, 'actor'), method: str(r, 'method'), route: str(r, 'route'), targetId: str(r, 'targetId'), detail: JSON.stringify(get(r, 'detail') ?? {}), statusCode: num(r, 'statusCode') }),
  },
};

async function companyNames(ids: Array<Types.ObjectId | null | undefined>): Promise<Map<string, string>> {
  const unique = [...new Set(ids.flatMap((id) => (id ? [id.toString()] : [])))];
  if (!unique.length) return new Map();
  const rows = await CompanyModel.find({ _id: { $in: unique } }, { name: 1 }).lean<Array<{ _id: Types.ObjectId; name: string }>>();
  return new Map(rows.map((row) => [row._id.toString(), row.name]));
}

function toAdminUser(row: User) {
  return {
    _id: row._id.toString(),
    email: row.email,
    firstName: row.firstName,
    lastName: row.lastName,
    accountType: row.accountType,
    status: row.status,
    // The hash itself never leaves this function.
    signIn: [...(row.passwordHash ? ['email'] : []), ...(row.identities ?? []).map((identity) => identity.provider)],
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    emailVerified: Boolean(row.emailVerifiedAt),
    createdAt: row.createdAt.toISOString(),
  };
}

function startOfIstDay(now: Date, daysBack: number): Date {
  const ist = new Date(now.getTime() + IST_OFFSET);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - daysBack) - IST_OFFSET);
}

function startOfIstMonth(now: Date, monthsBack: number): Date {
  const ist = new Date(now.getTime() + IST_OFFSET);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - monthsBack, 1) - IST_OFFSET);
}

function bucketsBetween(from: Date, to: Date, monthly: boolean): string[] {
  const buckets: string[] = [];
  const cursor = new Date(from.getTime() + IST_OFFSET);
  const end = new Date(to.getTime() + IST_OFFSET);
  while (cursor <= end && buckets.length < 400) {
    buckets.push(monthly ? cursor.toISOString().slice(0, 7) : cursor.toISOString().slice(0, 10));
    if (monthly) cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return buckets;
}
