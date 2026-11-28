import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { COMPANY_SOURCES } from './company-journey.model.js';
import { ACCOUNT_FILTERS, APPROVER_FILTERS, BADGE_STATES, CompanyJourneyService } from './company-journey.service.js';

/** One shared instance, so the website note and the admin page rebuild through the same single run. */
export const companyJourneys = new CompanyJourneyService((message, error) => console.error(message, error));

/** The website: the signed-in visitor opened a personal link before making this account. */
export const companyJourneyRoutes: FastifyPluginAsyncZod<{ auth: AuthService }> = async (app, { auth }) => {
  app.post(
    '/me/personal-link-signup',
    {
      onRequest: requireAuth(auth),
      schema: { body: z.object({ ref: z.string().trim().toLowerCase().min(1).max(100) }) },
      config: { rateLimit: { max: 20, timeWindow: '10 minutes' } },
    },
    async (request) => ({ recorded: await companyJourneys.recordSignup(currentAuth(request).user.id, request.body.ref) }),
  );
};

/** Admin All companies: where each company came from and each step after that. */
export const adminCompanyJourneyRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/company-journeys',
    {
      schema: {
        querystring: z.object({
          source: z.enum(COMPANY_SOURCES).optional(),
          account: z.enum(ACCOUNT_FILTERS).default('all'),
          approvedBy: z.enum(APPROVER_FILTERS).default('all'),
          actor: z.string().trim().max(200).default(''),
          badge: z.enum(BADGE_STATES).default('all'),
          q: z.string().trim().min(1).max(100).optional(),
          page: z.coerce.number().int().min(1).max(10_000).default(1),
          limit: z.coerce.number().int().min(1).max(100).default(20),
        }),
      },
    },
    async (request) => {
      const { page, limit, ...filter } = request.query;
      return companyJourneys.list(filter, page, limit);
    },
  );
};
