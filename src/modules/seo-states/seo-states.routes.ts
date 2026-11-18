import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { INDIAN_STATES } from './indian-states.js';
import { STATE_SORTS, type SeoStatesService } from './seo-states.service.js';

const SEO_CACHE = 'public, max-age=600, stale-while-revalidate=3600';

export const seoStatesRoutes: FastifyPluginAsyncZod<{ states: SeoStatesService }> = async (app, { states }) => {
  app.get('/seo/states', async (_request, reply) => {
    reply.header('cache-control', SEO_CACHE);
    // `states` lets the website link city pages to their state without its own copy of the list.
    return { items: await states.statePlaces(), states: INDIAN_STATES.map(({ slug, name, cities }) => ({ slug, name, cities })) };
  });

  app.get(
    '/seo/states/:state/companies',
    {
      schema: {
        params: z.object({ state: z.string().regex(/^[a-z-]{2,60}$/) }),
        querystring: z.object({
          service: z.string().min(1).max(100),
          sort: z.enum(STATE_SORTS).default('recommended'),
          page: z.coerce.number().int().min(1).max(100).default(1),
          limit: z.coerce.number().int().min(1).max(50).default(20),
        }),
      },
    },
    async (request) => {
      const page = await states.companies({ state: request.params.state, ...request.query });
      if (!page) throw notFound('Unknown state');
      return page;
    },
  );
};
