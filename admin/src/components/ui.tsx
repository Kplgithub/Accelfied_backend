import Link from 'next/link';
import type { ReactNode } from 'react';

export function PageHeader({ title, intro, action }: { title: string; intro?: ReactNode; action?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight text-ink">{title}</h1>
        {intro && <p className="mt-1 max-w-2xl text-ink-soft">{intro}</p>}
      </div>
      {action}
    </header>
  );
}

export function Card({ children, className = '', flush = false }: { children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={`rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-card)] ${flush ? 'overflow-hidden' : 'p-5 sm:p-6'} ${className}`}>
      {children}
    </section>
  );
}

/** Status filter for a queue; the active tab is the one in the URL. */
export function StatusTabs({ base, current, tabs }: { base: string; current: string; tabs: Array<{ value: string; label: string }> }) {
  return (
    <nav aria-label="Filter by status" className="mb-5 flex flex-wrap gap-2">
      {tabs.map((tab) => {
        const active = tab.value === current;
        return (
          <Link
            key={tab.value}
            href={`${base}?status=${tab.value}`}
            aria-current={active ? 'page' : undefined}
            className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
              active ? 'bg-ink text-white' : 'bg-surface text-ink-soft ring-1 ring-line hover:text-ink hover:ring-line-strong'
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function Pager({ base, status, page, totalPages, total }: { base: string; status?: string; page: number; totalPages: number; total: number }) {
  if (totalPages <= 1) return <p className="mt-4 text-sm text-ink-faint">{total} in total</p>;
  const href = (target: number) => `${base}?${status ? `status=${status}&` : ''}page=${target}`;
  return (
    <div className="mt-5 flex items-center justify-between text-sm">
      <span className="text-ink-faint">
        Page {page} of {totalPages} · {total} in total
      </span>
      <div className="flex gap-2">
        {page > 1 && (
          <Link href={href(page - 1)} className="rounded-full px-3.5 py-1.5 font-medium text-ink ring-1 ring-line hover:ring-line-strong">
            Previous
          </Link>
        )}
        {page < totalPages && (
          <Link href={href(page + 1)} className="rounded-full px-3.5 py-1.5 font-medium text-ink ring-1 ring-line hover:ring-line-strong">
            Next
          </Link>
        )}
      </div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/60 px-6 py-14 text-center text-ink-soft">{children}</div>;
}

const PILL: Record<string, string> = {
  pending: 'bg-saffron-tint text-saffron-ink',
  new: 'bg-saffron-tint text-saffron-ink',
  published: 'bg-accent-tint text-accent-strong',
  approved: 'bg-accent-tint text-accent-strong',
  active: 'bg-accent-tint text-accent-strong',
  authenticated: 'bg-accent-tint text-accent-strong',
  rejected: 'bg-danger-tint text-danger',
  halted: 'bg-danger-tint text-danger',
  suspended: 'bg-paper-deep text-ink-soft',
};

export function Pill({ children, tone }: { children: ReactNode; tone: string }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${PILL[tone] ?? 'bg-paper-deep text-ink-soft'}`}>{children}</span>;
}

export function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-faint">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-ink">{children}</dd>
    </div>
  );
}

type Params = Record<string, string | string[] | undefined>;

/** Reads ?page= as a whole number from 1 up. */
export function readPage(params: Params): number {
  return Math.max(1, Math.min(10_000, Number.parseInt(String(params.page ?? '1'), 10) || 1));
}

/** Reads ?status= (one of the queue's statuses) and ?page=. */
export function readQuery<S extends string>(params: Params, statuses: readonly S[], fallback: S) {
  return { status: statuses.find((value) => value === params.status) ?? fallback, page: readPage(params) };
}
