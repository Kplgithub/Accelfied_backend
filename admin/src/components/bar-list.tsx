import { formatCount } from '@/lib/format';

/** Ranked horizontal bars in one hue. Values are printed, so colour carries nothing alone. */
export function BarList({ items, empty = 'No data yet.' }: { items: Array<{ label: string; value: number }>; empty?: string }) {
  const max = Math.max(1, ...items.map((item) => item.value));
  if (!items.length || items.every((item) => item.value === 0)) return <p className="py-6 text-center text-sm text-ink-faint">{empty}</p>;
  return (
    <ul className="space-y-2.5">
      {items.map((item) => (
        <li key={item.label} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_3rem] items-center gap-3 text-sm">
          <span className="truncate text-ink-soft" title={item.label}>
            {item.label}
          </span>
          <span className="h-2.5 overflow-hidden rounded-full bg-paper-deep">
            <span className="block h-full rounded-full bg-accent transition-[width] duration-700 ease-out" style={{ width: `${(item.value / max) * 100}%` }} />
          </span>
          <span className="text-right font-medium text-ink tabular-nums">{formatCount(item.value)}</span>
        </li>
      ))}
    </ul>
  );
}
