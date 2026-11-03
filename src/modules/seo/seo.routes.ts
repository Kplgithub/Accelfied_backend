import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { SeoService } from './seo.service.js';

const SEO_CACHE = 'public, max-age=600, stale-while-revalidate=3600';

export const seoRoutes: FastifyPluginAsyncZod<{ seo: SeoService }> = async (app, { seo }) => {
  app.get('/seo/places', async (_request, reply) => {
    reply.header('cache-control', SEO_CACHE);
    return { items: await seo.servicePlaces() };
  });

  app.get(
    '/seo/sitemap/companies',
    { schema: { querystring: z.object({ page: z.coerce.number().int().min(0).max(100_000).default(0) }) } },
    async (request, reply) => {
      reply.header('cache-control', SEO_CACHE);
      return seo.sitemapCompanies(request.query.page);
    },
  );
};
