import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { createClaimBody } from './claim.schemas.js';
import type { ClaimService } from './claim.service.js';

export const claimRoutes: FastifyPluginAsyncZod<{ claims: ClaimService; auth: AuthService }> = async (app, { claims, auth }) => {
  app.post(
    '/companies/:slug/claims',
    {
      onRequest: requireAuth(auth),
      schema: { params: z.object({ slug: z.string().max(100) }), body: createClaimBody },
      config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
    },
    async (request, reply) => {
      const claim = await claims.create(request.params.slug, request.body, currentAuth(request).user);
      return reply.code(201).send({ claim });
    },
  );

  app.post(
    '/claims/confirm',
    {
      schema: { body: z.object({ token: z.string().min(10).max(200) }) },
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } },
    },
    async (request) => ({ claim: await claims.confirm(request.body.token) }),
  );

  app.get('/me/claims', { onRequest: requireAuth(auth) }, async (request, reply) => {
    reply.header('cache-control', 'private, no-store');
    return { claims: await claims.listMine(currentAuth(request).user.id) };
  });
};
