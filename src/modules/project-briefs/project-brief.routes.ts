import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { hashIp } from '../../lib/request.js';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { briefIdParam, createBriefBody, sendBriefBody, updateBriefBody } from './project-brief.schemas.js';
import type { ProjectBriefService } from './project-brief.service.js';

/** A client's step-by-step project briefs and the companies each one went to. */
export const projectBriefRoutes: FastifyPluginAsyncZod<{ briefs: ProjectBriefService; auth: AuthService; ipSalt: string }> = async (
  app,
  { briefs, auth, ipSalt },
) => {
  app.addHook('onRequest', requireAuth(auth));
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'private, no-store');
  });

  app.get('/me/briefs', async (request) => ({ items: await briefs.list(currentAuth(request).user.id) }));

  app.post(
    '/me/briefs',
    { schema: { body: createBriefBody }, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (request, reply) => reply.code(201).send({ brief: await briefs.create(currentAuth(request).user, request.body) }),
  );

  app.get('/me/briefs/:id', { schema: { params: briefIdParam } }, async (request) => briefs.get(currentAuth(request).user.id, request.params.id));

  app.put('/me/briefs/:id', { schema: { params: briefIdParam, body: updateBriefBody } }, async (request) => ({
    brief: await briefs.update(currentAuth(request).user.id, request.params.id, request.body),
  }));

  app.post(
    '/me/briefs/:id/send',
    { schema: { params: briefIdParam, body: sendBriefBody }, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } },
    async (request) => briefs.send(currentAuth(request).user, request.params.id, request.body, hashIp(request.ip, ipSalt)),
  );
};
