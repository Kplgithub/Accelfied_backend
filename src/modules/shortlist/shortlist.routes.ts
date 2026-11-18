import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import type { ShortlistService } from './shortlist.service.js';

const slug = z.string().trim().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid company');

export const shortlistRoutes: FastifyPluginAsyncZod<{ shortlist: ShortlistService; auth: AuthService }> = async (app, { shortlist, auth }) => {
  app.addHook('onRequest', requireAuth(auth));
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'private, no-store');
  });

  app.get(
    '/me/shortlist',
    { schema: { querystring: z.object({ page: z.coerce.number().int().min(1).max(100).default(1), limit: z.coerce.number().int().min(1).max(50).default(12) }) } },
    async (request) => shortlist.list(currentAuth(request).user.id, request.query.page, request.query.limit),
  );

  app.get('/me/shortlist/slugs', async (request) => ({ slugs: await shortlist.slugs(currentAuth(request).user.id) }));

  app.put('/me/shortlist/:slug', { schema: { params: z.object({ slug }) } }, async (request, reply) => {
    await shortlist.add(currentAuth(request).user.id, request.params.slug);
    return reply.code(204).send();
  });

  app.delete('/me/shortlist/:slug', { schema: { params: z.object({ slug }) } }, async (request, reply) => {
    await shortlist.remove(currentAuth(request).user.id, request.params.slug);
    return reply.code(204).send();
  });
};
