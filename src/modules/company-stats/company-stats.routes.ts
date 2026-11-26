import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import type { CompanyService } from '../companies/company.service.js';
import { JOURNEY_FLOWS, JOURNEY_SOURCES } from '../journey/journey.model.js';
import type { JourneyService } from '../journey/journey.service.js';
import type { CompanyStatsService } from './company-stats.service.js';

const slug = z.string().trim().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const page = z.string().trim().max(300);

const trackEvent = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('impressions'),
    page,
    items: z.array(z.object({ slug, position: z.number().int().min(1).max(10_000) })).min(1).max(60),
  }),
  z.object({ type: z.literal('view'), slug, from: page.optional() }),
  z.object({ type: z.literal('website'), slug }),
  z.object({
    type: z.literal('journey'),
    visitorId: z.string().trim().min(6).max(80),
    source: z.enum(JOURNEY_SOURCES),
    flow: z.enum(JOURNEY_FLOWS),
    step: z.string().trim().min(1).max(60),
    stepOrder: z.number().int().min(1).max(50),
    stepLabel: z.string().trim().min(1).max(120),
    completed: z.boolean().optional(),
    path: z.string().trim().max(200).optional(),
  }),
]);

/** Public: the website's server forwards each visitor's events here. Always answers 204. */
export const trackRoutes: FastifyPluginAsyncZod<{ stats: CompanyStatsService; journey?: JourneyService }> = async (app, { stats, journey }) => {
  app.post('/track', { schema: { body: trackEvent }, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    if (request.body.type === 'journey') {
      await journey?.record(request.body);
    } else {
      await stats.record(request.body);
    }
    return reply.code(204).send();
  });
};

/** The signed-in owner's analytics for their company. */
export const companyAnalyticsRoutes: FastifyPluginAsyncZod<{ stats: CompanyStatsService; companies: CompanyService; auth: AuthService }> = async (
  app,
  { stats, companies, auth },
) => {
  app.get(
    '/me/company/analytics',
    {
      onRequest: requireAuth(auth),
      schema: { querystring: z.object({ days: z.coerce.number().int().refine((d) => [7, 30, 90].includes(d), 'Use 7, 30 or 90').default(30) }) },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const companyId = await companies.getOwnedId(currentAuth(request).user.id);
      if (!companyId) throw notFound('You do not have a company listing yet');
      return stats.summary(companyId, request.query.days);
    },
  );
};
