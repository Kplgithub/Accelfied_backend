import type { Mailer } from '../../lib/mailer.js';
import { renderEmail, type EmailContent } from './email-layout.js';
import { renderPlainEmail } from './plain-email.js';
import { renderRichEmail, starText, type RichEmail } from './rich-email.js';
import { FREE_BRIEFS } from '../brief-access/brief-access.service.js';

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

  /** Designed layout for good news and upgrade emails. */
  private sendRich(message: RichEmail): void {
    this.mailer.send(renderRichEmail(message, this.websiteUrl)).catch(() => undefined);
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

  /** A review of the company passed our check and went live: a designed email with the stars it got. */
  newReviewForCompany(
    owner: Person,
    companyName: string,
    slug: string,
    review: {
      id: string;
      ratings: { overall: number; quality: number; schedule: number; cost: number; willingToRefer: number };
      projectTitle: string;
      serviceName: string;
      excerpt: string;
      reviewer: string;
      verified: boolean;
    },
  ): void {
    const overall = review.ratings.overall;
    const score = (value: number) => `${value.toFixed(1)} / 5`;
    const excerpt = review.excerpt.trim();
    this.sendRich({
      to: owner.email,
      subject: `New ${overall.toFixed(1)} star review for ${companyName} is live`,
      preheader: `${starText(overall)} A client review of ${companyName} was ${review.verified ? 'verified' : 'checked'} by our team and is now on your profile.`,
      eyebrow: review.verified ? 'Review verified' : 'Review published',
      heading: `${companyName} has a new ${overall.toFixed(1)} star review`,
      paragraphs: [
        hello(owner),
        `Our team ${review.verified ? 'verified' : 'checked'} a client review of ${companyName} and it is now live on your profile. Every review like this helps the next client choose you.`,
      ],
      stars: { rating: overall, caption: [review.projectTitle, review.serviceName].filter(Boolean).join(' · ') },
      details: [
        { label: 'Quality', value: score(review.ratings.quality), stars: review.ratings.quality },
        { label: 'Schedule', value: score(review.ratings.schedule), stars: review.ratings.schedule },
        { label: 'Cost', value: score(review.ratings.cost), stars: review.ratings.cost },
        { label: 'Would refer you', value: score(review.ratings.willingToRefer), stars: review.ratings.willingToRefer },
      ],
      quote: excerpt ? { text: excerpt.length > 420 ? `${excerpt.slice(0, 417).trimEnd()}…` : excerpt, by: review.reviewer || undefined } : undefined,
      button: { label: 'See the review on your profile', url: this.link(`/profile/${slug}#reviews`) },
      secondary: { label: 'Ask another client for a review', url: this.link('/dashboard/company/reviews/request') },
      footnote: 'Tip: you can feature your best review at the top of your profile from your company dashboard.',
    });
  }

  /** Our team approved the business check and the plan is paid: the Verified badge is on. */
  companyVerified(owner: Person, companyName: string, slug: string): void {
    this.sendRich({
      to: owner.email,
      subject: `${companyName} is now Verified on Accelfied`,
      preheader: `Your Verified badge is live. ${companyName} now shows above companies that are not verified.`,
      eyebrow: 'Verified',
      heading: `Congratulations, ${companyName} is Verified`,
      paragraphs: [
        hello(owner),
        `Our team checked your business details and the Verified badge is now live on the ${companyName} profile and in every list you appear in.`,
      ],
      stars: undefined,
      checklist: {
        title: 'What is switched on now',
        items: [
          'The Verified badge on your profile and in listings',
          'A place above companies that are not verified',
          'Unlimited project briefs, with each client’s email and phone',
          'The Premier badge once you have 10+ reviews averaging 4.5',
          'A blog post about your company, written by our team',
        ],
      },
      button: { label: 'See my Verified profile', url: this.link(`/profile/${slug}`) },
      secondary: { label: 'Download your badge for your website', url: this.link('/dashboard/company/badge') },
      footnote: 'Add the badge to your website so visitors can see your reviews on Accelfied.',
    });
  }

  /**
   * Every brief is emailed. A company on the Verified plan gets the whole brief and can reply to the
   * client by email. A free company gets its free briefs without the client's email (no Reply-To),
   * and after them a locked email that names the service and budget and asks it to upgrade.
   */
  newLead(
    owner: Person,
    companyName: string,
    lead: { serviceName: string; budget: string; description: string; clientName: string; clientEmail: string; timeline?: string },
    conversationId?: string,
    access: { paid: boolean; locked: boolean; remaining: number; waiting: number } = { paid: true, locked: false, remaining: 0, waiting: 0 },
  ): void {
    const replyUrl = this.link(conversationId ? `/dashboard/messages/${conversationId}` : '/dashboard/company/requests');
    if (access.locked) {
      const waiting = Math.max(1, access.waiting);
      this.sendRich({
        to: owner.email,
        subject: `New project brief for ${companyName}: ${lead.serviceName} (locked)`,
        preheader: `A client wants ${lead.serviceName}. Get the Verified plan to read the brief and reply.`,
        eyebrow: 'New project brief',
        heading: `A client wants ${lead.serviceName}`,
        paragraphs: [
          hello(owner),
          `${lead.clientName} sent ${companyName} a project brief on Accelfied. You have used all ${FREE_BRIEFS} free briefs, so this one is saved for you and locked.`,
          'Join the Verified plan to read it, see the client’s email and phone, and reply before other companies do.',
        ],
        details: [
          { label: 'Service', value: lead.serviceName },
          { label: 'Budget', value: lead.budget },
          ...(lead.timeline ? [{ label: 'Start', value: lead.timeline }] : []),
          { label: 'Brief and client contact', value: 'Locked' },
        ],
        checklist: {
          title: 'With the Verified plan you get',
          items: [
            'Unlimited project briefs, with the client’s email and phone',
            `${waiting === 1 ? 'This brief opens' : `All ${waiting} waiting briefs open`} the moment you join`,
            'The Verified badge and a place above companies that are not verified',
          ],
        },
        button: { label: 'Get the Verified plan', url: this.link('/dashboard/company/verified') },
        secondary: { label: 'See your project requests', url: this.link('/dashboard/company/requests') },
        footnote: 'Clients usually pick from the first companies that answer.',
      });
      return;
    }
    if (access.paid) {
      this.send({
        to: owner.email,
        subject: `New project brief for ${companyName}: ${lead.serviceName}`,
        heading: `${lead.clientName} sent you a brief`,
        paragraphs: [hello(owner), `A client is looking for ${lead.serviceName}. Reply soon: clients usually pick from the first companies that answer.`],
        quote: lead.description,
        button: { label: conversationId ? 'Reply in Accelfied' : 'Open the brief', url: replyUrl },
        replyTo: lead.clientEmail,
        footnote: `You can also reply to this email to write to ${lead.clientName} directly.`,
      });
      return;
    }
    const left =
      access.remaining > 0
        ? `You have ${access.remaining} free ${access.remaining === 1 ? 'brief' : 'briefs'} left.`
        : `This was your last free brief.`;
    this.send({
      to: owner.email,
      subject: `New project brief for ${companyName}: ${lead.serviceName}`,
      heading: `${lead.clientName} sent you a brief`,
      paragraphs: [hello(owner), `A client is looking for ${lead.serviceName}. Reply soon in Accelfied: clients usually pick from the first companies that answer.`],
      quote: lead.description,
      button: { label: conversationId ? 'Reply in Accelfied' : 'Open the brief', url: replyUrl },
      footnote: `${left} Companies on the Verified plan get unlimited briefs and see the client’s email and phone: ${this.link('/dashboard/company/verified')}`,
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
