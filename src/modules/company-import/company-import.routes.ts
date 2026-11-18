import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { importBody, importListQuery } from './company-import.schemas.js';
import type { CompanyImportService } from './company-import.service.js';

/** A full file of researched companies is bigger than the API's default body limit. */
const IMPORT_BODY_LIMIT = 2 * 1024 * 1024;

/** Admin bulk import of companies. Registered inside /v1/admin, so it sits behind the admin key and the activity log. */
export const adminCompanyImportRoutes: FastifyPluginAsyncZod<{ imports: CompanyImportService }> = async (app, { imports }) => {
  app.get('/company-imports', { schema: { querystring: importListQuery } }, async (request) =>
    imports.list(request.query.page, request.query.limit),
  );

  app.get('/company-imports/:id', { schema: { params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) }) } }, async (request) => {
    const run = await imports.get(request.params.id);
    if (!run) throw notFound('Import not found');
    return run;
  });

  app.post('/company-imports/preview', { bodyLimit: IMPORT_BODY_LIMIT, schema: { body: importBody } }, async (request) =>
    imports.preview(request.body.companies),
  );

  app.post('/company-imports', { bodyLimit: IMPORT_BODY_LIMIT, schema: { body: importBody } }, async (request, reply) => {
    const actor = String(request.headers['x-admin-actor'] ?? '').slice(0, 200).toLowerCase();
    const summary = await imports.run(request.body.companies, { publish: request.body.publish, actor });
    return reply.code(201).send(summary);
  });
};
