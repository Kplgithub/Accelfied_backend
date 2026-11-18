import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currentAuth, requireAuth } from '../auth/auth.guard.js';
import type { AuthService } from '../auth/auth.service.js';
import { ReviewDraftModel, type ReviewDraft } from './review-draft.model.js';

const slugParam = z.object({ slug: z.string().trim().min(1).max(120).regex(/^[a-z0-9-]+$/, 'Invalid company') });

/** Flat answers only: field name to a short text, number or yes/no. */
const draftBody = z.object({
  step: z.coerce.number().int().min(0).max(50),
  answers: z
    .record(z.string().regex(/^[a-zA-Z.]{1,40}$/), z.union([z.string().max(5000), z.number(), z.boolean()]))
    .refine((value) => Object.keys(value).length <= 40, 'Too many answers'),
});

const toDto = (draft: ReviewDraft) => ({
  companySlug: draft.companySlug,
  step: draft.step,
  answers: draft.answers ?? {},
  updatedAt: draft.updatedAt.toISOString(),
});

/** "Save & exit" for the step-by-step review: one draft per reviewer and company. */
export const reviewDraftRoutes: FastifyPluginAsyncZod<{ auth: AuthService }> = async (app, { auth }) => {
  app.addHook('onRequest', requireAuth(auth));
  app.addHook('onSend', async (_request, reply) => {
    reply.header('cache-control', 'private, no-store');
  });

  app.get('/me/review-drafts', async (request) => {
    const drafts = await ReviewDraftModel.find({ userId: currentAuth(request).user.id }).sort({ updatedAt: -1 }).limit(20).lean<ReviewDraft[]>();
    return { items: drafts.map(toDto) };
  });

  app.get('/me/review-drafts/:slug', { schema: { params: slugParam } }, async (request) => {
    const draft = await ReviewDraftModel.findOne({ userId: currentAuth(request).user.id, companySlug: request.params.slug }).lean<ReviewDraft>();
    return { draft: draft ? toDto(draft) : null };
  });

  app.put(
    '/me/review-drafts/:slug',
    { schema: { params: slugParam, body: draftBody }, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request) => {
      const draft = await ReviewDraftModel.findOneAndUpdate(
        { userId: currentAuth(request).user.id, companySlug: request.params.slug },
        { $set: { step: request.body.step, answers: request.body.answers } },
        { upsert: true, returnDocument: 'after' },
      ).lean<ReviewDraft>();
      return { draft: draft ? toDto(draft) : null };
    },
  );

  app.delete('/me/review-drafts/:slug', { schema: { params: slugParam } }, async (request, reply) => {
    await ReviewDraftModel.deleteOne({ userId: currentAuth(request).user.id, companySlug: request.params.slug });
    return reply.code(204).send();
  });
};
