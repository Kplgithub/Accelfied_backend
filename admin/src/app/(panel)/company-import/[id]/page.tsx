import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ImportLines } from '@/components/company-import-form';
import { PageHeader } from '@/components/ui';
import type { ImportLine } from '@/app/import-actions';
import { adminGet, ApiError } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, WEBSITE_URL } from '@/lib/format';

export const metadata: Metadata = { title: 'Import details' };

interface ImportRunDetail {
  id: string;
  actor: string;
  publish: boolean;
  total: number;
  created: number;
  skipped: number;
  createdAt: string;
  lines: Array<ImportLine & { sources: string[] }>;
}

export default async function ImportDetailPage({ params }: PageProps<'/company-import/[id]'>) {
  await requirePermission('companies');
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  const run = await adminGet<ImportRunDetail>(`/company-imports/${id}`).catch((error) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href="/company-import" className="text-ink-soft hover:text-accent hover:underline">
          ← Bulk import
        </Link>
      </p>
      <PageHeader
        title={`Import of ${formatDateTime(run.createdAt)}`}
        intro={`${run.created} of ${run.total} added by ${run.actor || 'unknown'}, ${run.publish ? 'live right away' : 'kept in Listings for review'}. Values marked as estimated were not on the company's website; edit them in the company's page if they look wrong.`}
      />
      <ImportLines lines={run.lines} profileBase={`${WEBSITE_URL}/profile`} />
    </>
  );
}
