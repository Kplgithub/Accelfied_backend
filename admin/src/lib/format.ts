/** Every date in the panel is shown in Indian Standard Time. */
const dateTime = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const whole = new Intl.NumberFormat('en-IN');
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

export const formatDateTime = (iso: string) => `${dateTime.format(new Date(iso))} IST`;
export const formatCount = (value: number) => whole.format(value);
/** Plan prices and invoices are in US dollars, stored in cents. */
export const formatCents = (cents: number) => dollars.format(cents / 100);

export const WEBSITE_URL = (process.env.WEBSITE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
export const profileUrl = (slug: string) => `${WEBSITE_URL}/profile/${slug}`;

/** "mobile-app-development" → "Mobile app development". */
export const slugLabel = (slug: string) => (slug ? slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, ' ') : '');

/** "50000-199999" → "$50,000 – $199,999"; "1000000+" → "$1,000,000+". */
export function budgetLabel(value: string): string {
  const [low, high] = value.replace('+', '').split('-');
  const money = (amount?: string) => (amount ? `$${whole.format(Number(amount))}` : '');
  if (value.endsWith('+')) return `${money(low)}+`;
  return high ? `${money(low)} – ${money(high)}` : value;
}

export const SIGN_IN: Record<string, string> = { email: 'Email', google: 'Google', linkedin: 'LinkedIn' };

/** Listing statuses as the team says them. */
export const STATUS_LABEL: Record<string, string> = { published: 'Live', pending: 'Waiting', suspended: 'Paused', rejected: 'Rejected' };
