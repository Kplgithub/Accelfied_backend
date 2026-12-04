import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { HomeCategoriesService } from './home-categories.service.js';

/** Public: the home page "top rated" tabs across many service categories. */
export const homeCategoriesRoutes: FastifyPluginAsyncZod<{ categories: HomeCategoriesService }> = async (app, { categories }) => {
  app.get('/home/top-categories', async (_request, reply) => {
    reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    return categories.list();
  });
};
