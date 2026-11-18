import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { SENDER_ROLES } from './message.model.js';
import type { MessageService } from './message.service.js';

const body = z.string().trim().min(1, 'Write a message').max(5000, 'Keep it under 5,000 characters');
const id = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

/** Inbox for both sides: clients (`as=client`) and the company an account manages (`as=company`). */
export const messageRoutes: FastifyPluginAsyncZod<{ messages: MessageService; auth: AuthService }> = async (app, { messages, auth }) => {
  app.addHook('onRequest', requireAuth(auth));
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'private, no-store');
  });

  app.get(
    '/me/conversations',
    {
      schema: {
        querystring: z.object({
          as: z.enum(SENDER_ROLES).default('client'),
          page: z.coerce.number().int().min(1).max(500).default(1),
          limit: z.coerce.number().int().min(1).max(50).default(20),
        }),
      },
    },
    async (request) => messages.inbox(currentAuth(request).user, request.query.as, request.query.page, request.query.limit),
  );

  app.get('/me/conversations/unread', async (request) => messages.unread(currentAuth(request).user));

  app.post(
    '/me/conversations',
    {
      schema: { body: z.object({ companySlug: z.string().trim().max(120), body }) },
      config: { rateLimit: { max: 20, timeWindow: '10 minutes' } },
    },
    async (request, reply) => reply.code(201).send(await messages.start(currentAuth(request).user, request.body.companySlug, request.body.body)),
  );

  app.get(
    '/me/conversations/:id',
    { schema: { params: z.object({ id }), querystring: z.object({ before: id.optional() }) } },
    async (request) => messages.thread(currentAuth(request).user, request.params.id, request.query.before),
  );

  app.post(
    '/me/conversations/:id/messages',
    { schema: { params: z.object({ id }), body: z.object({ body }) }, config: { rateLimit: { max: 60, timeWindow: '10 minutes' } } },
    async (request, reply) => reply.code(201).send({ message: await messages.reply(currentAuth(request).user, request.params.id, request.body.body) }),
  );
};
