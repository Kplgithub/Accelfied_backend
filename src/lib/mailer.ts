export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/**
 * Writes emails to the log instead of sending them. Used until an email
 * provider is chosen; swap in a real driver behind the same interface.
 */
export class LogMailer implements Mailer {
  constructor(private readonly log: (message: MailMessage) => void = () => undefined) {}

  async send(message: MailMessage): Promise<void> {
    this.log(message);
  }
}
