import type { FastifyRequest } from 'fastify';
import { unauthorized } from '../../lib/errors.js';
import type { AuthContext, AuthService } from './auth.service.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
  }
}

/** onRequest hook that rejects requests without a valid `Authorization: Bearer <token>` session. */
export function requireAuth(auth: AuthService) {
  return async (request: FastifyRequest): Promise<void> => {
    const header = request.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const context = token ? await auth.authenticate(token) : null;
    if (!context) throw unauthorized('Please log in to continue');
    request.auth = context;
  };
}

export function currentAuth(request: FastifyRequest): AuthContext {
  if (!request.auth) throw unauthorized('Please log in to continue');
  return request.auth;
}
