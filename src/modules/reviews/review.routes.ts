import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { hashIp } from '../../lib/request.js';
import { createReviewBody, listReviewsQuery } from './review.schemas.js';
import type { ReviewService } from './review.service.js';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';

export const reviewRoutes: FastifyPluginAsyncZod<{ reviews: ReviewService; auth: AuthService; ipSalt: string }> = async (
  app,
  { reviews, auth, ipSalt },
) => {
  app.get(
    '/companies/:slug/reviews',
    { schema: { params: z.object({ slug: z.string().max(100) }), querystring: listReviewsQuery } },
    async (request, reply) => {
      reply.header('cache-control', 'public, max-age=30, stale-while-revalidate=300');
      return reviews.listForCompany(request.params.slug, request.query);
    },
  );

  app.get(
    '/reviews/recent',
    { schema: { querystring: z.object({ limit: z.coerce.number().int().min(1).max(12).default(6) }) } },
    async (request, reply) => {
      reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
      return { items: await reviews.recent(request.query.limit) };
    },
  );

  app.post(
    '/reviews',
    {
      onRequest: requireAuth(auth),
      schema: { body: createReviewBody },
      config: { rateLimit: { max: 5, timeWindow: '10 minutes' } },
    },
    async (request, reply) => {
      const result = await reviews.create(request.body, currentAuth(request).user, hashIp(request.ip, ipSalt));
      return reply.code(201).send(result);
    },
  );
};
