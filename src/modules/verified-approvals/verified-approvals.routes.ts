import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { APPROVED_BY, BADGE_FILTERS, type VerifiedApprovalsService } from './verified-approvals.service.js';

/** Admin: approved Verified checks with who approved each one and when. */
export const adminVerifiedApprovalsRoutes: FastifyPluginAsyncZod<{ approvals: VerifiedApprovalsService }> = async (app, { approvals }) => {
  app.get(
    '/verified-approvals',
    {
      schema: {
        querystring: z.object({
          approvedBy: z.enum(APPROVED_BY).default('all'),
          /** The signed-in admin's email, for "me" and "others". */
          actor: z.string().trim().max(200).default(''),
          badge: z.enum(BADGE_FILTERS).default('all'),
          page: z.coerce.number().int().min(1).max(10_000).default(1),
          limit: z.coerce.number().int().min(1).max(100).default(20),
        }),
      },
    },
    async (request) => {
      const { approvedBy, actor, badge, page, limit } = request.query;
      return approvals.list({ approvedBy, actor, badge }, page, limit);
    },
  );
};
