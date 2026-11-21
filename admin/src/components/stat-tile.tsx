import Link from 'next/link';
import { Card } from './ui';

/**
 * A number at the top of a list page. With `href` it opens the list filtered to
 * what the number counts; `active` marks the filter that is showing now.
 */
export function StatTile({ label, value, href, active = false }: { label: string; value: string | number; href?: string; active?: boolean }) {
  const body = (
    <>
      <p className="text-xs text-ink-faint">{label}</p>
      <p className="mt-1 font-display text-2xl font-semibold text-ink tabular-nums">{value}</p>
      {href && <p className="mt-1 text-xs font-medium text-accent">{active ? 'Showing below' : 'See list'}</p>}
    </>
  );
  if (!href) return <Card>{body}</Card>;
  return (
    <Link
      href={href}
      aria-current={active ? 'true' : undefined}
      className={`block rounded-[var(--radius-card)] border bg-surface p-5 shadow-[var(--shadow-card)] transition-colors hover:border-accent sm:p-6 ${active ? 'border-accent ring-2 ring-accent/20' : 'border-line'}`}
    >
      {body}
    </Link>
  );
}
