import { ArrowDown } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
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
import { Card, Empty, PageHeader, Pill, QueryPager, readPage, serial, SnoCell, SnoHead } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatCount } from '@/lib/format';
import type { Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Blog reads' };

interface Summary {
  days: number;
  from: string;
  to: string;
  totals: ReadTotals;
  series: Array<{ bucket: string; views: number; readers: number; seconds: number }>;
  posts: Page<ReadTotals & { post: PostRef }>;
}

const SORTS = [
  { key: 'views', label: 'Views' },
  { key: 'readers', label: 'Readers' },
  { key: 'avgSeconds', label: 'Avg time' },
  { key: 'finished', label: 'Finished' },
  { key: 'seconds', label: 'Total time' },
] as const;
type Sort = (typeof SORTS)[number]['key'];

export default async function BlogReadsPage({ searchParams }: PageProps<'/blog-reads'>) {
  await requirePermission('blog');
  const params = await searchParams;
  const days = readDays(params.days);
  const sort: Sort = SORTS.find((item) => item.key === params.sort)?.key ?? 'views';
  const page = readPage(params);
  const data = await adminGet<Summary>('/blog-stats', { days, sort, page, limit: 25 });
  const { totals } = data;
  const rangeLabel = READ_RANGES.find((range) => range.days === days)?.label;

  return (
    <>
      <PageHeader
        title="Blog reads"
        intro={`How many people read each post and for how long, over the last ${rangeLabel}. Days are counted in IST; numbers update within a minute.`}
        action={<RangeNav base="/blog-reads" days={days} keep={sort !== 'views' ? { sort } : {}} />}
      />

      <StatTiles
        items={[
          { label: 'Views', value: formatCount(totals.views), note: 'Opened and read in a visible tab' },
          { label: 'Unique readers', value: formatCount(totals.readers), note: 'First time on that post' },
          { label: 'Avg reading time', value: formatDuration(totals.avgSeconds), note: 'Active time per view' },
          { label: 'Total time read', value: formatDuration(totals.seconds), note: 'All posts together' },
          { label: 'Read 30s or more', value: percent(totals.time.s30, totals.views), note: `${formatCount(totals.time.s30)} views` },
          { label: 'Reached the end', value: percent(totals.depth.p100, totals.views), note: `${formatCount(totals.depth.p100)} views` },
        ]}
      />

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <SectionTitle title="Views per day" note={`${formatCount(totals.views)} in this period`} />
          <TrendChart label="Blog views per day" points={data.series.map((point) => ({ bucket: point.bucket, value: point.views }))} />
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

      <h2 className="mt-10 mb-4 font-display text-xl font-semibold text-ink">Posts</h2>
      {data.posts.items.length === 0 ? (
        <Empty>No posts were read in this period yet.</Empty>
      ) : (
        <Card flush>
          <div className="overflow-x-auto">
            <table className="table-cards w-full min-w-[760px] text-sm">
              <thead className="border-b border-line bg-paper text-left text-ink-soft">
                <tr>
                  <SnoHead />
                  <th scope="col" className="px-5 py-3 font-medium">
                    Post
                  </th>
                  {SORTS.map((item) => (
                    <th key={item.key} scope="col" className="px-3 py-3 text-right font-medium" aria-sort={item.key === sort ? 'descending' : undefined}>
                      <Link
                        href={`/blog-reads?${new URLSearchParams({ days: String(days), sort: item.key })}`}
                        className={`inline-flex items-center gap-1 hover:text-ink ${item.key === sort ? 'text-ink' : ''}`}
                      >
                        {item.label}
                        {item.key === sort && <ArrowDown className="size-3.5" aria-hidden="true" />}
                      </Link>
                    </th>
                  ))}
                  <th scope="col" className="px-5 py-3 text-right font-medium">
                    Read 30s+
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.posts.items.map((row, index) => (
                  <tr key={row.post._id} className="hover:bg-paper/60">
                    <SnoCell n={serial(data.posts.page, data.posts.limit || 25, index)} />
                    <td data-label="Post" className="max-w-[22rem] px-5 py-3.5">
                      <Link href={`/blog-reads/${row.post._id}?days=${days}`} className="line-clamp-2 font-medium text-ink hover:text-accent hover:underline">
                        {row.post.title}
                      </Link>
                      {row.post.status !== 'published' && (
                        <span className="mt-1 inline-block">
                          <Pill tone="pending">Draft now</Pill>
                        </span>
                      )}
                    </td>
                    <td data-label="Views" className="px-3 py-3.5 text-right font-medium text-ink tabular-nums">{formatCount(row.views)}</td>
                    <td data-label="Readers" className="px-3 py-3.5 text-right text-ink tabular-nums">{formatCount(row.readers)}</td>
                    <td data-label="Avg time" className="px-3 py-3.5 text-right text-ink tabular-nums">{formatDuration(row.avgSeconds)}</td>
                    <td data-label="Finished" className="px-3 py-3.5 text-right text-ink tabular-nums">{percent(row.depth.p100, row.views)}</td>
                    <td data-label="Total time" className="px-3 py-3.5 text-right text-ink tabular-nums">{formatDuration(row.seconds)}</td>
                    <td data-label="Read 30s+" className="px-5 py-3.5 text-right text-ink tabular-nums">{percent(row.time.s30, row.views)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <QueryPager base="/blog-reads" params={{ days: String(days), sort }} page={data.posts.page} totalPages={data.posts.totalPages} total={data.posts.total} perPage={data.posts.limit || 25} />
    </>
  );
}
