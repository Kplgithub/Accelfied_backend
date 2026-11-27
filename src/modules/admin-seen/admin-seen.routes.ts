import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { HttpError } from '../../lib/errors.js';
import { SEEN_SECTIONS } from './admin-seen.model.js';
import { markSeen, unseenCounts } from './admin-seen.service.js';

const email = z.string().trim().toLowerCase().email().max(200);

/** Admin side, registered inside /v1/admin (admin key). Opening a page is not a change, so it stays out of the activity log. */
export const adminSeenRoutes: FastifyPluginAsyncZod = async (app) => {
  // Sidebar badges for the signed-in admin.
  app.get('/seen', { schema: { querystring: z.object({ admin: email }) } }, async (request) => unseenCounts(request.query.admin));

  app.put(
    '/seen/:section',
    { schema: { params: z.object({ section: z.enum(SEEN_SECTIONS) }) }, config: { activityLog: false } },
    async (request, reply) => {
      const actor = email.safeParse(request.headers['x-admin-actor']);
      if (!actor.success) throw new HttpError(400, 'BAD_REQUEST', 'x-admin-actor must be the admin email');
      await markSeen(actor.data, request.params.section);
      return reply.code(204).send();
    },
  );
};
