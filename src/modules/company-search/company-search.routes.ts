import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { CompanySearchService } from './company-search.service.js';

const suggestQuery = z.object({
  q: z.string().max(200).default(''),
  limit: z.coerce.number().int().min(1).max(10).default(6),
});

/** Public: company name suggestions for the website's search boxes. */
export const companySearchRoutes: FastifyPluginAsyncZod<{ search: CompanySearchService }> = async (app, { search }) => {
  app.get(
    '/companies/suggest',
    // Typeahead sends a request every few key presses, so it gets a higher limit than the default.
    { schema: { querystring: suggestQuery }, config: { rateLimit: { max: 600, timeWindow: '1 minute' } } },
    async (request, reply) => {
      reply.header('cache-control', 'public, max-age=60, s-maxage=120');
      return { items: await search.suggest(request.query.q, request.query.limit) };
    },
  );
};
