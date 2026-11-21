import type { Metadata } from 'next';
import Link from 'next/link';
import { BarList } from '@/components/bar-list';
import { TrendChart } from '@/components/trend-chart';
import { Card, PageHeader } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatCount, formatCents } from '@/lib/format';
import type { Analytics } from '@/lib/types';

export const metadata: Metadata = { title: 'Charts' };

const RANGES = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '12 months' },
];

const BREAKDOWNS = [
  { key: 'leadServices', title: 'Briefs by service', note: 'Client briefs sent in this period' },
  { key: 'accountTypes', title: 'New accounts by type', note: 'Accounts made in this period' },
  { key: 'countries', title: 'Live companies by country', note: 'All live listings today' },
  { key: 'ratings', title: 'Published reviews by rating', note: 'All published reviews today' },
] as const;

export default async function AnalyticsPage({ searchParams }: PageProps<'/analytics'>) {
  await requirePermission('analytics');
  const asked = Number((await searchParams).days);
  const days = RANGES.find((range) => range.days === asked)?.days ?? 30;
  const data = await adminGet<Analytics>('/analytics', { days });
  // Everything is charged in dollars now; rupee totals show only for a period that still has old rupee payments.
  const shown = data.series.filter((series) => !(series.unit === 'cents' && series.currency === 'INR' && series.total === 0));
  const money = shown.filter((series) => series.unit === 'cents');
  const counts = data.series.filter((series) => series.unit !== 'cents');

  return (
    <>
      <PageHeader
        title="Charts"
        intro={`Growth over the last ${RANGES.find((range) => range.days === days)?.label}, counted by ${data.grain === 'month' ? 'month' : 'day'} in IST.`}
        action={
          <nav aria-label="Time range" className="flex rounded-full bg-surface p-1 ring-1 ring-line">
            {RANGES.map((range) => (
              <Link
                key={range.days}
                href={`/analytics?days=${range.days}`}
                aria-current={range.days === days ? 'page' : undefined}
                className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${range.days === days ? 'bg-gradient-to-br from-night-soft to-ink text-white shadow-[0_8px_18px_-8px_rgb(23_49_59/0.7)]' : 'text-ink-soft hover:text-ink'}`}
              >
                {range.label}
              </Link>
            ))}
          </nav>
        }
      />

      <dl className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
        {shown.map((series) => (
          <div key={series.key} className="rounded-[var(--radius-card)] glass-card p-4">
            <dt className="text-sm text-ink-soft">{series.label}</dt>
            <dd className="mt-1 font-display text-2xl font-semibold text-ink tabular-nums">{series.unit === 'cents' ? formatCents(series.total, series.currency) : formatCount(series.total)}</dd>
          </div>
        ))}
      </dl>

      {money.map((series) => (
        <Card key={series.key} className="mt-6">
          <ChartTitle title={series.label} note="Collected with GST, by payment date" />
          <TrendChart label={series.label} points={series.points} unit="cents" currency={series.currency} kind="area" wide />
        </Card>
      ))}

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        {counts.map((series) => (
          <Card key={series.key}>
            <ChartTitle title={series.label} note={`${formatCount(series.total)} in this period`} />
            <TrendChart label={series.label} points={series.points} />
          </Card>
        ))}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
        {BREAKDOWNS.map((item) => (
          <Card key={item.key}>
            <ChartTitle title={item.title} note={item.note} />
            <BarList items={data.breakdowns[item.key]} />
          </Card>
        ))}
      </div>
    </>
  );
}

function ChartTitle({ title, note }: { title: string; note: string }) {
  return (
    <div className="mb-4">
      <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
      <p className="text-sm text-ink-faint">{note}</p>
    </div>
  );
}
