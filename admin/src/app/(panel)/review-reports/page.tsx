import { Flag } from 'lucide-react';
import type { Metadata } from 'next';
import { Decision } from '@/components/decision';
import { Card, Detail, Empty, PageHeader, Pager, Pill, readQuery, serial, SerialNo, StatusTabs } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, profileUrl } from '@/lib/format';
import type { Page, ReviewReportItem } from '@/lib/types';

export const metadata: Metadata = { title: 'Review reports' };

const STATUSES = ['open', 'upheld', 'dismissed'] as const;
const TABS = [
  { value: 'open', label: 'Open' },
  { value: 'upheld', label: 'Taken down' },
  { value: 'dismissed', label: 'Kept' },
];
const REASONS: Record<ReviewReportItem['reason'], string> = {
  'not-a-client': 'Not a real client',
  'wrong-company': 'About a different company',
  offensive: 'Offensive or abusive',
  'private-information': 'Shares private information',
  other: 'Something else',
};

export default async function ReviewReportsPage({ searchParams }: PageProps<'/review-reports'>) {
  await requirePermission('reviews');
  const { status, page } = readQuery(await searchParams, STATUSES, 'open');
  const data = await adminGet<Page<ReviewReportItem>>('/review-reports', { status, page, limit: 20 });

  return (
    <>
      <PageHeader title="Review reports" intro="People and companies can report a published review. Taking it down hides it from the site and closes every open report on it." />
      <StatusTabs base="/review-reports" current={status} tabs={TABS} />
      {data.items.length === 0 ? (
        <Empty>No reports here.</Empty>
      ) : (
        <div className="space-y-4">
          {data.items.map((report, index) => (
            <Card key={report._id}>
              <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Flag className="size-4 text-brand" aria-hidden="true" />
                    <SerialNo n={serial(data.page, data.limit || 20, index)} />
                    <h2 className="font-display text-lg font-semibold">{REASONS[report.reason]}</h2>
                    {report.byCompanyOwner && <Pill tone="pending">Sent by the company</Pill>}
                  </div>
                  <p className="mt-1 text-sm text-ink-soft">
                    {report.reporterEmail} · {formatDateTime(report.createdAt)}
                  </p>
                  {report.details && <p className="mt-3 rounded-xl bg-paper px-4 py-3 text-sm whitespace-pre-line text-ink">{report.details}</p>}
                  {report.review ? (
                    <div className="mt-4 rounded-xl border border-line p-4">
                      <p className="text-xs text-ink-faint">
                        Review of{' '}
                        {report.company ? (
                          <a href={profileUrl(report.company.slug)} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                            {report.company.name}
                          </a>
                        ) : (
                          'a removed company'
                        )}
                      </p>
                      <p className="mt-1 font-medium text-ink">
                        {report.review.project.title} · {report.review.ratings.overall.toFixed(1)} stars
                      </p>
                      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
                        <Detail label="Reviewer">
                          {report.review.reviewer.name}, {report.review.reviewer.jobTitle} at {report.review.reviewer.companyName}
                        </Detail>
                        <Detail label="Reviewer email">
                          <a href={`mailto:${report.review.reviewer.email}`} className="text-accent hover:underline">
                            {report.review.reviewer.email}
                          </a>
                        </Detail>
                      </dl>
                      <details className="mt-3 text-sm">
                        <summary className="cursor-pointer font-medium text-accent">Read the review</summary>
                        <div className="mt-2 space-y-2 text-ink-soft">
                          <p>{report.review.content.background}</p>
                          <p>{report.review.content.challenge}</p>
                          <p>{report.review.content.solution}</p>
                          <p>{report.review.content.results}</p>
                        </div>
                      </details>
                    </div>
                  ) : (
                    <p className="mt-3 text-sm text-ink-faint">The review no longer exists.</p>
                  )}
                  {report.reviewNote && <p className="mt-3 text-sm text-ink-soft">Team note: {report.reviewNote}</p>}
                </div>
                {status === 'open' && (
                  <div className="shrink-0">
                    <Decision
                      queue="review-reports"
                      id={report._id}
                      choices={[
                        { status: 'dismissed', label: 'Keep the review', tone: 'plain', note: 'optional' },
                        { status: 'upheld', label: 'Take review down', tone: 'stop', note: 'optional' },
                      ]}
                    />
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      <Pager base="/review-reports" status={status} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 20} />
    </>
  );
}
