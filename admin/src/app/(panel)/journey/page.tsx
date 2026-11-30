import type { Metadata } from 'next';
import Link from 'next/link';
import { BarList } from '@/components/bar-list';
import { TrendChart, type Point } from '@/components/trend-chart';
import { Card, PageHeader } from '@/components/ui';
import { adminGet, ApiError } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatCount } from '@/lib/format';

export const metadata: Metadata = { title: 'User journey' };

const RANGES = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '12 months' },
];

interface JourneySummary {
  days: number;
  grain: 'day' | 'month';
  totals: {
    visitors: number;
    invite: number;
    search: number;
    personalLink: number;
    referral: number;
    direct: number;
  };
  sources: Array<{ source: string; label: string; count: number; sharePct: number }>;
  series: {
    invite: Point[];
    search: Point[];
    other: Point[];
  };
  flows: Array<{
    flow: string;
    label: string;
    totalStarted: number;
    completed: number;
    completionRate: number;
    biggestDropStep: string | null;
    steps: Array<{
      step: string;
      stepOrder: number;
      stepLabel: string;
      visitors: number;
      stoppedHere: number;
      dropOffPct: number;
      isBiggestDrop: boolean;
      bySource: { invite: number; search: number; other: number };
    }>;
  }>;
  topDropOffs: Array<{
    flow: string;
    flowLabel: string;
    stepLabel: string;
    stoppedHere: number;
    dropOffPct: number;
    visitors: number;
  }>;
}

export default async function JourneyPage({ searchParams }: PageProps<'/journey'>) {
  await requirePermission('analytics');
  const asked = Number((await searchParams).days);
  const days = RANGES.find((range) => range.days === asked)?.days ?? 30;
  let data: JourneySummary | null = null;
  let apiOutdated = false;
  try {
    data = await adminGet<JourneySummary | null>('/journey', { days });
  } catch (error) {
    // An API server still running an older build has no /journey route yet.
    if (!(error instanceof ApiError && error.status === 404)) throw error;
    apiOutdated = true;
  }

  const totals = data?.totals ?? { visitors: 0, invite: 0, search: 0, personalLink: 0, referral: 0, direct: 0 };
  const biggest = data?.topDropOffs[0] ?? null;

  return (
    <>
      <PageHeader
        title="User journey"
        intro={`Where visitors come from (invite vs search vs direct) and the exact step where they stop most often over the last ${RANGES.find((r) => r.days === days)?.label}.`}
        action={
          <nav aria-label="Time range" className="flex rounded-full bg-surface p-1 ring-1 ring-line">
            {RANGES.map((range) => (
              <Link
                key={range.days}
                href={`/journey?days=${range.days}`}
                aria-current={range.days === days ? 'page' : undefined}
                className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${range.days === days ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'}`}
              >
                {range.label}
              </Link>
            ))}
          </nav>
        }
      />

      {apiOutdated && (
        <p role="status" className="mb-6 rounded-xl border border-line bg-danger-tint px-4 py-3 text-sm text-danger">
          The API server has not been updated with user journey tracking yet. Pull, build and restart accelfied-api, then reload this page.
        </p>
      )}

      <dl className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
        <StatTile label="Tracked journeys" value={formatCount(totals.visitors)} />
        <StatTile label="From invite" value={formatCount(totals.invite)} note={pct(totals.invite, totals.visitors)} />
        <StatTile label="From search" value={formatCount(totals.search)} note={pct(totals.search, totals.visitors)} />
        <StatTile label="Direct & other" value={formatCount(totals.direct + totals.personalLink + totals.referral)} note={pct(totals.direct + totals.personalLink + totals.referral, totals.visitors)} />
        <div className="col-span-2 rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-card)] lg:col-span-1">
          <dt className="text-sm text-ink-soft">Biggest drop-off</dt>
          <dd className="mt-1 truncate font-display text-lg font-semibold text-danger" title={biggest ? `${biggest.flowLabel}: ${biggest.stepLabel}` : undefined}>
            {biggest ? biggest.stepLabel : 'No data yet'}
          </dd>
          {biggest && (
            <p className="mt-0.5 text-xs text-ink-faint">
              {biggest.flowLabel} · {formatCount(biggest.stoppedHere)} stopped ({biggest.dropOffPct}%)
            </p>
          )}
        </div>
      </dl>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <h2 className="font-display text-lg font-semibold">Visitors from invite</h2>
          <p className="mb-4 text-xs text-ink-faint">Invite emails, review invite links and personal links</p>
          <TrendChart label="Visitors from invite" points={data?.series.invite ?? []} />
        </Card>
        <Card>
          <h2 className="font-display text-lg font-semibold">Visitors from search</h2>
          <p className="mb-4 text-xs text-ink-faint">Search engines (Google/Bing) and directory search</p>
          <TrendChart label="Visitors from search" points={data?.series.search ?? []} />
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <h2 className="font-display text-lg font-semibold">Traffic sources (collective)</h2>
          <p className="mb-4 text-xs text-ink-faint">Unique visitor journeys grouped by where they arrived from</p>
          <BarList
            items={(data?.sources ?? []).map((item) => ({
              label: `${item.label} (${item.sharePct}%)`,
              value: item.count,
            }))}
            empty="No tracked journeys yet."
          />
        </Card>
        <Card>
          <h2 className="font-display text-lg font-semibold">Where users stop most often</h2>
          <p className="mb-4 text-xs text-ink-faint">Steps with the highest drop-off across all flows</p>
          {!data?.topDropOffs.length ? (
            <p className="py-6 text-center text-sm text-ink-faint">No drop-off data yet.</p>
          ) : (
            <ul className="space-y-3">
              {data.topDropOffs.map((row) => (
                <li key={`${row.flow}:${row.stepLabel}`} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-paper/60 px-3.5 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink">{row.stepLabel}</p>
                    <p className="text-xs text-ink-faint">{row.flowLabel}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-semibold text-danger tabular-nums">
                      {formatCount(row.stoppedHere)} stopped ({row.dropOffPct}%)
                    </p>
                    <p className="text-xs text-ink-faint">{formatCount(row.visitors)} reached</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <section className="mt-8 space-y-6">
        <div>
          <h2 className="font-display text-xl font-semibold text-ink">Step-by-step drop-off funnels</h2>
          <p className="mt-1 text-sm text-ink-soft">Collective progression for each flow, showing how many users reached each step and where they stopped.</p>
        </div>

        {!data?.flows.length ? (
          <Card>
            <p className="py-8 text-center text-sm text-ink-faint">No step-by-step journey events recorded in this period yet.</p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            {data.flows.map((flow) => (
              <Card key={flow.flow}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-ink">{flow.label}</h3>
                    <p className="text-xs text-ink-faint">
                      {formatCount(flow.totalStarted)} started · {formatCount(flow.completed)} completed ({flow.completionRate}%)
                    </p>
                  </div>
                  {flow.biggestDropStep && (
                    <span className="rounded-full bg-danger-tint px-2.5 py-1 text-xs font-medium text-danger">
                      Most stop at: {flow.biggestDropStep}
                    </span>
                  )}
                </div>

                <ul className="mt-5 space-y-3">
                  {flow.steps.map((step) => {
                    const width = flow.totalStarted > 0 ? Math.max(4, Math.round((step.visitors / flow.totalStarted) * 100)) : 0;
                    return (
                      <li key={step.step} className="space-y-1.5">
                        <div className="flex items-baseline justify-between gap-2 text-sm">
                          <span className="font-medium text-ink">
                            {step.stepOrder}. {step.stepLabel}
                            {step.isBiggestDrop && (
                              <span className="ml-2 rounded bg-danger-tint px-1.5 py-0.5 text-[11px] font-semibold text-danger">
                                Highest drop-off
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 text-xs text-ink-soft tabular-nums">
                            <strong className="text-ink">{formatCount(step.visitors)}</strong> users
                            {step.stoppedHere > 0 && (
                              <span className="text-danger"> · {formatCount(step.stoppedHere)} stopped ({step.dropOffPct}%)</span>
                            )}
                          </span>
                        </div>
                        <div className="h-2.5 overflow-hidden rounded-full bg-paper-deep">
                          <div
                            className={`h-full rounded-full transition-[width] duration-700 ease-out ${step.isBiggestDrop ? 'bg-danger' : 'bg-accent'}`}
                            style={{ width: `${width}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-ink-faint">
                          Invite: {formatCount(step.bySource.invite)} · Search: {formatCount(step.bySource.search)} · Direct/Other: {formatCount(step.bySource.other)}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function StatTile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
      <dt className="text-sm text-ink-soft">{label}</dt>
      <dd className="mt-1 font-display text-2xl font-semibold text-ink tabular-nums">{value}</dd>
      {note && <p className="mt-0.5 text-xs text-ink-faint">{note}</p>}
    </div>
  );
}

function pct(part: number, total: number): string {
  if (!total) return '0% of tracked';
  return `${Math.round((part / total) * 100)}% of tracked`;
}
