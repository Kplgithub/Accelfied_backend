import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { AuthService } from '../auth/auth.service.js';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { CompanyService } from './company.service.js';
import { companyApplicationBody, listCompaniesQuery } from './company.schemas.js';

const PUBLIC_CACHE = 'public, max-age=30, stale-while-revalidate=300';

export const companyRoutes: FastifyPluginAsyncZod<{ companies: CompanyService; auth: AuthService }> = async (app, { companies, auth }) => {
  app.get('/companies', { schema: { querystring: listCompaniesQuery } }, async (request, reply) => {
    reply.header('cache-control', PUBLIC_CACHE);
    return companies.list(request.query);
  });

  app.get(
    '/companies/facets/countries',
    { schema: { querystring: z.object({ service: z.string().max(100).optional() }) } },
    async (request, reply) => {
      reply.header('cache-control', PUBLIC_CACHE);
      return { countries: await companies.countryFacets(request.query.service) };
    },
  );

  app.get('/companies/sitemap', async (_request, reply) => {
    reply.header('cache-control', 'public, max-age=3600');
    return { items: await companies.publishedSlugs() };
  });

  app.get('/stats', async (_request, reply) => {
    reply.header('cache-control', PUBLIC_CACHE);
    return companies.stats();
  });

  app.get(
    '/companies/:slug',
    { schema: { params: z.object({ slug: z.string().max(100) }) } },
    async (request, reply) => {
      reply.header('cache-control', PUBLIC_CACHE);
      return companies.getPublished(request.params.slug);
    },
  );

  app.post(
    '/companies/applications',
    {
      onRequest: requireAuth(auth),
      schema: { body: companyApplicationBody },
      config: { rateLimit: { max: 5, timeWindow: '10 minutes' } },
    },
    async (request, reply) => {
      const result = await companies.apply(request.body, currentAuth(request).user);
      return reply.code(201).send(result);
    },
  );
};
