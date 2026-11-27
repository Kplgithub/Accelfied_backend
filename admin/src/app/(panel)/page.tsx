import { ArrowRight, BadgeCheck, Flag, Inbox, MessageSquareQuote, ShieldAlert, ShieldCheck, Store, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { TrendChart } from '@/components/trend-chart';
import { Card, PageHeader } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { can, requireAdmin } from '@/lib/auth';
import { formatCount, formatCents } from '@/lib/format';
import type { Permission } from '@/lib/permissions';
import type { Analytics, Overview } from '@/lib/types';

const WORK: Array<{ href: string; label: string; key: keyof Overview['queues']; permission: Permission; decision: boolean; icon: LucideIcon }> = [
  { href: '/companies', label: 'Listings to approve', key: 'companies', permission: 'listings', decision: true, icon: Store },
  { href: '/reviews', label: 'Reviews to publish', key: 'reviews', permission: 'reviews', decision: true, icon: MessageSquareQuote },
  { href: '/review-reports', label: 'Reported reviews', key: 'reports', permission: 'reviews', decision: true, icon: Flag },
  { href: '/claims', label: 'Ownership claims', key: 'claims', permission: 'claims', decision: true, icon: ShieldCheck },
  { href: '/verifications', label: 'Verified plan checks', key: 'verifications', permission: 'verifications', decision: true, icon: BadgeCheck },
  { href: '/leads', label: 'New client briefs', key: 'leads', permission: 'leads', decision: false, icon: Inbox },
];

/** Dollars; rupees are added only for payments taken in rupees before everything moved to dollars. */
const withRupees = (usd: number, inr: number) => (inr ? `${formatCents(usd)} + ${formatCents(inr, 'INR')}` : formatCents(usd));

export default async function OverviewPage({ searchParams }: PageProps<'/'>) {
  const admin = await requireAdmin();
  const showCharts = can(admin, 'analytics');
  const [overview, analytics, params, briefs] = await Promise.all([
    adminGet<Overview>('/overview'),
    showCharts ? adminGet<Analytics>('/analytics', { days: 30 }) : null,
    searchParams,
    // New client briefs, each counted once however many companies it went to.
    can(admin, 'leads') ? adminGet<{ leadsTotal: number }>('/seen', { admin: admin.email }).catch(() => null) : null,
  ]);
  const { totals, revenue, revenueInr } = overview;
  const queues = briefs ? { ...overview.queues, leads: briefs.leadsTotal } : overview.queues;
  const work = WORK.filter((item) => can(admin, item.permission));
  const waiting = work.reduce((sum, item) => sum + (item.decision ? queues[item.key] : 0), 0);
  const trend = (key: string) => analytics?.series.find((series) => series.key === key);

  return (
    <>
      <PageHeader
        title={`Hello, ${admin.firstName}`}
        intro={work.length === 0 ? 'Your sections are in the menu.' : waiting ? `${waiting} ${waiting === 1 ? 'item is' : 'items are'} waiting for a decision.` : 'Nothing is waiting for a decision.'}
      />
      {params.denied && (
        <p role="alert" className="mb-6 flex items-center gap-2 rounded-xl border border-saffron/40 bg-saffron-tint px-4 py-3 text-sm font-medium text-saffron-ink">
          <ShieldAlert className="size-4 shrink-0" aria-hidden="true" /> You do not have access to that section. An owner can give it to you from Team.
        </p>
      )}

      {work.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 2xl:grid-cols-6">
          {work.map((item) => {
            const count = queues[item.key];
            return (
              <Link
                key={item.href}
                href={item.href}
                className="group rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-card)] transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)] sm:p-5"
              >
                <span className={`mb-3 grid size-9 place-items-center rounded-xl ${count ? 'bg-brand-tint text-brand' : 'bg-accent-tint text-accent'}`}>
                  <item.icon className="size-4" aria-hidden="true" />
                </span>
                <p className="text-sm text-ink-soft">{item.label}</p>
                <p className={`mt-1 font-display text-3xl font-semibold sm:text-4xl tabular-nums ${count ? 'text-brand' : 'text-ink'}`}>{formatCount(count)}</p>
                <p className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-accent">
                  Open <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </p>
              </Link>
            );
          })}
        </div>
      )}

      {analytics && (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          {(['users', 'leads'] as const).map((key) => {
            const series = trend(key);
            return series ? (
              <Card key={key}>
                <div className="mb-3 flex items-baseline justify-between gap-3">
                  <h2 className="font-display text-lg font-semibold">{series.label}</h2>
                  <p className="text-sm text-ink-faint">{formatCount(series.total)} in 30 days</p>
                </div>
                <TrendChart label={`${series.label}, last 30 days`} points={series.points} />
              </Card>
            ) : null;
          })}
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        {can(admin, 'payments') && (
          <Card>
            <h2 className="font-display text-xl font-semibold">Revenue</h2>
            <p className="mt-1 text-sm text-ink-faint">This month, in IST, in US dollars.</p>
            <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5">
              <Stat label="Collected this month" value={withRupees(revenue.monthTotal, revenueInr.monthTotal)} />
              <Stat label="Before GST" value={withRupees(revenue.monthTaxable, revenueInr.monthTaxable)} />
              <Stat label="Payments this month" value={formatCount(revenue.monthInvoices + revenueInr.monthInvoices)} />
              <Stat label="Collected all time" value={withRupees(revenue.allTimeTotal, revenueInr.allTimeTotal)} />
            </dl>
          </Card>
        )}
        <Card>
          <h2 className="font-display text-xl font-semibold">On the site</h2>
          <p className="mt-1 text-sm text-ink-faint">Live numbers</p>
          <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5">
            <Stat label="Live companies" value={formatCount(totals.publishedCompanies)} />
            <Stat label="Verified companies" value={formatCount(totals.verifiedCompanies)} />
            <Stat label="Paying for Verified" value={formatCount(totals.payingCompanies)} />
            <Stat label="Published reviews" value={formatCount(totals.publishedReviews)} />
            <Stat label="Accounts" value={formatCount(totals.users)} />
          </dl>
        </Card>
      </div>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm text-ink-soft">{label}</dt>
      <dd className="mt-0.5 font-display text-xl font-semibold break-words text-ink tabular-nums sm:text-2xl">{value}</dd>
    </div>
  );
}
