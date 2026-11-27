import type { RichEmail } from '../notifications/rich-email.js';

export interface ReminderInput {
  step: number;
  to: string;
  firstName?: string;
  companyName: string;
  /** Prices already formatted, such as "$6" and "$59". */
  monthly: string;
  yearly: string;
  freeLimit: number;
  freeUsed: number;
  /** Briefs saved for the company that open once it pays. */
  waiting: number;
  planUrl: string;
  stopUrl: string;
}

/** Only features that are built and switched on by the Verified plan. */
const PERKS = [
  'Unlimited project briefs, with each client’s email and phone',
  'The Verified badge on your profile and in every list',
  'A place above companies that are not verified',
  'The Premier badge once you have 10+ reviews averaging 4.5',
  'A blog post about your company, written by our team',
];

const STEPS: Array<{ subject: (i: ReminderInput) => string; eyebrow: string; heading: (i: ReminderInput) => string; lead: (i: ReminderInput) => string }> = [
  {
    subject: (i) => `${i.companyName}, your Verified plan is one step away`,
    eyebrow: 'You were almost there',
    heading: () => 'Finish getting Verified',
    lead: (i) => `You started the Verified plan for ${i.companyName} but the payment did not go through. It takes a minute to finish, and you can cancel any time.`,
  },
  {
    subject: () => 'Get Verified and receive unlimited project briefs',
    eyebrow: 'Unlimited briefs',
    heading: () => 'Stop missing project briefs',
    lead: (i) => `A free profile gets ${i.freeLimit} project briefs in total. With the Verified plan, every brief clients send ${i.companyName} reaches you in full, with their email and phone.`,
  },
  {
    subject: (i) => `Clients look at Verified companies first, ${i.companyName}`,
    eyebrow: 'Be seen first',
    heading: () => 'Verified companies are listed first',
    lead: () => 'On every service, city and state page, Verified companies sit above the rest. Buyers see your badge before they see anyone else.',
  },
  {
    subject: () => 'Your Verified plan is still waiting',
    eyebrow: 'Still interested?',
    heading: () => 'Your plan is ready when you are',
    lead: (i) => `We kept your Verified plan for ${i.companyName} ready. Finish the payment and our team will check your business and switch your badge on.`,
  },
  {
    subject: () => 'Get Verified: unlimited briefs, badge and a blog about you',
    eyebrow: 'More than a badge',
    heading: () => 'Let our team help you grow',
    lead: (i) => `With the Verified plan our team writes a blog post about ${i.companyName} and shares it once you approve it, on top of unlimited briefs and the Verified badge.`,
  },
  {
    subject: () => 'Last reminder: your Verified plan',
    eyebrow: 'Last reminder',
    heading: () => 'One last note from us',
    lead: (i) => `This is the last reminder about the Verified plan for ${i.companyName}. Your free profile stays live either way.`,
  },
];

export const REMINDER_COUNT = STEPS.length;

export function checkoutReminderEmail(input: ReminderInput): RichEmail {
  const step = STEPS[Math.min(Math.max(input.step, 1), STEPS.length) - 1]!;
  const briefs =
    input.waiting > 0
      ? `${input.waiting} project ${input.waiting === 1 ? 'brief is' : 'briefs are'} waiting for you. ${input.waiting === 1 ? 'It opens' : 'They open'} the moment you join.`
      : input.freeUsed >= input.freeLimit
        ? `You have used all ${input.freeLimit} free project briefs, so new briefs stay locked until you join.`
        : `You have used ${input.freeUsed} of your ${input.freeLimit} free project briefs.`;
  return {
    to: input.to,
    subject: step.subject(input),
    preheader: `${input.monthly} a month or ${input.yearly} a year, GST included. Unlimited project briefs and the Verified badge.`,
    eyebrow: step.eyebrow,
    heading: step.heading(input),
    paragraphs: [input.firstName ? `Hi ${input.firstName},` : 'Hello,', step.lead(input), briefs],
    checklist: { title: 'What the Verified plan gives you', items: PERKS },
    highlight: { title: `${input.monthly} a month or ${input.yearly} a year`, text: 'GST included. Paid by autopay, cancel any time from your dashboard.' },
    button: { label: 'Get Verified now', url: input.planUrl },
    footnote: 'Questions about the plan? Just reply to this email.',
    footer: { text: `You got this because someone at ${input.companyName} started the Verified plan on Accelfied.`, link: { label: 'Stop these reminders', url: input.stopUrl } },
  };
}
