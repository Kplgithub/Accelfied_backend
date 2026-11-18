#!/usr/bin/env node
/**
 * Runs in GitHub Actions before publishing: collects each post's images next to it, so the
 * server never needs to reach the image host.
 *   node scripts/blog-fetch-images.mjs <out dir> post1.json post2.json ...
 *
 * A post can name:
 *   "coverSource": "https://..." or "coverFile": "content/blog/images/x.png"   -> <out>/<post>.json.cover
 *   "images": { "<key>": { "source": "https://..." } or { "file": "content/..." } }
 *                                                                              -> <out>/<post>.json.img-<key>
 * In the body, an in-body image is written as ![Alt text]({{img:<key>}}).
 */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

const [out, ...files] = process.argv.slice(2);
await mkdir(out, { recursive: true });
let failed = 0;

async function fetchTo(target, { source, file }) {
  if (file) return copyFile(file, target);
  const res = await fetch(source, { redirect: 'follow', signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`download ${res.status}`);
  await writeFile(target, Buffer.from(await res.arrayBuffer()));
}

for (const file of files) {
  const post = JSON.parse(await readFile(file, 'utf8'));
  const base = join(out, basename(file));
  const jobs = [];
  if (post.coverSource || post.coverFile) jobs.push([`${base}.cover`, { source: post.coverSource, file: post.coverFile }]);
  for (const [key, image] of Object.entries(post.images ?? {})) jobs.push([`${base}.img-${key}`, image]);
  for (const [target, image] of jobs) {
    try {
      await fetchTo(target, image);
      console.log(`IMAGE ${basename(target)}`);
    } catch (error) {
      failed += 1;
      console.error(`IMAGE FAILED ${basename(target)}: ${error.message}`);
    }
  }
}
if (failed) process.exit(1);
