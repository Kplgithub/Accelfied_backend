import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { createPersonalLink, deletePersonalLink, listPersonalLinks, normalizePhone, recordPersonalLinkClick } from './personal-link.service.js';

const objectId = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });

/** Admin side, registered inside /v1/admin (admin key and activity log). */
export const adminPersonalLinkRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/personal-links',
    {
      schema: {
        querystring: z.object({
          q: z.string().trim().min(2).max(100).optional(),
          clicked: z.enum(['yes', 'no']).optional(),
          page: z.coerce.number().int().min(1).max(1000).default(1),
          limit: z.coerce.number().int().min(1).max(100).default(25),
        }),
      },
    },
    async (request) =>
      listPersonalLinks(
        { q: request.query.q, clicked: request.query.clicked ? request.query.clicked === 'yes' : undefined },
        request.query.page,
        request.query.limit,
      ),
  );

  app.post(
    '/personal-links',
    {
      schema: {
        body: z.object({
          companyName: z.string().trim().min(2).max(120),
          note: z.string().trim().max(200).default(''),
          phone: z
            .string()
            .trim()
            .max(30)
            .default('')
            .refine((value) => !value || normalizePhone(value) !== '', 'Enter a valid WhatsApp number, like 98290 00000 or +91 98290 00000'),
        }),
      },
    },
    async (request, reply) => {
      const actor = String(request.headers['x-admin-actor'] ?? '').slice(0, 200).toLowerCase();
      return reply.code(201).send(await createPersonalLink({ ...request.body, actor }));
    },
  );

  app.delete('/personal-links/:id', { schema: { params: objectId } }, async (request, reply) => {
    if (!(await deletePersonalLink(request.params.id))) throw notFound('This link does not exist');
    return reply.code(204).send();
  });
};

/** Public: the join page calls this (through the website) when it opens with ?ref=<ref>. */
export const personalLinkRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/personal-links/click',
    {
      schema: { body: z.object({ ref: z.string().trim().toLowerCase().min(1).max(100) }) },
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      await recordPersonalLinkClick(request.body.ref);
      return reply.code(204).send();
    },
  );
};
