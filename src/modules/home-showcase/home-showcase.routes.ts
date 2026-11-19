import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { homeShowcaseBody, logoUploadBody } from './home-showcase.schemas.js';
import { MAX_LOGO_BYTES, type HomeShowcaseService } from './home-showcase.service.js';

/** Public: the admin-chosen home page sections. */
export const homeShowcaseRoutes: FastifyPluginAsyncZod<{ showcase: HomeShowcaseService }> = async (app, { showcase }) => {
  app.get('/home/showcase', async (_request, reply) => {
    reply.header('cache-control', 'public, max-age=60, stale-while-revalidate=300');
    return showcase.showcase();
  });
};

/** Admin: choose categories and companies, and manage client logos. Mounted under /v1/admin. */
export const adminHomeShowcaseRoutes: FastifyPluginAsyncZod<{ showcase: HomeShowcaseService }> = async (app, { showcase }) => {
  app.get('/home-showcase', async () => showcase.adminView());
  app.put('/home-showcase', { schema: { body: homeShowcaseBody } }, async (request, reply) => {
    await showcase.save(request.body);
    return reply.code(204).send();
  });
  app.post(
    '/home-showcase/logos',
    // Base64 adds about a third to the size.
    { bodyLimit: Math.ceil(MAX_LOGO_BYTES * 1.4) + 4_096, schema: { body: logoUploadBody } },
    async (request, reply) => reply.code(201).send(await showcase.uploadLogo(request.body)),
  );
};
