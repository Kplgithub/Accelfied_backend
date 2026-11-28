import type { Metadata } from 'next';
import Link from 'next/link';
import { AlertCircle, ArrowUpRight, Check, CircleDot, Mail, RefreshCw, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Card, Empty, param, QueryPager, readPage, serial } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatCents, formatCount, formatDateTime } from '@/lib/format';
import type { Page, PaymentAttemptDetail, PaymentAttemptRow, PaymentListFilter, PaymentPlanRow, PaymentRange, PaymentSummary } from '@/lib/types';

export const metadata: Metadata = { title: 'Payments' };

const PER_PAGE = 25;
const RANGES: Array<{ value: PaymentRange; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7 days' },
  { value: 'month', label: 'This month' },
  { value: 'all', label: 'All time' },
];
const FILTERS: PaymentListFilter[] = ['all', 'paid', 'failed', 'open'];
const FILTER_LABEL: Record<PaymentListFilter, string> = { all: 'All', paid: 'Paid', failed: 'Failed', open: 'Pressed Pay, not paid' };
const PLAN_ROWS: PaymentPlanRow[] = ['verified-monthly', 'verified-yearly', 'sponsor-monthly', 'blog-post'];

const PLAN: Record<PaymentPlanRow, { name: string; per: string; tone: string; bar: string }> = {
  'verified-monthly': { name: 'Verified · monthly', per: 'a month', tone: 'bg-accent-tint text-accent-strong', bar: 'bg-accent' },
  'verified-yearly': { name: 'Verified · yearly', per: 'a year', tone: 'bg-[#e5f4ec] text-success', bar: 'bg-success' },
  'sponsor-monthly': { name: 'Sponsored place', per: 'a month per page', tone: 'bg-brand-tint text-brand', bar: 'bg-brand' },
  'blog-post': { name: 'Company blog post', per: 'per post', tone: 'bg-saffron-tint text-saffron-ink', bar: 'bg-saffron' },
};

const STATUS: Record<PaymentAttemptRow['status'], { label: string; tone: string }> = {
  paid: { label: 'Paid', tone: 'bg-[#e5f4ec] text-success' },
  failed: { label: 'Failed', tone: 'bg-danger-tint text-danger' },
  started: { label: 'Pressed Pay, not paid', tone: 'bg-saffron-tint text-saffron-ink' },
  closed: { label: 'Closed window', tone: 'bg-paper-deep text-ink-soft' },
};

const istDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const istShort = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

const planOf = (row: Pick<PaymentAttemptRow, 'product' | 'interval'>): PaymentPlanRow =>
  row.product === 'blog-post' ? 'blog-post' : row.product === 'sponsor' ? 'sponsor-monthly' : row.interval === 'yearly' ? 'verified-yearly' : 'verified-monthly';

function planLine(row: PaymentAttemptRow): string {
  if (row.product === 'sponsor') return row.label ? `Sponsored · ${row.label}` : 'Sponsored place';
  if (row.product === 'blog-post') return 'Company blog post';
  return PLAN[planOf(row)].name;
}

function reminderLine(row: PaymentAttemptRow): { text: string; active: boolean } {
  if (row.status === 'paid') return { text: row.reminder && row.reminder.sendCount > 0 ? `Stopped, paid after ${row.reminder.sendCount}` : 'None needed', active: false };
  const r = row.reminder;
  if (!r) return { text: 'Not started', active: false };
  if (r.status === 'active') return { text: `Sent ${r.sendCount}${r.nextSendAt ? ` · next ${istShort.format(new Date(r.nextSendAt))}` : ''}`, active: true };
  if (r.status === 'unsubscribed') return { text: `Asked to stop after ${r.sendCount}`, active: false };
  if (r.status === 'done') return { text: `All ${r.sendCount} sent`, active: false };
  return { text: r.status === 'paid' ? 'Stopped, paid' : 'Stopped', active: false };
}

function href(params: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  return `/payments${query.size ? `?${query}` : ''}`;
}

export default async function PaymentsPage({ searchParams }: PageProps<'/payments'>) {
  await requirePermission('payments');
  const params = await searchParams;
  const range = RANGES.find((r) => r.value === params.range)?.value ?? 'month';
  const status = FILTERS.find((f) => f === params.status) ?? 'all';
  const plan = PLAN_ROWS.find((p) => p === params.plan);
  const q = param(params, 'q');
  const open = param(params, 'open', 40);
  const page = readPage(params);
  const keep = { range: range === 'month' ? undefined : range, status: status === 'all' ? undefined : status, plan, q };

  const [summary, list, detail] = await Promise.all([
    adminGet<PaymentSummary>('/payment-activity/summary', { range }),
    adminGet<Page<PaymentAttemptRow>>('/payment-activity/attempts', { status, plan, q, page, limit: PER_PAGE }),
    open ? adminGet<PaymentAttemptDetail>(`/payment-activity/attempts/${encodeURIComponent(open)}`).catch(() => null) : null,
  ]);
  const usd = (cents: number) => formatCents(cents, 'USD').replace(/\.00$/, '');
  const change = summary.revenue.previous === null ? null : summary.revenue.total - summary.revenue.previous;
  const previousLabel = range === 'month' ? 'last month' : range === 'today' ? 'yesterday' : 'the 7 days before';
  const maxRevenue = Math.max(1, ...summary.plans.map((p) => p.revenue));
  const pct = (part: number) => (summary.funnel.pressed ? `${Math.round((part / summary.funnel.pressed) * 100)}%` : '0%');

  return (
    <>
      <header className="mb-5">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-ink">Payments</h1>
        <p className="mt-1 max-w-3xl text-ink-soft">
          Who bought which plan, how much each plan brought in, and every payment attempt: who pressed Pay, who failed and who paid. Click any row to see its full timeline.
        </p>
      </header>

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <nav aria-label="Date range" className="flex rounded-full bg-surface p-1 ring-1 ring-line">
          {RANGES.map((r) => (
            <Link
              key={r.value}
              href={href({ ...keep, range: r.value === 'month' ? undefined : r.value })}
              aria-current={r.value === range ? 'page' : undefined}
              className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${r.value === range ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'}`}
            >
              {r.label}
            </Link>
          ))}
        </nav>
        <p className="text-xs text-ink-faint">
          {summary.from ? `${istDay.format(new Date(summary.from))} to ${istDay.format(new Date(summary.to))} (IST)` : 'Since the first payment'} · Amounts in $, GST included
        </p>
      </div>

      <div className="mb-7 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={range === 'all' ? 'Revenue, all time' : 'Revenue in this period'} value={usd(summary.revenue.total)}>
          {change !== null && (
            <>
              <span className={`font-semibold ${change >= 0 ? 'text-success' : 'text-danger'}`}>
                {change >= 0 ? '+' : '−'}
                {usd(Math.abs(change))}
              </span>{' '}
              vs {previousLabel}
            </>
          )}
          {summary.revenue.inr > 0 && <span className="block">+ {formatCents(summary.revenue.inr, 'INR')} older rupee payments</span>}
        </Kpi>
        <Kpi label="Paid payments" value={formatCount(summary.paid.payments)}>
          from {formatCount(summary.paid.companies)} {summary.paid.companies === 1 ? 'company' : 'companies'}
        </Kpi>
        <Kpi label="Pressed Pay, did not pay" value={formatCount(summary.notPaid)}>
          {formatCount(summary.remindersActive)} getting the daily reminder
        </Kpi>
        <Kpi label="Failed payments" value={formatCount(summary.failed)}>
          card declined or refused
        </Kpi>
      </div>

      <h2 className="mb-3 font-display text-xl font-semibold text-ink">Plan-wise</h2>
      <div className="mb-7 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {summary.plans.map((row) => (
          <Card key={row.key}>
            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${PLAN[row.key].tone}`}>{PLAN[row.key].name}</span>
            <p className="mt-3 font-display text-3xl font-semibold text-ink tabular-nums">{usd(row.revenue)}</p>
            <p className="text-xs text-ink-faint">
              {usd(row.price)} {PLAN[row.key].per}
            </p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-paper-deep" aria-hidden="true">
              <div className={`h-full rounded-full ${PLAN[row.key].bar}`} style={{ width: `${Math.round((row.revenue / maxRevenue) * 100)}%` }} />
            </div>
            <div className="mt-3 flex justify-between border-t border-dashed border-line pt-2.5 text-xs text-ink-soft">
              <span>
                Bought by <b className="text-ink">{formatCount(row.companies)}</b>
              </span>
              {row.key === 'blog-post' ? (
                <span>
                  Posts <b className="text-ink">{formatCount(row.payments)}</b>
                </span>
              ) : (
                <span>
                  Active now <b className="text-ink">{formatCount(row.activeNow)}</b>
                </span>
              )}
            </div>
            <Link href={href({ plan: row.key, status: 'paid' })} className="mt-2.5 inline-block text-xs font-semibold text-accent hover:underline">
              See companies →
            </Link>
          </Card>
        ))}
      </div>

      <h2 className="mb-3 font-display text-xl font-semibold text-ink">Checkout funnel</h2>
      <Card flush className="mb-7">
        <div className="grid grid-cols-2 lg:grid-cols-4">
          <Step className="border-r border-b lg:border-b-0" label="Pressed a Pay button" value={summary.funnel.pressed} note={range === 'all' ? 'checkouts' : 'checkouts in this period'} />
          <Step className="border-b lg:border-r lg:border-b-0" label="Payment failed at least once" value={summary.funnel.failedOnce} note={pct(summary.funnel.failedOnce)} tone="text-danger" />
          <Step className="border-r" label="Closed the window" value={summary.funnel.closed} note={pct(summary.funnel.closed)} tone="text-ink-soft" />
          <Step label="Paid" value={summary.funnel.paid} note={pct(summary.funnel.paid)} tone="text-success" />
        </div>
      </Card>

      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-display text-xl font-semibold text-ink">All payments</h2>
        <form action="/payments" role="search" className="flex gap-2">
          {Object.entries({ range: keep.range, status: keep.status, plan }).map(([key, value]) => (value ? <input key={key} type="hidden" name={key} value={value} /> : null))}
          <input
            name="q"
            type="search"
            defaultValue={q}
            placeholder="Company name or email"
            aria-label="Search company or email"
            className="h-10 w-full min-w-0 rounded-full border border-line-strong bg-surface px-4 text-sm outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 sm:w-72"
          />
          <button className="h-10 shrink-0 rounded-full bg-ink px-5 text-sm font-medium text-white hover:bg-night-soft">Search</button>
        </form>
      </div>
      <Card flush>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-3">
          {FILTERS.map((f) => (
            <Link
              key={f}
              href={href({ ...keep, status: f === 'all' ? undefined : f })}
              aria-current={f === status ? 'page' : undefined}
              className={`rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap ${f === status ? 'bg-ink text-white' : 'text-ink-soft hover:text-ink'}`}
            >
              {FILTER_LABEL[f]} ({formatCount(summary.counts[f])})
            </Link>
          ))}
          <span className="flex-1" />
          <div className="flex flex-wrap gap-1.5">
            {[undefined, ...PLAN_ROWS].map((p) => (
              <Link
                key={p ?? 'any'}
                href={href({ ...keep, plan: p })}
                aria-current={p === plan ? 'page' : undefined}
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${p === plan ? 'bg-accent text-white' : 'text-ink-soft ring-1 ring-line hover:text-ink'}`}
              >
                {p ? PLAN[p].name : 'All plans'}
              </Link>
            ))}
          </div>
        </div>
        {list.items.length === 0 ? (
          <div className="p-6">
            <Empty>{q || plan || status !== 'all' ? 'No payments match these filters.' : 'No payment attempts yet. They show here as soon as a company presses a Pay button.'}</Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-cards w-full min-w-[920px] text-left text-sm">
              <thead className="border-b border-line bg-paper text-ink-faint">
                <tr>
                  {['#', 'Company', 'Plan', 'Status', 'Amount', 'Last update (IST)', 'Reminders', ''].map((label, index) => (
                    <th key={label || index} scope="col" className={`px-4 py-3 font-medium ${label === 'Amount' ? 'text-right' : ''}`}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.items.map((row, index) => {
                  const reminder = reminderLine(row);
                  const link = href({ ...keep, page: page > 1 ? String(page) : undefined, open: row._id });
                  return (
                    <tr key={row._id} className={row._id === open ? 'bg-accent-tint' : 'hover:bg-paper/60'}>
                      <td data-label="#" className="px-4 py-3 text-ink-faint tabular-nums">{serial(list.page, list.limit || PER_PAGE, index)}</td>
                      <td data-label="Company" className="px-4 py-3">
                        <Link href={link} scroll={false} className="font-semibold text-ink hover:text-accent">
                          {row.company?.name ?? 'Removed company'}
                        </Link>
                        {row.user && <span className="block text-xs text-ink-faint">{row.user.email}</span>}
                      </td>
                      <td data-label="Plan" className="max-w-[240px] px-4 py-3">{planLine(row)}</td>
                      <td data-label="Status" className="px-4 py-3">
                        <StatusPill status={row.status} renewals={row.paidCount > 1 ? row.paidCount - 1 : 0} />
                      </td>
                      <td data-label="Amount" className="px-4 py-3 text-right tabular-nums">
                        {formatCents(row.status === 'paid' ? row.paidTotal : row.amount, row.currency)}
                        {row.paidCount > 1 && <span className="block text-xs text-ink-faint">{row.paidCount} payments</span>}
                      </td>
                      <td data-label="Last update" className="px-4 py-3 whitespace-nowrap text-ink-soft">{istShort.format(new Date(row.lastEventAt))}</td>
                      <td data-label="Reminders" className={`px-4 py-3 text-xs ${reminder.active ? 'font-medium text-accent' : 'text-ink-faint'}`}>{reminder.text}</td>
                      <td className="px-4 py-3 text-right">
                        <Link href={link} scroll={false} className="text-sm font-semibold whitespace-nowrap text-accent hover:underline">
                          View →
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <QueryPager base="/payments" params={keep} page={list.page} totalPages={list.totalPages} total={list.total} perPage={list.limit || PER_PAGE} />

      {open && <Drawer detail={detail} closeHref={href({ ...keep, page: page > 1 ? String(page) : undefined })} />}
    </>
  );
}

function Kpi({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <Card>
      <p className="text-xs text-ink-faint">{label}</p>
      <p className="mt-1 font-display text-3xl font-semibold text-ink tabular-nums">{value}</p>
      {children && <p className="mt-1 text-xs text-ink-soft">{children}</p>}
    </Card>
  );
}

function Step({ label, value, note, tone = 'text-ink-faint', className = '' }: { label: string; value: number; note: string; tone?: string; className?: string }) {
  return (
    <div className={`border-line p-5 ${className}`}>
      <p className="text-xs text-ink-faint">{label}</p>
      <p className="mt-1 font-display text-3xl font-semibold text-ink tabular-nums">{formatCount(value)}</p>
      <p className={`text-xs font-semibold ${tone}`}>{note}</p>
    </div>
  );
}

function StatusPill({ status, renewals = 0 }: { status: PaymentAttemptRow['status']; renewals?: number }) {
  const s = STATUS[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${s.tone}`}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {s.label}
      {renewals > 0 && ` · ${renewals} renewal${renewals === 1 ? '' : 's'}`}
    </span>
  );
}

const EVENT: Record<PaymentAttemptDetail['events'][number]['type'], { title: string; icon: ReactNode; tone: string }> = {
  opened: { title: 'Pressed Pay and opened the payment window', icon: <ArrowUpRight className="size-3.5" />, tone: 'bg-accent' },
  closed: { title: 'Closed the payment window without paying', icon: <X className="size-3.5" />, tone: 'bg-ink-faint' },
  failed: { title: 'Payment failed', icon: <AlertCircle className="size-3.5" />, tone: 'bg-danger' },
  paid: { title: 'Payment successful', icon: <Check className="size-3.5" />, tone: 'bg-success' },
  reminder: { title: 'Reminder email sent', icon: <Mail className="size-3.5" />, tone: 'bg-ink' },
  status: { title: 'Plan update', icon: <RefreshCw className="size-3.5" />, tone: 'bg-saffron' },
};

function Drawer({ detail, closeHref }: { detail: PaymentAttemptDetail | null; closeHref: string }) {
  const reminders = detail?.events.filter((e) => e.type === 'reminder') ?? [];
  const tries = detail ? detail.opens : 0;
  return (
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Payment timeline">
      <Link href={closeHref} scroll={false} aria-label="Close" className="absolute inset-0 bg-ink/30 backdrop-blur-[1.5px]" />
      <aside className="drawer-in absolute right-0 bottom-0 flex h-[88dvh] w-full flex-col rounded-t-3xl bg-surface shadow-[var(--shadow-lift)] sm:top-0 sm:h-dvh sm:max-w-[480px] sm:rounded-none">
        {!detail ? (
          <div className="p-6">
            <Link href={closeHref} scroll={false} className="float-right rounded-full p-2 ring-1 ring-line" aria-label="Close">
              <X className="size-4" />
            </Link>
            <p className="text-ink-soft">This payment was not found.</p>
          </div>
        ) : (
          <>
            <div className="border-b border-line px-6 pt-5 pb-4">
              <Link href={closeHref} scroll={false} className="float-right grid size-9 place-items-center rounded-full text-ink-soft ring-1 ring-line hover:text-ink" aria-label="Close">
                <X className="size-4" />
              </Link>
              <StatusPill status={detail.status} />
              <h3 className="mt-2 font-display text-2xl font-semibold text-ink">{detail.company?.name ?? 'Removed company'}</h3>
              <p className="text-sm text-ink-faint">
                {planLine(detail)} · {formatCents(detail.amount, detail.currency)} (GST included)
              </p>
              {detail.product === 'blog-post' && detail.label && <p className="mt-1 text-sm text-ink-soft">“{detail.label}”</p>}
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-5">
              <dl className="mb-4 grid grid-cols-2 gap-2.5">
                <Fact label="Pressed Pay by" value={detail.user?.name || 'Unknown'} sub={detail.user?.email} />
                <Fact
                  label={detail.invoices.length > 1 ? 'Latest invoice' : 'Invoice'}
                  value={detail.invoices[0]?.number ?? 'None yet'}
                  sub={detail.invoices[0] ? `Razorpay ${detail.invoices[0].razorpayPaymentId}` : detail.ref}
                />
                <Fact label="Times the window opened" value={String(tries)} sub={`${detail.failures} failed${detail.paidCount ? `, ${detail.paidCount} paid` : ''}`} />
                <Fact
                  label={detail.status === 'paid' ? 'Paid in total' : 'Started on'}
                  value={detail.status === 'paid' ? formatCents(detail.paidTotal, detail.currency) : istDay.format(new Date(detail.startedAt))}
                  sub={detail.status === 'paid' && detail.paidAt ? `first payment ${istDay.format(new Date(detail.paidAt))}` : 'IST'}
                />
              </dl>
              {detail.reminder && (
                <p className="mb-5 flex gap-2 rounded-xl bg-accent-tint px-3.5 py-2.5 text-sm text-ink">
                  <Mail className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden="true" />
                  <span>
                    {reminders.length > 0 ? (
                      <>
                        Got <b>{reminders.length} reminder {reminders.length === 1 ? 'email' : 'emails'}</b>.{' '}
                      </>
                    ) : (
                      'No reminder email yet. '
                    )}
                    {detail.reminder.status === 'active' && detail.reminder.nextSendAt
                      ? `Next one ${formatDateTime(detail.reminder.nextSendAt)}.`
                      : detail.status === 'paid' || detail.reminder.status === 'paid'
                        ? 'Reminders stopped because they paid.'
                        : detail.reminder.status === 'unsubscribed'
                          ? 'They asked us to stop.'
                          : 'Reminders have ended.'}
                  </span>
                </p>
              )}
              <h4 className="mb-3 font-display text-lg font-semibold text-ink">Transaction timeline</h4>
              <ol className="relative">
                {detail.events.map((event, index) => {
                  const e = EVENT[event.type] ?? { title: event.type, icon: <CircleDot className="size-3.5" />, tone: 'bg-ink-faint' };
                  const title = event.type === 'paid' && event.detail === 'Autopay renewal' ? 'Autopay renewal charged' : event.type === 'reminder' ? event.detail || e.title : e.title;
                  const note = event.type === 'reminder' || (event.type === 'paid' && event.detail === 'Autopay renewal') ? '' : event.detail;
                  return (
                    <li key={`${event.at}-${index}`} className="relative pb-5 pl-9 last:pb-0">
                      {index < detail.events.length - 1 && <span className="absolute top-6 bottom-0 left-[11px] w-0.5 bg-line" aria-hidden="true" />}
                      <span className={`absolute top-0 left-0 grid size-6 place-items-center rounded-full text-white ${e.tone}`} aria-hidden="true">
                        {e.icon}
                      </span>
                      <p className="font-semibold text-ink">{title}</p>
                      <p className="text-xs text-ink-faint">{formatDateTime(event.at)}</p>
                      {event.type === 'paid' && event.amount !== undefined && (
                        <p className="mt-0.5 text-sm text-ink-soft">
                          {formatCents(event.amount, detail.currency)} · <span className="font-mono text-xs">{event.paymentId}</span>
                        </p>
                      )}
                      {note && (
                        <p className={`mt-0.5 text-sm ${event.type === 'failed' ? 'w-fit rounded-md bg-paper px-1.5 py-0.5 font-mono text-xs text-danger' : 'text-ink-soft'}`}>{note}</p>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
            <div className="flex gap-2.5 border-t border-line px-6 py-3.5">
              {detail.company && (
                <Link href={`/directory/by-slug/${encodeURIComponent(detail.company.slug)}`} className="rounded-full px-4 py-2 text-sm font-semibold text-ink ring-1 ring-line hover:ring-line-strong">
                  Open company
                </Link>
              )}
              <Link href={closeHref} scroll={false} className="rounded-full px-4 py-2 text-sm font-semibold text-ink-soft hover:text-ink">
                Close
              </Link>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-paper px-3 py-2.5">
      <dt className="text-xs text-ink-faint">{label}</dt>
      <dd className="truncate font-semibold text-ink">{value}</dd>
      {sub && <dd className="truncate text-xs text-ink-faint">{sub}</dd>}
    </div>
  );
}
