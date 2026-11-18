import multipart from '@fastify/multipart';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { HttpError } from '../../lib/errors.js';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { MAX_UPLOAD_BYTES, UPLOAD_KINDS, type UploadService } from './upload.service.js';

/** Signed-in people upload pictures for their company: logo, portfolio and team photos. */
export const uploadRoutes: FastifyPluginAsyncZod<{ uploads: UploadService; auth: AuthService }> = async (app, { uploads, auth }) => {
  await app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 2, parts: 3 } });

  app.post(
    '/me/uploads',
    {
      onRequest: requireAuth(auth),
      schema: { querystring: z.object({ kind: z.enum(UPLOAD_KINDS) }) },
      config: { rateLimit: { max: 30, timeWindow: '10 minutes' } },
      bodyLimit: MAX_UPLOAD_BYTES + 64 * 1024,
    },
    async (request, reply) => {
      currentAuth(request);
      const file = await request.file().catch(() => undefined);
      if (!file) throw new HttpError(400, 'VALIDATION_ERROR', 'Choose a picture to upload');
      let buffer: Buffer;
      try {
        buffer = await file.toBuffer();
      } catch {
        throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Use a picture under 5 MB');
      }
      if (file.file.truncated) throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Use a picture under 5 MB');
      return reply.code(201).send(await uploads.saveImage(buffer, request.query.kind));
    },
  );
};
