import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import type { CheckoutReminderService } from './checkout-reminder.service.js';

/** Public: the "stop these reminders" link in every Verified plan reminder. */
export const checkoutReminderRoutes: FastifyPluginAsyncZod<{ reminders: CheckoutReminderService }> = async (app, { reminders }) => {
  app.post(
    '/checkout-reminders/unsubscribe',
    {
      schema: { body: z.object({ token: z.string().min(20).max(100) }) },
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } },
    },
    async (request) => {
      if (!(await reminders.unsubscribe(request.body.token))) throw notFound('This link is not valid');
      return { ok: true };
    },
  );
};
