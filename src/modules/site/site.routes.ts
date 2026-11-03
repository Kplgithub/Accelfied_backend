import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { SiteService } from './site.service.js';

export const siteRoutes: FastifyPluginAsyncZod<{ site: SiteService }> = async (app, { site }) => {
  app.get('/site', async (_request, reply) => {
    reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    return site.settings();
  });

  app.get('/companies/featured', async (_request, reply) => {
    reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    return { items: await site.featured() };
  });
};
