import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { LEAD_STATUSES } from '../leads/lead.model.js';
import { listClientBriefs, listLeadGroups } from './lead-groups.service.js';

/** Admin side, registered inside /v1/admin (admin key). */
export const adminLeadGroupRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/lead-groups',
    {
      schema: {
        querystring: z.object({
          status: z.enum(LEAD_STATUSES).default('new'),
          page: z.coerce.number().int().min(1).max(10_000).default(1),
          limit: z.coerce.number().int().min(1).max(100).default(20),
        }),
      },
    },
    async (request) => listLeadGroups(request.query.status, request.query.page, request.query.limit),
  );

  // Same briefs, one row per client (email), for the Client briefs page.
  app.get(
    '/lead-clients',
    {
      schema: {
        querystring: z.object({
          status: z.enum(LEAD_STATUSES).default('new'),
          page: z.coerce.number().int().min(1).max(10_000).default(1),
          limit: z.coerce.number().int().min(1).max(100).default(10),
        }),
      },
    },
    async (request) => listClientBriefs(request.query.status, request.query.page, request.query.limit),
  );
};
