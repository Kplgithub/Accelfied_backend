import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import type { WebsiteAutofillService } from './website-autofill.service.js';

/** Reads a company's own website and returns a listing draft for the get-listed form. */
export const websiteAutofillRoutes: FastifyPluginAsyncZod<{ autofill: WebsiteAutofillService; auth: AuthService }> = async (app, { autofill, auth }) => {
  app.post(
    '/me/company/autofill',
    {
      onRequest: requireAuth(auth),
      schema: { body: z.object({ website: z.string().trim().min(4).max(300) }) },
      config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
    },
    async (request, reply) => {
      reply.header('cache-control', 'no-store');
      return { draft: await autofill.draft(request.body.website) };
    },
  );
};
