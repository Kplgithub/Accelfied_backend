import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { CategoryService } from './category.service.js';

export const categoryRoutes: FastifyPluginAsyncZod<{ categories: CategoryService }> = async (app, { categories }) => {
  app.get('/categories', async (_request, reply) => {
    reply.header('cache-control', 'public, max-age=300, stale-while-revalidate=3600');
    return { groups: await categories.listGrouped() };
  });

  app.get(
    '/categories/:slug',
    { schema: { params: z.object({ slug: z.string().max(100) }) } },
    async (request, reply) => {
      reply.header('cache-control', 'public, max-age=300, stale-while-revalidate=3600');
      return categories.get(request.params.slug);
    },
  );
};
