import { Schema, model, type Types } from 'mongoose';

export const JOURNEY_SOURCES = ['invite', 'personal-link', 'search', 'referral', 'direct'] as const;
export type JourneySource = (typeof JOURNEY_SOURCES)[number];

export const JOURNEY_FLOWS = ['get-listed', 'project-brief', 'write-review', 'signup', 'get-a-quote'] as const;
export type JourneyFlow = (typeof JOURNEY_FLOWS)[number];

const journeyEventSchema = new Schema(
  {
    visitorId: { type: String, required: true, trim: true, maxlength: 80 },
    source: { type: String, enum: JOURNEY_SOURCES, required: true },
    flow: { type: String, enum: JOURNEY_FLOWS, required: true },
    step: { type: String, required: true, trim: true, maxlength: 60 },
    stepOrder: { type: Number, required: true, min: 1, max: 50 },
    stepLabel: { type: String, required: true, trim: true, maxlength: 120 },
    completed: { type: Boolean, default: false },
    path: { type: String, default: '', trim: true, maxlength: 200 },
  },
  { timestamps: true },
);

journeyEventSchema.index({ visitorId: 1, flow: 1, step: 1 }, { unique: true });
journeyEventSchema.index({ createdAt: -1 });
journeyEventSchema.index({ flow: 1, createdAt: -1 });
journeyEventSchema.index({ source: 1, createdAt: -1 });

export interface JourneyEvent {
  _id: Types.ObjectId;
  visitorId: string;
  source: JourneySource;
  flow: JourneyFlow;
  step: string;
  stepOrder: number;
  stepLabel: string;
  completed: boolean;
  path: string;
  createdAt: Date;
}

export const JourneyEventModel = model('JourneyEvent', journeyEventSchema);
