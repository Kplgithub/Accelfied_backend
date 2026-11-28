import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { z } from 'zod';
import { buyerCountryField, currencyField } from '../billing/billing.schemas.js';
import { adminDecision, adminListQuery, companyPostBody, confirmBody, idParams } from './company-post.schemas.js';
import type { CompanyPostService } from './company-post.service.js';

/** A company owner's blog posts: write, pay $1, send to our team. */
export const companyPostRoutes: FastifyPluginAsyncZod<{ posts: CompanyPostService; auth: AuthService }> = async (app, { posts, auth }) => {
  app.addHook('onRequest', requireAuth(auth));
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'private, no-store');
  });
  const userId = (request: Parameters<typeof currentAuth>[0]) => currentAuth(request).user.id;
  const writes = { rateLimit: { max: 30, timeWindow: '10 minutes' } };

  app.get('/me/company-posts', async (request) => posts.overview(userId(request)));

  app.post('/me/company-posts', { schema: { body: companyPostBody }, config: writes }, async (request, reply) =>
    reply.code(201).send(await posts.create(userId(request), request.body)),
  );

  app.get('/me/company-posts/:id', { schema: { params: idParams } }, async (request) => ({ post: await posts.get(userId(request), request.params.id) }));

  app.put('/me/company-posts/:id', { schema: { params: idParams, body: companyPostBody }, config: writes }, async (request, reply) => {
    await posts.update(userId(request), request.params.id, request.body);
    return reply.code(204).send();
  });

  app.delete('/me/company-posts/:id', { schema: { params: idParams } }, async (request, reply) => {
    await posts.remove(userId(request), request.params.id);
    return reply.code(204).send();
  });

  // The website may send no body: that means dollars, as on older websites.
  const checkoutBody = z.preprocess((value) => value ?? {}, z.object({ currency: currencyField, buyerCountry: buyerCountryField }));
  app.post(
    '/me/company-posts/:id/checkout',
    { schema: { params: idParams, body: checkoutBody }, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } },
    async (request) => posts.checkout(userId(request), request.params.id, request.body.currency, request.body.buyerCountry ?? null),
  );

  app.post('/me/company-posts/:id/confirm', { schema: { params: idParams, body: confirmBody } }, async (request) => ({
    post: await posts.confirm(userId(request), request.params.id, request.body),
  }));

  app.post('/me/company-posts/:id/resubmit', { schema: { params: idParams }, config: writes }, async (request, reply) => {
    await posts.resubmit(userId(request), request.params.id);
    return reply.code(204).send();
  });
};

/** Registered inside adminApi, which checks the admin key and logs every change. */
export const adminCompanyPostRoutes: FastifyPluginAsyncZod<{ posts: CompanyPostService }> = async (app, { posts }) => {
  app.get('/company-posts', { schema: { querystring: adminListQuery } }, async (request) => {
    const { status, page, limit } = request.query;
    return posts.adminList(status, page, limit);
  });

  app.get('/company-posts/count', async () => ({ pending: await posts.pendingCount() }));

  app.get('/company-posts/:id', { schema: { params: idParams } }, async (request) => ({ post: await posts.adminGet(request.params.id) }));

  app.patch('/company-posts/:id', { schema: { params: idParams, body: adminDecision } }, async (request) =>
    posts.decide(request.params.id, request.body, String(request.headers['x-admin-actor'] ?? '').slice(0, 200).toLowerCase() || 'admin'),
  );
};
