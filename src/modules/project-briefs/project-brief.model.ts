import { Schema, model, type Types } from 'mongoose';
import { PROJECT_BUDGETS, TEAM_SIZES, TIMELINES } from '../shared/constants.js';

export const LOCATION_PREFERENCES = ['any', 'near', 'countries'] as const;
export type LocationPreference = (typeof LOCATION_PREFERENCES)[number];

/**
 * A client's step-by-step project brief. It is written once, edited on the
 * review screen, then sent to up to five matching companies (each gets a lead).
 */
const projectBriefSchema = new Schema(
  {
    clientUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    serviceSlug: { type: String, required: true },
    serviceName: { type: String, required: true },
    goal: { type: String, required: true },
    locationPreference: { type: String, enum: LOCATION_PREFERENCES, default: 'any' },
    /** ISO country codes when locationPreference is "countries", or the client's own country for "near". */
    countries: { type: [String], default: [] },
    nearCity: { type: String, default: '' },
    website: { type: String, default: '' },
    companyName: { type: String, default: '' },
    about: { type: String, default: '' },
    employees: { type: String, enum: [...TEAM_SIZES, ''], default: '' },
    budget: { type: String, enum: PROJECT_BUDGETS, required: true },
    timeline: { type: String, enum: TIMELINES, required: true },
    introduction: { type: String, default: '' },
    objectives: { type: [String], default: [] },
    deliverables: { type: [String], default: [] },
    questions: { type: [String], default: [] },
    additionalRequirements: { type: String, default: '' },
    status: { type: String, enum: ['draft', 'sent'], default: 'draft' },
    sentTo: {
      type: [
        new Schema(
          {
            companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
            leadId: { type: Schema.Types.ObjectId, ref: 'Lead' },
            sentAt: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    sentAt: { type: Date },
  },
  { timestamps: true },
);

projectBriefSchema.index({ clientUserId: 1, createdAt: -1 });

export interface ProjectBrief {
  _id: Types.ObjectId;
  clientUserId: Types.ObjectId;
  serviceSlug: string;
  serviceName: string;
  goal: string;
  locationPreference: LocationPreference;
  countries: string[];
  nearCity: string;
  website: string;
  companyName: string;
  about: string;
  employees: string;
  budget: (typeof PROJECT_BUDGETS)[number];
  timeline: (typeof TIMELINES)[number];
  introduction: string;
  objectives: string[];
  deliverables: string[];
  questions: string[];
  additionalRequirements: string;
  status: 'draft' | 'sent';
  sentTo: Array<{ companyId: Types.ObjectId; leadId?: Types.ObjectId | null; sentAt: Date }>;
  sentAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const ProjectBriefModel = model('ProjectBrief', projectBriefSchema);
