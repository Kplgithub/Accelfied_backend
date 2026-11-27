import { Schema, model } from 'mongoose';

/** Admin pages whose sidebar badge counts only what came in since the admin last opened the page. */
export const SEEN_SECTIONS = ['leads'] as const;
export type SeenSection = (typeof SEEN_SECTIONS)[number];

/**
 * When each admin last opened a page, so the sidebar badge clears once they have seen it.
 * One row per admin and page. It never changes a brief's own status (New, Replied, Closed).
 */
const adminSeenSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true },
    section: { type: String, required: true, enum: SEEN_SECTIONS },
    seenAt: { type: Date, required: true },
  },
  { timestamps: false, versionKey: false },
);
adminSeenSchema.index({ email: 1, section: 1 }, { unique: true });

export const AdminSeenModel = model('AdminSeen', adminSeenSchema);
