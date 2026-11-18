import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

const base = { MONGO_URI: 'mongodb://127.0.0.1/x', ADMIN_API_KEY: 'k'.repeat(32), IP_HASH_SALT: 's'.repeat(16) };

describe('SMTP_URL', () => {
  it('fills every SMTP setting from one value and turns email on', () => {
    const env = loadEnv({ ...base, SMTP_URL: 'smtps://hello%40accelfied.com:p%40ss%23word@smtp.zoho.in:465' });
    expect(env).toMatchObject({
      MAIL_DRIVER: 'smtp',
      SMTP_HOST: 'smtp.zoho.in',
      SMTP_PORT: 465,
      SMTP_SECURE: true,
      SMTP_USER: 'hello@accelfied.com',
      SMTP_PASS: 'p@ss#word',
      SUPPORT_EMAIL: 'hello@accelfied.com',
      MAIL_FROM: 'Accelfied <no-reply@accelfied.com>',
    });
  });

  it('defaults smtp:// to port 587 and keeps an explicit SUPPORT_EMAIL', () => {
    const env = loadEnv({ ...base, SMTP_URL: 'smtp://emailapikey:secret@smtp.zeptomail.in', SUPPORT_EMAIL: 'support@example.com' });
    expect(env).toMatchObject({ SMTP_PORT: 587, SMTP_SECURE: false, SMTP_USER: 'emailapikey', SUPPORT_EMAIL: 'support@example.com' });
  });

  it('still accepts the separate settings, and rejects a bad address', () => {
    expect(loadEnv({ ...base, MAIL_DRIVER: 'smtp', SMTP_HOST: 'mail.example.com' }).SMTP_HOST).toBe('mail.example.com');
    expect(() => loadEnv({ ...base, SMTP_URL: 'https://mail.example.com' })).toThrow(/SMTP_URL/);
  });
});

describe('Without an email provider', () => {
  it('reports that emails are not delivered, through the queue too', async () => {
    const { LogMailer, MailQueue } = await import('../src/lib/mailer.js');
    const { NotificationService } = await import('../src/modules/notifications/notification.service.js');
    expect(new NotificationService(new MailQueue(new LogMailer()), 'http://localhost:3000').delivers).toBe(false);
    expect(new NotificationService({ send: async () => undefined }, 'http://localhost:3000').delivers).toBe(true);
  });
});
