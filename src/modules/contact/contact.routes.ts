import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { hashIp, toPage } from '../../lib/request.js';
import { objectId, paging } from '../admin/admin.routes.js';
import type { NotificationService } from '../notifications/notification.service.js';
import { CONTACT_STATUSES, CONTACT_TOPICS, ContactMessageModel, type ContactMessage } from './contact.model.js';

const contactBody = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(200),
  phone: z.string().trim().max(30).default(''),
  company: z.string().trim().max(120).default(''),
  topic: z.enum(CONTACT_TOPICS),
  message: z.string().trim().min(10, 'Tell us a little more').max(5000),
  /** Honeypot. */
  companyFax: z.string().max(0).optional(),
});

/** Public contact form. Saved for the admin panel and emailed to our inbox. */
export const contactRoutes: FastifyPluginAsyncZod<{ notify: NotificationService; ipSalt: string }> = async (app, { notify, ipSalt }) => {
  app.post('/contact', { schema: { body: contactBody }, config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const { companyFax: _honeypot, ...body } = request.body;
    await ContactMessageModel.create({ ...body, ipHash: hashIp(request.ip, ipSalt) });
    notify.contactMessage({ name: body.name, email: body.email, phone: body.phone, topic: body.topic, company: body.company, body: body.message });
    return reply.code(204).send();
  });
};

/** Admin: contact form messages. Mounted under /v1/admin. */
export const adminContactRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/contact-messages', { schema: { querystring: z.object({ status: z.enum(CONTACT_STATUSES).default('new'), ...paging }) } }, async (request) => {
    const { status, page, limit } = request.query;
    const [rows, total] = await Promise.all([
      ContactMessageModel.find({ status }, { ipHash: 0 }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean<ContactMessage[]>(),
      ContactMessageModel.countDocuments({ status }),
    ]);
    return toPage(rows, total, page, limit);
  });

  app.patch(
    '/contact-messages/:id',
    { schema: { params: z.object({ id: objectId }), body: z.object({ status: z.enum(CONTACT_STATUSES) }) } },
    async (request, reply) => {
      const result = await ContactMessageModel.updateOne({ _id: request.params.id }, { $set: { status: request.body.status } });
      if (!result.matchedCount) throw notFound('Message not found');
      return reply.code(204).send();
    },
  );
};
