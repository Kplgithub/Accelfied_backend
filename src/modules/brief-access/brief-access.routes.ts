import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { notFound } from '../../lib/errors.js';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import type { CompanyService } from '../companies/company.service.js';
import type { BriefAccessService } from './brief-access.service.js';

/** How many free briefs the signed-in company has left, for its dashboard. */
export const briefAccessRoutes: FastifyPluginAsyncZod<{ access: BriefAccessService; companies: CompanyService; auth: AuthService }> = async (
  app,
  { access, companies, auth },
) => {
  app.get('/me/company/brief-access', { onRequest: requireAuth(auth) }, async (request, reply) => {
    const companyId = await companies.getOwnedId(currentAuth(request).user.id);
    if (!companyId) throw notFound('You do not have a company listing yet');
    reply.header('cache-control', 'private, no-store');
    return access.status(companyId);
  });
};
