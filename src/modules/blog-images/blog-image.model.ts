import { Schema, model } from 'mongoose';

export const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const;
export type ImageType = keyof typeof IMAGE_TYPES;

/**
 * An image used by a blog post (cover or in-body). Covers are small (about 50-300 KB),
 * so they live in MongoDB next to the post and are served with a year-long cache:
 * a name is never reused for different bytes, so browsers and CDNs can keep them forever.
 */
const blogImageSchema = new Schema(
  {
    name: { type: String, required: true, unique: true },
    contentType: { type: String, enum: Object.keys(IMAGE_TYPES), required: true },
    data: { type: Buffer, required: true },
    bytes: { type: Number, required: true },
    uploadedBy: { type: String, default: '' },
  },
  { timestamps: true },
);

export interface BlogImage {
  name: string;
  contentType: ImageType;
  data: Buffer;
  bytes: number;
  uploadedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export const BlogImageModel = model('BlogImage', blogImageSchema);
