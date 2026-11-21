import type { Metadata } from 'next';
import Link from 'next/link';
import { Card, CompanyLink, Empty, PageHeader, Pager, Pill, readQuery, serial, SerialNo, StatusTabs } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { dueLabel, POST_STATUS_LABEL, type AdminCompanyPost } from '@/lib/company-posts';
import { formatDateTime, WEBSITE_URL } from '@/lib/format';
import type { Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Company blogs' };

const STATUSES = ['pending', 'published', 'rejected'] as const;
const TABS = [
  { value: 'pending', label: 'Waiting' },
  { value: 'published', label: 'Live' },
  { value: 'rejected', label: 'Sent back' },
];

export default async function CompanyPostsPage({ searchParams }: PageProps<'/company-posts'>) {
  await requirePermission('blog');
  const { status, page } = readQuery(await searchParams, STATUSES, 'pending');
  const data = await adminGet<Page<AdminCompanyPost>>('/company-posts', { status, page, limit: 20 });
  return (
    <>
      <PageHeader
        title="Company blogs"
        intro="Posts that listed companies wrote and paid $1 for. We promise each company its post is live within 72 hours of paying, so the oldest are at the top."
      />
      <StatusTabs base="/company-posts" current={status} tabs={TABS} />
      {data.items.length === 0 ? (
        <Empty>{status === 'pending' ? 'No posts waiting. All caught up.' : 'No posts here.'}</Empty>
      ) : (
        <Card flush>
          <ul className="divide-y divide-line">
            {data.items.map((post, index) => {
              const due = post.status === 'pending' ? dueLabel(post.liveBy) : null;
              return (
                <li key={post.id} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <SerialNo n={serial(data.page, data.limit || 20, index)} />
                    <div className="min-w-0">
                      <Link href={`/company-posts/${post.id}`} className="font-medium text-ink hover:text-accent hover:underline">
                        {post.title}
                      </Link>
                      <p className="mt-0.5 text-xs text-ink-faint">
                        <CompanyLink company={post.company} className="font-medium" /> · {post.words} words · Sent {post.submittedAt ? formatDateTime(post.submittedAt) : 'not yet'}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    {due && <span className={`text-xs font-semibold ${due.late ? 'text-danger' : 'text-ink-soft'}`}>{due.text}</span>}
                    {post.status === 'published' && post.blogSlug && (
                      <a href={`${WEBSITE_URL}/blog/${post.blogSlug}`} target="_blank" rel="noreferrer" className="text-sm font-medium text-accent hover:underline">
                        View
                      </a>
                    )}
                    <Pill tone={post.status}>{POST_STATUS_LABEL[post.status]}</Pill>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <Pager base="/company-posts" status={status} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 20} />
    </>
  );
}
