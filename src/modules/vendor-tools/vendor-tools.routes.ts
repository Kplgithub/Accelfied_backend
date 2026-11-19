import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import {
  featuredBody,
  idParam,
  performanceQuery,
  portfolioFromProjectBody,
  profileBody,
  projectsQuery,
  storyBody,
  taskParam,
} from './vendor-tools.schemas.js';
import { CERTIFICATION_RULES, type VendorToolsService } from './vendor-tools.service.js';

/** Public: team story, pinned review and earned certifications for a profile page. */
export const publicVendorToolsRoutes: FastifyPluginAsyncZod<{ tools: VendorToolsService }> = async (app, { tools }) => {
  app.get(
    '/companies/:slug/extras',
    { schema: { params: z.object({ slug: z.string().trim().min(1).max(120) }) } },
    async (request, reply) => {
      const extras = await tools.publicExtras(request.params.slug);
      reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
      return extras ?? { story: '', featuredReview: null, certifications: [] };
    },
  );
};

/** The signed-in company owner's tools, and every signed-in person's own profile. */
export const vendorToolsRoutes: FastifyPluginAsyncZod<{ tools: VendorToolsService; auth: AuthService }> = async (app, { tools, auth }) => {
  app.addHook('onRequest', requireAuth(auth));
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'private, no-store');
  });
  const userId = (request: Parameters<typeof currentAuth>[0]) => currentAuth(request).user.id;

  app.get('/me/profile', async (request) => ({ profile: await tools.profile(userId(request)) }));
  app.put('/me/profile', { schema: { body: profileBody } }, async (request) => ({ profile: await tools.saveProfile(userId(request), request.body) }));

  app.get('/me/company/workspace', async (request) => {
    const company = await tools.owned(userId(request));
    return tools.workspace(company.id);
  });

  app.put('/me/company/tasks/:key/skip', { schema: { params: taskParam } }, async (request) => {
    const company = await tools.owned(userId(request));
    return tools.skipTask(company.id, request.params.key, true);
  });

  app.delete('/me/company/tasks/:key/skip', { schema: { params: taskParam } }, async (request) => {
    const company = await tools.owned(userId(request));
    return tools.skipTask(company.id, request.params.key, false);
  });

  app.put('/me/company/featured-review', { schema: { body: featuredBody } }, async (request) => {
    const company = await tools.owned(userId(request));
    return tools.setFeatured(company, request.body.reviewId);
  });

  app.put('/me/company/story', { schema: { body: storyBody } }, async (request) => {
    const company = await tools.owned(userId(request));
    return tools.setStory(company, request.body.story);
  });

  app.get('/me/company/certifications', async (request) => {
    const company = await tools.owned(userId(request));
    return { rules: CERTIFICATION_RULES, items: await tools.certifications(company) };
  });

  app.get('/me/company/projects', { schema: { querystring: projectsQuery } }, async (request) => {
    const company = await tools.owned(userId(request));
    return tools.projects(company, request.query);
  });

  app.get('/me/company/projects/:id', { schema: { params: idParam } }, async (request) => {
    const company = await tools.owned(userId(request));
    return tools.project(company, request.params.id);
  });

  app.post('/me/company/projects/:id/portfolio', { schema: { params: idParam, body: portfolioFromProjectBody } }, async (request, reply) => {
    const company = await tools.owned(userId(request));
    return reply.code(201).send(await tools.addPortfolioFromProject(userId(request), company, request.params.id, request.body));
  });

  app.get('/me/company/performance', { schema: { querystring: performanceQuery } }, async (request) => {
    const company = await tools.owned(userId(request));
    return tools.performance(company.id, request.query.days, request.query.page);
  });
};
