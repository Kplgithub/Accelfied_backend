import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { USER_STATUSES } from '../auth/user.model.js';
import type { AuthService } from '../auth/auth.service.js';
import { POST_KINDS, POST_STATUSES } from '../blog/blog.model.js';
import { postBody } from '../blog/blog.schemas.js';
import type { BlogService } from '../blog/blog.service.js';
import { COMPANY_STATUSES } from '../companies/company.model.js';
import { MEMBER_STATUSES, PERMISSIONS, ROLE_NAMES } from '../team/team.model.js';
import type { TeamService } from '../team/team.service.js';
import { EXPORT_TYPES, type AdminConsoleService } from './admin-console.service.js';
import { objectId, paging } from './admin.routes.js';

interface ConsoleDeps {
  console: AdminConsoleService;
  team: TeamService;
  blog: BlogService;
  auth: AuthService;
}

const actorOf = (headers: Record<string, unknown>) => String(headers['x-admin-actor'] ?? '').slice(0, 200).toLowerCase();
const memberBody = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: z.string().trim().min(2).max(120),
  role: z.enum(ROLE_NAMES),
  permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length),
});
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional();

/** Team, people, companies, blog, charts and reports for the admin panel. */
export const adminConsoleRoutes: FastifyPluginAsyncZod<ConsoleDeps> = async (app, { console: admin, team, blog, auth }) => {
  // ---- Team ----
  app.get('/team', async () => ({ items: await team.list() }));
  app.get('/team/lookup', { schema: { querystring: z.object({ email: z.string().email().max(200) }) } }, async (request) => ({
    member: await team.active(request.query.email),
  }));
  app.post('/team', { schema: { body: memberBody } }, async (request, reply) => {
    const member = await team.create(request.body, actorOf(request.headers));
    return reply.code(201).send({ id: member._id.toString() });
  });
  app.patch('/team/:id', { schema: { params: z.object({ id: objectId }), body: memberBody.omit({ email: true }).partial().extend({ status: z.enum(MEMBER_STATUSES).optional() }) } }, async (request, reply) => {
    await team.update(request.params.id, request.body);
    return reply.code(204).send();
  });
  app.delete('/team/:id', { schema: { params: z.object({ id: objectId }) } }, async (request, reply) => {
    await team.remove(request.params.id);
    return reply.code(204).send();
  });
  app.get('/activity', { schema: { querystring: z.object({ actor: z.string().max(200).optional(), target: z.string().max(40).optional(), ...paging }) } }, async (request) =>
    team.activity({ actor: request.query.actor, targetId: request.query.target }, request.query.page, request.query.limit),
  );

  // ---- People and companies ----
  app.get(
    '/users',
    { schema: { querystring: z.object({ q: z.string().max(100).optional(), status: z.enum(USER_STATUSES).optional(), type: z.enum(['client', 'provider']).optional(), ...paging }) } },
    async (request) => admin.users(request.query, request.query.page, request.query.limit),
  );
  app.get('/users/:id', { schema: { params: z.object({ id: objectId }) } }, async (request) => admin.user(request.params.id));
  app.patch('/users/:id', { schema: { params: z.object({ id: objectId }), body: z.object({ status: z.enum(USER_STATUSES) }) } }, async (request, reply) => {
    await auth.setStatus(request.params.id, request.body.status);
    return reply.code(204).send();
  });
  app.get(
    '/companies/search',
    {
      schema: {
        querystring: z.object({
          q: z.string().max(100).optional(),
          status: z.enum(COMPANY_STATUSES).optional(),
          verified: z.enum(['true', 'false']).optional(),
          ...paging,
        }),
      },
    },
    async (request) => {
      const { q, status, verified, page, limit } = request.query;
      return admin.companies({ q, status, verified: verified === undefined ? undefined : verified === 'true' }, page, limit);
    },
  );
  app.get('/companies/:id', { schema: { params: z.object({ id: objectId }) } }, async (request) => admin.company(request.params.id));

  // ---- Charts and reports ----
  app.get('/analytics', { schema: { querystring: z.object({ days: z.coerce.number().int().min(7).max(730).default(30) }) } }, async (request) =>
    admin.analytics(request.query.days),
  );
  app.get(
    '/export/:type',
    {
      schema: {
        params: z.object({ type: z.enum(EXPORT_TYPES) }),
        querystring: z.object({ from: isoDate, to: isoDate, after: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(2000).default(1000) }),
      },
    },
    async (request) => {
      const { from, to, after, limit } = request.query;
      // Dates are calendar days in IST; "to" includes that whole day.
      const day = (value: string, plus = 0) => new Date(Date.parse(`${value}T00:00:00+05:30`) + plus * 86_400_000);
      return admin.export(request.params.type, { from: from ? day(from) : undefined, to: to ? day(to, 1) : undefined }, after, limit);
    },
  );

  // ---- Blog ----
  app.get(
    '/blog',
    { schema: { querystring: z.object({ status: z.enum(POST_STATUSES).optional(), kind: z.enum(POST_KINDS).optional(), q: z.string().max(100).optional(), ...paging }) } },
    async (request) => blog.adminList(request.query, request.query.page, request.query.limit),
  );
  app.get('/blog/:id', { schema: { params: z.object({ id: objectId }) } }, async (request) => blog.adminGet(request.params.id));
  app.post('/blog', { schema: { body: postBody } }, async (request, reply) => reply.code(201).send(await blog.create(request.body, actorOf(request.headers))));
  app.patch('/blog/:id', { schema: { params: z.object({ id: objectId }), body: postBody } }, async (request) => blog.update(request.params.id, request.body, actorOf(request.headers)));
  app.delete('/blog/:id', { schema: { params: z.object({ id: objectId }) } }, async (request, reply) => {
    await blog.remove(request.params.id);
    return reply.code(204).send();
  });
};
