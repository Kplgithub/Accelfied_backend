import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { FallbackMailer, isQuotaError, isRecipientError, istDay } from '../src/lib/fallback-mailer.js';
import { MailQueue, SmtpMailer, type MailMessage, type Mailer } from '../src/lib/mailer.js';

const msg: MailMessage = { to: 'a@example.org', subject: 'Hi', text: 'Hello' };

function recorder(fail?: () => Error | null): Mailer & { sent: MailMessage[] } {
  const sent: MailMessage[] = [];
  return {
    sent,
    async send(message) {
      const error = fail?.();
      if (error) throw error;
      sent.push(message);
    },
  };
}

const quota = () => Object.assign(new Error('552 Daily sending limit reached'), { responseCode: 552 });

describe('isQuotaError', () => {
  it('recognises limit errors but not per-email problems', () => {
    expect(isQuotaError(quota())).toBe(true);
    expect(isQuotaError(Object.assign(new Error('x'), { responseCode: 429 }))).toBe(true);
    expect(isQuotaError(new Error('Your account has exceeded its quota'))).toBe(true);
    expect(isQuotaError(new Error('550 Mailbox unavailable: no such user'))).toBe(false);
    expect(isQuotaError(new Error('connect ETIMEDOUT'))).toBe(false);
    expect(isQuotaError(null)).toBe(false);
  });
});

describe('FallbackMailer', () => {
  it('uses the main provider until its limit is hit, then the backup for the rest of the IST day', async () => {
    let now = new Date('2026-12-02T10:00:00Z');
    let exhausted = false;
    const main = recorder(() => (exhausted ? quota() : null));
    const backup = recorder();
    const logs: string[] = [];
    const mailer = new FallbackMailer(main, backup, (m) => logs.push(m), () => now);

    await mailer.send(msg);
    expect(main.sent).toHaveLength(1);

    exhausted = true;
    await mailer.send(msg); // hits the limit, resent through the backup
    expect(backup.sent).toHaveLength(1);
    expect(mailer.usingBackup).toBe(true);
    expect(logs).toHaveLength(1);

    exhausted = false; // even if main would work, stay on backup today
    now = new Date('2026-12-02T18:00:00Z'); // 23:30 IST, same IST day
    await mailer.send(msg);
    expect(backup.sent).toHaveLength(2);
    expect(main.sent).toHaveLength(1);

    now = new Date('2026-12-02T18:31:00Z'); // 00:01 IST next day
    await mailer.send(msg);
    expect(main.sent).toHaveLength(2);
    expect(mailer.usingBackup).toBe(false);
  });

  it('sends an account email through the backup when the main provider fails for another reason, without switching for the day', async () => {
    const main = recorder(() => new Error('connect ETIMEDOUT'));
    const backup = recorder();
    const mailer = new FallbackMailer(main, backup);
    await mailer.send(msg);
    expect(backup.sent).toHaveLength(1);
    expect(mailer.usingBackup).toBe(false);
  });

  it('does not spend backup capacity on bulk mail when the main provider fails for another reason', async () => {
    const backup = recorder();
    const mailer = new FallbackMailer(recorder(() => new Error('connect ETIMEDOUT')), backup);
    await expect(mailer.send({ ...msg, priority: 'bulk' })).rejects.toThrow('ETIMEDOUT');
    expect(backup.sent).toHaveLength(0);
  });

  it('does not switch when the address itself was refused', async () => {
    const backup = recorder();
    const mailer = new FallbackMailer(recorder(() => Object.assign(new Error('550 no such user'), { responseCode: 550 })), backup);
    await expect(mailer.send(msg)).rejects.toThrow('no such user');
    expect(backup.sent).toHaveLength(0);
    expect(isRecipientError(new Error('fine'))).toBe(false);
  });

  it('does not switch for other errors', async () => {
    const main = recorder(() => new Error('550 no such user'));
    const backup = recorder();
    const mailer = new FallbackMailer(main, backup);
    await expect(mailer.send(msg)).rejects.toThrow('no such user');
    expect(backup.sent).toHaveLength(0);
    expect(mailer.usingBackup).toBe(false);
  });

  it('reports the backup error when both fail', async () => {
    const mailer = new FallbackMailer(recorder(quota), recorder(() => new Error('backup down')));
    await expect(mailer.send(msg)).rejects.toThrow('backup down');
  });

  it('computes the IST day', () => {
    expect(istDay(new Date('2026-12-02T18:29:00Z'))).toBe('2026-12-02');
    expect(istDay(new Date('2026-12-02T18:30:00Z'))).toBe('2026-12-03');
  });
});

/** Minimal SMTP server: answers like a provider; `reject` makes it refuse mail with a limit error. */
function fakeSmtp(reject: boolean): Promise<{ port: number; mails: string[]; close: () => void }> {
  const mails: string[] = [];
  const server = net.createServer((socket) => {
    let data = false;
    let body = '';
    socket.write('220 fake ESMTP\r\n');
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      let index;
      while ((index = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (data) {
          if (line === '.') {
            data = false;
            mails.push(body);
            socket.write('250 queued\r\n');
          } else body += line + '\n';
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') socket.write('250 fake\r\n');
        else if (cmd === 'MAIL') socket.write(reject ? '552 5.2.0 Daily sending limit reached\r\n' : '250 ok\r\n');
        else if (cmd === 'RCPT') socket.write('250 ok\r\n');
        else if (cmd === 'DATA') {
          data = true;
          body = '';
          socket.write('354 go\r\n');
        } else if (cmd === 'QUIT') socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ port: (server.address() as net.AddressInfo).port, mails, close: () => server.close() }),
    ),
  );
}

describe('FallbackMailer over real SMTP', () => {
  it('moves from a provider that refuses with a limit error to the backup', async () => {
    const limited = await fakeSmtp(true);
    const backup = await fakeSmtp(false);
    const config = (port: number) => ({ host: '127.0.0.1', port, secure: false, user: '', pass: '', from: 'Accelfied <contact@accelfied.com>' });
    const mailer = new FallbackMailer(new SmtpMailer(config(limited.port)), new SmtpMailer(config(backup.port)));
    await mailer.send({ ...msg, replyTo: 'accelfied@gmail.com' });
    expect(mailer.usingBackup).toBe(true);
    expect(limited.mails).toHaveLength(0);
    expect(backup.mails).toHaveLength(1);
    expect(backup.mails[0]).toContain('Subject: Hi');
    expect(backup.mails[0]).toContain('contact@accelfied.com');
    limited.close();
    backup.close();
  });
});

describe('FallbackMailer own daily count', () => {
  it('moves mail to the backup before the main provider silently blocks it, keeping room for account mail', async () => {
    let used = 0;
    const main = recorder();
    const backup = recorder();
    const mailer = new FallbackMailer(main, backup, undefined, () => new Date('2026-12-08T10:00:00Z'), {
      limit: 5,
      bulkLimit: 3,
      used: async () => used,
      record: async () => void (used += 1),
    });
    for (let i = 0; i < 4; i += 1) await mailer.send({ ...msg, priority: 'bulk' });
    expect(main.sent).toHaveLength(3); // bulk stops at 3, the 4th goes to the backup
    expect(backup.sent).toHaveLength(1);
    await mailer.send(msg); // account mail still has room on the main provider
    await mailer.send(msg);
    expect(main.sent).toHaveLength(5);
    await mailer.send(msg); // 6th: main is at its cap
    expect(main.sent).toHaveLength(5);
    expect(backup.sent).toHaveLength(2);
  });
});

describe('FallbackMailer account mail on the backup first', () => {
  it('sends account mail through the backup first, invites through the main provider, and falls back both ways', async () => {
    let backupUsed = 0;
    const main = recorder();
    let backupDown = false;
    const backup = recorder(() => (backupDown ? new Error('connect ETIMEDOUT') : null));
    const mailer = new FallbackMailer(main, backup, undefined, () => new Date('2026-12-08T10:00:00Z'), {
      limit: 290,
      bulkLimit: 230,
      used: async () => 0,
      record: async () => undefined,
      backupFirst: { limit: 2, used: async () => backupUsed, record: async () => void (backupUsed += 1) },
    });
    await mailer.send(msg);
    await mailer.send(msg);
    expect(backup.sent).toHaveLength(2);
    expect(main.sent).toHaveLength(0);
    await mailer.send(msg); // backup quota for account mail used: main provider takes it
    expect(main.sent).toHaveLength(1);
    await mailer.send({ ...msg, priority: 'bulk' }); // invites stay on the main provider
    expect(main.sent).toHaveLength(2);
    backupUsed = 0;
    backupDown = true;
    await mailer.send(msg); // backup fails: account mail still goes out through the main provider
    expect(main.sent).toHaveLength(3);
  });
});

describe('MailQueue priority', () => {
  it('sends account emails before a backlog of bulk mail', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow: Mailer = {
      async send(message) {
        await gate;
        order.push(message.subject);
      },
    };
    const queue = new MailQueue(slow, () => undefined, 2, 1);
    for (let i = 0; i < 6; i += 1) await queue.send({ ...msg, subject: `bulk${i}`, priority: 'bulk' });
    await queue.send({ ...msg, subject: 'otp' });
    release();
    await queue.drain();
    expect(order).toHaveLength(7);
    // With 2 slots bulk may only hold 1, so the code goes out in the first wave.
    expect(order.indexOf('otp')).toBeLessThanOrEqual(1);
  });
});
