import { ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CompanyPostDecision } from '@/components/company-post-decision';
import { Markdown } from '@/components/markdown';
import { Card, Detail, Pill } from '@/components/ui';
import { adminGet, ApiError } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { dueLabel, POST_STATUS_LABEL, type AdminCompanyPost } from '@/lib/company-posts';
import { formatCents, formatDateTime, profileUrl, WEBSITE_URL } from '@/lib/format';

export const metadata: Metadata = { title: 'Company blog' };

export default async function CompanyPostPage({ params }: PageProps<'/company-posts/[id]'>) {
  await requirePermission('blog');
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  let post: AdminCompanyPost;
  try {
    post = (await adminGet<{ post: AdminCompanyPost }>(`/company-posts/${id}`)).post;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
  const due = post.status === 'pending' ? dueLabel(post.liveBy) : null;

  return (
    <>
      <Link href={`/company-posts?status=${post.status === 'draft' ? 'pending' : post.status}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" /> Company blogs
      </Link>
      <div className="mt-4 grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={post.status}>{POST_STATUS_LABEL[post.status]}</Pill>
            {due && <span className={`text-xs font-semibold ${due.late ? 'text-danger' : 'text-ink-soft'}`}>{due.text}</span>}
          </div>
          <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-ink">{post.title}</h1>
          {post.excerpt && <p className="mt-3 text-lg text-ink-soft">{post.excerpt}</p>}
          {post.coverUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={post.coverUrl} alt="" className="mt-6 aspect-[2/1] w-full rounded-2xl object-cover" />
          )}
          <div className="mt-6 border-t border-line pt-6">
            <Markdown source={post.body} className="prose-post" />
          </div>
          {post.tags.length > 0 && <p className="mt-6 text-sm text-ink-faint">Tags: {post.tags.join(', ')}</p>}
        </Card>
        <div className="space-y-6 xl:sticky xl:top-20 xl:self-start">
          {post.status === 'pending' && (
            <Card>
              <h2 className="mb-3 font-semibold text-ink">Decision</h2>
              <CompanyPostDecision id={post.id} title={post.title} />
            </Card>
          )}
          {post.status === 'published' && post.blogSlug && (
            <Card>
              <p className="text-sm text-ink-soft">This post is live on the blog. Edit or remove it from the Blog section.</p>
              <a href={`${WEBSITE_URL}/blog/${post.blogSlug}`} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm font-medium text-accent hover:underline">
                View on the website
              </a>
            </Card>
          )}
          <Card>
            <dl className="grid gap-4">
              <Detail label="Company">
                {post.company ? (
                  <a href={profileUrl(post.company.slug)} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                    {post.company.name}
                  </a>
                ) : (
                  'Removed company'
                )}
              </Detail>
              <Detail label="Length">{post.words} words</Detail>
              <Detail label="Paid">
                {post.payment ? `${formatCents(post.payment.amount, post.payment.currency)} on ${post.paidAt ? formatDateTime(post.paidAt) : ''}` : 'Not paid'}
              </Detail>
              {post.payment && (
                <Detail label="Razorpay payment">
                  <span className="font-mono text-xs">{post.payment.paymentId}</span>
                </Detail>
              )}
              <Detail label="Sent to us">{post.submittedAt ? formatDateTime(post.submittedAt) : 'Not yet'}</Detail>
              {post.liveBy && <Detail label="Promised live by">{formatDateTime(post.liveBy)}</Detail>}
              {post.decidedAt && (
                <Detail label="Decided">
                  {formatDateTime(post.decidedAt)}
                  {post.decidedBy ? ` by ${post.decidedBy}` : ''}
                </Detail>
              )}
              {post.reviewNote && <Detail label="Our note">{post.reviewNote}</Detail>}
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}
