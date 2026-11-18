import { createHash } from 'node:crypto';
import { HttpError, notFound } from '../../lib/errors.js';

const badRequest = (message: string) => new HttpError(400, 'BAD_REQUEST', message);
import { BlogImageModel, IMAGE_TYPES, type BlogImage, type ImageType } from './blog-image.model.js';

export const MAX_IMAGE_BYTES = 1_500_000;

/** Stores blog images and serves them by name. */
export class BlogImageService {
  constructor(private readonly websiteUrl: string) {}

  /**
   * Saves an image and returns its public address. The name gets a short hash of the
   * bytes, so uploading a changed image gives a new address instead of a stale cached one.
   */
  async upload(input: { name: string; contentType: ImageType; base64: string }, actor: string): Promise<{ name: string; url: string; bytes: number }> {
    const data = Buffer.from(input.base64, 'base64');
    if (!data.length) throw badRequest('The image is empty.');
    if (data.length > MAX_IMAGE_BYTES) throw badRequest('Images can be at most 1.5 MB.');
    if (!matchesType(data, input.contentType)) throw badRequest('The file is not a valid image of that type.');
    const hash = createHash('sha256').update(data).digest('hex').slice(0, 10);
    const name = `${input.name}-${hash}.${IMAGE_TYPES[input.contentType]}`;
    await BlogImageModel.updateOne(
      { name },
      { $setOnInsert: { name, contentType: input.contentType, data, bytes: data.length, uploadedBy: actor } },
      { upsert: true },
    );
    return { name, url: `${this.websiteUrl.replace(/\/+$/, '')}/blog-images/${name}`, bytes: data.length };
  }

  async get(name: string): Promise<Pick<BlogImage, 'contentType' | 'data'>> {
    const image = await BlogImageModel.findOne({ name }, { contentType: 1, data: 1 }).lean<{ contentType: ImageType; data: Buffer | { buffer: Uint8Array } }>();
    if (!image) throw notFound('Image not found');
    // Lean reads return the BSON Binary wrapper, not a Buffer.
    const data = Buffer.isBuffer(image.data) ? image.data : Buffer.from(image.data.buffer);
    return { contentType: image.contentType, data };
  }
}

/** Checks the file's magic bytes, so only real images are stored and served. */
function matchesType(data: Buffer, type: ImageType): boolean {
  if (type === 'image/png') return data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (type === 'image/jpeg') return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  return data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP';
}
