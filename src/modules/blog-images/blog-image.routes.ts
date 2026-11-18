import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { IMAGE_TYPES, type ImageType } from './blog-image.model.js';
import { MAX_IMAGE_BYTES, type BlogImageService } from './blog-image.service.js';

const imageName = z.string().max(160).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*\.(png|jpg|webp)$/);

/** Public: serves a blog image by name. Names change whenever the bytes do, so caching is permanent. */
export const blogImageRoutes: FastifyPluginAsyncZod<{ images: BlogImageService }> = async (app, { images }) => {
  app.get('/blog-images/:name', { schema: { params: z.object({ name: imageName }) } }, async (request, reply) => {
    const image = await images.get(request.params.name);
    reply.header('cache-control', 'public, max-age=31536000, immutable');
    reply.header('x-content-type-options', 'nosniff');
    return reply.type(image.contentType).send(image.data);
  });
};

/** Admin: upload an image as base64 JSON. Mounted under /v1/admin. */
export const adminBlogImageRoutes: FastifyPluginAsyncZod<{ images: BlogImageService }> = async (app, { images }) => {
  app.post(
    '/blog-images',
    {
      // Base64 adds about a third to the size.
      bodyLimit: Math.ceil(MAX_IMAGE_BYTES * 1.4) + 4_096,
      schema: {
        body: z.object({
          name: z.string().trim().toLowerCase().min(1).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and dashes'),
          contentType: z.enum(Object.keys(IMAGE_TYPES) as [ImageType, ...ImageType[]]),
          base64: z.string().min(1),
        }),
      },
    },
    async (request, reply) =>
      reply.code(201).send(await images.upload(request.body, String(request.headers['x-admin-actor'] ?? '').slice(0, 200).toLowerCase())),
  );
};
