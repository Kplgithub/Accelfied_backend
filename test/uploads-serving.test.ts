import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import { setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
let services: Services;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'accelfied-uploads-'));
  await mkdir(join(dir, 'logo'), { recursive: true });
  await writeFile(join(dir, 'logo', 'a.webp'), Buffer.from('RIFF'));
  ({ app, services } = await setupApp({ uploadsDir: dir }));
});

afterAll(async () => {
  await teardown(app, services);
  await rm(dir, { recursive: true, force: true });
});

describe('serving uploaded pictures', () => {
  it('lets the vendor and client dashboards (other subdomains) show them', async () => {
    const res = await app.inject({ method: 'GET', url: '/uploads/logo/a.webp' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-site');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toContain('immutable');
  });

  it('keeps the stricter policy on the API itself', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
  });
});
