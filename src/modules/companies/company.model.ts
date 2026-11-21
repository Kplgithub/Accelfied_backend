import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { HOURLY_RATES, TEAM_SIZES } from '../shared/constants.js';

/**
 * draft: a profile Accelfied prepared from the company's public website for a company invite. Hidden
 * everywhere and kept out of the review queue until the company sets its password; it then becomes pending.
 */
export const COMPANY_STATUSES = ['pending', 'published', 'rejected', 'suspended', 'draft'] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];

const locationSchema = new Schema(
  {
    city: { type: String, required: true },
    region: { type: String, default: '' },
    country: { type: String, required: true },
    countryCode: { type: String, required: true, uppercase: true, minlength: 2, maxlength: 2 },
  },
  { _id: false },
);

const serviceLineSchema = new Schema(
  {
    slug: { type: String, required: true },
    name: { type: String, required: true },
    percent: { type: Number, required: true, min: 1, max: 100 },
  },
  { _id: false },
);

const portfolioItemSchema = new Schema(
  {
    title: { type: String, required: true },
    description: { type: String, default: '' },
    imageUrl: { type: String, default: '' },
    url: { type: String, default: '' },
    serviceSlug: { type: String, default: '' },
  },
  { _id: true },
);

/** Aggregates derived from published reviews only. Never written by hand. */
const ratingSchema = new Schema(
  {
    average: { type: Number, default: 0 },
    count: { type: Number, default: 0 },
    quality: { type: Number, default: 0 },
    schedule: { type: Number, default: 0 },
    cost: { type: Number, default: 0 },
    willingToRefer: { type: Number, default: 0 },
    distribution: {
      1: { type: Number, default: 0 },
      2: { type: Number, default: 0 },
      3: { type: Number, default: 0 },
      4: { type: Number, default: 0 },
      5: { type: Number, default: 0 },
    },
  },
  { _id: false },
);

const teamMemberSchema = new Schema(
  {
    name: { type: String, required: true },
    role: { type: String, default: '' },
    photoUrl: { type: String, default: '' },
    linkedinUrl: { type: String, default: '' },
  },
  { _id: true },
);

const companySchema = new Schema(
  {
    slug: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true },
    tagline: { type: String, default: '', trim: true },
    description: { type: String, default: '' },
    logoUrl: { type: String, default: '' },
    website: { type: String, required: true, index: true },
    foundedYear: { type: Number },
    teamSize: { type: String, enum: TEAM_SIZES, required: true },
    hourlyRate: { type: String, enum: HOURLY_RATES, required: true },
    minProjectSize: { type: Number, required: true, min: 0 },
    headquarters: { type: locationSchema, required: true },
    locations: { type: [locationSchema], default: [] },
    services: { type: [serviceLineSchema], default: [] },
    industries: { type: [String], default: [] },
    clients: { type: [String], default: [] },
    portfolio: { type: [portfolioItemSchema], default: [] },
    /** People shown in the profile's Team section, in this order. */
    team: { type: [teamMemberSchema], default: [] },
    /** The company's own pages elsewhere. Empty strings are hidden. */
    socials: {
      linkedin: { type: String, default: '' },
      facebook: { type: String, default: '' },
      instagram: { type: String, default: '' },
      x: { type: String, default: '' },
      youtube: { type: String, default: '' },
    },
    contact: {
      email: { type: String, required: true, lowercase: true, trim: true },
      phone: { type: String, default: '' },
    },
    /** The account that created and manages this listing. */
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    applicant: {
      name: { type: String, required: true },
      email: { type: String, required: true, lowercase: true, trim: true },
      jobTitle: { type: String, default: '' },
    },
    status: { type: String, enum: COMPANY_STATUSES, default: 'pending', index: true },
    verified: { type: Boolean, default: false },
    rating: { type: ratingSchema, default: () => ({}) },
    /** Derived lookup keys, see buildSearchKeys. */
    searchKeys: { type: [String], default: [] },
    /** Bayesian-weighted score used for "recommended" ordering. */
    rankScore: { type: Number, default: 0 },
    publishedAt: { type: Date },
  },
  { timestamps: true },
);

// Directory queries filter on status plus service and/or country. Both live in
// arrays, and MongoDB cannot put two arrays in one compound index, so they are
// folded into `searchKeys` (see buildSearchKeys) and indexed together with each
// sort order.
const DIRECTORY_SORTS: Array<Record<string, -1>> = [
  { verified: -1, rankScore: -1 },
  { 'rating.average': -1, 'rating.count': -1 },
  { 'rating.count': -1 },
  { publishedAt: -1 },
];
for (const sort of DIRECTORY_SORTS) {
  companySchema.index({ status: 1, searchKeys: 1, ...sort, _id: -1 });
  companySchema.index({ status: 1, ...sort, _id: -1 });
}
companySchema.index({ name: 'text', tagline: 'text', description: 'text' }, { weights: { name: 10, tagline: 4, description: 1 }, name: 'company_text' });
// Admin search, charts and reports.
companySchema.index({ createdAt: -1 });

export type Company = InferSchemaType<typeof companySchema> & { _id: Types.ObjectId };
export const CompanyModel = model('Company', companySchema);

/**
 * Keys a company can be found by: `s:<service>`, `c:<country>` and every
 * `sc:<service>:<country>` pair. Must be rebuilt whenever services or
 * locations change.
 */
export function buildSearchKeys(services: Array<{ slug: string }>, locations: Array<{ countryCode: string }>): string[] {
  const countries = [...new Set(locations.map((location) => location.countryCode.toUpperCase()))];
  const keys = new Set<string>();
  for (const country of countries) keys.add(`c:${country}`);
  for (const service of services) {
    keys.add(`s:${service.slug}`);
    for (const country of countries) keys.add(`sc:${service.slug}:${country}`);
  }
  return [...keys];
}

export function searchKeyFor(service?: string, country?: string): string | undefined {
  if (service && country) return `sc:${service}:${country.toUpperCase()}`;
  if (service) return `s:${service}`;
  if (country) return `c:${country.toUpperCase()}`;
  return undefined;
}
