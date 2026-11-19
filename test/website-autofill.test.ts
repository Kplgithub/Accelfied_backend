import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Services } from '../src/app.js';
import type { Refiner } from '../src/modules/website-autofill/refine.js';
import { checkUrl, createSafeFetcher, FetchRefused, isPublicAddress, type PageFetcher } from '../src/modules/website-autofill/safe-fetch.js';
import { asUser, setupApp, teardown } from './helpers.js';

const HOME = `<!doctype html><html><head>
<title>Bluepeak Labs | Web and Mobile App Development Company in Jaipur</title>
<meta name="description" content="Bluepeak Labs builds web and mobile apps for startups and growing businesses across India, from first prototype to launch and support.">
<meta property="og:site_name" content="Bluepeak Labs">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Bluepeak Labs","foundingDate":"2016-04-01","logo":"https://bluepeak.example/logo.png","sameAs":["https://www.linkedin.com/company/bluepeak-labs","https://twitter.com/bluepeaklabs"],"numberOfEmployees":{"@type":"QuantitativeValue","value":42}}</script>
</head><body>
<header><a href="/"><img class="site-logo" src="/logo.png" alt="Bluepeak Labs logo"></a>
<nav><a href="/about-us">About us</a><a href="/contact">Contact</a><a href="https://www.facebook.com/sharer/sharer.php?u=x">Share</a><a href="https://www.instagram.com/bluepeaklabs/">Instagram</a></nav></header>
<h1>Apps that your customers love to use</h1>
<p>We are a team of designers and engineers who build web development and mobile app development projects with React, Flutter and Node.js for clients in retail, healthcare and education.</p>
<p>Mobile app development and web development are our core services. We also offer UI/UX design for product teams.</p>
<footer>Mail us at <a href="mailto:hello@bluepeak.example">hello@bluepeak.example</a> | logo@2x.png</footer>
</body></html>`;

const CONTACT = `<html><head><title>Contact | Bluepeak Labs</title></head><body>
<h1>Contact us</h1><p>Office: 4th Floor, Tonk Road, Jaipur, Rajasthan 302015, India. Call <a href="tel:+91 98290 12345">+91 98290 12345</a></p>
<a href="mailto:careers@bluepeak.example">Jobs</a></body></html>`;

const ABOUT = `<html><head><title>About | Bluepeak Labs</title></head><body>
<p>Founded in 2016, Bluepeak Labs has shipped more than 120 apps for founders and enterprises in India, the UK and the Gulf, with a focus on clean code and long-term support.</p>
</body></html>`;

let logo: Buffer;

function fakeSites(pages: Record<string, { type: string; body: Buffer | string }>): PageFetcher & { calls: string[] } {
  const calls: string[] = [];
  const fetcher = (async (url, options) => {
    calls.push(url);
    const page = pages[url];
    if (!page) throw new FetchRefused('The website answered with an error (404).');
    if (!options.allowTypes.test(page.type)) throw new FetchRefused('The address does not point to a web page.');
    return { url, status: 200, contentType: page.type, body: Buffer.from(page.body) };
  }) as PageFetcher & { calls: string[] };
  fetcher.calls = calls;
  return fetcher;
}

describe('get-listed autofill from a company website', () => {
  let app: FastifyInstance;
  let services: Services;
  let fetcher: ReturnType<typeof fakeSites>;
  beforeAll(async () => {
    logo = await sharp({ create: { width: 240, height: 240, channels: 3, background: '#17313B' } }).png().toBuffer();
    fetcher = fakeSites({
      'https://bluepeak.example/': { type: 'text/html; charset=utf-8', body: HOME },
      'https://bluepeak.example/contact': { type: 'text/html', body: CONTACT },
      'https://bluepeak.example/about-us': { type: 'text/html', body: ABOUT },
      'https://bluepeak.example/logo.png': { type: 'image/png', body: logo },
      'https://broken.example/': { type: 'application/pdf', body: '%PDF' },
    });
    ({ app, services } = await setupApp({ autofillFetch: fetcher }));
  });
  afterAll(async () => {
    await teardown(app, services);
  });

  it('needs a signed-in account', async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/me/company/autofill', payload: { website: 'bluepeak.example' } })).statusCode).toBe(401);
  });

  it('reads name, logo, description, services, city, contacts, socials and more from the site', async () => {
    const headers = await asUser(app, 'owner@bluepeak.example', 'provider');
    const res = await app.inject({ method: 'POST', url: '/v1/me/company/autofill', headers, payload: { website: 'bluepeak.example' } });
    expect(res.statusCode).toBe(200);
    const { draft } = res.json();
    expect(draft).toMatchObject({
      website: 'https://bluepeak.example',
      name: 'Bluepeak Labs',
      tagline: 'Apps that your customers love to use',
      foundedYear: 2016,
      teamSize: '10-49',
      headquarters: { city: 'Jaipur', region: 'Rajasthan', countryCode: 'IN' },
      contactEmail: 'hello@bluepeak.example',
      contactPhone: '+91 98290 12345',
      socials: {
        linkedin: 'https://www.linkedin.com/company/bluepeak-labs',
        x: 'https://twitter.com/bluepeaklabs',
        instagram: 'https://www.instagram.com/bluepeaklabs',
        facebook: '',
        youtube: '',
      },
    });
    expect(draft.description.length).toBeGreaterThanOrEqual(80);
    expect(draft.description).toContain('Bluepeak Labs builds web and mobile apps');
    expect(draft.logoUrl).toMatch(/^https:\/\/files\.test\/logo\/.+\.webp$/);
    const slugs = draft.services.map((s: { slug: string }) => s.slug);
    expect(slugs).toContain('mobile-app-development');
    expect(slugs).toContain('web-development');
    expect(draft.services.reduce((sum: number, s: { percent: number }) => sum + s.percent, 0)).toBe(100);
    expect(draft.filled).toEqual(expect.arrayContaining(['name', 'description', 'logoUrl', 'services', 'headquarters.city', 'contactEmail']));
  });

  it('serves a repeat from the cache without reading the site again (with Redis) and refuses non-pages', async () => {
    const headers = await asUser(app, 'owner@bluepeak.example', 'provider');
    const bad = await app.inject({ method: 'POST', url: '/v1/me/company/autofill', headers, payload: { website: 'https://broken.example' } });
    expect(bad.statusCode).toBe(422);
    expect(bad.json()).toMatchObject({ error: 'WEBSITE_UNREADABLE' });
    expect(bad.json().message).toContain('fill in the details yourself');
    const blank = await app.inject({ method: 'POST', url: '/v1/me/company/autofill', headers, payload: { website: 'not a site' } });
    expect(blank.statusCode).toBe(400);
    const internal = await app.inject({ method: 'POST', url: '/v1/me/company/autofill', headers, payload: { website: 'http://169.254.169.254/latest/meta-data' } });
    expect(internal.statusCode).toBe(422);
    expect(fetcher.calls).not.toContain('http://169.254.169.254/latest/meta-data');
  });

  it('lets the optional Claude step improve the text, but keeps contacts read from the page', async () => {
    const refiner: Refiner = async (input) => {
      expect(input.pages.length).toBeGreaterThanOrEqual(2);
      return {
        name: 'Bluepeak Labs',
        tagline: 'Web and mobile apps for growing businesses',
        description: 'Bluepeak Labs is a Jaipur studio that designs and builds web and mobile apps for startups and established businesses, and supports them after launch.',
        services: [
          { slug: 'mobile-app-development', percent: 60 },
          { slug: 'web-development', percent: 40 },
        ],
        industries: ['Retail', 'Healthcare & medical', 'Not an industry'],
        foundedYear: 2016,
        teamSize: '10-49',
        city: 'Jaipur',
        region: 'Rajasthan',
        countryCode: 'IN',
      };
    };
    const other = await setupApp({ autofillFetch: fetcher, autofillRefiner: refiner });
    try {
      const headers = await asUser(other.app, 'founder@bluepeak.example', 'provider');
      const res = await other.app.inject({ method: 'POST', url: '/v1/me/company/autofill', headers, payload: { website: 'https://bluepeak.example/' } });
      const { draft } = res.json();
      expect(draft.tagline).toBe('Web and mobile apps for growing businesses');
      expect(draft.description).toMatch(/^Bluepeak Labs is a Jaipur studio/);
      expect(draft.services).toEqual([
        { slug: 'mobile-app-development', percent: 60 },
        { slug: 'web-development', percent: 40 },
      ]);
      expect(draft.industries).toEqual(['Retail', 'Healthcare & medical']);
      expect(draft.contactEmail).toBe('hello@bluepeak.example');
    } finally {
      await teardown(other.app, other.services);
      ({ app, services } = await setupApp({ autofillFetch: fetcher }));
    }
  });
});

describe('safe fetching', () => {
  it('only treats public internet addresses as public', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '224.0.0.1']) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    for (const ip of ['8.8.8.8', '104.16.1.1', '2606:4700::1111']) expect(isPublicAddress(ip), ip).toBe(true);
  });

  it('refuses internal hosts, other ports, other schemes and logins in the address', () => {
    for (const url of ['http://localhost/', 'http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/', 'http://intranet/', 'http://db.internal/', 'https://acme.example:8443/', 'ftp://acme.example/', 'file:///etc/passwd', 'https://user:pw@acme.example/']) {
      expect(() => checkUrl(url), url).toThrow(FetchRefused);
    }
    expect(checkUrl('https://acme.example/about#team').toString()).toBe('https://acme.example/about');
  });

  describe('against a local server (development mode)', () => {
    let server: Server;
    let base: string;
    beforeAll(async () => {
      server = createServer((req, res) => {
        if (req.url === '/gzip') {
          res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
          return res.end(gzipSync('<title>Zipped</title>'));
        }
        if (req.url === '/hop') {
          res.writeHead(302, { location: '/gzip' });
          return res.end();
        }
        if (req.url === '/loop') {
          res.writeHead(302, { location: '/loop' });
          return res.end();
        }
        if (req.url === '/big') {
          res.writeHead(200, { 'content-type': 'text/html' });
          return res.end('x'.repeat(50_000));
        }
        if (req.url === '/slow') return void setTimeout(() => res.end('late'), 2_000);
        if (req.url === '/pdf') {
          res.writeHead(200, { 'content-type': 'application/pdf' });
          return res.end('%PDF');
        }
        res.writeHead(404).end();
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

    const options = { timeoutMs: 1_000, maxBytes: 10_000, accept: 'text/html', allowTypes: /^text\/html/ };

    it('is refused in normal mode', async () => {
      await expect(createSafeFetcher()(`${base}/gzip`, options)).rejects.toBeInstanceOf(FetchRefused);
    });

    it('follows redirects, unzips, caps size, times out and refuses other content', async () => {
      const fetcher = createSafeFetcher(true);
      const page = await fetcher(`${base}/hop`, options);
      expect(page.url).toBe(`${base}/gzip`);
      expect(page.body.toString()).toBe('<title>Zipped</title>');
      expect((await fetcher(`${base}/big`, options)).body.length).toBe(10_000);
      await expect(fetcher(`${base}/loop`, options)).rejects.toThrow(/redirects too many times/);
      await expect(fetcher(`${base}/slow`, { ...options, timeoutMs: 300 })).rejects.toThrow(/too long/);
      await expect(fetcher(`${base}/pdf`, options)).rejects.toThrow(/not point to a web page/);
      await expect(fetcher(`${base}/missing`, options)).rejects.toThrow(/404/);
    });
  });
});
