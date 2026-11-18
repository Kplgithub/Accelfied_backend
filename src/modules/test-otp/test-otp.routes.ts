import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import { password } from '../auth/auth.schemas.js';
import type { AuthService } from '../auth/auth.service.js';
import type { TestOtpService } from './test-otp.service.js';

const code = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code');
const limit = { rateLimit: { max: 10, timeWindow: '15 minutes' } };

/** Code-on-screen steps for testing without email. Every route but the status answers 404 while TEST_OTP is unset. */
export const testOtpRoutes: FastifyPluginAsyncZod<{ otp: TestOtpService; auth: AuthService }> = async (app, { otp, auth }) => {
  const signedIn = requireAuth(auth);

  app.get('/test-otp', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
    return { enabled: otp.enabled };
  });

  app.post(
    '/auth/reset-password/code',
    { schema: { body: z.object({ email: z.string().trim().toLowerCase().email().max(200), code, password }) }, config: limit },
    async (request, reply) => {
      await otp.resetPassword(request.body.email, request.body.code, request.body.password);
      return reply.code(204).send();
    },
  );

  app.post('/auth/verify-email/code', { onRequest: signedIn, schema: { body: z.object({ code }) }, config: limit }, async (request, reply) => {
    await otp.verifyEmail(currentAuth(request).user.id, request.body.code);
    return reply.code(204).send();
  });

  app.post(
    '/claims/:id/confirm/code',
    { onRequest: signedIn, schema: { params: z.object({ id: z.string().max(40) }), body: z.object({ code }) }, config: limit },
    async (request, reply) => {
      await otp.confirmClaim(currentAuth(request).user.id, request.params.id, request.body.code);
      return reply.code(204).send();
    },
  );
};
