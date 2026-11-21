import type { Metadata } from 'next';
import { Decision, type Choice } from '@/components/decision';
import { Card, CompanyLink, Detail, Empty, PageHeader, Pager, Pill, readQuery, serial, SerialNo, StatusTabs } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import type { AdminClaim, Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Ownership claims' };

const STATUSES = ['pending', 'unconfirmed', 'approved', 'rejected'] as const;
const TABS = [
  { value: 'pending', label: 'Waiting' },
  { value: 'unconfirmed', label: 'Work email not confirmed' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
];
const CHOICES: Choice[] = [
  { status: 'rejected', label: 'Reject', tone: 'stop', note: 'required' },
  { status: 'approved', label: 'Approve and hand over', tone: 'go' },
];

export default async function ClaimsPage({ searchParams }: PageProps<'/claims'>) {
  await requirePermission('claims');
  const { status, page } = readQuery(await searchParams, STATUSES, 'pending');
  const data = await adminGet<Page<AdminClaim>>('/claims', { status, page, limit: 20 });
  return (
    <>
      <PageHeader
        title="Ownership claims"
        intro="Someone says they own a company that another person listed. Their work email is already on the company's website domain. Approving moves the listing to their account."
      />
      <StatusTabs base="/claims" current={status} tabs={TABS} />
      {data.items.length === 0 ? (
        <Empty>No claims here.</Empty>
      ) : (
        <div className="space-y-4">
          {data.items.map((claim, index) => (
            <Card key={claim._id}>
              <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <SerialNo n={serial(data.page, data.limit || 20, index)} />
                    <h2 className="font-display text-xl font-semibold">
                      <CompanyLink company={claim.company} />
                    </h2>
                    <Pill tone={claim.status}>{TABS.find((tab) => tab.value === claim.status)?.label}</Pill>
                  </div>
                  {claim.company?.website && (
                    <a href={claim.company.website} target="_blank" rel="noreferrer" className="mt-1 inline-block text-sm text-accent hover:underline">
                      {claim.company.website.replace(/^https?:\/\//, '')}
                    </a>
                  )}
                  <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Detail label="Claimed by">
                      {claim.fullName}, {claim.jobTitle}
                    </Detail>
                    <Detail label="Work email">{claim.workEmail}</Detail>
                    <Detail label="Phone">{claim.phone || 'Not given'}</Detail>
                    <Detail label="Sent">{formatDateTime(claim.createdAt)}</Detail>
                  </dl>
                  {claim.message && <p className="mt-4 rounded-xl bg-paper px-4 py-3 text-sm whitespace-pre-line text-ink-soft">{claim.message}</p>}
                  {claim.reviewNote && <p className="mt-3 text-sm text-ink-faint">Our note: {claim.reviewNote}</p>}
                </div>
                {claim.status === 'pending' && (
                  <div className="shrink-0">
                    <Decision queue="claims" id={claim._id} choices={CHOICES} />
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      <Pager base="/claims" status={status} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 20} />
    </>
  );
}
