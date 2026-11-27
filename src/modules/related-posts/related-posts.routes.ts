import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { MAX_RELATED_TAGS, type RelatedPostsService } from './related-posts.service.js';

const query = z.object({
  tags: z
    .string()
    .trim()
    .min(1)
    .max(MAX_RELATED_TAGS * 60)
    .transform((value) => value.split(',').map((tag) => tag.trim()).filter(Boolean))
    .pipe(z.array(z.string().max(60)).min(1).max(MAX_RELATED_TAGS)),
  limit: z.coerce.number().int().min(1).max(6).default(3),
});

/** Public: articles that match a listing page's service and place, for its "Guides" section. */
export const relatedPostsRoutes: FastifyPluginAsyncZod<{ related: RelatedPostsService }> = async (app, { related }) => {
  app.get('/blog-related', { schema: { querystring: query } }, async (request, reply) => {
    reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    return { items: await related.find(request.query.tags, request.query.limit) };
  });
};
