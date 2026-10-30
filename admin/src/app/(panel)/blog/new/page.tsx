import { ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PostEditor } from '@/components/post-editor';
import { PageHeader } from '@/components/ui';
import { requirePermission } from '@/lib/auth';

export const metadata: Metadata = { title: 'Write a post' };

export default async function NewPostPage() {
  await requirePermission('blog');
  return (
    <>
      <Link href="/blog" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" /> All posts
      </Link>
      <PageHeader title="Write a post" />
      <PostEditor />
    </>
  );
}
