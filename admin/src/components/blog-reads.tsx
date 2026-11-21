import Link from 'next/link';
import { formatCount } from '@/lib/format';

export interface ReadTotals {
  views: number;
  readers: number;
  seconds: number;
  avgSeconds: number;
  depth: Record<'p25' | 'p50' | 'p75' | 'p100', number>;
  time: Record<'s10' | 's30' | 's60' | 's180' | 's300' | 's600', number>;
  devices: Record<'mobile' | 'tablet' | 'desktop', number>;
  sources: Record<'direct' | 'search' | 'social' | 'internal' | 'other', number>;
}

export interface PostRef {
  _id: string;
  title: string;
  slug: string;
  kind: 'article' | 'company-feature' | 'interview';
  status: 'draft' | 'published';
  publishedAt: string | null;
}

export const READ_RANGES = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '12 months' },
];

export function readDays(value: unknown): number {
  return READ_RANGES.find((range) => range.days === Number(value))?.days ?? 30;
}

/** 0 → "0s", 75 → "1m 15s", 3725 → "1h 2m". */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total}s`;
  if (total < 3600) {
    const rest = total % 60;
    return `${Math.floor(total / 60)}m${rest ? ` ${rest}s` : ''}`;
  }
  const minutes = Math.floor((total % 3600) / 60);
  return `${formatCount(Math.floor(total / 3600))}h${minutes ? ` ${minutes}m` : ''}`;
}

export function percent(part: number, whole: number): string {
  if (!whole) return '0%';
  return `${Math.min(100, Math.round((part / whole) * 100))}%`;
}

export function RangeNav({ base, days, keep = {} }: { base: string; days: number; keep?: Record<string, string> }) {
  return (
    <nav aria-label="Time range" className="flex w-fit rounded-full bg-surface p-1 ring-1 ring-line">
      {READ_RANGES.map((range) => {
        const query = new URLSearchParams({ ...keep, days: String(range.days) });
        return (
          <Link
            key={range.days}
            href={`${base}?${query}`}
            aria-current={range.days === days ? 'page' : undefined}
            className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${range.days === days ? 'bg-gradient-to-br from-night-soft to-ink text-white shadow-[0_8px_18px_-8px_rgb(23_49_59/0.7)]' : 'text-ink-soft hover:text-ink'}`}
          >
            {range.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function StatTiles({ items }: { items: Array<{ label: string; value: string; note?: string }> }) {
  return (
    <dl className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
      {items.map((item) => (
        <div key={item.label} className="rounded-[var(--radius-card)] glass-card p-4">
          <dt className="text-sm text-ink-soft">{item.label}</dt>
          <dd className="mt-1 font-display text-2xl font-semibold text-ink tabular-nums">{item.value}</dd>
          {item.note && <dd className="mt-0.5 text-xs text-ink-faint">{item.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** Rows of count + share of a base number, as bars in one hue. */
export function ShareList({ items, of, empty = 'No reads in this period.' }: { items: Array<{ label: string; value: number }>; of: number; empty?: string }) {
  if (!of) return <p className="py-6 text-center text-sm text-ink-faint">{empty}</p>;
  return (
    <ul className="space-y-2.5">
      {items.map((item) => (
        <li key={item.label} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_5.5rem] items-center gap-3 text-sm">
          <span className="truncate text-ink-soft" title={item.label}>
            {item.label}
          </span>
          <span className="h-2.5 overflow-hidden rounded-full bg-paper-deep">
            <span className="block h-full rounded-full bg-accent transition-[width] duration-700 ease-out" style={{ width: percent(item.value, of) }} />
          </span>
          <span className="text-right text-ink tabular-nums">
            <span className="font-medium">{formatCount(item.value)}</span> <span className="text-ink-faint">· {percent(item.value, of)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function depthRows(totals: ReadTotals) {
  return [
    { label: 'Opened and read', value: totals.views },
    { label: 'Reached 25%', value: totals.depth.p25 },
    { label: 'Reached half way', value: totals.depth.p50 },
    { label: 'Reached 75%', value: totals.depth.p75 },
    { label: 'Reached the end', value: totals.depth.p100 },
  ];
}

export function timeRows(totals: ReadTotals) {
  return [
    { label: '10 seconds or more', value: totals.time.s10 },
    { label: '30 seconds or more', value: totals.time.s30 },
    { label: '1 minute or more', value: totals.time.s60 },
    { label: '3 minutes or more', value: totals.time.s180 },
    { label: '5 minutes or more', value: totals.time.s300 },
    { label: '10 minutes or more', value: totals.time.s600 },
  ];
}

export function deviceRows(totals: ReadTotals) {
  return [
    { label: 'Mobile', value: totals.devices.mobile },
    { label: 'Desktop', value: totals.devices.desktop },
    { label: 'Tablet', value: totals.devices.tablet },
  ].sort((a, b) => b.value - a.value);
}

export function sourceRows(totals: ReadTotals) {
  return [
    { label: 'Search engines', value: totals.sources.search },
    { label: 'Direct or app links', value: totals.sources.direct },
    { label: 'Social media', value: totals.sources.social },
    { label: 'From Accelfied pages', value: totals.sources.internal },
    { label: 'Other websites', value: totals.sources.other },
  ].sort((a, b) => b.value - a.value);
}

export function SectionTitle({ title, note }: { title: string; note: string }) {
  return (
    <div className="mb-4">
      <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
      <p className="text-sm text-ink-faint">{note}</p>
    </div>
  );
}
