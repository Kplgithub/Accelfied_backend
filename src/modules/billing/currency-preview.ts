import { createHmac } from 'node:crypto';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { HttpError } from '../../lib/errors.js';

/** A preview link works for a week, then the team makes a new one. */
const PREVIEW_DAYS = 7;

/**
 * A signed "show the site as if I were in this country" token, for the team to test prices from
 * anywhere. Signed with the secret the website already shares with the API (WEBSITE_REVALIDATE_SECRET
 * here, REVALIDATE_SECRET on the website), so the website can check it without calling us.
 * Format: `<country>.<expires, unix seconds>.<hex HMAC-SHA256 of "currency-preview:<country>.<expires>">`.
 */
export function currencyPreviewToken(country: string, secret: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + PREVIEW_DAYS * 86_400;
  const payload = `${country}.${expires}`;
  return `${payload}.${createHmac('sha256', secret).update(`currency-preview:${payload}`).digest('hex')}`;
}

/** Admin: a link that opens the website as a visitor from India or abroad would see it. */
export const adminCurrencyPreviewRoutes: FastifyPluginAsyncZod<{ secret?: string; websiteUrl: string }> = async (app, { secret, websiteUrl }) => {
  app.get(
    '/currency-preview',
    { schema: { querystring: z.object({ country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a two-letter country code, such as IN or US') }) } },
    async (request) => {
      if (!secret) throw new HttpError(503, 'PREVIEW_OFF', 'Set WEBSITE_REVALIDATE_SECRET on the API (the same value as REVALIDATE_SECRET on the website) to make preview links.');
      const token = currencyPreviewToken(request.query.country, secret);
      return { url: `${websiteUrl.replace(/\/+$/, '')}/currency-preview?t=${encodeURIComponent(token)}`, expiresInDays: PREVIEW_DAYS };
    },
  );
};
