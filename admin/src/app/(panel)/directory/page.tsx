import { BadgeCheck } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { CompanyJourneys } from '@/components/company-journeys';
import { Card, Chips, Empty, PageHeader, param, Pill, QueryPager, readPage, SearchBox, serial, SnoCell, SnoHead } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, STATUS_LABEL } from '@/lib/format';
import type { CompanyRow, Page } from '@/lib/types';

export const metadata: Metadata = { title: 'All companies' };

const STATUSES = [
  { value: '', label: 'Any status' },
  { value: 'published', label: 'Live' },
  { value: 'pending', label: 'Waiting' },
  { value: 'suspended', label: 'Paused' },
  { value: 'rejected', label: 'Rejected' },
];
const VERIFIED = [
  { value: '', label: 'All' },
  { value: 'true', label: 'Verified' },
  { value: 'false', label: 'Not verified' },
];

export default async function DirectoryPage({ searchParams }: PageProps<'/directory'>) {
  const admin = await requirePermission('companies');
  const params = await searchParams;
  const q = param(params, 'q');
  // Searching an email keeps the plain table (it matches applicant emails); everything else shows where each company came from.
  if (!q.includes('@') && !param(params, 'status') && !param(params, 'verified')) {
    const pick = (name: string) => param(params, name);
    return (
      <>
        <PageHeader
          title="All companies"
          intro="Where each company came from and every step after that: link sent, account made, listing approved, Verified check approved. Times in IST."
          action={<SearchBox action="/directory" defaultValue={q} placeholder="Company name or applicant email" hidden={{ source: pick('source'), account: pick('account'), approvedBy: pick('approvedBy'), badge: pick('badge') }} />}
        />
        <CompanyJourneys
          params={{ q, source: pick('source'), account: pick('account'), approvedBy: pick('approvedBy'), badge: pick('badge') }}
          adminEmail={admin.email}
          page={readPage(params)}
        />
      </>
    );
  }
  const status = STATUSES.some((item) => item.value === param(params, 'status')) ? param(params, 'status') : '';
  const verified = VERIFIED.some((item) => item.value === param(params, 'verified')) ? param(params, 'verified') : '';
  const data = await adminGet<Page<CompanyRow>>('/companies/search', { q, status, verified, page: readPage(params), limit: 25 });

  return (
    <>
      <PageHeader
        title="All companies"
        intro="Every company listed on Accelfied. Open one to see its owner, reviews, briefs, payments and history."
        action={<SearchBox action="/directory" defaultValue={q} placeholder="Company name or applicant email" hidden={{ status, verified }} />}
      />
      <div className="mb-5 flex flex-wrap gap-4">
        <Chips base="/directory" name="status" current={status} options={STATUSES} keep={{ q, verified }} />
        <Chips base="/directory" name="verified" current={verified} options={VERIFIED} keep={{ q, status }} />
      </div>
      {data.items.length === 0 ? (
        <Empty>No companies match.</Empty>
      ) : (
        <Card flush>
          <div className="overflow-x-auto">
            <table className="table-cards w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-line bg-paper/60 text-xs text-ink-faint">
                <tr>
                  <SnoHead />
                  <th className="px-5 py-3 font-medium">Company</th>
                  <th className="px-5 py-3 font-medium">Head office</th>
                  <th className="px-5 py-3 font-medium">Team</th>
                  <th className="px-5 py-3 font-medium">Rating</th>
                  <th className="px-5 py-3 font-medium">Listed</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((company, index) => (
                  <tr key={company._id} className="hover:bg-paper/60">
                    <SnoCell n={serial(data.page, data.limit || 25, index)} />
                    <td data-label="Company" className="px-5 py-3">
                      <Link href={`/directory/${company._id}`} className="inline-flex items-center gap-1.5 font-medium text-ink hover:text-accent hover:underline">
                        {company.name}
                        {company.verified && <BadgeCheck className="size-4 text-accent" aria-label="Verified" />}
                      </Link>
                      <p className="text-xs text-ink-faint">{company.website.replace(/^https?:\/\//, '')}</p>
                    </td>
                    <td data-label="Head office" className="px-5 py-3 text-ink-soft">
                      {company.headquarters.city}, {company.headquarters.country}
                    </td>
                    <td data-label="Team" className="px-5 py-3 text-ink-soft">{company.teamSize}</td>
                    <td data-label="Rating" className="px-5 py-3 text-ink-soft tabular-nums">{company.rating.count ? `${company.rating.average.toFixed(1)} (${company.rating.count})` : 'None'}</td>
                    <td data-label="Listed" className="px-5 py-3 text-ink-soft tabular-nums">{formatDateTime(company.createdAt)}</td>
                    <td data-label="Status" className="px-5 py-3">
                      <Pill tone={company.status}>{STATUS_LABEL[company.status]}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <QueryPager base="/directory" params={{ q, status, verified }} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 25} />
    </>
  );
}
