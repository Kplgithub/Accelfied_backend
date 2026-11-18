import { Schema, model, type Types } from 'mongoose';

/** Share of work by client size. All zero means the company has not said. */
const clientFocusSchema = new Schema(
  {
    small: { type: Number, default: 0, min: 0, max: 100 },
    midmarket: { type: Number, default: 0, min: 0, max: 100 },
    enterprise: { type: Number, default: 0, min: 0, max: 100 },
  },
  { _id: false },
);

const awardSchema = new Schema(
  {
    title: { type: String, required: true, trim: true },
    url: { type: String, default: '' },
    year: { type: Number },
  },
  { _id: true },
);

const tierSchema = new Schema(
  {
    price: { type: Number, required: true, min: 0 },
    duration: { type: String, default: '' },
    summary: { type: String, default: '' },
  },
  { _id: false },
);

const featureSchema = new Schema(
  {
    label: { type: String, required: true, trim: true },
    /** One value per tier (small, medium, large). Empty means not included. */
    values: { type: [String], default: ['', '', ''] },
  },
  { _id: false },
);

const packageSchema = new Schema(
  {
    title: { type: String, required: true, trim: true },
    serviceSlug: { type: String, required: true },
    serviceName: { type: String, required: true },
    description: { type: String, default: '' },
    /** Always three: small, medium, large. Prices in USD. */
    tiers: { type: [tierSchema], default: [] },
    features: { type: [featureSchema], default: [] },
    status: { type: String, enum: ['published', 'hidden'], default: 'published' },
  },
  { _id: true, timestamps: true },
);

/**
 * Profile sections added after launch, kept beside the company document so the
 * listing model stays as it is. One document per company.
 */
const companyDetailsSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, unique: true },
    clientFocus: { type: clientFocusSchema, default: () => ({}) },
    awards: { type: [awardSchema], default: [] },
    packages: { type: [packageSchema], default: [] },
  },
  { timestamps: true },
);

export interface CompanyDetails {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  clientFocus: { small: number; midmarket: number; enterprise: number };
  awards: Array<{ _id: Types.ObjectId; title: string; url: string; year?: number | null }>;
  packages: Array<{
    _id: Types.ObjectId;
    title: string;
    serviceSlug: string;
    serviceName: string;
    description: string;
    tiers: Array<{ price: number; duration: string; summary: string }>;
    features: Array<{ label: string; values: string[] }>;
    status: 'published' | 'hidden';
    updatedAt?: Date;
  }>;
}

export const CompanyDetailsModel = model('CompanyDetails', companyDetailsSchema, 'companydetails');
