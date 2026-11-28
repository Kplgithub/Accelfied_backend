import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { buyerCountryField, currencyField } from '../billing/billing.schemas.js';
import type { SponsorshipService } from './sponsorship.service.js';

const page = z.object({
  service: z.string().trim().min(1).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid service'),
  country: z.string().trim().length(2).toUpperCase().optional(),
  city: z.string().trim().min(1).max(80).optional(),
});

/** Public: who sponsors a directory page. */
export const sponsoredRoutes: FastifyPluginAsyncZod<{ sponsorships: SponsorshipService }> = async (app, { sponsorships }) => {
  app.get('/sponsored', { schema: { querystring: page } }, async (request, reply) => {
    reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    return { items: await sponsorships.forPage(request.query) };
  });
};

/** A company owner's sponsored places. Payment confirmation goes through /me/billing/confirm. */
export const sponsorshipRoutes: FastifyPluginAsyncZod<{ sponsorships: SponsorshipService; auth: AuthService }> = async (app, { sponsorships, auth }) => {
  app.addHook('onRequest', requireAuth(auth));
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'private, no-store');
  });
  const userId = (request: Parameters<typeof currentAuth>[0]) => currentAuth(request).user.id;

  app.get('/me/sponsorships', async (request) => sponsorships.overview(userId(request)));

  app.post('/me/sponsorships', { schema: { body: page.extend({ currency: currencyField, buyerCountry: buyerCountryField }) }, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (request) => {
    const { currency, buyerCountry, ...where } = request.body;
    return sponsorships.start(userId(request), where, currency, buyerCountry ?? null);
  });

  app.post('/me/sponsorships/cancel', { schema: { body: z.object({ pageKey: z.string().trim().min(1).max(200) }) } }, async (request, reply) => {
    await sponsorships.cancel(userId(request), request.body.pageKey);
    return reply.code(204).send();
  });
};
