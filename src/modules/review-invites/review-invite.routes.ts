import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import type { CompanyService } from '../companies/company.service.js';
import type { ReviewInviteService } from './review-invite.service.js';

const inviteBody = z.object({
  name: z.string().trim().min(2, 'Enter their name').max(80),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(200),
  note: z.string().trim().max(500).default(''),
});

export const reviewInviteRoutes: FastifyPluginAsyncZod<{ invites: ReviewInviteService; companies: CompanyService; auth: AuthService }> = async (
  app,
  { invites, companies, auth },
) => {
  const signedIn = requireAuth(auth);

  app.post(
    '/me/company/review-invites',
    { onRequest: signedIn, schema: { body: inviteBody }, config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } },
    async (request, reply) => reply.code(201).send({ invite: await invites.send(currentAuth(request).user, request.body) }),
  );

  app.get(
    '/me/company/review-invites',
    {
      onRequest: signedIn,
      schema: { querystring: z.object({ page: z.coerce.number().int().min(1).max(500).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) }) },
    },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const companyId = await companies.getOwnedId(currentAuth(request).user.id);
      if (!companyId) throw notFound('You do not have a company listing yet');
      return invites.list(companyId, request.query.page, request.query.limit);
    },
  );

  // Public: the review form reads who was invited, to greet them and pick the company.
  app.get(
    '/review-invites/:token',
    { schema: { params: z.object({ token: z.string().min(10).max(200) }) }, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store');
      const invite = await invites.lookup(request.params.token);
      if (!invite) throw notFound('This invite link is not valid any more');
      return { invite };
    },
  );
};
