import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { ProjectMatchService } from './project-match.service.js';

const matchBody = z.object({
  brief: z.string().trim().min(3).max(600),
  limit: z.coerce.number().int().min(1).max(6).default(3),
});

/** Public: "describe your project" matching for the homepage hero. */
export const projectMatchRoutes: FastifyPluginAsyncZod<{ match: ProjectMatchService }> = async (app, { match }) => {
  app.post(
    '/match',
    // One search per brief sent, so a person never comes near this; it only stops scripted floods.
    { schema: { body: matchBody }, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      reply.header('cache-control', 'no-store');
      return match.match(request.body.brief, request.body.limit);
    },
  );
};
