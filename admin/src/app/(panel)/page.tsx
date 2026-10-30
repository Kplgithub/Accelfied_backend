import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { Card, PageHeader } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { formatCount, formatPaise } from '@/lib/format';
import type { Overview } from '@/lib/types';

export default async function OverviewPage() {
  const { queues, totals, revenue } = await adminGet<Overview>('/overview');
  const work = [
    { href: '/companies', label: 'Listings to approve', count: queues.companies },
    { href: '/reviews', label: 'Reviews to publish', count: queues.reviews },
    { href: '/claims', label: 'Ownership claims', count: queues.claims },
    { href: '/verifications', label: 'Verified plan checks', count: queues.verifications },
    { href: '/leads', label: 'New client briefs', count: queues.leads },
  ];
  const waiting = work.reduce((sum, item) => sum + (item.href === '/leads' ? 0 : item.count), 0);
  return (
    <>
      <PageHeader title="Overview" intro={waiting ? `${waiting} ${waiting === 1 ? 'item is' : 'items are'} waiting for a decision.` : 'Nothing is waiting for a decision.'} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {work.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="group rounded-[var(--radius-card)] border border-line bg-surface p-5 shadow-[var(--shadow-card)] transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]"
          >
            <p className="text-sm text-ink-soft">{item.label}</p>
            <p className={`mt-1 font-display text-4xl font-semibold tabular-nums ${item.count ? 'text-brand' : 'text-ink'}`}>{formatCount(item.count)}</p>
            <p className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-accent">
              Open <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </p>
          </Link>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="font-display text-xl font-semibold">Verified plan revenue</h2>
          <p className="mt-1 text-sm text-ink-faint">This month, in IST</p>
          <dl className="mt-5 grid grid-cols-2 gap-5">
            <Stat label="Collected this month" value={formatPaise(revenue.monthTotal)} />
            <Stat label="Before GST" value={formatPaise(revenue.monthTaxable)} />
            <Stat label="Payments this month" value={formatCount(revenue.monthInvoices)} />
            <Stat label="Collected all time" value={formatPaise(revenue.allTimeTotal)} />
          </dl>
        </Card>
        <Card>
          <h2 className="font-display text-xl font-semibold">On the site</h2>
          <p className="mt-1 text-sm text-ink-faint">Live numbers</p>
          <dl className="mt-5 grid grid-cols-2 gap-5">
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
      <dd className="mt-0.5 font-display text-2xl font-semibold text-ink tabular-nums">{value}</dd>
    </div>
  );
}
