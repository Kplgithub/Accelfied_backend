import { Star } from 'lucide-react';
import type { Metadata } from 'next';
import { Decision, type Choice } from '@/components/decision';
import { Card, CompanyLink, Detail, Empty, PageHeader, Pager, Pill, readQuery, serial, SerialNo, StatusTabs } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { budgetLabel, formatDateTime, slugLabel } from '@/lib/format';
import type { AdminReview, Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Reviews' };

const STATUSES = ['pending', 'published', 'rejected'] as const;
const TABS = [
  { value: 'pending', label: 'Waiting' },
  { value: 'published', label: 'Published' },
  { value: 'rejected', label: 'Rejected' },
];
const CHOICES: Record<(typeof STATUSES)[number], Choice[]> = {
  pending: [
    { status: 'rejected', label: 'Reject', tone: 'stop', note: 'optional' },
    { status: 'published', label: 'Publish', tone: 'go' },
  ],
  published: [{ status: 'rejected', label: 'Take down', tone: 'stop', note: 'optional' }],
  rejected: [{ status: 'published', label: 'Publish', tone: 'go' }],
};

export default async function ReviewsPage({ searchParams }: PageProps<'/reviews'>) {
  await requirePermission('reviews');
  const { status, page } = readQuery(await searchParams, STATUSES, 'pending');
  const data = await adminGet<Page<AdminReview>>('/reviews', { status, page, limit: 20 });
  return (
    <>
      <PageHeader title="Reviews" intro="Check that the reviewer is a real client of the company before publishing. Ratings on the site use published reviews only." />
      <StatusTabs base="/reviews" current={status} tabs={TABS} />
      {data.items.length === 0 ? (
        <Empty>No reviews here.</Empty>
      ) : (
        <div className="space-y-4">
          {data.items.map((review, index) => (
            <Card key={review._id}>
              <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <SerialNo n={serial(data.page, data.limit || 20, index)} />
                    <h2 className="font-display text-xl font-semibold">{review.project.title}</h2>
                    <Pill tone={review.status}>{TABS.find((tab) => tab.value === review.status)?.label}</Pill>
                  </div>
                  <p className="mt-1 text-ink-soft">
                    For <CompanyLink company={review.company} fallback="a removed company" className="font-medium text-ink" /> · {slugLabel(review.project.serviceSlug)} ·{' '}
                    {budgetLabel(review.project.budget)}
                  </p>
                  <p className="mt-3 inline-flex items-center gap-1.5 font-semibold">
                    <Star className="size-4.5 fill-saffron text-saffron" aria-hidden="true" /> {review.ratings.overall.toFixed(1)}
                    <span className="text-sm font-normal text-ink-faint">
                      quality {review.ratings.quality}, schedule {review.ratings.schedule}, cost {review.ratings.cost}, would refer {review.ratings.willingToRefer}
                    </span>
                  </p>
                  <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Detail label="Reviewer">
                      {review.reviewer.name}
                      {review.reviewer.anonymous ? ' (shown as anonymous)' : ''}
                      {review.invited && <span className="mt-1 block text-xs text-ink-faint">Invited by the company by email</span>}
                    </Detail>
                    <Detail label="Role">
                      {review.reviewer.jobTitle}, {review.reviewer.companyName}
                    </Detail>
                    <Detail label="Email">
                      <a href={`mailto:${review.reviewer.email}`} className="text-accent hover:underline">
                        {review.reviewer.email}
                      </a>
                    </Detail>
                    <Detail label="Sent">{formatDateTime(review.createdAt)}</Detail>
                  </dl>
                  <details className="mt-4 text-sm">
                    <summary className="cursor-pointer font-medium text-accent">Read the review</summary>
                    <dl className="mt-3 space-y-3">
                      {(['background', 'challenge', 'solution', 'results'] as const).map((key) => (
                        <div key={key}>
                          <dt className="font-medium text-ink">{slugLabel(key)}</dt>
                          <dd className="mt-0.5 whitespace-pre-line text-ink-soft">{review.content[key]}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                </div>
                <div className="shrink-0">
                  <Decision queue="reviews" id={review._id} choices={CHOICES[status]} />
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      <Pager base="/reviews" status={status} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 20} />
    </>
  );
}
