import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { hashIp } from '../../lib/request.js';
import { createLeadBody } from './lead.schemas.js';
import type { LeadService } from './lead.service.js';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';

export const leadRoutes: FastifyPluginAsyncZod<{ leads: LeadService; auth: AuthService; ipSalt: string }> = async (
  app,
  { leads, auth, ipSalt },
) => {
  app.post(
    '/leads',
    {
      onRequest: requireAuth(auth),
      schema: { body: createLeadBody },
      config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
    },
    async (request, reply) => {
      const result = await leads.create(request.body, currentAuth(request).user, hashIp(request.ip, ipSalt));
      return reply.code(201).send(result);
    },
  );
};
