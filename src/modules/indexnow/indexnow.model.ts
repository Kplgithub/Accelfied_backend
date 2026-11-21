import { Schema, model } from 'mongoose';

/** Every address already sent to IndexNow, keyed by the full URL, with when it was last sent. */
const sentUrlSchema = new Schema(
  {
    _id: { type: String, required: true },
    submittedAt: { type: Date, required: true },
  },
  { versionKey: false },
);

export interface IndexNowSentUrl {
  _id: string;
  submittedAt: Date;
}

export const IndexNowUrlModel = model('IndexNowUrl', sentUrlSchema, 'indexnow_urls');

/**
 * One row per job: the `lease` row says which API process runs the job right now (so two
 * processes never send the same URLs), and each source keeps how far it has read.
 */
const stateSchema = new Schema(
  {
    _id: { type: String, required: true },
    /** Changes source: the (updatedAt, _id) of the last row already handled. */
    at: { type: Date },
    lastId: { type: String },
    /** Sitemap source: when the sitemaps were last read. */
    checkedAt: { type: Date },
    /** Lease row. */
    owner: { type: String },
    leaseUntil: { type: Date },
  },
  { versionKey: false },
);

export interface IndexNowState {
  _id: string;
  at?: Date;
  lastId?: string;
  checkedAt?: Date;
  owner?: string;
  leaseUntil?: Date;
}

export const IndexNowStateModel = model('IndexNowState', stateSchema, 'indexnow_state');
