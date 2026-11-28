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
import { pricesBody } from '../billing/billing.schemas.js';
import type { BillingService } from '../billing/billing.service.js';
import type { CategoryService } from '../categories/category.service.js';
import { REPORT_STATUSES } from '../reviews/review-report.model.js';
import type { ReviewReportService } from '../reviews/review-report.service.js';
import { siteSettingsBody, type SiteService } from '../site/site.service.js';
import type { JourneyService } from '../journey/journey.service.js';

interface ConsoleDeps {
  console: AdminConsoleService;
  team: TeamService;
  blog: BlogService;
  auth: AuthService;
  reports: ReviewReportService;
  site: SiteService;
  categories: CategoryService;
  billing: BillingService;
  journey?: JourneyService;
}

const slug = z.string().trim().toLowerCase().max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and dashes');
const categoryBody = z.object({
  name: z.string().trim().min(2).max(80),
  group: z.string().trim().min(2).max(60),
  groupSlug: slug,
  description: z.string().trim().max(300).default(''),
  popular: z.boolean().default(false),
  order: z.number().int().min(0).max(999).default(0),
  active: z.boolean().default(true),
});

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
export const adminConsoleRoutes: FastifyPluginAsyncZod<ConsoleDeps> = async (app, { console: admin, team, blog, auth, reports, site, categories, billing, journey }) => {
  app.get('/journey', { schema: { querystring: z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }) } }, async (request) =>
    journey ? journey.summary(request.query.days) : null,
  );
  // ---- Review reports ----
  app.get('/review-reports', { schema: { querystring: z.object({ status: z.enum(REPORT_STATUSES).default('open'), ...paging }) } }, async (request) =>
    reports.list(request.query.status, request.query.page, request.query.limit),
  );
  app.patch(
    '/review-reports/:id',
    { schema: { params: z.object({ id: objectId }), body: z.object({ status: z.enum(['upheld', 'dismissed']), note: z.string().trim().max(1000).default('') }) } },
    async (request, reply) => {
      await reports.decide(request.params.id, request.body.status, request.body.note);
      return reply.code(204).send();
    },
  );

  // ---- Services, featured companies and settings ----
  app.get('/categories', async () => ({ items: await categories.adminList() }));
  app.post('/categories', { schema: { body: categoryBody.extend({ slug }) } }, async (request, reply) => {
    const { slug: id, ...input } = request.body;
    await categories.create(id, input);
    return reply.code(201).send({ slug: id });
  });
  app.patch('/categories/:slug', { schema: { params: z.object({ slug }), body: categoryBody.partial() } }, async (request, reply) => {
    await categories.update(request.params.slug, request.body);
    return reply.code(204).send();
  });
  app.get('/featured', async () => ({ items: await site.featuredForAdmin() }));
  app.put('/featured', { schema: { body: z.object({ slugs: z.array(z.string().max(120)).max(12) }) } }, async (request, reply) => {
    await site.setFeatured(request.body.slugs);
    return reply.code(204).send();
  });
  app.get('/settings/site', async () => site.settings());
  app.put('/settings/site', { schema: { body: siteSettingsBody } }, async (request, reply) => {
    await site.saveSettings(request.body);
    return reply.code(204).send();
  });
  app.get('/settings/billing', async () => billing.settingsForAdmin());
  app.put('/settings/billing', { schema: { body: pricesBody } }, async (request, reply) => {
    await billing.prices.save(request.body.prices, actorOf(request.headers) || 'admin');
    site.revalidate();
    return reply.code(204).send();
  });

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
