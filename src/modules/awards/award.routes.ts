import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AWARD_RULES, type AwardService } from './award.service.js';

export const awardRoutes: FastifyPluginAsyncZod<{ awards: AwardService }> = async (app, { awards }) => {
  app.get(
    '/awards/:slug',
    { schema: { params: z.object({ slug: z.string().min(1).max(120) }) } },
    async (request, reply) => {
      reply.header('cache-control', 'public, max-age=300, stale-while-revalidate=3600');
      return { items: await awards.forCompany(request.params.slug), rules: AWARD_RULES };
    },
  );
};
