import { Schema, model, type Types } from 'mongoose';

export const CONTACT_TOPICS = ['general', 'reviews', 'listing', 'verified', 'billing', 'partnership', 'press', 'other'] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number];

export const CONTACT_STATUSES = ['new', 'done'] as const;
export type ContactStatus = (typeof CONTACT_STATUSES)[number];

/** A message sent through the website's contact page. */
const contactMessageSchema = new Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: { type: String, default: '' },
    company: { type: String, default: '' },
    topic: { type: String, enum: CONTACT_TOPICS, required: true },
    message: { type: String, required: true },
    status: { type: String, enum: CONTACT_STATUSES, default: 'new' },
    ipHash: { type: String, default: '' },
  },
  { timestamps: true },
);
contactMessageSchema.index({ status: 1, createdAt: -1 });

export interface ContactMessage {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone: string;
  company: string;
  topic: ContactTopic;
  message: string;
  status: ContactStatus;
  createdAt: Date;
}
export const ContactMessageModel = model('ContactMessage', contactMessageSchema);
