import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { hashIp } from '../../lib/request.js';
import { currentAuth, requireAuth } from './auth.guard.js';
import { changePasswordBody, forgotPasswordBody, loginBody, registerBody, resetPasswordBody, updateProfileBody } from './auth.schemas.js';
import type { AuthService } from './auth.service.js';

export const authRoutes: FastifyPluginAsyncZod<{ auth: AuthService; ipSalt: string }> = async (app, { auth, ipSalt }) => {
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
};
