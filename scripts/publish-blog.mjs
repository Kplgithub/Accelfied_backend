#!/usr/bin/env node
/**
 * Publishes blog posts from JSON files through the admin API, on the server itself.
 * Run by .github/workflows/publish-blog.yml:
 *   node --env-file=.env publish-blog.mjs post1.json post2.json ...
 *
 * Each JSON file holds the admin post body (title, slug, excerpt, body, coverUrl, kind, tags, ...).
 * A post whose slug already exists is left alone, so admin edits are never overwritten,
 * unless the file sets "update": true.
 *
 * Images (see blog-fetch-images.mjs): <post file>.cover becomes the coverUrl, and each
 * <post file>.img-<key> replaces {{img:<key>}} in the body. All are uploaded to /admin/blog-images. It always prints every existing post first, so the
 * next run can avoid repeating a topic.
 */
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const port = process.env.PORT || '4000';
const key = process.env.ADMIN_API_KEY;
const site = (process.env.WEBSITE_URL || '').replace(/\/+$/, '');
if (!key) throw new Error('ADMIN_API_KEY is not set');
const api = `http://127.0.0.1:${port}/v1`;
const headers = { 'content-type': 'application/json', 'x-admin-key': key, 'x-admin-actor': 'blog-publisher' };

async function call(method, path, body) {
  const res = await fetch(`${api}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 500)}`);
  return json;
}

function imageType(bytes) {
  if (bytes[0] === 0x89 && bytes.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

async function allPosts() {
  const posts = [];
  for (let page = 1; page < 200; page += 1) {
    const data = await call('GET', `/admin/blog?page=${page}&limit=50`);
    const items = data.items ?? data.data ?? [];
    posts.push(...items);
    if (items.length < 50) break;
  }
  return posts;
}

console.log(`SITE ${site || '(WEBSITE_URL not set)'}`);
// Location pages that exist (a city page only exists once a company there offers the service),
// so posts can link to pages that are live.
try {
  const res = await fetch(`${api}/seo/places`);
  const places = await res.json();
  const list = Array.isArray(places) ? places : (places.items ?? []);
  for (const p of list) console.log(`PLACE ${p.service}/${p.countrySlug ?? p.countryCode}${p.citySlug ? '/' + p.citySlug : ''} companies=${p.companies}`);
} catch (error) {
  console.log(`PLACES unavailable: ${error.message}`);
}
const existing = await allPosts();
console.log(`EXISTING_POSTS ${existing.length}`);
for (const p of existing) console.log(`EXISTING ${p.status}\t${p.slug}\t${p.title}`);
const bySlug = new Map(existing.map((p) => [p.slug, p]));

let failed = 0;
for (const file of process.argv.slice(2)) {
  try {
    const { update = false, coverSource, coverFile, images, ...post } = JSON.parse(await readFile(file, 'utf8'));
    const current = bySlug.get(post.slug);
    if (current && !update) {
      console.log(`SKIPPED ${post.slug} (already exists)`);
      continue;
    }
    if (existsSync(`${file}.cover`)) {
      const bytes = await readFile(`${file}.cover`);
      const contentType = imageType(bytes);
      if (!contentType) throw new Error('cover is not a PNG, JPEG or WebP image');
      const image = await call('POST', '/admin/blog-images', { name: post.slug, contentType, base64: bytes.toString('base64') });
      post.coverUrl = image.url;
      console.log(`COVER ${post.slug} ${image.url} (${image.bytes} bytes)`);
    }
    // In-body images: ![Alt]({{img:key}}) becomes ![Alt](<uploaded url>).
    for (const key of new Set([...(post.body ?? '').matchAll(/\{\{img:([a-z0-9-]+)\}\}/g)].map((m) => m[1]))) {
      if (!existsSync(`${file}.img-${key}`)) throw new Error(`image "${key}" is used in the body but was not provided`);
      const bytes = await readFile(`${file}.img-${key}`);
      const contentType = imageType(bytes);
      if (!contentType) throw new Error(`image "${key}" is not a PNG, JPEG or WebP image`);
      const image = await call('POST', '/admin/blog-images', { name: `${post.slug}-${key}`.slice(0, 100), contentType, base64: bytes.toString('base64') });
      post.body = post.body.replaceAll(`{{img:${key}}}`, image.url);
      console.log(`IMAGE ${post.slug} ${key} ${image.url} (${image.bytes} bytes)`);
    }
    const result = current ? await call('PATCH', `/admin/blog/${current._id}`, post) : await call('POST', '/admin/blog', post);
    console.log(`${current ? 'UPDATED' : 'PUBLISHED'} ${result.slug} ${site}/blog/${result.slug}`);
  } catch (error) {
    failed += 1;
    console.error(`FAILED ${file}: ${error.message}`);
  }
}
// Check the newest published posts load on the live site.
const recent = (await allPosts()).filter((p) => p.status === 'published').slice(0, 10);
for (const p of recent) {
  const url = `${site}/blog/${p.slug}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    const html = await res.text();
    console.log(`LIVE ${res.status} ${html.includes(p.title.slice(0, 30)) ? 'title-ok' : 'title-missing'} ${url}`);
  } catch (error) {
    console.log(`LIVE error ${url}: ${error.message}`);
  }
}
if (failed) process.exit(1);
