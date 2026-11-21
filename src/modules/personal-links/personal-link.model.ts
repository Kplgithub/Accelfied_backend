import { Schema, model, type Types } from 'mongoose';

/**
 * A short link an admin sends a company by hand (WhatsApp, their own email), so the
 * admin panel can show whether that company opened it. No email goes out from us.
 */
const personalLinkSchema = new Schema(
  {
    /** The readable part of the link: www.accelfied.com/join?ref=<ref>, made from the company name. */
    ref: { type: String, required: true, unique: true },
    companyName: { type: String, required: true, trim: true },
    /** Anything that helps the admin remember who got it: a person, a phone number. */
    note: { type: String, default: '', trim: true },
    /** WhatsApp number in international form, digits only (919829000000). Empty when not given. */
    phone: { type: String, default: '' },
    createdBy: { type: String, default: '' },
    /** Opens by people (link previews and bots left out). */
    clickCount: { type: Number, default: 0 },
    firstClickedAt: { type: Date },
    lastClickedAt: { type: Date },
  },
  { timestamps: true },
);
personalLinkSchema.index({ createdAt: -1 });
personalLinkSchema.index({ firstClickedAt: -1 }, { partialFilterExpression: { firstClickedAt: { $type: 'date' } } });

export interface PersonalLink {
  _id: Types.ObjectId;
  ref: string;
  companyName: string;
  note: string;
  phone?: string;
  createdBy: string;
  clickCount?: number;
  firstClickedAt?: Date | null;
  lastClickedAt?: Date | null;
  createdAt: Date;
}
export const PersonalLinkModel = model('PersonalLink', personalLinkSchema);
