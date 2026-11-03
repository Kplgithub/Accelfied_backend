import type { Metadata } from 'next';
import Link from 'next/link';
import { inputClass } from '@/components/form';
import { Card, Empty, PageHeader, readPage } from '@/components/ui';
import { describe, targetHref } from '@/lib/activity';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import type { AuditEntry, Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Activity log' };

export default async function ActivityPage({ searchParams }: PageProps<'/activity'>) {
  await requirePermission('activity');
  const params = await searchParams;
  const actor = typeof params.actor === 'string' ? params.actor.trim().toLowerCase().slice(0, 200) : '';
  const page = readPage(params);
  const data = await adminGet<Page<AuditEntry>>('/activity', { actor, page, limit: 50 });
  const href = (target: number) => `/activity?${new URLSearchParams({ ...(actor ? { actor } : {}), page: String(target) })}`;

  return (
    <>
      <PageHeader title="Activity log" intro="Every change made in the admin panel: who made it and when. Kept for two years." />
      <form className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-end" action="/activity">
        <label className="block flex-1 text-sm font-medium text-ink sm:max-w-sm">
          Admin email
          <input name="actor" type="email" defaultValue={actor} placeholder="Everyone" className={inputClass} />
        </label>
        <button className="h-10 rounded-full bg-ink px-5 text-sm font-medium text-white hover:bg-night-soft">Filter</button>
        {actor && (
          <Link href="/activity" className="h-10 px-3 text-sm leading-10 font-medium text-accent">
            Show everyone
          </Link>
        )}
      </form>
      {data.items.length === 0 ? (
        <Empty>No changes recorded{actor ? ' for this admin' : ''} yet.</Empty>
      ) : (
        <Card flush>
          <ol className="divide-y divide-line">
            {data.items.map((entry) => {
              const link = targetHref(entry);
              const note = typeof entry.detail?.note === 'string' ? entry.detail.note : '';
              return (
                <li key={entry._id} className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                  <div className="min-w-0">
                    <p className="text-sm text-ink">
                      <Link href={`/activity?actor=${encodeURIComponent(entry.actor)}`} className="font-medium hover:underline">
                        {entry.actor || 'Unknown'}
                      </Link>{' '}
                      <span className="text-ink-soft">{describe(entry).replace(/^./, (c) => c.toLowerCase())}</span>
                      {link && (
                        <>
                          {' '}
                          <Link href={link} className="text-accent hover:underline">
                            Open
                          </Link>
                        </>
                      )}
                    </p>
                    {note && <p className="mt-0.5 truncate text-xs text-ink-faint">Note: {note}</p>}
                  </div>
                  <time dateTime={entry.at} className="shrink-0 text-xs text-ink-faint tabular-nums">
                    {formatDateTime(entry.at)}
                  </time>
                </li>
              );
            })}
          </ol>
        </Card>
      )}
      <div className="mt-5 flex items-center justify-between text-sm">
        <span className="text-ink-faint">
          Page {data.page} of {Math.max(1, data.totalPages)}
        </span>
        <div className="flex gap-2">
          {data.page > 1 && (
            <Link href={href(data.page - 1)} className="rounded-full px-3.5 py-1.5 font-medium ring-1 ring-line hover:ring-line-strong">
              Newer
            </Link>
          )}
          {data.page < data.totalPages && (
            <Link href={href(data.page + 1)} className="rounded-full px-3.5 py-1.5 font-medium ring-1 ring-line hover:ring-line-strong">
              Older
            </Link>
          )}
        </div>
      </div>
    </>
  );
}
