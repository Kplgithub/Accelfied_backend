import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { BlogService } from './blog.service.js';
import { listQuery } from './blog.schemas.js';

/** Public blog: published posts only. */
export const blogRoutes: FastifyPluginAsyncZod<{ blog: BlogService }> = async (app, { blog }) => {
  app.get('/blog', { schema: { querystring: listQuery } }, async (request, reply) => {
    reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    const { kind, company, page, limit } = request.query;
    return blog.list({ kind, company }, page, limit);
  });

  app.get('/blog/sitemap', async () => ({ items: await blog.sitemap() }));

  app.get('/blog/:slug', { schema: { params: z.object({ slug: z.string().max(120) }) } }, async (request, reply) => {
    reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    return blog.get(request.params.slug);
  });
};
