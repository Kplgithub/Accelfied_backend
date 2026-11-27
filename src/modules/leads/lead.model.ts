import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { PROJECT_BUDGETS, TIMELINES } from '../shared/constants.js';

export const LEAD_STATUSES = ['new', 'contacted', 'closed', 'spam'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

const leadSchema = new Schema(
  {
    /** Set when the request is addressed to one company from its profile. */
    companyId: { type: Schema.Types.ObjectId, ref: 'Company' },
    /** The signed-in account that sent the request. */
    clientUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    serviceSlug: { type: String, required: true },
    serviceName: { type: String, required: true },
    budget: { type: String, enum: PROJECT_BUDGETS, required: true },
    timeline: { type: String, enum: TIMELINES, required: true },
    description: { type: String, required: true },
    preferredLocation: { type: String, default: '' },
    contact: {
      name: { type: String, required: true },
      email: { type: String, required: true, lowercase: true, trim: true },
      phone: { type: String, default: '' },
      companyName: { type: String, default: '' },
    },
    status: { type: String, enum: LEAD_STATUSES, default: 'new' },
    /** The client-company conversation this brief opened, for replying inside Accelfied. */
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation' },
    /** Came after a free company used its free briefs: saved, but readable only on the Verified plan. */
    locked: { type: Boolean, default: false },
    ipHash: { type: String, default: '' },
  },
  { timestamps: true },
);

leadSchema.index({ status: 1, createdAt: -1 });
// Admin charts and reports read by creation date.
leadSchema.index({ createdAt: -1 });
leadSchema.index({ companyId: 1, createdAt: -1 });
leadSchema.index({ 'contact.email': 1, createdAt: -1 });
leadSchema.index({ clientUserId: 1, createdAt: -1 });

export type Lead = InferSchemaType<typeof leadSchema> & { _id: Types.ObjectId; createdAt: Date };
export const LeadModel = model('Lead', leadSchema);
