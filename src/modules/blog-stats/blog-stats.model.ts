import { Schema, model, type Types } from 'mongoose';

/** Scroll milestones (percent of the post body) a read can reach. */
export const DEPTH_MARKS = [25, 50, 75, 100] as const;
/** Active reading time milestones, in seconds. */
export const TIME_MARKS = [10, 30, 60, 180, 300, 600] as const;
export const DEVICES = ['mobile', 'tablet', 'desktop'] as const;
export const SOURCES = ['direct', 'search', 'social', 'internal', 'other'] as const;

export type DepthMark = (typeof DEPTH_MARKS)[number];
export type TimeMark = (typeof TIME_MARKS)[number];
export type Device = (typeof DEVICES)[number];
export type Source = (typeof SOURCES)[number];

const counters = (keys: readonly (string | number)[], prefix = '') =>
  Object.fromEntries(keys.map((key) => [`${prefix}${key}`, { type: Number, default: 0 }]));

/**
 * One document per post per IST day. Reads are never stored one by one: the API
 * adds them up in memory and writes `$inc` updates in batches, so a busy post
 * costs a handful of writes a minute however many people read it.
 *
 * Every counter is additive, so ranges are just sums over days.
 */
const readDaySchema = new Schema(
  {
    postId: { type: Schema.Types.ObjectId, ref: 'BlogPost', required: true },
    /** IST calendar day, "YYYY-MM-DD". */
    day: { type: String, required: true },
    /** Page opens that were read in a visible tab. */
    views: { type: Number, default: 0 },
    /** Views from a browser that had never opened this post before. */
    readers: { type: Number, default: 0 },
    /** Seconds of active reading: tab visible and the reader not idle. */
    seconds: { type: Number, default: 0 },
    /** Views that reached each scroll milestone, keyed p25..p100. */
    depth: counters(DEPTH_MARKS, 'p'),
    /** Views that stayed at least this long, keyed s10..s600. */
    time: counters(TIME_MARKS, 's'),
    devices: counters(DEVICES),
    sources: counters(SOURCES),
  },
  { timestamps: false, versionKey: false },
);
readDaySchema.index({ postId: 1, day: 1 }, { unique: true });
readDaySchema.index({ day: 1, postId: 1 });

export interface BlogReadDay {
  _id: Types.ObjectId;
  postId: Types.ObjectId;
  day: string;
  views: number;
  readers: number;
  seconds: number;
  depth: Record<`p${DepthMark}`, number>;
  time: Record<`s${TimeMark}`, number>;
  devices: Record<Device, number>;
  sources: Record<Source, number>;
}

export const BlogReadDayModel = model('BlogReadDay', readDaySchema);
