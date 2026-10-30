import { ArrowLeft, ExternalLink } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PostEditor } from '@/components/post-editor';
import { PageHeader } from '@/components/ui';
import { adminGet, ApiError } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, WEBSITE_URL } from '@/lib/format';
import type { BlogPostAdmin } from '@/lib/types';

export const metadata: Metadata = { title: 'Edit post' };

export default async function EditPostPage({ params, searchParams }: PageProps<'/blog/[id]'>) {
  await requirePermission('blog');
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  const [post, query] = await Promise.all([
    adminGet<BlogPostAdmin>(`/blog/${id}`).catch((error) => {
      if (error instanceof ApiError && error.status === 404) notFound();
      throw error;
    }),
    searchParams,
  ]);
  return (
    <>
      <Link href="/blog" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" /> All posts
      </Link>
      <PageHeader
        title="Edit post"
        intro={`Last saved ${formatDateTime(post.updatedAt)}${post.updatedBy ? ` by ${post.updatedBy}` : ''}.`}
        action={
          post.status === 'published' && (
            <a href={`${WEBSITE_URL}/blog/${post.slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
              View on site <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          )
        }
      />
      {query.saved && (
        <p role="status" className="mb-4 text-sm font-medium text-success">
          Post saved.
        </p>
      )}
      <PostEditor post={post} />
    </>
  );
}
