import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { hashIp } from '../../lib/request.js';
import { createReviewBody, listReviewsQuery } from './review.schemas.js';
import type { ReviewService } from './review.service.js';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { REPORT_REASONS } from './review-report.model.js';
import type { ReviewReportService } from './review-report.service.js';

export const reviewRoutes: FastifyPluginAsyncZod<{ reviews: ReviewService; reports: ReviewReportService; auth: AuthService; ipSalt: string }> = async (
  app,
  { reviews, reports, auth, ipSalt },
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

  app.get(
    '/me/reviews/status/:slug',
    { onRequest: requireAuth(auth), schema: { params: z.object({ slug: z.string().max(100) }) } },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      return { reviewed: await reviews.hasReviewed(request.params.slug, currentAuth(request).user) };
    },
  );

  app.get(
    '/me/reviews/:id',
    { onRequest: requireAuth(auth), schema: { params: z.object({ id: z.string().max(40) }) } },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const review = await reviews.getOwn(request.params.id, currentAuth(request).user);
      if (!review) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Review not found' } });
      return review;
    },
  );

  app.put(
    '/me/reviews/:id',
    {
      onRequest: requireAuth(auth),
      schema: { params: z.object({ id: z.string().max(40) }), body: createReviewBody },
      config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
    },
    async (request) => reviews.updateOwn(request.params.id, request.body, currentAuth(request).user),
  );

  app.post(
    '/reviews/:id/report',
    {
      onRequest: requireAuth(auth),
      schema: {
        params: z.object({ id: z.string().max(40) }),
        body: z.object({ reason: z.enum(REPORT_REASONS), details: z.string().trim().min(10).max(2000) }),
      },
      config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
    },
    async (request, reply) => {
      await reports.report(request.params.id, currentAuth(request).user, request.body);
      return reply.code(202).send({ status: 'open' });
    },
  );
};
