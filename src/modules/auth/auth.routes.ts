import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { HttpError } from '../../lib/errors.js';
import { hashIp } from '../../lib/request.js';
import { currentAuth, requireAuth } from './auth.guard.js';
import { z } from 'zod';
import {
  changePasswordBody,
  forgotPasswordBody,
  loginBody,
  oauthFinishBody,
  oauthStartQuery,
  registerBody,
  resetPasswordBody,
  updateProfileBody,
} from './auth.schemas.js';
import type { AuthService } from './auth.service.js';
import { OAUTH_PROVIDERS, type OAuthService } from './oauth.service.js';

interface AuthDeps {
  auth: AuthService;
  oauth: OAuthService;
  ipSalt: string;
  /** Only redirect URIs on these origins may receive sign-in codes. */
  allowedOrigins: string[];
}

export const authRoutes: FastifyPluginAsyncZod<AuthDeps> = async (app, { auth, oauth, ipSalt, allowedOrigins }) => {
  const signedIn = requireAuth(auth);

  app.post(
    '/auth/register',
    { schema: { body: registerBody }, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const session = await auth.register(request.body, {
        userAgent: request.headers['user-agent'] ?? '',
        ipHash: hashIp(request.ip, ipSalt),
      });
      return reply.code(201).send(session);
    },
  );

  app.post(
    '/auth/login',
    { schema: { body: loginBody }, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (request) =>
      auth.login(request.body, { userAgent: request.headers['user-agent'] ?? '', ipHash: hashIp(request.ip, ipSalt) }),
  );

  const providerParams = z.object({ provider: z.enum(OAUTH_PROVIDERS) });

  app.get('/auth/oauth/providers', async () => ({ providers: oauth.enabled() }));

  app.get(
    '/auth/oauth/:provider/start',
    { schema: { params: providerParams, querystring: oauthStartQuery }, config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } },
    async (request) => {
      const { redirectUri, accountType, next } = request.query;
      if (!allowedOrigins.includes(new URL(redirectUri).origin)) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Redirect address is not allowed');
      }
      return oauth.start(request.params.provider, redirectUri, accountType, next);
    },
  );

  app.post(
    '/auth/oauth/:provider/finish',
    { schema: { params: providerParams, body: oauthFinishBody }, config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } },
    async (request) => {
      const { identity, accountType, next } = await oauth.finish(request.params.provider, request.body.code, request.body.state);
      const session = await auth.signInWithIdentity(identity, accountType, {
        userAgent: request.headers['user-agent'] ?? '',
        ipHash: hashIp(request.ip, ipSalt),
      });
      return { ...session, next };
    },
  );

  app.post('/auth/logout', { onRequest: signedIn }, async (request, reply) => {
    await auth.logout(currentAuth(request).tokenHash);
    return reply.code(204).send();
  });

  app.get('/auth/me', { onRequest: signedIn }, async (request) => ({ user: currentAuth(request).user }));

  app.patch('/auth/me', { onRequest: signedIn, schema: { body: updateProfileBody } }, async (request) => {
    const { user, tokenHash } = currentAuth(request);
    return { user: await auth.updateProfile(user.id, request.body.firstName, request.body.lastName, tokenHash) };
  });

  app.post(
    '/auth/change-password',
    { onRequest: signedIn, schema: { body: changePasswordBody }, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } },
    async (request, reply) => {
      const { user, tokenHash } = currentAuth(request);
      await auth.changePassword(user.id, request.body.currentPassword, request.body.password, tokenHash);
      return reply.code(204).send();
    },
  );

  app.post(
    '/auth/forgot-password',
    { schema: { body: forgotPasswordBody }, config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      await auth.forgotPassword(request.body.email);
      return reply.code(204).send();
    },
  );

  app.post(
    '/auth/reset-password',
    { schema: { body: resetPasswordBody }, config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      await auth.resetPassword(request.body.token, request.body.password);
      return reply.code(204).send();
    },
  );

  app.post(
    '/auth/verify-email',
    { schema: { body: z.object({ token: z.string().min(10).max(200) }) }, config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request) => auth.verifyEmail(request.body.token),
  );

  app.post(
    '/auth/resend-verification',
    { onRequest: signedIn, config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      await auth.resendVerification(currentAuth(request).user.id);
      return reply.code(204).send();
    },
  );
};
