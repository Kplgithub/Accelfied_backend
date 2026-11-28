import type { Metadata } from 'next';
import { ApprovedChecks } from '@/components/approved-checks';
import { Decision, type Choice } from '@/components/decision';
import { Card, CompanyLink, Detail, Empty, PageHeader, Pager, Pill, readQuery, serial, SerialNo, StatusTabs } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, profileUrl } from '@/lib/format';
import type { AdminVerification, Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Verified checks' };

const STATUSES = ['pending', 'approved', 'rejected'] as const;
const TABS = [
  { value: 'pending', label: 'Waiting' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
];
const CHOICES: Choice[] = [
  { status: 'rejected', label: 'Reject', tone: 'stop', note: 'required' },
  { status: 'approved', label: 'Approve and give badge', tone: 'go' },
];
const PLAN: Record<string, string> = {
  authenticated: 'Paid',
  active: 'Paid',
  pending: 'Payment retrying',
  halted: 'Payment failed',
  cancelled: 'Cancelled',
  completed: 'Ended',
  expired: 'Ended',
  created: 'Not paid',
};

export default async function VerificationsPage({ searchParams }: PageProps<'/verifications'>) {
  const admin = await requirePermission('verifications');
  const params = await searchParams;
  const { status, page } = readQuery(params, STATUSES, 'pending');
  if (status === 'approved') {
    return (
      <>
        <PageHeader
          title="Verified checks"
          intro="Companies on the paid plan send their business details. Check the GSTIN and PAN, then approve. The badge shows while the plan stays paid."
        />
        <StatusTabs base="/verifications" current={status} tabs={TABS} />
        <ApprovedChecks params={params} adminEmail={admin.email} />
      </>
    );
  }
  const data = await adminGet<Page<AdminVerification>>('/verifications', { status, page, limit: 20 });
  return (
    <>
      <PageHeader
        title="Verified checks"
        intro="Companies on the paid plan send their business details. Check the GSTIN and PAN, then approve. The badge shows while the plan stays paid."
      />
      <StatusTabs base="/verifications" current={status} tabs={TABS} />
      {data.items.length === 0 ? (
        <Empty>No checks here.</Empty>
      ) : (
        <div className="space-y-4">
          {data.items.map((check, index) => (
            <Card key={check._id}>
              <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <SerialNo n={serial(data.page, data.limit || 20, index)} />
                    <h2 className="font-display text-xl font-semibold">
                      <CompanyLink company={check.company} />
                    </h2>
                    <Pill tone={check.status}>{TABS.find((tab) => tab.value === check.status)?.label}</Pill>
                    <Pill tone={check.subscriptionStatus ?? 'none'}>Plan: {check.subscriptionStatus ? PLAN[check.subscriptionStatus] ?? check.subscriptionStatus : 'none'}</Pill>
                  </div>
                  {check.company && (
                    <p className="mt-1 flex flex-wrap gap-x-4 text-sm">
                      <a href={check.company.website} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                        {check.company.website?.replace(/^https?:\/\//, '')}
                      </a>
                      <a href={profileUrl(check.company.slug)} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                        Profile on site
                      </a>
                    </p>
                  )}
                  <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
                    <Detail label="Registered business name">{check.legalName}</Detail>
                    <Detail label="GSTIN">
                      {check.gstin ? (
                        <a href="https://services.gst.gov.in/services/searchtp" target="_blank" rel="noreferrer" className="font-mono text-accent hover:underline" title="Search on the GST portal">
                          {check.gstin}
                        </a>
                      ) : (
                        'Not given'
                      )}
                    </Detail>
                    <Detail label="PAN">
                      <span className="font-mono">{check.pan}</span>
                    </Detail>
                    <Detail label="Registration number">{check.registrationNumber || 'Not given'}</Detail>
                    <Detail label="Sent">{formatDateTime(check.submittedAt)}</Detail>
                    <Detail label="Registered address">{check.address}</Detail>
                  </dl>
                  {check.reviewNote && <p className="mt-3 text-sm text-ink-faint">Our note: {check.reviewNote}</p>}
                </div>
                {check.status === 'pending' && (
                  <div className="shrink-0">
                    <Decision queue="verifications" id={check._id} choices={CHOICES} />
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      <Pager base="/verifications" status={status} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 20} />
    </>
  );
}
