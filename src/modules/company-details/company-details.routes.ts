import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import type { CompanyService } from '../companies/company.service.js';
import {
  awardBody,
  basicsBody,
  clientFocusBody,
  idParam,
  industriesBody,
  locationsBody,
  packageBody,
  servicesBody,
} from './company-details.schemas.js';
import type { CompanyDetailsService } from './company-details.service.js';

/** Public: the extra profile sections (client focus, awards, packages, pricing from reviews). */
export const publicCompanyDetailsRoutes: FastifyPluginAsyncZod<{ details: CompanyDetailsService }> = async (app, { details }) => {
  app.get(
    '/companies/:slug/details',
    { schema: { params: z.object({ slug: z.string().trim().min(1).max(120) }) } },
    async (request, reply) => {
      reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
      return details.getPublic(request.params.slug);
    },
  );
};

/** Edit Profile sections for the signed-in company owner. Each save returns the updated listing and details. */
export const companyDetailsRoutes: FastifyPluginAsyncZod<{ details: CompanyDetailsService; companies: CompanyService; auth: AuthService }> = async (
  app,
  { details, companies, auth },
) => {
  app.addHook('onRequest', requireAuth(auth));
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'private, no-store');
  });
  const userId = (request: Parameters<typeof currentAuth>[0]) => currentAuth(request).user.id;
  const snapshot = async (id: string) => {
    const [company, extra] = await Promise.all([companies.getOwned(id), details.getOwned(id)]);
    return { company, details: extra };
  };

  app.get('/me/company/details', async (request) => snapshot(userId(request)));

  app.put('/me/company/basics', { schema: { body: basicsBody } }, async (request) => {
    await details.updateBasics(userId(request), request.body);
    return snapshot(userId(request));
  });

  app.put('/me/company/services', { schema: { body: servicesBody } }, async (request) => {
    await details.updateServices(userId(request), request.body);
    return snapshot(userId(request));
  });

  app.put('/me/company/industries', { schema: { body: industriesBody } }, async (request) => {
    await details.updateIndustries(userId(request), request.body.industries);
    return snapshot(userId(request));
  });

  app.put('/me/company/locations', { schema: { body: locationsBody } }, async (request) => {
    await details.updateLocations(userId(request), request.body);
    return snapshot(userId(request));
  });

  app.put('/me/company/client-focus', { schema: { body: clientFocusBody } }, async (request) => {
    await details.updateClientFocus(userId(request), request.body);
    return snapshot(userId(request));
  });

  app.post('/me/company/awards', { schema: { body: awardBody } }, async (request, reply) => {
    await details.addAward(userId(request), request.body);
    return reply.code(201).send(await snapshot(userId(request)));
  });

  app.delete('/me/company/awards/:id', { schema: { params: idParam } }, async (request) => {
    await details.removeAward(userId(request), request.params.id);
    return snapshot(userId(request));
  });

  app.post('/me/company/packages', { schema: { body: packageBody } }, async (request, reply) => {
    await details.savePackage(userId(request), request.body);
    return reply.code(201).send(await snapshot(userId(request)));
  });

  app.put('/me/company/packages/:id', { schema: { params: idParam, body: packageBody } }, async (request) => {
    await details.savePackage(userId(request), request.body, request.params.id);
    return snapshot(userId(request));
  });

  app.delete('/me/company/packages/:id', { schema: { params: idParam } }, async (request) => {
    await details.removePackage(userId(request), request.params.id);
    return snapshot(userId(request));
  });
};
