import type { Mailer } from '../../lib/mailer.js';
import { renderEmail, type EmailContent } from './email-layout.js';
import { renderPlainEmail } from './plain-email.js';

interface Person {
  email: string;
  firstName?: string;
}

const hello = (person: Person) => (person.firstName ? `Hi ${person.firstName},` : 'Hello,');

/**
 * Every email Accelfied sends, in one place. Sending is queued (see MailQueue),
 * so calling these never slows a request and never throws.
 */
export class NotificationService {
  constructor(
    private readonly mailer: Mailer,
    private readonly websiteUrl: string,
    /** Our own inbox for contact form messages. Empty turns those emails off. */
    private readonly supportEmail = '',
    /** TEST_OTP is set: links can be stood in for by the test code, so confirmation steps stay on. */
    private readonly testCode = false,
  ) {}

  /** False while no email provider is set up: emails are only logged, so nobody can open their links. */
  get delivers(): boolean {
    return this.mailer.delivers !== false || this.testCode;
  }

  private link(path: string): string {
    return `${this.websiteUrl.replace(/\/+$/, '')}${path}`;
  }

  /** Account emails use the plain layout so inboxes treat them as personal mail, not promotions. */
  private send(message: EmailContent): void {
    this.mailer.send(renderPlainEmail(message)).catch(() => undefined);
  }

  /** Branded card layout for review announcements. */
  private sendBranded(message: EmailContent): void {
    this.mailer.send(renderEmail(message)).catch(() => undefined);
  }

  passwordReset(user: Person, token: string): void {
    this.send({
      to: user.email,
      subject: 'Reset your Accelfied password',
      heading: 'Set a new password',
      paragraphs: [hello(user), 'Use the link below to set a new password. It works for one hour.'],
      button: { label: 'Set a new password', url: this.link(`/reset-password?token=${encodeURIComponent(token)}`) },
      footnote: 'If you did not ask for this, you can ignore this email. Your password stays the same.',
    });
  }

  verifyEmail(user: Person, token: string): void {
    this.send({
      to: user.email,
      subject: 'Confirm your email for Accelfied',
      heading: 'Confirm your email address',
      paragraphs: [hello(user), 'Please confirm this is your email address so companies and clients know your account is real.'],
      button: { label: 'Confirm my email', url: this.link(`/verify-email?token=${encodeURIComponent(token)}`) },
      footnote: 'The link works for 3 days. If you did not create an Accelfied account, ignore this email.',
    });
  }

  claimConfirm(workEmail: string, firstName: string, companyName: string, token: string): void {
    this.send({
      to: workEmail,
      subject: `Confirm your claim for ${companyName}`,
      heading: `Do you work at ${companyName}?`,
      paragraphs: [
        hello({ email: workEmail, firstName }),
        `Someone asked to manage the ${companyName} listing on Accelfied using this work email. Confirm it was you, and our team will then check the request.`,
      ],
      button: { label: 'Yes, confirm my claim', url: this.link(`/claim/confirm?token=${encodeURIComponent(token)}`) },
      footnote: 'The link works for 3 days. If this was not you, ignore this email and nothing will change.',
    });
  }

  claimDecision(user: Person, companyName: string, slug: string, approved: boolean, note: string): void {
    this.send({
      to: user.email,
      subject: approved ? `You now manage ${companyName} on Accelfied` : `Your claim for ${companyName}`,
      heading: approved ? 'Your claim is approved' : 'We could not approve your claim',
      paragraphs: approved
        ? [hello(user), `The ${companyName} listing is now in your account. You can update the profile, reply to briefs and invite clients to review you.`]
        : [hello(user), `We could not confirm that you manage ${companyName}.${note ? ` Our team noted: ${note}` : ''} Reply to this email if you think this is a mistake.`],
      button: approved ? { label: 'Open my company dashboard', url: this.link('/dashboard/company') } : { label: 'View the profile', url: this.link(`/profile/${slug}`) },
    });
  }

  listingDecision(owner: Person, companyName: string, slug: string, status: 'published' | 'rejected' | 'suspended', note = ''): void {
    if (status === 'published') {
      this.send({
        to: owner.email,
        subject: `${companyName} is live on Accelfied`,
        heading: 'Your profile is live',
        paragraphs: [
          hello(owner),
          `Our team checked ${companyName} and the profile is now live. Clients can find you, send briefs and review your work.`,
        ],
        button: { label: 'Ask past clients for a review', url: this.link('/dashboard/company/reviews') },
        footnote: `Your public profile: ${this.link(`/profile/${slug}`)}`,
      });
      return;
    }
    this.send({
      to: owner.email,
      subject: status === 'rejected' ? `About your ${companyName} listing` : `${companyName} is paused on Accelfied`,
      heading: status === 'rejected' ? 'We could not approve your listing' : 'Your profile is paused',
      paragraphs: [
        hello(owner),
        status === 'rejected'
          ? `We could not approve ${companyName} as it was sent.${note ? ` Our team noted: ${note}` : ''}`
          : `${companyName} is hidden from clients for now.${note ? ` Our team noted: ${note}` : ''}`,
        'Reply to this email if you have questions.',
      ],
      button: { label: 'Open my company dashboard', url: this.link('/dashboard/company') },
    });
  }

  reviewPublished(reviewer: Person, companyName: string, slug: string): void {
    this.sendBranded({
      to: reviewer.email,
      subject: `Your review of ${companyName} is live`,
      heading: 'Thank you, your review is published',
      paragraphs: [
        hello(reviewer),
        `Our team checked your review of ${companyName} and it is now live on their profile. It will help future clients choose with confidence.`,
      ],
      button: { label: 'See your review', url: this.link(`/profile/${slug}#reviews`) },
    });
  }

  newReviewForCompany(owner: Person, companyName: string, rating: number, projectTitle: string): void {
    this.sendBranded({
      to: owner.email,
      subject: `New ${rating.toFixed(1)} star review for ${companyName}`,
      heading: 'You have a new client review',
      paragraphs: [hello(owner), `A new client review for ${companyName} has been verified and published on your profile.`],
      quote: `Project: ${projectTitle}\nRating: ${rating.toFixed(1)} / 5`,
      button: { label: 'See your reviews', url: this.link('/dashboard/company/reviews') },
      footnote: 'You can feature this review on your profile from your company dashboard.',
    });
  }

  newLead(owner: Person, companyName: string, lead: { serviceName: string; budget: string; description: string; clientName: string; clientEmail: string }, conversationId?: string): void {
    this.send({
      to: owner.email,
      subject: `New project brief for ${companyName}: ${lead.serviceName}`,
      heading: `${lead.clientName} sent you a brief`,
      paragraphs: [hello(owner), `A client is looking for ${lead.serviceName}. Reply soon: clients usually pick from the first companies that answer.`],
      quote: lead.description,
      button: {
        label: conversationId ? 'Reply in Accelfied' : 'Open the brief',
        url: this.link(conversationId ? `/dashboard/messages/${conversationId}` : '/dashboard/company/requests'),
      },
      replyTo: lead.clientEmail,
      footnote: `You can also reply to this email to write to ${lead.clientName} directly.`,
    });
  }

  newMessage(recipient: Person, senderName: string, preview: string, conversationId: string): void {
    this.send({
      to: recipient.email,
      subject: `New message from ${senderName}`,
      heading: `${senderName} sent you a message`,
      paragraphs: [hello(recipient), `${senderName} sent you a message on Accelfied:`],
      quote: preview.length > 600 ? `${preview.slice(0, 600)}…` : preview,
      button: { label: 'Read and reply', url: this.link(`/dashboard/messages/${conversationId}`) },
      footnote: 'We email you about new messages only when you have none unread, so you will not get one email per message.',
    });
  }

  reviewInvite(to: { email: string; name: string }, companyName: string, token: string, slug: string, personalNote: string): void {
    this.send({
      to: to.email,
      subject: `${companyName} asked for your review`,
      heading: `How was working with ${companyName}?`,
      paragraphs: [
        `Hi ${to.name},`,
        `${companyName} asked you to share an honest review of your project with them on Accelfied. It takes about five minutes and helps other businesses choose the right partner.`,
      ],
      quote: personalNote || undefined,
      button: { label: 'Write my review', url: this.link(`/write-a-review?company=${encodeURIComponent(slug)}&invite=${encodeURIComponent(token)}`) },
      footnote: 'Our team checks every review before it is published. Your contact details are never shown on the site.',
    });
  }

  contactMessage(message: { name: string; email: string; phone: string; topic: string; company: string; body: string }): void {
    if (!this.supportEmail) return;
    this.send({
      to: this.supportEmail,
      subject: `Contact form: ${message.topic} from ${message.name}`,
      heading: `${message.name} wrote through the contact page`,
      paragraphs: [
        `Email: ${message.email}`,
        `Phone: ${message.phone || 'Not given'}`,
        `Company: ${message.company || 'Not given'}`,
        `Topic: ${message.topic}`,
      ],
      quote: message.body,
      replyTo: message.email,
      footnote: 'Reply to this email to answer them directly. The message is also in the admin panel.',
    });
  }
}
