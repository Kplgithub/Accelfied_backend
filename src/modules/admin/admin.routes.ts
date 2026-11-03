import { timingSafeEqual } from 'node:crypto';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { unauthorized } from '../../lib/errors.js';
import { COMPANY_STATUSES } from '../companies/company.model.js';
import type { CompanyService } from '../companies/company.service.js';
import { LEAD_STATUSES } from '../leads/lead.model.js';
import type { LeadService } from '../leads/lead.service.js';
import { REVIEW_STATUSES } from '../reviews/review.model.js';
import type { ReviewService } from '../reviews/review.service.js';
import { CLAIM_STATUSES } from '../claims/claim.model.js';
import type { ClaimService } from '../claims/claim.service.js';
import { VERIFICATION_STATUSES } from '../billing/billing.model.js';
import type { BillingService } from '../billing/billing.service.js';
import { AdminInsightsService } from './admin-insights.service.js';

interface AdminDeps {
  apiKey: string;
  companies: CompanyService;
  reviews: ReviewService;
  leads: LeadService;
  claims: ClaimService;
  billing: BillingService;
}

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const paging = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};

/**
 * Moderation endpoints for the admin panel. Protected by a shared key sent in
 * the `x-admin-key` header; the admin panel calls these from its server.
 */
export const adminRoutes: FastifyPluginAsyncZod<AdminDeps> = async (app, { apiKey, companies, reviews, leads, claims, billing }) => {
  const expected = Buffer.from(apiKey);

  app.addHook('onRequest', async (request) => {
    const provided = Buffer.from(String(request.headers['x-admin-key'] ?? ''));
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) throw unauthorized();
  });

  const insights = new AdminInsightsService();

  // Queue sizes, totals and this month's revenue (IST) for the admin home page.
  app.get('/overview', async () => insights.overview());

  app.get('/payments', { schema: { querystring: z.object(paging) } }, async (request) => insights.payments(request.query.page, request.query.limit));

  app.get(
    '/companies',
    { schema: { querystring: z.object({ status: z.enum(COMPANY_STATUSES).default('pending'), ...paging }) } },
    async (request) => companies.listByStatus(request.query.status, request.query.page, request.query.limit),
  );

  app.patch(
    '/companies/:id',
    {
      schema: {
        params: z.object({ id: objectId }),
        body: z.object({ status: z.enum(COMPANY_STATUSES), verified: z.boolean().optional() }),
      },
    },
    async (request, reply) => {
      // Approval puts a listing live. The Verified badge is separate: it comes with the paid Verified plan.
      await companies.setStatus(request.params.id, request.body.status, request.body.verified);
      return reply.code(204).send();
    },
  );

  app.get(
    '/reviews',
    { schema: { querystring: z.object({ status: z.enum(REVIEW_STATUSES).default('pending'), ...paging }) } },
    async (request) => insights.withCompanies(await reviews.listByStatus(request.query.status, request.query.page, request.query.limit)),
  );

  app.patch(
    '/reviews/:id',
    {
      schema: {
        params: z.object({ id: objectId }),
        body: z.object({
          status: z.enum(REVIEW_STATUSES),
          verified: z.boolean().optional(),
          note: z.string().max(1000).optional(),
        }),
      },
    },
    async (request, reply) => {
      const { status, verified, note } = request.body;
      await reviews.moderate(request.params.id, status, { verified: verified ?? (status === 'published' ? true : undefined), note });
      return reply.code(204).send();
    },
  );

  app.get(
    '/leads',
    { schema: { querystring: z.object({ status: z.enum(LEAD_STATUSES).default('new'), ...paging }) } },
    async (request) => insights.withCompanies(await leads.listByStatus(request.query.status, request.query.page, request.query.limit)),
  );

  app.get(
    '/claims',
    { schema: { querystring: z.object({ status: z.enum(CLAIM_STATUSES).default('pending'), ...paging }) } },
    async (request) => claims.listByStatus(request.query.status, request.query.page, request.query.limit),
  );

  app.patch(
    '/claims/:id',
    {
      schema: {
        params: z.object({ id: objectId }),
        body: z.object({ status: z.enum(['approved', 'rejected']), note: z.string().max(1000).optional() }),
      },
    },
    async (request, reply) => {
      await claims.decide(request.params.id, request.body.status, request.body.note);
      return reply.code(204).send();
    },
  );

  // Business checks for the paid Verified plan. Approving shows the badge while the plan is paying.
  app.get(
    '/verifications',
    { schema: { querystring: z.object({ status: z.enum(VERIFICATION_STATUSES).default('pending'), ...paging }) } },
    async (request) => billing.listVerifications(request.query.status, request.query.page, request.query.limit),
  );

  app.patch(
    '/verifications/:id',
    {
      schema: {
        params: z.object({ id: objectId }),
        body: z.object({ status: z.enum(['approved', 'rejected']), note: z.string().max(1000).optional() }),
      },
    },
    async (request, reply) => {
      await billing.decideVerification(request.params.id, request.body.status, request.body.note);
      return reply.code(204).send();
    },
  );
};
