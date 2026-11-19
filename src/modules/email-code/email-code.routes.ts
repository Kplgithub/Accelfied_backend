import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import type { EmailCodeService } from './email-code.service.js';

/** Email confirmation by 6-digit code, for the signed-in account. */
export const emailCodeRoutes: FastifyPluginAsyncZod<{ codes: EmailCodeService; auth: AuthService }> = async (app, { codes, auth }) => {
  app.addHook('onRequest', requireAuth(auth));

  app.post('/auth/email-code', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } }, async (request) => {
    const sent = await codes.send(currentAuth(request).user.id);
    return sent ? { sent: true, ...sent } : { sent: false, alreadyConfirmed: true };
  });

  app.post(
    '/auth/email-code/verify',
    {
      schema: { body: z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }) },
      config: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
    },
    async (request, reply) => {
      await codes.verify(currentAuth(request).user.id, request.body.code);
      return reply.code(204).send();
    },
  );
};
