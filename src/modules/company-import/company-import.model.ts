import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

export const IMPORT_RESULTS = ['created', 'duplicate', 'invalid'] as const;
export type ImportResult = (typeof IMPORT_RESULTS)[number];

const importLineSchema = new Schema(
  {
    line: { type: Number, required: true },
    name: { type: String, default: '' },
    website: { type: String, default: '' },
    result: { type: String, enum: IMPORT_RESULTS, required: true },
    message: { type: String, default: '' },
    companyId: { type: Schema.Types.ObjectId, ref: 'Company' },
    slug: { type: String, default: '' },
    /** Values the researcher guessed, for the admin to check. */
    estimated: { type: [String], default: [] },
    sources: { type: [String], default: [] },
  },
  { _id: false },
);

/** One bulk import run from the admin panel: who ran it and what happened to each line. */
const companyImportSchema = new Schema(
  {
    actor: { type: String, default: '' },
    publish: { type: Boolean, required: true },
    total: { type: Number, required: true },
    created: { type: Number, required: true },
    skipped: { type: Number, required: true },
    lines: { type: [importLineSchema], default: [] },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
companyImportSchema.index({ createdAt: -1 });
// Finds which import added a company (shown on that company's admin page later).
companyImportSchema.index({ 'lines.companyId': 1 }, { sparse: true });

export type CompanyImport = InferSchemaType<typeof companyImportSchema> & { _id: Types.ObjectId; createdAt: Date };
export const CompanyImportModel = model('CompanyImport', companyImportSchema);
