import { Schema, model, type Types } from 'mongoose';

/** Counters for one company on one IST day. Only ever changed with `$inc`. */
const companyStatDaySchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    /** IST calendar day, "YYYY-MM-DD". */
    day: { type: String, required: true },
    /** Times the company appeared in a directory or search list. */
    impressions: { type: Number, default: 0 },
    /** Profile page opens. */
    views: { type: Number, default: 0 },
    /** Clicks on "Visit website". */
    websiteClicks: { type: Number, default: 0 },
  },
  { versionKey: false },
);
companyStatDaySchema.index({ companyId: 1, day: 1 }, { unique: true });

export interface CompanyStatDay {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  day: string;
  impressions: number;
  views: number;
  websiteClicks: number;
}
export const CompanyStatDayModel = model('CompanyStatDay', companyStatDaySchema);

/**
 * Per page counters for one company on one IST day: how often it was shown on
 * a list page, the sum of its positions there (to average later), and how many
 * profile opens came from that page.
 */
const companyPageDaySchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    day: { type: String, required: true },
    /** Site path without query, for example "/agencies/web-development/india/jaipur". */
    page: { type: String, required: true },
    impressions: { type: Number, default: 0 },
    positionSum: { type: Number, default: 0 },
    views: { type: Number, default: 0 },
  },
  { versionKey: false },
);
companyPageDaySchema.index({ companyId: 1, day: 1, page: 1 }, { unique: true });

export interface CompanyPageDay {
  _id: Types.ObjectId;
  companyId: Types.ObjectId;
  day: string;
  page: string;
  impressions: number;
  positionSum: number;
  views: number;
}
export const CompanyPageDayModel = model('CompanyPageDay', companyPageDaySchema);
