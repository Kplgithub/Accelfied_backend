import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

/** Where uploaded files live. Swap the driver (for example S3 or DigitalOcean Spaces) without touching callers. */
export interface FileStorage {
  /** Saves the file and returns its public URL. `key` is a relative path such as `logos/2026/11/abc.webp`. */
  put(key: string, body: Buffer, contentType: string): Promise<string>;
}

/**
 * Saves files on this server's disk. The API serves them under /uploads and
 * the website forwards its own /uploads path here, so files appear on the
 * website's domain. Keep the folder outside the deployed code so a deploy
 * never removes it.
 */
export class LocalStorage implements FileStorage {
  readonly root: string;

  constructor(
    root: string,
    private readonly publicBaseUrl: string,
  ) {
    this.root = resolve(root);
  }

  async put(key: string, body: Buffer): Promise<string> {
    const path = join(this.root, key);
    if (!path.startsWith(this.root)) throw new Error('Invalid storage key');
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body, { flag: 'wx' });
    return `${this.publicBaseUrl.replace(/\/+$/, '')}/${key}`;
  }
}

/** Keeps files in memory. For tests. */
export class MemoryStorage implements FileStorage {
  readonly files = new Map<string, { body: Buffer; contentType: string }>();

  async put(key: string, body: Buffer, contentType: string): Promise<string> {
    this.files.set(key, { body, contentType });
    return `https://files.test/${key}`;
  }
}
