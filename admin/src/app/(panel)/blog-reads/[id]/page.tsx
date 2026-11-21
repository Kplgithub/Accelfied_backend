import { ArrowLeft, ExternalLink, PenLine } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  depthRows,
  deviceRows,
  formatDuration,
  percent,
  RangeNav,
  READ_RANGES,
  readDays,
  SectionTitle,
  ShareList,
  sourceRows,
  StatTiles,
  timeRows,
  type PostRef,
  type ReadTotals,
} from '@/components/blog-reads';
import { TrendChart } from '@/components/trend-chart';
import { Card, PageHeader, SnoCell, SnoHead } from '@/components/ui';
import { adminGet, ApiError } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatCount, formatDateTime, WEBSITE_URL } from '@/lib/format';

export const metadata: Metadata = { title: 'Post reads' };

interface PostReads {
  post: PostRef;
  days: number;
  from: string;
  to: string;
  totals: ReadTotals;
  allTime: { views: number; readers: number; seconds: number; avgSeconds: number };
  series: Array<{ bucket: string; views: number; readers: number; seconds: number; avgSeconds: number }>;
}

const dayLabel = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export default async function PostReadsPage({ params, searchParams }: PageProps<'/blog-reads/[id]'>) {
  await requirePermission('blog');
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  const days = readDays((await searchParams).days);
  const data = await adminGet<PostReads>(`/blog-stats/${id}`, { days }).catch((error) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  const { post, totals, allTime } = data;
  const rangeLabel = READ_RANGES.find((range) => range.days === days)?.label;
  const activeDays = data.series.filter((point) => point.views > 0).reverse();

  return (
    <>
      <Link href={`/blog-reads?days=${days}`} className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" /> All blog reads
      </Link>
      <PageHeader
        title={post.title}
        intro={
          <>
            Last {rangeLabel}, counted by IST day.
            {post.publishedAt ? ` Published ${formatDateTime(post.publishedAt)}.` : ''} All time: {formatCount(allTime.views)} views, {formatCount(allTime.readers)} readers,{' '}
            {formatDuration(allTime.avgSeconds)} average reading time.
          </>
        }
        action={
          <div className="flex flex-col items-start gap-3 sm:items-end">
            <RangeNav base={`/blog-reads/${post._id}`} days={days} />
            <div className="flex gap-4 text-sm font-medium">
              <Link href={`/blog/${post._id}`} className="inline-flex items-center gap-1 text-accent hover:underline">
                <PenLine className="size-4" aria-hidden="true" /> Edit post
              </Link>
              {post.status === 'published' && (
                <a href={`${WEBSITE_URL}/blog/${post.slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
                  <ExternalLink className="size-4" aria-hidden="true" /> View live
                </a>
              )}
            </div>
          </div>
        }
      />

      <StatTiles
        items={[
          { label: 'Views', value: formatCount(totals.views), note: 'Opened and read' },
          { label: 'Unique readers', value: formatCount(totals.readers), note: 'First time on this post' },
          { label: 'Avg reading time', value: formatDuration(totals.avgSeconds), note: 'Active time per view' },
          { label: 'Total time read', value: formatDuration(totals.seconds), note: 'All views together' },
          { label: 'Read 30s or more', value: percent(totals.time.s30, totals.views), note: `${formatCount(totals.time.s30)} views` },
          { label: 'Reached the end', value: percent(totals.depth.p100, totals.views), note: `${formatCount(totals.depth.p100)} views` },
        ]}
      />

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <SectionTitle title="Views per day" note={`${formatCount(totals.views)} in this period`} />
          <TrendChart label="Views per day" points={data.series.map((point) => ({ bucket: point.bucket, value: point.views }))} />
        </Card>
        <Card>
          <SectionTitle title="Minutes read per day" note={`${formatDuration(totals.seconds)} in this period`} />
          <TrendChart label="Minutes read per day" points={data.series.map((point) => ({ bucket: point.bucket, value: Math.round(point.seconds / 60) }))} />
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
        <Card>
          <SectionTitle title="How far people scroll" note="Share of views that reached each point of the post" />
          <ShareList items={depthRows(totals)} of={totals.views} />
        </Card>
        <Card>
          <SectionTitle title="How long people stay" note="Share of views by active reading time" />
          <ShareList items={timeRows(totals)} of={totals.views} />
        </Card>
        <Card>
          <SectionTitle title="Devices" note="Views by screen type" />
          <ShareList items={deviceRows(totals)} of={totals.views} />
        </Card>
        <Card>
          <SectionTitle title="Where readers came from" note="Views by the page that sent them" />
          <ShareList items={sourceRows(totals)} of={totals.views} />
        </Card>
      </div>

      <h2 className="mt-10 mb-4 font-display text-xl font-semibold text-ink">Day by day</h2>
      <Card flush>
        {activeDays.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-ink-faint">No reads in this period yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-cards w-full min-w-[560px] text-sm">
              <thead className="border-b border-line bg-paper text-left text-ink-soft">
                <tr>
                  <SnoHead />
                  <th scope="col" className="px-5 py-3 font-medium">
                    Day (IST)
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">
                    Views
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">
                    Readers
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">
                    Avg time
                  </th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">
                    Total time
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {activeDays.map((point, index) => (
                  <tr key={point.bucket}>
                    <SnoCell n={index + 1} />
                    <td data-label="Day (IST)" className="px-5 py-3 text-ink">{dayLabel.format(new Date(`${point.bucket}T00:00:00Z`))}</td>
                    <td data-label="Views" className="px-3 py-3 text-right font-medium text-ink tabular-nums">{formatCount(point.views)}</td>
                    <td data-label="Readers" className="px-3 py-3 text-right text-ink tabular-nums">{formatCount(point.readers)}</td>
                    <td data-label="Avg time" className="px-3 py-3 text-right text-ink tabular-nums">{formatDuration(point.avgSeconds)}</td>
                    <td data-label="Total time" className="px-5 py-3 text-right text-ink tabular-nums">{formatDuration(point.seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
