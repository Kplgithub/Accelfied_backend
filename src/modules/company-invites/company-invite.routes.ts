import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { COMPANY_INVITE_STATUSES } from './company-invite.model.js';
import { INVITE_FALLBACK_PATH, INVITE_LINKS, openInviteLink } from './company-invite-clicks.js';
import type { CompanyInviteService } from './company-invite.service.js';

/** Most invites one request may add. A bigger CSV is sent in parts by the admin panel. */
export const MAX_INVITES_PER_REQUEST = 500;

const objectId = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });

const website = z
  .string()
  .trim()
  .max(300)
  .transform((value) => (value && !/^https?:\/\//i.test(value) ? `https://${value}` : value))
  .pipe(z.string().url().or(z.literal('')))
  .default('');

const invite = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  companyName: z.string().trim().min(2).max(120),
  contactName: z.string().trim().max(120).default(''),
  website,
  city: z.string().trim().max(80).default(''),
});

/** Admin side, registered inside /v1/admin (admin key and activity log). */
export const adminCompanyInviteRoutes: FastifyPluginAsyncZod<{ invites: CompanyInviteService }> = async (app, { invites }) => {
  app.get(
    '/company-invites',
    {
      schema: {
        querystring: z.object({
          status: z.enum(COMPANY_INVITE_STATUSES).optional(),
          q: z.string().trim().min(2).max(100).optional(),
          clicked: z.enum(['yes', 'no']).optional(),
          replied: z.enum(['yes', 'no']).optional(),
          page: z.coerce.number().int().min(1).max(1000).default(1),
          limit: z.coerce.number().int().min(1).max(100).default(25),
        }),
      },
    },
    async (request) => invites.list(
        { status: request.query.status, q: request.query.q, clicked: request.query.clicked ? request.query.clicked === 'yes' : undefined, replied: request.query.replied ? request.query.replied === 'yes' : undefined },
        request.query.page, request.query.limit),
  );

  app.post(
    '/company-invites',
    {
      bodyLimit: 1024 * 1024,
      schema: {
        body: z.object({
          invites: z.array(invite).min(1).max(MAX_INVITES_PER_REQUEST),
          /** false sends the first email only. */
          followUps: z.boolean().default(true),
          /**
           * true: before the first email, publish a profile made from the company's website with
           * an account without a password as its owner, and put a set-password link in the emails.
           */
          prepareProfiles: z.boolean().default(false),
        }),
      },
    },
    async (request, reply) => {
      const actor = String(request.headers['x-admin-actor'] ?? '').slice(0, 200).toLowerCase();
      const result = await invites.create(request.body.invites, { followUps: request.body.followUps, actor, prepareProfiles: request.body.prepareProfiles });
      return reply.code(201).send({ ...result, emailOn: invites.emailOn });
    },
  );

  app.post('/company-invites/:id/follow-up', { schema: { params: objectId } }, async (request, reply) => {
    if (!(await invites.followUpNow(request.params.id))) throw notFound('This invite is not waiting for a follow-up');
    return reply.code(204).send();
  });

  app.post('/company-invites/:id/stop', { schema: { params: objectId } }, async (request, reply) => {
    if (!(await invites.stop(request.params.id))) throw notFound('This invite is not active');
    return reply.code(204).send();
  });
};

/** Public: the "stop these emails" link in every invite. */
export const companyInviteRoutes: FastifyPluginAsyncZod<{ invites: CompanyInviteService }> = async (app, { invites }) => {
  app.post(
    '/company-invites/unsubscribe',
    {
      schema: { body: z.object({ token: z.string().min(10).max(100) }) },
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } },
    },
    async (request) => {
      const result = await invites.unsubscribe(request.body.token);
      if (!result) throw notFound('This link is not valid');
      return result;
    },
  );

  /** A link in an invite email was opened. The website calls this, then redirects to `path`. */
  app.post(
    '/company-invites/click',
    {
      schema: {
        body: z.object({
          token: z.string().min(10).max(100),
          link: z.enum(INVITE_LINKS).catch('join'),
          step: z.coerce.number().int().min(1).max(3).catch(1),
          record: z.boolean().default(true),
        }),
      },
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (request) => {
      const { token, link, step, record } = request.body;
      return (await openInviteLink(token, link, step, { record })) ?? { path: INVITE_FALLBACK_PATH };
    },
  );
};
