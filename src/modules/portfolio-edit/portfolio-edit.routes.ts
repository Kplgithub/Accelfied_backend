import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { portfolioItemBody } from '../companies/company.schemas.js';
import type { CompanyService } from '../companies/company.service.js';
import type { PortfolioEditService } from './portfolio-edit.service.js';

/** Edit an existing portfolio item. Returns the updated listing, like the add and delete routes. */
export const portfolioEditRoutes: FastifyPluginAsyncZod<{ portfolioEdit: PortfolioEditService; companies: CompanyService; auth: AuthService }> = async (
  app,
  { portfolioEdit, companies, auth },
) => {
  app.addHook('onRequest', requireAuth(auth));
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'private, no-store');
  });

  app.put(
    '/me/company/portfolio/:id',
    { schema: { params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id') }), body: portfolioItemBody } },
    async (request) => {
      const userId = currentAuth(request).user.id;
      await portfolioEdit.update(userId, request.params.id, request.body);
      return { company: await companies.getOwned(userId) };
    },
  );
};
