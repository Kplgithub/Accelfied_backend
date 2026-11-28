import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { HttpError } from '../../lib/errors.js';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { confirmBody, subscribeBody, verificationBody } from './billing.schemas.js';
import type { BillingService } from './billing.service.js';

export const billingRoutes: FastifyPluginAsyncZod<{ billing: BillingService; auth: AuthService }> = async (app, { billing, auth }) => {
  const signedIn = requireAuth(auth);
  const userId = (request: Parameters<typeof currentAuth>[0]) => currentAuth(request).user.id;
  app.addHook('onSend', async (request, reply) => {
    if (request.url.includes('/me/')) reply.header('cache-control', 'private, no-store');
  });

  app.get('/billing/plans', async (_request, reply) => {
    reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    const [plans, prices] = await Promise.all([billing.publicPlans(), billing.planPrices()]);
    // `plans` stays in dollars for older websites; `prices` has every item in both currencies.
    return { plans, prices };
  });

  app.get('/me/billing', { onRequest: signedIn }, async (request) => billing.overview(userId(request)));

  app.post(
    '/me/billing/subscribe',
    { onRequest: signedIn, schema: { body: subscribeBody }, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } },
    async (request) => billing.subscribe(userId(request), request.body.interval, request.body.currency, request.body.buyerCountry ?? null),
  );

  app.post('/me/billing/confirm', { onRequest: signedIn, schema: { body: confirmBody } }, async (request, reply) => {
    await billing.confirm(userId(request), request.body);
    return reply.code(204).send();
  });

  app.post('/me/billing/cancel', { onRequest: signedIn }, async (request, reply) => {
    await billing.cancel(userId(request));
    return reply.code(204).send();
  });

  app.post('/me/billing/verification', { onRequest: signedIn, schema: { body: verificationBody } }, async (request, reply) => {
    await billing.submitVerification(userId(request), request.body);
    return reply.code(204).send();
  });

  app.get('/me/billing/invoices/:id', { onRequest: signedIn, schema: { params: z.object({ id: z.string().max(40) }) } }, async (request) => ({
    invoice: await billing.getInvoice(userId(request), request.params.id),
  }));
};

/** Razorpay signs the exact bytes it sends, so this route keeps the raw body. */
export const razorpayWebhookRoutes: FastifyPluginAsyncZod<{ billing: BillingService }> = async (app, { billing }) => {
  app.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 512 * 1024 }, (_request, body, done) => done(null, body));
  app.post('/webhooks/razorpay', { config: { rateLimit: false } }, async (request, reply) => {
    const signature = request.headers['x-razorpay-signature'];
    if (typeof signature !== 'string' || typeof request.body !== 'string') throw new HttpError(400, 'INVALID_SIGNATURE', 'Missing signature');
    await billing.handleWebhook(request.body, signature);
    return reply.code(200).send({ ok: true });
  });
};
