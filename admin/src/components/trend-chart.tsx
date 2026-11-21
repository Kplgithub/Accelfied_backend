'use client';

import { useId, useMemo, useState } from 'react';
import { formatCount, formatCents } from '@/lib/format';

export interface Point {
  bucket: string;
  value: number;
}

const PAD = { top: 12, right: 8, bottom: 26, left: 44 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-10-05" → "5 Oct"; "2026-10" → "Oct 2026". Buckets are already IST dates. */
function bucketLabel(bucket: string): string {
  const [year, month, day] = bucket.split('-');
  const name = MONTHS[Number(month) - 1] ?? month;
  return day ? `${Number(day)} ${name}` : `${name} ${year}`;
}

function niceMax(value: number): number {
  if (value <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(value));
  for (const factor of [1, 2, 2.5, 5, 10]) if (step * factor >= value) return step * factor;
  return step * 10;
}

/**
 * One series over time: bars for counts, an area for money. Single hue, recessive grid,
 * a hover tooltip on every bucket and a table for screen readers.
 */
export function TrendChart({
  label,
  points,
  unit = 'count',
  currency = 'USD',
  kind = 'bar',
  wide = false,
}: {
  label: string;
  points: Point[];
  unit?: 'count' | 'cents';
  currency?: 'USD' | 'INR';
  kind?: 'bar' | 'area';
  wide?: boolean;
}) {
  const id = useId();
  // The drawing is sized close to its real width so axis text stays readable.
  const W = wide ? 960 : 480;
  const H = wide ? 240 : 190;
  const format = unit === 'cents' ? (value: number) => formatCents(value, currency).replace(/\.00$/, '') : formatCount;
  const [hover, setHover] = useState<number | null>(null);
  const max = useMemo(() => {
    const top = Math.max(0, ...points.map((point) => point.value));
    // Money ticks land on whole dollars.
    return unit === 'cents' ? niceMax(top / 100) * 100 : niceMax(top);
  }, [points, unit]);
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const step = innerW / Math.max(1, points.length);
  const x = (index: number) => PAD.left + step * index + step / 2;
  const y = (value: number) => PAD.top + innerH - (value / max) * innerH;
  const ticks = [0, max / 2, max];
  const labelEvery = Math.max(1, Math.ceil(points.length / 6));
  const barW = Math.max(2, Math.min(28, step - 2));
  const line = points.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ');
  const area = points.length ? `${line} L${x(points.length - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z` : '';
  const active = hover === null ? null : points[hover];

  return (
    <figure className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full touch-none select-none"
        role="img"
        aria-labelledby={`${id}-title`}
        onPointerLeave={() => setHover(null)}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const px = ((event.clientX - box.left) / box.width) * W;
          const index = Math.floor((px - PAD.left) / step);
          setHover(index >= 0 && index < points.length ? index : null);
        }}
      >
        <title id={`${id}-title`}>{label}</title>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} className="stroke-line" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-ink-faint text-[11px] tabular-nums">
              {format(tick)}
            </text>
          </g>
        ))}
        {kind === 'area' ? (
          <>
            <path d={area} className="fill-accent/12" />
            <path d={line} fill="none" className="stroke-accent" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {active && hover !== null && <circle cx={x(hover)} cy={y(active.value)} r={4.5} className="fill-accent stroke-surface" strokeWidth={2} />}
          </>
        ) : (
          points.map((point, index) => {
            const top = y(point.value);
            const height = y(0) - top;
            return height > 0 ? (
              <path
                key={point.bucket}
                d={`M${x(index) - barW / 2},${y(0)} V${top + Math.min(4, height)} Q${x(index) - barW / 2},${top} ${x(index) - barW / 2 + Math.min(4, barW / 2)},${top} H${x(index) + barW / 2 - Math.min(4, barW / 2)} Q${x(index) + barW / 2},${top} ${x(index) + barW / 2},${top + Math.min(4, height)} V${y(0)} Z`}
                className={hover === null || hover === index ? 'fill-accent' : 'fill-accent/45'}
              />
            ) : null;
          })
        )}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={y(0)} className="stroke-ink/25" strokeWidth={1} strokeDasharray="3 3" />}
        <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} className="stroke-line-strong" strokeWidth={1} />
        {points.map((point, index) =>
          index % labelEvery === 0 ? (
            <text key={point.bucket} x={x(index)} y={H - 8} textAnchor="middle" className="fill-ink-faint text-[11px]">
              {bucketLabel(point.bucket)}
            </text>
          ) : null,
        )}
      </svg>
      {active && hover !== null && (
        <div
          className="pointer-events-none absolute top-1 z-10 -translate-x-1/2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs whitespace-nowrap shadow-[var(--shadow-lift)]"
          style={{ left: `${Math.min(88, Math.max(12, (x(hover) / W) * 100))}%` }}
          role="status"
        >
          <p className="text-ink-faint">{bucketLabel(active.bucket)}</p>
          <p className="font-semibold text-ink tabular-nums">{format(active.value)}</p>
        </div>
      )}
      {/* A table can grow past an sr-only box, so the box wraps it: otherwise its rows stretch the page and leave empty space at the bottom. */}
      <div className="sr-only">
        <table>
          <caption>{label}</caption>
          <tbody>
            {points.map((point) => (
              <tr key={point.bucket}>
                <th scope="row">{bucketLabel(point.bucket)}</th>
                <td>{format(point.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
