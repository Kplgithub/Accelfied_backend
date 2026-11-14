import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { objectId } from '../admin/admin.routes.js';
import { DEPTH_MARKS, DEVICES, SOURCES, TIME_MARKS } from './blog-stats.model.js';
import { SORTS, type BlogStatsService } from './blog-stats.service.js';

const mark = <T extends readonly number[]>(marks: T) => z.number().int().refine((value) => marks.includes(value)) as unknown as z.ZodType<T[number]>;

const readEvent = z.object({
  slug: z.string().trim().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  first: z.boolean().default(false),
  newReader: z.boolean().default(false),
  /** Capped so one report can never add more than 15 minutes. */
  seconds: z.number().int().min(0).max(900).default(0),
  depth: z.array(mark(DEPTH_MARKS)).max(DEPTH_MARKS.length).default([]),
  time: z.array(mark(TIME_MARKS)).max(TIME_MARKS.length).default([]),
  device: z.enum(DEVICES).optional(),
  source: z.enum(SOURCES).optional(),
});

/** Public: the website's server forwards each reader's report here. Always answers 204. */
export const blogReadRoutes: FastifyPluginAsyncZod<{ stats: BlogStatsService }> = async (app, { stats }) => {
  app.post(
    '/blog/reads',
    { schema: { body: readEvent }, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      await stats.record(request.body);
      return reply.code(204).send();
    },
  );
};

const range = z.coerce.number().int().refine((value) => [7, 30, 90, 365].includes(value)).default(30);

/** Admin: read counts and reading time per post. Mounted under /v1/admin. */
export const adminBlogStatsRoutes: FastifyPluginAsyncZod<{ stats: BlogStatsService }> = async (app, { stats }) => {
  app.get(
    '/blog-stats',
    {
      schema: {
        querystring: z.object({
          days: range,
          sort: z.enum(SORTS).default('views'),
          page: z.coerce.number().int().min(1).max(10_000).default(1),
          limit: z.coerce.number().int().min(1).max(100).default(25),
        }),
      },
    },
    async (request) => {
      const { days, sort, page, limit } = request.query;
      return stats.summary(days, page, limit, sort);
    },
  );

  app.get(
    '/blog-stats/:id',
    { schema: { params: z.object({ id: objectId }), querystring: z.object({ days: range }) } },
    async (request) => stats.post(request.params.id, request.query.days),
  );
};
