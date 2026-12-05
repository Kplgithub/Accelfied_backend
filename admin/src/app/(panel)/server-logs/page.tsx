import type { Metadata } from 'next';
import Link from 'next/link';
import { StatTile } from '@/components/stat-tile';
import { Card, Empty, PageHeader } from '@/components/ui';
import { requirePermission } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import { LOG_APPS, LOG_DAYS, readServerLogs, type LogEvent, type LogKind } from '@/lib/server-logs';

export const metadata: Metadata = { title: 'Server logs' };
export const dynamic = 'force-dynamic';

const KIND: Record<LogKind, { label: string; tone: string }> = {
  crash: { label: 'Crash', tone: 'bg-danger-tint text-danger' },
  hung: { label: 'Hung', tone: 'bg-saffron-tint text-saffron-ink' },
  restart: { label: 'Restart', tone: 'bg-accent-tint text-accent-strong' },
  recovered: { label: 'Recovered', tone: 'bg-[#e4f4ec] text-success' },
  oom: { label: 'Out of memory', tone: 'bg-danger-tint text-danger' },
  warning: { label: 'Warning', tone: 'bg-saffron-tint text-saffron-ink' },
};
const APP_LABEL: Record<string, string> = { web: 'Website', api: 'API', admin: 'Admin', server: 'Server' };

function duration(seconds?: number): string {
  if (seconds === undefined) return '-';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${m} m`;
  return m ? `${m} m` : `${seconds} s`;
}

function What({ event }: { event: LogEvent }) {
  const tone = KIND[event.kind];
  return (
    <div className="min-w-0">
      <p className="text-sm text-ink">
        <span className={`mr-2 inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone.tone}`}>{tone.label}</span>
        <span className="break-words">{event.message}</span>
      </p>
      {event.details && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-xs font-medium text-accent">{event.kind === 'hung' ? 'Show server state' : 'Show details'}</summary>
          <pre className="mt-2 max-h-72 overflow-auto rounded-xl bg-paper-deep p-3 font-mono text-xs break-words whitespace-pre-wrap text-ink">{event.details}</pre>
        </details>
      )}
    </div>
  );
}

export default async function ServerLogsPage({ searchParams }: PageProps<'/server-logs'>) {
  await requirePermission('team');
  const params = await searchParams;
  const filter = LOG_APPS.find((item) => item.key === params.app)?.key ?? 'all';
  const all = await readServerLogs();
  const count = (kind: LogKind) => all.filter((event) => event.kind === kind).length;
  const events = all.filter((event) => (filter === 'all' ? true : filter === 'watchdog' ? event.source === 'watchdog' : event.app === filter));
  const tabs = [{ key: 'all', label: 'All' }, ...LOG_APPS];

  return (
    <>
      <PageHeader title="Server logs" intro={`Crashes, hangs and restarts of the website, API and admin. Times are in IST. Last ${LOG_DAYS} days.`} />
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Crashes" value={count('crash')} />
        <StatTile label="Hangs" value={count('hung')} />
        <StatTile label="Restarts" value={count('restart')} />
        <StatTile label="Server out of memory" value={count('oom')} />
      </div>
      <nav aria-label="Filter by app" className="mb-5 flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <Link
            key={tab.key}
            href={tab.key === 'all' ? '/server-logs' : `/server-logs?app=${tab.key}`}
            aria-current={tab.key === filter ? 'page' : undefined}
            className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${tab.key === filter ? 'bg-ink text-white' : 'bg-surface text-ink-soft ring-1 ring-line hover:text-ink hover:ring-line-strong'}`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      {events.length === 0 ? (
        <Empty>Nothing to show: no crashes, hangs or restarts in the last {LOG_DAYS} days{filter === 'all' ? '' : ' for this filter'}.</Empty>
      ) : (
        <Card flush>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b border-line bg-paper text-left text-ink-soft">
                <tr>
                  <th scope="col" className="px-5 py-3 font-medium">Time (IST)</th>
                  <th scope="col" className="px-3 py-3 font-medium">App</th>
                  <th scope="col" className="px-3 py-3 font-medium">What happened</th>
                  <th scope="col" className="px-3 py-3 font-medium">Memory</th>
                  <th scope="col" className="px-3 py-3 font-medium">Up for</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {events.map((event, index) => (
                  <tr key={`${event.at}-${index}`} className="align-top">
                    <td className="px-5 py-3 font-mono text-xs whitespace-nowrap text-ink-soft">{formatDateTime(event.at)}</td>
                    <td className="px-3 py-3 font-semibold text-ink">{APP_LABEL[event.app]}</td>
                    <td className="max-w-lg px-3 py-3"><What event={event} /></td>
                    <td className="px-3 py-3 text-ink whitespace-nowrap">{event.memoryMB === undefined ? '-' : `${event.memoryMB} MB`}</td>
                    <td className="px-3 py-3 text-ink whitespace-nowrap">{duration(event.uptimeSec)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-line md:hidden">
            {events.map((event, index) => (
              <li key={`${event.at}-${index}`} className="px-4 py-3.5">
                <div className="mb-1.5 flex items-center justify-between gap-3">
                  <b className="text-ink">{APP_LABEL[event.app]}</b>
                  <span className="font-mono text-xs text-ink-soft">{formatDateTime(event.at)}</span>
                </div>
                <What event={event} />
                <p className="mt-1.5 font-mono text-xs text-ink-soft">
                  {event.memoryMB === undefined ? '' : `${event.memoryMB} MB`}
                  {event.memoryMB !== undefined && event.uptimeSec !== undefined ? ' · ' : ''}
                  {event.uptimeSec === undefined ? '' : `up ${duration(event.uptimeSec)}`}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
