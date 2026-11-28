import { ExternalLink } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Decision, type Choice } from '@/components/decision';
import { LISTING_BY, ListingApproval, ListingByChips } from '@/components/listing-approval';
import { Card, Detail, Empty, PageHeader, Pager, param, Pill, QueryPager, readQuery, serial, SerialNo, StatusTabs } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, profileUrl } from '@/lib/format';
import type { AdminCompany, ApprovedListing, Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Listings' };

const STATUSES = ['pending', 'published', 'suspended', 'rejected'] as const;
const TABS = [
  { value: 'pending', label: 'Waiting' },
  { value: 'published', label: 'Live' },
  { value: 'suspended', label: 'Paused' },
  { value: 'rejected', label: 'Rejected' },
];

const CHOICES: Record<(typeof STATUSES)[number], Choice[]> = {
  pending: [
    { status: 'rejected', label: 'Reject', tone: 'stop' },
    { status: 'published', label: 'Approve and put live', tone: 'go' },
  ],
  published: [{ status: 'suspended', label: 'Pause listing', tone: 'stop' }],
  suspended: [{ status: 'published', label: 'Put live again', tone: 'go' }],
  rejected: [{ status: 'published', label: 'Approve and put live', tone: 'go' }],
};

export default async function CompaniesPage({ searchParams }: PageProps<'/companies'>) {
  const admin = await requirePermission('listings');
  const params = await searchParams;
  const { status, page } = readQuery(params, STATUSES, 'pending');
  const live = status === 'published';
  const by = live && LISTING_BY.some((item) => item.value && item.value === param(params, 'by')) ? param(params, 'by') : '';
  const me = admin.email.toLowerCase();
  // The Live tab also shows who approved each listing, and can show only the ones you approved.
  const data: Page<AdminCompany & Partial<Pick<ApprovedListing, 'approvedBy' | 'approvedAt'>>> = live
    ? await adminGet<Page<ApprovedListing>>('/approved-listings', { approvedBy: by || 'all', actor: me, page, limit: 20 })
    : await adminGet<Page<AdminCompany>>('/companies', { status, page, limit: 20 });
  return (
    <>
      <PageHeader title="Listings" intro="Approving puts a free listing live without the Verified badge. The badge comes only with the paid plan." />
      <StatusTabs base="/companies" current={status} tabs={TABS} />
      {live && <ListingByChips current={by} />}
      {data.items.length === 0 ? (
        <Empty>{by === 'me' ? 'You have not approved any listing yet.' : 'No listings here.'}</Empty>
      ) : (
        <div className="space-y-4">
          {data.items.map((company, index) => (
            <Card key={company._id}>
              <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <SerialNo n={serial(data.page, data.limit || 20, index)} />
                    <h2 className="font-display text-xl font-semibold">
                      <Link href={`/directory/${company._id}`} className="decoration-accent/40 underline-offset-4 hover:text-accent hover:underline">
                        {company.name}
                      </Link>
                    </h2>
                    <Pill tone={company.status}>{TABS.find((tab) => tab.value === company.status)?.label}</Pill>
                    {company.verified && <Pill tone="approved">Verified</Pill>}
                  </div>
                  <p className="mt-1 text-ink-soft">{company.tagline}</p>
                  {live && <ListingApproval approvedBy={company.approvedBy ?? null} approvedAt={company.approvedAt ?? null} me={me} />}
                  <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
                    <Detail label="Website">
                      <a href={company.website} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                        {company.website.replace(/^https?:\/\//, '')}
                      </a>
                    </Detail>
                    <Detail label="Head office">
                      {company.headquarters.city}, {company.headquarters.country}
                    </Detail>
                    <Detail label="Team, rate">
                      {company.teamSize} people, ${company.hourlyRate}/hr
                    </Detail>
                    <Detail label="Sent">{formatDateTime(company.createdAt)}</Detail>
                    <Detail label="Applicant">
                      {company.applicant.name}
                      {company.applicant.jobTitle ? `, ${company.applicant.jobTitle}` : ''}
                      <br />
                      <a href={`mailto:${company.applicant.email}`} className="text-accent hover:underline">
                        {company.applicant.email}
                      </a>
                    </Detail>
                    <Detail label="Services">{company.services.map((service) => `${service.name} ${service.percent}%`).join(', ')}</Detail>
                    <Detail label="Contact email">
                      {company.contact.email ? (
                        <a href={`mailto:${company.contact.email}`} className="text-accent hover:underline">
                          {company.contact.email}
                        </a>
                      ) : (
                        '—'
                      )}
                    </Detail>
                    <Detail label="Reviews">{company.rating.count ? `${company.rating.average.toFixed(1)} from ${company.rating.count}` : 'None yet'}</Detail>
                  </dl>
                  <details className="mt-4 text-sm">
                    <summary className="cursor-pointer font-medium text-accent">Read description</summary>
                    <p className="mt-2 whitespace-pre-line text-ink-soft">{company.description}</p>
                  </details>
                </div>
                <div className="flex shrink-0 flex-col gap-3 lg:items-end">
                  <Decision queue="companies" id={company._id} choices={CHOICES[status]} />
                  {company.status === 'published' && (
                    <a href={profileUrl(company.slug)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
                      View on site <ExternalLink className="size-3.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      {live ? (
        <QueryPager base="/companies" params={{ status, by }} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 20} />
      ) : (
        <Pager base="/companies" status={status} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 20} />
      )}
    </>
  );
}
