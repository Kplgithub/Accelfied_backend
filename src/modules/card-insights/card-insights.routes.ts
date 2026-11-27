import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { MAX_CARD_IDS, type CardInsightsService } from './card-insights.service.js';

const ids = z
  .string()
  .trim()
  .min(1)
  .max(MAX_CARD_IDS * 25)
  .transform((value) => value.split(',').map((id) => id.trim()).filter(Boolean))
  .pipe(z.array(z.string().regex(/^[a-f0-9]{24}$/, 'Use company ids')).min(1).max(MAX_CARD_IDS));

/** Public: review-based highlights for the company cards on a listing page, in one request. */
export const cardInsightsRoutes: FastifyPluginAsyncZod<{ insights: CardInsightsService }> = async (app, { insights }) => {
  app.get('/companies/card-insights', { schema: { querystring: z.object({ ids }) } }, async (request, reply) => {
    reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    return { items: await insights.forCompanies(request.query.ids) };
  });
};
