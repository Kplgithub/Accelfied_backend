import { Inbox } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

export function PageHeader({ title, intro, action }: { title: string; intro?: ReactNode; action?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight text-ink sm:text-4xl">{title}</h1>
        {intro && <p className="mt-1 max-w-2xl text-ink-soft">{intro}</p>}
      </div>
      {action}
    </header>
  );
}

export function Card({ children, className = '', flush = false }: { children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={`rounded-[var(--radius-card)] glass-card ${flush ? 'overflow-hidden' : 'p-5 sm:p-6'} ${className}`}>
      {children}
    </section>
  );
}

/** Status filter for a queue; the active tab is the one in the URL. */
export function StatusTabs({ base, current, tabs }: { base: string; current: string; tabs: Array<{ value: string; label: string }> }) {
  return (
    <nav aria-label="Filter by status" className="glass-chip mb-5 inline-flex max-w-full flex-wrap gap-1 rounded-3xl p-1 shadow-[0_10px_30px_-20px_rgb(23_49_59/0.4)]">
      {tabs.map((tab) => {
        const active = tab.value === current;
        return (
          <Link
            key={tab.value}
            href={`${base}?status=${tab.value}`}
            aria-current={active ? 'page' : undefined}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold transition-colors ${
              active ? 'bg-gradient-to-br from-night-soft to-ink text-white shadow-[0_8px_18px_-8px_rgb(23_49_59/0.7)]' : 'text-ink-soft hover:bg-white/60 hover:text-ink'
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function Pager({ base, status, page, totalPages, total, perPage }: { base: string; status?: string; page: number; totalPages: number; total: number; perPage?: number }) {
  const href = (target: number) => `${base}?${status ? `status=${status}&` : ''}page=${target}`;
  return <Pagination href={href} page={page} totalPages={totalPages} total={total} perPage={perPage} />;
}

/** Row number across pages: row 1 on page 2 of 25 per page is 26. */
export function serial(page: number, perPage: number, index: number): number {
  return (Math.max(1, page) - 1) * Math.max(1, perPage) + index + 1;
}

/** First column of every admin table. */
export function SnoHead() {
  return (
    <th scope="col" className="sno w-16 px-4 py-3 font-medium whitespace-nowrap">
      S.No
    </th>
  );
}

export function SnoCell({ n }: { n: number }) {
  return <td className="sno px-4 py-3 text-ink-faint tabular-nums">{n}</td>;
}

/** Row number on the card lists (listings, reviews, claims…). */
export function SerialNo({ n }: { n: number }) {
  return (
    <span className="inline-flex h-6 min-w-7 items-center justify-center rounded-md bg-paper-deep px-1.5 text-xs font-semibold text-ink-soft tabular-nums" title="S.No">
      {n}
    </span>
  );
}

/** Page numbers with gaps: 1 … 4 5 6 … 20. */
function pageList(current: number, last: number): Array<number | 'gap'> {
  const wanted = new Set([1, last, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((n) => wanted.add(n));
  if (current >= last - 2) [last - 1, last - 2, last - 3].forEach((n) => wanted.add(n));
  const sorted = [...wanted].filter((n) => n >= 1 && n <= last).sort((a, b) => a - b);
  const out: Array<number | 'gap'> = [];
  sorted.forEach((n, i) => {
    if (i > 0 && n - sorted[i - 1] > 1) out.push(n - sorted[i - 1] === 2 ? n - 1 : 'gap');
    out.push(n);
  });
  return out;
}

const PAGE_LINK = 'inline-flex h-9 min-w-9 items-center justify-center rounded-full px-3 text-sm font-medium tabular-nums transition-colors';

/** "Showing 26–50 of 202" with Previous, page numbers and Next. */
export function Pagination({ href, page, totalPages, total, perPage }: { href: (page: number) => string; page: number; totalPages: number; total: number; perPage?: number }) {
  if (total <= 0) return null;
  const last = Math.max(1, totalPages);
  const current = Math.min(Math.max(1, page), last);
  const size = perPage && perPage > 0 ? perPage : Math.ceil(total / last);
  const from = Math.min(total, (current - 1) * size + 1);
  const to = Math.min(total, current * size);
  const count = (n: number) => n.toLocaleString('en-IN');
  return (
    <nav aria-label="Pages" className="mt-5 flex flex-col gap-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <p className="text-ink-faint">
        Showing <span className="font-medium text-ink tabular-nums">{count(from)}–{count(to)}</span> of{' '}
        <span className="font-medium text-ink tabular-nums">{count(total)}</span>
      </p>
      {last > 1 && (
        <div className="flex flex-wrap items-center gap-1">
          {current > 1 ? (
            <Link href={href(current - 1)} className={`${PAGE_LINK} text-ink ring-1 ring-line hover:ring-line-strong`}>
              Previous
            </Link>
          ) : (
            <span className={`${PAGE_LINK} text-ink-faint/60 ring-1 ring-line`} aria-disabled="true">
              Previous
            </span>
          )}
          {pageList(current, last).map((item, index) =>
            item === 'gap' ? (
              <span key={`gap-${index}`} className="px-1 text-ink-faint" aria-hidden="true">
                …
              </span>
            ) : item === current ? (
              <span key={item} aria-current="page" className={`${PAGE_LINK} bg-gradient-to-br from-night-soft to-ink text-white shadow-[0_8px_18px_-8px_rgb(23_49_59/0.7)]`}>
                {item}
              </span>
            ) : (
              <Link key={item} href={href(item)} aria-label={`Page ${item}`} className={`${PAGE_LINK} text-ink-soft hover:bg-paper-deep hover:text-ink`}>
                {item}
              </Link>
            ),
          )}
          {current < last ? (
            <Link href={href(current + 1)} className={`${PAGE_LINK} text-ink ring-1 ring-line hover:ring-line-strong`}>
              Next
            </Link>
          ) : (
            <span className={`${PAGE_LINK} text-ink-faint/60 ring-1 ring-line`} aria-disabled="true">
              Next
            </span>
          )}
        </div>
      )}
    </nav>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="glass-card flex flex-col items-center rounded-[var(--radius-card)] px-6 py-14 text-center text-ink-soft">
      <span className="mb-4 grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-accent to-ink text-white shadow-[0_16px_30px_-14px_rgb(27_116_153/0.8)]">
        <Inbox className="size-6" aria-hidden="true" />
      </span>
      {children}
    </div>
  );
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

/** Pager that keeps the other filters in the URL. */
export function QueryPager({ base, params, page, totalPages, total, perPage, hash = '' }: { base: string; params: Record<string, string | undefined>; page: number; totalPages: number; total: number; perPage?: number; hash?: string }) {
  const href = (target: number) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
    if (target > 1) query.set('page', String(target));
    return `${base}${query.size ? `?${query}` : ''}${hash}`;
  };
  return <Pagination href={href} page={page} totalPages={totalPages} total={total} perPage={perPage} />;
}

/** Reads one string search param, trimmed. */
export function param(params: Params, key: string, max = 100): string {
  const value = params[key];
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Small filter chips that keep the search text. */
export function Chips({ base, name, current, options, keep }: { base: string; name: string; current: string; options: Array<{ value: string; label: string }>; keep: Record<string, string> }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => {
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(keep)) if (value) query.set(key, value);
        if (option.value) query.set(name, option.value);
        const active = option.value === current;
        return (
          <Link
            key={option.value || 'all'}
            href={`${base}${query.size ? `?${query}` : ''}`}
            aria-current={active ? 'page' : undefined}
            className={`rounded-full px-3 py-1 text-sm font-medium transition-colors ${active ? 'bg-gradient-to-br from-night-soft to-ink text-white shadow-[0_8px_18px_-8px_rgb(23_49_59/0.7)]' : 'glass-chip text-ink-soft hover:text-ink'}`}
          >
            {option.label}
          </Link>
        );
      })}
    </div>
  );
}

export function SearchBox({ action, defaultValue, placeholder, hidden = {} }: { action: string; defaultValue: string; placeholder: string; hidden?: Record<string, string> }) {
  return (
    <form action={action} role="search" className="flex gap-2">
      {Object.entries(hidden).map(([key, value]) => (value ? <input key={key} type="hidden" name={key} value={value} /> : null))}
      <input
        name="q"
        type="search"
        defaultValue={defaultValue}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-10 w-full min-w-0 rounded-full border border-line-strong bg-surface px-4 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 sm:w-80"
      />
      <button className="h-10 shrink-0 rounded-full bg-ink px-5 text-sm font-medium text-white hover:bg-night-soft">Search</button>
    </form>
  );
}

/** A company's name that opens its admin page. Falls back to plain text for removed companies. */
export function CompanyLink({ company, fallback = 'Removed company', className = '' }: { company: { slug: string; name: string } | null | undefined; fallback?: string; className?: string }) {
  if (!company?.slug) return <span className={className}>{company?.name ?? fallback}</span>;
  return (
    <Link href={`/directory/by-slug/${encodeURIComponent(company.slug)}`} className={`${className} decoration-accent/40 underline-offset-4 hover:text-accent hover:underline`}>
      {company.name}
    </Link>
  );
}
