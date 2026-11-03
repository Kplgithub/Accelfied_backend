import { Schema, model, type InferSchemaType } from 'mongoose';

const categorySchema = new Schema(
  {
    slug: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    group: { type: String, required: true },
    groupSlug: { type: String, required: true },
    description: { type: String, default: '' },
    popular: { type: Boolean, default: false },
    order: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

categorySchema.index({ active: 1, groupSlug: 1, order: 1 });

export type Category = InferSchemaType<typeof categorySchema>;
export const CategoryModel = model('Category', categorySchema);
