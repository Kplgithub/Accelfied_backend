import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { hashIp } from '../../lib/request.js';
import { createLeadBody } from './lead.schemas.js';
import type { LeadService } from './lead.service.js';

export const leadRoutes: FastifyPluginAsyncZod<{ leads: LeadService; ipSalt: string }> = async (app, { leads, ipSalt }) => {
  app.post(
    '/leads',
    { schema: { body: createLeadBody }, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } },
    async (request, reply) => {
      const result = await leads.create(request.body, hashIp(request.ip, ipSalt));
      return reply.code(201).send(result);
    },
  );
};
