import { timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';

/** Header the website sends on its own read requests while `next build` prerenders pages. */
export const BUILD_KEY_HEADER = 'x-build-key';

/**
 * True for a read request that carries the shared website secret. Such requests skip the global
 * rate limit, so prerendering a thousand pages from the website server does not hit 429.
 * Visitors never have the secret, so their limit is unchanged; writes are never exempt.
 */
export function isTrustedBuildRead(secret: string | undefined, request: FastifyRequest): boolean {
  if (!secret || (request.method !== 'GET' && request.method !== 'HEAD')) return false;
  const sent = request.headers[BUILD_KEY_HEADER];
  if (typeof sent !== 'string' || !sent) return false;
  const a = Buffer.from(sent);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
