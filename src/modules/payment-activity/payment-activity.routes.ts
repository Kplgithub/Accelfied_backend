import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { LIST_FILTERS, METHODS, PLAN_ROWS, RANGES, REGIONS, type PaymentActivityService } from './payment-activity.service.js';

/** The website reports what happens in the Razorpay window: opened, closed, refused, paid. */
export const paymentActivityRoutes: FastifyPluginAsyncZod<{ activity: PaymentActivityService; auth: AuthService }> = async (app, { activity, auth }) => {
  app.post(
    '/me/payment-activity',
    {
      onRequest: requireAuth(auth),
      schema: {
        body: z.object({
          ref: z.string().trim().min(5).max(100),
          event: z.enum(['opened', 'closed', 'failed', 'paid']),
          reason: z.string().max(500).optional(),
        }),
      },
      config: { rateLimit: { max: 60, timeWindow: '10 minutes' } },
    },
    async (request, reply) => {
      await activity.track(currentAuth(request).user.id, request.body.ref, request.body.event, request.body.reason ?? '');
      return reply.code(204).send();
    },
  );
};

/** Admin: plan-wise revenue, every checkout, and one checkout's timeline. */
export const adminPaymentActivityRoutes: FastifyPluginAsyncZod<{ activity: PaymentActivityService }> = async (app, { activity }) => {
  app.get(
    '/payment-activity/summary',
    { schema: { querystring: z.object({ range: z.enum(RANGES).default('month'), region: z.enum(REGIONS).default('all') }) } },
    async (request) => activity.summary(request.query.range, new Date(), request.query.region),
  );

  app.get(
    '/payment-activity/attempts',
    {
      schema: {
        querystring: z.object({
          status: z.enum(LIST_FILTERS).default('all'),
          plan: z.enum([...PLAN_ROWS, 'verified', 'sponsor']).optional(),
          q: z.string().trim().max(100).optional(),
          currency: z.enum(['USD', 'INR']).optional(),
          country: z
            .string()
            .trim()
            .toUpperCase()
            .regex(/^([A-Z]{2}|NONE)$/)
            .transform((value) => (value === 'NONE' ? 'none' : value))
            .optional(),
          method: z.enum(METHODS).optional(),
          page: z.coerce.number().int().min(1).max(10_000).default(1),
          limit: z.coerce.number().int().min(1).max(100).default(25),
        }),
      },
    },
    async (request) => {
      const { status, plan, q, currency, country, method, page, limit } = request.query;
      return activity.list(status, page, limit, { product: plan, q, currency, country, method });
    },
  );

  app.get('/payment-activity/attempts/:id', { schema: { params: z.object({ id: z.string().min(1).max(40) }) } }, async (request) =>
    activity.detail(request.params.id),
  );
};
