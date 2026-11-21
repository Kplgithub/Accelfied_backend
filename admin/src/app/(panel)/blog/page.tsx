import { PenLine } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Card, Chips, Empty, PageHeader, param, Pill, QueryPager, readPage, SearchBox, serial, SerialNo } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, WEBSITE_URL } from '@/lib/format';
import type { BlogPostAdmin, Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Blog' };

const KIND_LABEL = { article: 'Article', 'company-feature': 'Company feature', interview: 'Personal interview' } as const;
const KINDS = [{ value: '', label: 'All types' }, ...Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))];
const STATUSES = [
  { value: '', label: 'All' },
  { value: 'published', label: 'Live' },
  { value: 'draft', label: 'Drafts' },
];

export default async function BlogPage({ searchParams }: PageProps<'/blog'>) {
  await requirePermission('blog');
  const params = await searchParams;
  const q = param(params, 'q');
  const kind = KINDS.some((item) => item.value === param(params, 'kind')) ? param(params, 'kind') : '';
  const status = STATUSES.some((item) => item.value === param(params, 'status')) ? param(params, 'status') : '';
  const data = await adminGet<Page<BlogPostAdmin>>('/blog', { q, kind, status, page: readPage(params), limit: 20 });

  return (
    <>
      <PageHeader
        title="Blog"
        intro="Articles, company features and personal interviews. Company posts also show on that company's profile."
        action={
          <Link href="/blog/new" className="inline-flex h-10 items-center gap-2 rounded-full bg-brand px-5 text-sm font-medium text-white hover:bg-brand-strong">
            <PenLine className="size-4" aria-hidden="true" /> Write a post
          </Link>
        }
      />
      {params.deleted && (
        <p role="status" className="mb-4 text-sm font-medium text-success">
          The post was deleted.
        </p>
      )}
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-4">
          <Chips base="/blog" name="kind" current={kind} options={KINDS} keep={{ q, status }} />
          <Chips base="/blog" name="status" current={status} options={STATUSES} keep={{ q, kind }} />
        </div>
        <SearchBox action="/blog" defaultValue={q} placeholder="Search titles" hidden={{ kind, status }} />
      </div>
      {data.items.length === 0 ? (
        <Empty>{q || kind || status ? 'No posts match.' : 'No posts yet. Write the first one.'}</Empty>
      ) : (
        <Card flush>
          <ul className="divide-y divide-line">
            {data.items.map((post, index) => (
              <li key={post._id} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <SerialNo n={serial(data.page, data.limit || 20, index)} />
                  <div className="min-w-0">
                    <Link href={`/blog/${post._id}`} className="font-medium text-ink hover:text-accent hover:underline">
                      {post.title}
                    </Link>
                    <p className="mt-0.5 text-xs text-ink-faint">
                      {KIND_LABEL[post.kind]}
                      {post.company ? ` · ${post.company.name}` : ''}
                      {post.interviewee.name ? ` · with ${post.interviewee.name}` : ''} · {post.authorName} · Updated {formatDateTime(post.updatedAt)}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  {post.status === 'published' && (
                    <a href={`${WEBSITE_URL}/blog/${post.slug}`} target="_blank" rel="noreferrer" className="text-sm font-medium text-accent hover:underline">
                      View
                    </a>
                  )}
                  <Pill tone={post.status === 'published' ? 'published' : 'pending'}>{post.status === 'published' ? 'Live' : 'Draft'}</Pill>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <QueryPager base="/blog" params={{ q, kind, status }} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 20} />
    </>
  );
}
