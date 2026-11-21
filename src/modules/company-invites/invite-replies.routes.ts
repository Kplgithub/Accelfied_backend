import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { HttpError } from '../../lib/errors.js';
import type { InviteReplyService } from './invite-replies.js';

/**
 * Public: Brevo posts parsed replies here (through the website's /api/webhooks/brevo-inbound,
 * since the API is not public). The x-inbound-key header proves it is our Brevo webhook.
 */
export const inviteReplyWebhookRoutes: FastifyPluginAsyncZod<{ replies: InviteReplyService }> = async (app, { replies }) => {
  app.post('/webhooks/brevo-inbound', { bodyLimit: 5 * 1024 * 1024, config: { rateLimit: false } }, async (request, reply) => {
    if (!replies.checkKey(request.headers['x-inbound-key'])) throw new HttpError(401, 'UNAUTHORIZED', 'Unknown webhook');
    const matched = await replies.receive(request.body);
    return reply.code(200).send({ ok: true, matched });
  });
};

/** Admin side, registered inside /v1/admin (admin key and activity log). */
export const adminInviteReplyRoutes: FastifyPluginAsyncZod<{ replies: InviteReplyService }> = async (app, { replies }) => {
  app.get('/invite-replies', async () => {
    const setting = await replies.setting();
    return { connected: Boolean(setting), domain: setting?.domain ?? '', connectedAt: setting?.connectedAt ?? null };
  });

  app.post(
    '/invite-replies/connect',
    {
      schema: {
        body: z.object({
          domain: z.string().trim().min(4).max(200).default('reply.accelfied.com'),
          /** Used once to create the webhook in Brevo; never saved or logged. */
          brevoApiKey: z.string().trim().min(10).max(300),
        }),
      },
    },
    async (request) => {
      const setting = await replies.connect(request.body.domain, request.body.brevoApiKey);
      return { connected: true, domain: setting.domain, connectedAt: setting.connectedAt };
    },
  );

  app.post('/invite-replies/disconnect', async (_request, reply) => {
    await replies.disconnect();
    return reply.code(204).send();
  });
};
