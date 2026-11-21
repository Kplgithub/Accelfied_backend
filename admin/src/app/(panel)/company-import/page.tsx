import type { Metadata } from 'next';
import Link from 'next/link';
import { CompanyImportForm } from '@/components/company-import-form';
import { Card, PageHeader, QueryPager, readPage, serial, SnoCell, SnoHead } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, WEBSITE_URL } from '@/lib/format';
import type { Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Bulk import' };

interface ImportRun {
  id: string;
  actor: string;
  publish: boolean;
  total: number;
  created: number;
  skipped: number;
  createdAt: string;
}

export default async function CompanyImportPage({ searchParams }: PageProps<'/company-import'>) {
  await requirePermission('companies');
  const page = readPage(await searchParams);
  const runs = await adminGet<Page<ImportRun>>('/company-imports', { page, limit: 20 });

  return (
    <>
      <PageHeader
        title="Bulk import"
        intro="Add many companies at once from a researched import file. They start unclaimed with no rating, so owners can claim them with their work email. Websites already listed are skipped."
      />
      <CompanyImportForm profileBase={`${WEBSITE_URL}/profile`} />

      <h2 className="mt-10 mb-3 font-display text-xl font-semibold text-ink">Past imports</h2>
      {runs.items.length === 0 ? (
        <p className="text-sm text-ink-faint">No imports yet.</p>
      ) : (
        <Card flush>
          <div className="overflow-x-auto">
            <table className="table-cards w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-line bg-paper/60 text-xs text-ink-faint">
                <tr>
                  <SnoHead />
                  <th className="px-5 py-3 font-medium">When</th>
                  <th className="px-5 py-3 font-medium">By</th>
                  <th className="px-5 py-3 font-medium">Added</th>
                  <th className="px-5 py-3 font-medium">Skipped</th>
                  <th className="px-5 py-3 font-medium">Went live</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {runs.items.map((run, index) => (
                  <tr key={run.id} className="hover:bg-paper/60">
                    <SnoCell n={serial(runs.page, runs.limit || 20, index)} />
                    <td data-label="When" className="px-5 py-3">
                      <Link href={`/company-import/${run.id}`} className="font-medium text-ink hover:text-accent hover:underline">
                        {formatDateTime(run.createdAt)}
                      </Link>
                    </td>
                    <td data-label="By" className="px-5 py-3 text-ink-soft">{run.actor || 'Unknown'}</td>
                    <td data-label="Added" className="px-5 py-3 text-ink-soft tabular-nums">
                      {run.created} of {run.total}
                    </td>
                    <td data-label="Skipped" className="px-5 py-3 text-ink-soft tabular-nums">{run.skipped}</td>
                    <td data-label="Went live" className="px-5 py-3 text-ink-soft">{run.publish ? 'Right away' : 'After review'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <QueryPager base="/company-import" params={{}} page={runs.page} totalPages={runs.totalPages} total={runs.total} perPage={runs.limit || 20} />
    </>
  );
}
