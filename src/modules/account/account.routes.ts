import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { portfolioItemBody, teamMemberBody, updateOwnCompanyBody } from '../companies/company.schemas.js';
import type { CompanyService } from '../companies/company.service.js';
import type { LeadService } from '../leads/lead.service.js';
import type { ReviewService } from '../reviews/review.service.js';

interface AccountDeps {
  auth: AuthService;
  companies: CompanyService;
  reviews: ReviewService;
  leads: LeadService;
}

const paging = z.object({
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

/** Dashboard data for the signed-in account. Never cached publicly. */
export const accountRoutes: FastifyPluginAsyncZod<AccountDeps> = async (app, { auth, companies, reviews, leads }) => {
  app.addHook('onRequest', requireAuth(auth));
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'private, no-store');
  });

  const ownedCompanyId = async (userId: string) => {
    const id = await companies.getOwnedId(userId);
    if (!id) throw notFound('You do not have a company listing yet');
    return id;
  };

  app.get('/me/company', async (request) => ({ company: await companies.getOwned(currentAuth(request).user.id) }));

  app.patch('/me/company', { schema: { body: updateOwnCompanyBody } }, async (request) => ({
    company: await companies.updateOwned(currentAuth(request).user.id, request.body),
  }));

  app.post('/me/company/portfolio', { schema: { body: portfolioItemBody } }, async (request, reply) => {
    const company = await companies.addPortfolioItem(currentAuth(request).user.id, request.body);
    return reply.code(201).send({ company });
  });

  app.delete(
    '/me/company/portfolio/:id',
    { schema: { params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id') }) } },
    async (request) => ({ company: await companies.removePortfolioItem(currentAuth(request).user.id, request.params.id) }),
  );

  app.post('/me/company/team', { schema: { body: teamMemberBody } }, async (request, reply) => {
    const company = await companies.addTeamMember(currentAuth(request).user.id, request.body);
    return reply.code(201).send({ company });
  });

  app.delete(
    '/me/company/team/:id',
    { schema: { params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id') }) } },
    async (request) => ({ company: await companies.removeTeamMember(currentAuth(request).user.id, request.params.id) }),
  );

  app.get('/me/company/reviews', { schema: { querystring: paging } }, async (request) => {
    const companyId = await ownedCompanyId(currentAuth(request).user.id);
    return reviews.listForOwnedCompany(companyId, request.query.page, request.query.limit);
  });

  app.get('/me/company/leads', { schema: { querystring: paging } }, async (request) => {
    const companyId = await ownedCompanyId(currentAuth(request).user.id);
    return leads.listForCompany(companyId, request.query.page, request.query.limit);
  });

  app.get('/me/reviews', { schema: { querystring: paging } }, async (request) =>
    reviews.listByAuthor(currentAuth(request).user.id, request.query.page, request.query.limit),
  );

  app.get('/me/leads', { schema: { querystring: paging } }, async (request) =>
    leads.listByClient(currentAuth(request).user.id, request.query.page, request.query.limit),
  );
};
