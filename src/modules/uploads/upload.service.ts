import { randomBytes } from 'node:crypto';
import sharp, { type Sharp } from 'sharp';
import { HttpError } from '../../lib/errors.js';
import type { FileStorage } from '../../lib/storage.js';

export const UPLOAD_KINDS = ['logo', 'portfolio', 'team'] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

/** Largest file accepted before processing. */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'heif']);

/** How each kind is resized. Logos and team photos are small squares; portfolio images keep their shape. */
const SIZES: Record<UploadKind, { width: number; height: number; fit: 'cover' | 'inside' }> = {
  logo: { width: 400, height: 400, fit: 'inside' },
  team: { width: 400, height: 400, fit: 'cover' },
  portfolio: { width: 1600, height: 1200, fit: 'inside' },
};

/**
 * Turns an uploaded picture into a small, safe WebP file. Re-encoding strips
 * anything hidden in the original (scripts in SVG, location data in photos),
 * and only real images get through.
 */
export class UploadService {
  constructor(private readonly storage: FileStorage) {}

  async saveImage(input: Buffer, kind: UploadKind): Promise<{ url: string; width: number; height: number }> {
    let image: Sharp;
    let format: string | undefined;
    try {
      image = sharp(input, { limitInputPixels: 40_000_000, animated: false, failOn: 'error' });
      format = (await image.metadata()).format;
    } catch {
      throw new HttpError(400, 'VALIDATION_ERROR', 'This file is not a picture we can read. Use a JPG, PNG or WebP image.');
    }
    if (!format || !ACCEPTED_FORMATS.has(format)) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Use a JPG, PNG or WebP image.');
    }
    const size = SIZES[kind];
    const { data, info } = await image
      .rotate()
      .resize({ width: size.width, height: size.height, fit: size.fit, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });

    const now = new Date();
    const key = `${kind}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomBytes(12).toString('hex')}.webp`;
    const url = await this.storage.put(key, data, 'image/webp');
    return { url, width: info.width, height: info.height };
  }
}
