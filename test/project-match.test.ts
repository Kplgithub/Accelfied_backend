import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CompanyModel } from '../src/modules/companies/company.model.js';
import { readBrief } from '../src/modules/project-match/brief-reader.js';
import { ADMIN_KEY, applicationPayload, postApplication, setupApp, teardown } from './helpers.js';

let app: FastifyInstance;
const admin = { 'x-admin-key': ADMIN_KEY };

interface Matched {
  slug: string;
  name: string;
  city: string;
  verified: boolean;
  rating: { average: number; count: number };
  fit: number;
  reasons: string[];
}
interface Result {
  understood: { service: { slug: string; name: string } | null; city: string; state: string; industry: string; budget: string };
  companies: Matched[];
  browse: { service: string; city: string } | null;
}

async function company(name: string, host: string, overrides: Record<string, unknown>, publish = true) {
  const created = await postApplication(
    app,
    applicationPayload({ name, website: `https://${host}.example.com`, contactEmail: `hi@${host}.example.com`, applicant: { name: 'Owner', email: `owner@${host}.example.com` }, ...overrides }),
  );
  expect(created.statusCode).toBe(201);
  const { id, slug } = created.json<{ id: string; slug: string }>();
  if (publish) {
    const res = await app.inject({ method: 'PATCH', url: `/v1/admin/companies/${id}`, headers: admin, payload: { status: 'published' } });
    expect(res.statusCode).toBe(204);
  }
  return slug;
}

async function match(brief: string, limit?: number) {
  const res = await app.inject({ method: 'POST', url: '/v1/match', payload: { brief, ...(limit ? { limit } : {}) } });
  expect(res.statusCode).toBe(200);
  return res.json<Result>();
}

const at = (city: string, region: string) => ({ headquarters: { city, region, country: 'India', countryCode: 'IN' }, otherLocations: [] });

beforeAll(async () => {
  ({ app } = await setupApp());
  await company('Pune Clinic Apps', 'puneapps', { ...at('Pune', 'Maharashtra'), services: [{ slug: 'mobile-app-development', percent: 100 }], industries: ['Healthcare & medical'], minProjectSize: 1000 });
  await company('Pune Web House', 'puneweb', { ...at('Pune', 'Maharashtra'), services: [{ slug: 'web-development', percent: 100 }], minProjectSize: 1000 });
  await company('Mumbai Mobile Co', 'mumbaimobile', { ...at('Mumbai', 'Maharashtra'), services: [{ slug: 'mobile-app-development', percent: 80 }, { slug: 'web-development', percent: 20 }], minProjectSize: 25000 });
  await company('Chennai App Lab', 'chennaiapps', { ...at('Chennai', 'Tamil Nadu'), services: [{ slug: 'mobile-app-development', percent: 50 }, { slug: 'seo', percent: 50 }], minProjectSize: 1000 });
  await company('Bangalore Search', 'blrseo', { ...at('Bangalore', 'Karnataka'), services: [{ slug: 'seo', percent: 100 }], minProjectSize: 1000 });
  await company('Hidden Pune Apps', 'hiddenapps', { ...at('Pune', 'Maharashtra'), services: [{ slug: 'mobile-app-development', percent: 100 }] }, false);
  // Approved reviews are summed into `rating` by the review flow; set them directly for ranking.
  await CompanyModel.updateOne({ slug: 'mumbai-mobile-co' }, { $set: { 'rating.average': 4.8, 'rating.count': 12 } });
});

afterAll(async () => {
  await teardown(app);
});

describe('reading a brief', () => {
  it('picks out service, city, industry and budget', () => {
    const reading = readBrief('I need a mobile app for my clinic in Pune, budget ₹2 lakh');
    expect(reading.service).toBe('mobile-app-development');
    expect(reading.place?.city).toBe('Pune');
    expect(reading.industry).toBe('Healthcare & medical');
    expect(reading.budgetText).toBe('₹2 lakh');
    expect(reading.budgetUsd).toBeGreaterThan(2000);
  });

  it('prefers a named service over a loose hint and knows old city names', () => {
    const reading = readBrief('SEO for dental clinics in Bangalore, need more local leads, $1,500');
    expect(reading.service).toBe('seo');
    expect(reading.place).toMatchObject({ city: 'Bengaluru', spellings: expect.arrayContaining(['Bangalore']) });
    expect(reading.budgetUsd).toBe(1500);
  });

  it('reads a state when no city is named, and nothing from small talk', () => {
    expect(readBrief('CRM for our sales team in Gujarat').place).toMatchObject({ city: '', state: { name: 'Gujarat' } });
    expect(readBrief('hello there')).toMatchObject({ service: null, place: null, industry: null, budgetUsd: null });
  });
});

describe('POST /v1/match', () => {
  it('ranks companies in the city that offer the service first, with reasons, only published ones', async () => {
    const result = await match('I need a mobile app for my clinic in Pune, patients should book visits');
    expect(result.understood).toMatchObject({ service: { slug: 'mobile-app-development', name: 'Mobile App Development' }, city: 'Pune', state: 'Maharashtra', industry: 'Healthcare & medical' });
    expect(result.companies.map((c) => c.name)).toEqual(['Pune Clinic Apps', 'Mumbai Mobile Co', 'Chennai App Lab']);
    expect(result.companies[0]!.reasons).toEqual(['Offers Mobile App Development', 'Based in Pune', 'Works with healthcare']);
    expect(result.companies[0]!.fit).toBeGreaterThan(result.companies[1]!.fit);
    expect(result.companies.some((c) => c.name === 'Hidden Pune Apps')).toBe(false);
    expect(result.browse).toEqual({ service: 'mobile-app-development', city: 'pune' });
  });

  it('shows only real ratings: none when a company has no approved reviews', async () => {
    const result = await match('mobile app in Pune');
    const mumbai = result.companies.find((c) => c.name === 'Mumbai Mobile Co')!;
    expect(mumbai.rating).toEqual({ average: 4.8, count: 12 });
    expect(mumbai.reasons).toContain('12 approved reviews');
    expect(result.companies.find((c) => c.name === 'Pune Clinic Apps')!.rating).toEqual({ average: 0, count: 0 });
  });

  it('matches old city spellings stored on listings', async () => {
    const result = await match('SEO company in Bengaluru');
    expect(result.companies[0]).toMatchObject({ name: 'Bangalore Search', reasons: expect.arrayContaining(['Based in Bengaluru']) });
  });

  it('marks companies whose minimum project is above the budget as a weaker fit', async () => {
    const result = await match('mobile app, budget $5,000');
    const names = result.companies.map((c) => c.name);
    expect(names.indexOf('Mumbai Mobile Co')).toBeGreaterThan(names.indexOf('Pune Clinic Apps'));
    expect(result.companies.find((c) => c.name === 'Mumbai Mobile Co')!.reasons).not.toContain('Takes projects of your size');
  });

  it('returns an empty list when the brief names no service or place', async () => {
    const result = await match('please help me');
    expect(result).toEqual({ understood: { service: null, city: '', state: '', industry: '', budget: '' }, companies: [], browse: null });
  });

  it('rejects empty and over-long briefs', async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/match', payload: { brief: ' ' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/v1/match', payload: { brief: 'x'.repeat(601) } })).statusCode).toBe(400);
  });
});
