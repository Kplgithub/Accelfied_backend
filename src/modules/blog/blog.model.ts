import { Schema, model, type Types } from 'mongoose';

/** article: our own writing. company-feature: a post about one company, by name. interview: a personal interview with someone at a company. */
export const POST_KINDS = ['article', 'company-feature', 'interview'] as const;
export type PostKind = (typeof POST_KINDS)[number];
export const POST_STATUSES = ['draft', 'published'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

const postSchema = new Schema(
  {
    slug: { type: String, required: true, unique: true },
    title: { type: String, required: true, trim: true },
    excerpt: { type: String, default: '', trim: true },
    /** Markdown: headings, paragraphs, lists, bold, italic, links and quotes. */
    body: { type: String, default: '' },
    coverUrl: { type: String, default: '' },
    kind: { type: String, enum: POST_KINDS, required: true },
    companyId: { type: Schema.Types.ObjectId, ref: 'Company' },
    interviewee: {
      name: { type: String, default: '' },
      role: { type: String, default: '' },
    },
    tags: { type: [String], default: [] },
    authorName: { type: String, default: 'Accelfied team' },
    seoTitle: { type: String, default: '' },
    seoDescription: { type: String, default: '' },
    status: { type: String, enum: POST_STATUSES, default: 'draft' },
    publishedAt: { type: Date },
    readMinutes: { type: Number, default: 1 },
    updatedBy: { type: String, default: '' },
  },
  { timestamps: true },
);
postSchema.index({ status: 1, publishedAt: -1, _id: -1 });
postSchema.index({ status: 1, kind: 1, publishedAt: -1, _id: -1 });
postSchema.index({ companyId: 1, status: 1, publishedAt: -1 });
postSchema.index({ updatedAt: -1 });

export interface BlogPost {
  _id: Types.ObjectId;
  slug: string;
  title: string;
  excerpt: string;
  body: string;
  coverUrl: string;
  kind: PostKind;
  companyId?: Types.ObjectId | null;
  interviewee: { name: string; role: string };
  tags: string[];
  authorName: string;
  seoTitle: string;
  seoDescription: string;
  status: PostStatus;
  publishedAt?: Date | null;
  readMinutes: number;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export const BlogPostModel = model('BlogPost', postSchema);
