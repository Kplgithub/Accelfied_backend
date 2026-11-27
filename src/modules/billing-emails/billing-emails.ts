import type { Types } from 'mongoose';
import type { Mailer } from '../../lib/mailer.js';
import { UserModel } from '../auth/user.model.js';
import { VerificationModel, type Invoice, type Subscription } from '../billing/billing.model.js';
import type { BillingEvent } from '../billing/billing.service.js';
import { CompanyModel } from '../companies/company.model.js';
import type { CompanyService } from '../companies/company.service.js';
import type { EmailContent } from '../notifications/email-layout.js';
import { renderPlainEmail } from '../notifications/plain-email.js';

const IST = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
const istDate = (date: Date | null | undefined) => (date ? IST.format(date) : '');

/** Amounts are in the currency's smallest unit (cents). */
export function money(minor: number, currency = 'USD'): string {
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, minimumFractionDigits: 2 }).format(minor / 100);
}

/** Our own emails for payments: receipt, renewal, failed charge, paused plan, cancellation and end. Razorpay's own emails still go out too. */
export class BillingEmails {
  constructor(
    private readonly mailer: Mailer,
    private readonly websiteUrl: string,
    private readonly companies: CompanyService,
  ) {}

  private link(path: string): string {
    return `${this.websiteUrl.replace(/\/+$/, '')}${path}`;
  }

  async handle(event: BillingEvent): Promise<void> {
    if (event.type === 'checkout-started') return;
    const subscription = event.subscription;
    const [to, company] = await Promise.all([this.recipient(subscription), CompanyModel.findById(subscription.companyId, { name: 1 }).lean<{ name: string }>()]);
    if (!to || !company) return;
    const email = await this.build(event, to, company.name);
    if (email) await this.mailer.send(renderPlainEmail(email));
  }

  /** The person who started the plan, or the company's owner. */
  private async recipient(subscription: Subscription): Promise<{ email: string; firstName?: string } | null> {
    const user = await UserModel.findById(subscription.userId, { email: 1, firstName: 1 }).lean<{ email: string; firstName: string }>();
    return user ?? this.companies.ownerContactById(subscription.companyId as Types.ObjectId);
  }

  private async build(event: Exclude<BillingEvent, { type: 'checkout-started' }>, to: { email: string; firstName?: string }, companyName: string): Promise<EmailContent | null> {
    const hi = to.firstName ? `Hi ${to.firstName},` : 'Hello,';
    const sub = event.subscription;
    const sponsor = sub.product === 'sponsor';
    const plan = sponsor ? `sponsored place${sub.pageLabel ? ` on ${sub.pageLabel}` : ''}` : 'Verified plan';
    const Plan = plan.charAt(0).toUpperCase() + plan.slice(1);
    const manage = this.link(sponsor ? '/dashboard/company/sponsored' : '/dashboard/company/verified');

    switch (event.type) {
      case 'paid': {
        const invoice = event.invoice;
        const details = receiptLines(invoice);
        if (event.first) {
          const needsDetails = !sponsor && !(await VerificationModel.exists({ companyId: sub.companyId, status: { $in: ['pending', 'approved'] } }));
          return {
            to: to.email,
            subject: `Payment received: ${Plan} for ${companyName}`,
            heading: 'Thank you, your payment is received',
            paragraphs: [
              hi,
              `We received ${money(invoice.total, invoice.currency)} for the ${plan} for ${companyName}. Autopay is on, so it renews by itself until you cancel.`,
              ...(sponsor
                ? ['Your company now shows in a sponsored place at the top of that page.']
                : needsDetails
                  ? ['One step left: share your business details so our team can check them. Your Verified badge goes live once they are approved. Unlimited project briefs are already open for you.']
                  : ['Unlimited project briefs, with the client’s email and phone, are now open for you.']),
            ],
            quote: details,
            button: needsDetails ? { label: 'Share my business details', url: manage } : { label: 'See my invoice', url: this.link(`/dashboard/company/billing/${invoice._id.toString()}`) },
            footnote: `Your GST invoice is always in Billing: ${this.link('/dashboard/company/billing')}`,
          };
        }
        return {
          to: to.email,
          subject: `Your ${plan} renewed: ${money(invoice.total, invoice.currency)}`,
          heading: 'Your plan renewed',
          paragraphs: [hi, `Autopay renewed the ${plan} for ${companyName}. Thank you for staying with Accelfied.`],
          quote: details,
          button: { label: 'See my invoice', url: this.link(`/dashboard/company/billing/${invoice._id.toString()}`) },
          footnote: `You can cancel any time from ${manage}`,
        };
      }
      case 'cancel-scheduled':
        return {
          to: to.email,
          subject: `Your ${plan} is cancelled`,
          heading: 'Your plan is cancelled',
          paragraphs: [
            hi,
            `We cancelled the ${plan} for ${companyName}, so autopay will not charge you again.`,
            sub.currentEnd ? `Everything stays on until ${istDate(sub.currentEnd)} (IST), the end of the period you paid for.` : 'Everything stays on until the end of the period you paid for.',
            'Changed your mind? You can join again any time.',
          ],
          button: { label: sponsor ? 'Open sponsored places' : 'Open my Verified plan', url: manage },
          footnote: 'Your free profile and all published reviews stay live.',
        };
      case 'status': {
        const now = sub.status;
        if (now === 'pending') {
          return {
            to: to.email,
            subject: `Payment failed for your ${plan}`,
            heading: 'We could not take your payment',
            paragraphs: [
              hi,
              `Autopay could not charge the card for the ${plan} for ${companyName}. Razorpay will try again over the next few days.`,
              'Please check the card has money and is allowed for international payments, or pay again with another card, so your plan does not pause.',
            ],
            button: { label: 'Check my plan', url: manage },
          };
        }
        if (now === 'halted') {
          return {
            to: to.email,
            subject: `Your ${plan} is paused: payment failed`,
            heading: 'Your plan is paused',
            paragraphs: [
              hi,
              `We tried several times but could not take the payment for the ${plan} for ${companyName}, so it is paused.`,
              sponsor
                ? 'Your sponsored place is free for other companies until you pay again.'
                : 'Your Verified badge is off and new project briefs are limited again. Start the plan again to switch everything back on.',
            ],
            button: { label: 'Start my plan again', url: manage },
          };
        }
        if ((now === 'cancelled' || now === 'completed' || now === 'expired') && ['authenticated', 'active', 'pending', 'halted'].includes(event.from)) {
          return {
            to: to.email,
            subject: `Your ${plan} has ended`,
            heading: 'Your plan has ended',
            paragraphs: [
              hi,
              `The ${plan} for ${companyName} has ended and you will not be charged again.`,
              sponsor
                ? 'Your sponsored place is now free for other companies.'
                : 'Your free profile and published reviews stay live. The Verified badge is off, and new project briefs are limited to the free ones again.',
            ],
            button: { label: 'Join again', url: manage },
          };
        }
        return null;
      }
    }
  }
}

function receiptLines(invoice: Invoice): string {
  const currency = invoice.currency ?? 'USD';
  const gst = invoice.cgst + invoice.sgst + invoice.igst;
  return [
    `Invoice: ${invoice.number}`,
    `Plan: ${invoice.description}`,
    `Amount paid: ${money(invoice.total, currency)} (GST included: ${money(gst, currency)})`,
    `Paid on: ${istDate(invoice.paidAt)} (IST)`,
    invoice.periodEnd ? `Next renewal: ${istDate(invoice.periodEnd)} (IST)` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
