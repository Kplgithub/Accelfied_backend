import { ArrowLeft, BadgeCheck, ExternalLink } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Decision, type Choice } from '@/components/decision';
import { Card, Detail, PageHeader, Pill } from '@/components/ui';
import { describe } from '@/lib/activity';
import { adminGet, ApiError } from '@/lib/api';
import { can, requirePermission } from '@/lib/auth';
import { budgetLabel, formatDateTime, formatCents, profileUrl, slugLabel, STATUS_LABEL } from '@/lib/format';
import type { CompanyDetail } from '@/lib/types';

export const metadata: Metadata = { title: 'Company' };

const LISTING_CHOICES: Record<string, Choice[]> = {
  pending: [
    { status: 'rejected', label: 'Reject', tone: 'stop' },
    { status: 'published', label: 'Approve and put live', tone: 'go' },
  ],
  published: [{ status: 'suspended', label: 'Pause listing', tone: 'stop' }],
  suspended: [{ status: 'published', label: 'Put live again', tone: 'go' }],
  rejected: [{ status: 'published', label: 'Approve and put live', tone: 'go' }],
};

export default async function CompanyPage({ params }: PageProps<'/directory/[id]'>) {
  const admin = await requirePermission('companies');
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  const data = await adminGet<CompanyDetail>(`/companies/${id}`).catch((error) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  const { company, owner, subscription, verification } = data;
  // Dollars and rupees are added up apart.
  const paidBy = new Map<string, number>();
  for (const invoice of data.invoices) paidBy.set(invoice.currency ?? 'INR', (paidBy.get(invoice.currency ?? 'INR') ?? 0) + invoice.total);
  const paid = paidBy.size ? [...paidBy].map(([currency, total]) => formatCents(total, currency)).join(' + ') : formatCents(0);

  return (
    <>
      <Link href="/directory" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" /> All companies
      </Link>
      <PageHeader
        title={company.name}
        intro={company.tagline}
        action={
          <div className="flex flex-col items-stretch gap-2 sm:items-end">
            {can(admin, 'listings') && <Decision queue="companies" id={company._id} choices={LISTING_CHOICES[company.status] ?? []} />}
            {company.status === 'published' && (
              <a href={profileUrl(company.slug)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
                View on site <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
        }
      />

      <dl className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Tile label="Listing">
          <Pill tone={company.status}>{STATUS_LABEL[company.status]}</Pill>
        </Tile>
        <Tile label="Badge">
          {company.verified ? (
            <span className="inline-flex items-center gap-1 text-accent">
              <BadgeCheck className="size-4" aria-hidden="true" /> Verified
            </span>
          ) : (
            'Not verified'
          )}
        </Tile>
        <Tile label="Rating">{company.rating.count ? `${company.rating.average.toFixed(1)} from ${company.rating.count}` : 'No reviews'}</Tile>
        <Tile label="Client briefs">{data.leadCount}</Tile>
        <Tile label="Paid in total">{paid}</Tile>
      </dl>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <h2 className="font-display text-lg font-semibold">Profile</h2>
            <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
              <Detail label="Website">
                <a href={company.website} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                  {company.website.replace(/^https?:\/\//, '')}
                </a>
              </Detail>
              <Detail label="Head office">
                {company.headquarters.city}, {company.headquarters.country}
              </Detail>
              <Detail label="Founded">{company.foundedYear ?? 'Not given'}</Detail>
              <Detail label="Team">{company.teamSize} people</Detail>
              <Detail label="Hourly rate">${company.hourlyRate}/hr</Detail>
              <Detail label="Min. project">${company.minProjectSize.toLocaleString('en-IN')}</Detail>
              <Detail label="Contact">
                {company.contact.email}
                {company.contact.phone ? `, ${company.contact.phone}` : ''}
              </Detail>
              <Detail label="Applicant">
                {company.applicant.name}, {company.applicant.email}
              </Detail>
              <Detail label="Listed">{formatDateTime(company.createdAt)}</Detail>
            </dl>
            <Detail label="Services">
              <span className="mt-1 flex flex-wrap gap-1.5">
                {company.services.map((service) => (
                  <span key={service.slug} className="rounded-full bg-paper px-2.5 py-0.5 text-xs ring-1 ring-line">
                    {service.name} {service.percent}%
                  </span>
                ))}
              </span>
            </Detail>
            <details className="mt-4 text-sm">
              <summary className="cursor-pointer font-medium text-accent">Read description</summary>
              <p className="mt-2 whitespace-pre-line text-ink-soft">{company.description}</p>
            </details>
          </Card>

          <Section title="Reviews" count={data.reviews.length} empty="No reviews yet.">
            {data.reviews.map((review) => (
              <Row key={review._id} main={review.project.title} sub={`${review.reviewer.name}, ${review.reviewer.companyName} · ${review.ratings.overall.toFixed(1)} stars`} status={review.status} at={review.createdAt} />
            ))}
          </Section>

          <Section title="Client briefs" count={data.leadCount} empty="No briefs yet.">
            {data.leads.map((lead) => (
              <Row key={lead._id} main={lead.serviceName} sub={`${lead.contact.name} · ${budgetLabel(lead.budget)}`} status={lead.status} at={lead.createdAt} />
            ))}
          </Section>

          <Section title="Payments" count={data.invoices.length} empty="No payments.">
            {data.invoices.map((invoice) => (
              <li key={invoice._id} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                <div>
                  <p className="font-medium text-ink">{invoice.number}</p>
                  <p className="text-xs text-ink-faint">{formatDateTime(invoice.paidAt)}</p>
                </div>
                <span className="font-medium tabular-nums">{formatCents(invoice.total, invoice.currency ?? 'INR')}</span>
              </li>
            ))}
          </Section>
        </div>

        <div className="space-y-6">
          <Card>
            <h2 className="font-display text-lg font-semibold">Owner</h2>
            {owner ? (
              <dl className="mt-3 grid gap-3">
                <Detail label="Name">
                  {can(admin, 'users') ? (
                    <Link href={`/users/${owner._id}`} className="text-accent hover:underline">
                      {owner.firstName} {owner.lastName}
                    </Link>
                  ) : (
                    `${owner.firstName} ${owner.lastName}`
                  )}
                </Detail>
                <Detail label="Email">{owner.email}</Detail>
                <Detail label="Account">{slugLabel(owner.status)}</Detail>
              </dl>
            ) : (
              <p className="mt-2 text-sm text-ink-faint">No owner account yet. Someone can claim this listing with their work email.</p>
            )}
          </Card>

          <Card>
            <h2 className="font-display text-lg font-semibold">Verified plan</h2>
            <dl className="mt-3 grid gap-3">
              <Detail label="Plan">{subscription ? slugLabel(subscription.status) : 'Never joined'}</Detail>
              {subscription?.currentEnd && <Detail label={subscription.cancelAtCycleEnd ? 'Ends on' : 'Renews on'}>{formatDateTime(subscription.currentEnd)}</Detail>}
              <Detail label="Business check">
                {verification ? (
                  <>
                    <Pill tone={verification.status}>{slugLabel(verification.status)}</Pill>
                    <span className="mt-1 block text-xs text-ink-faint">
                      {verification.legalName} · PAN {verification.pan}
                      {verification.gstin ? ` · GSTIN ${verification.gstin}` : ''}
                    </span>
                  </>
                ) : (
                  'Not sent'
                )}
              </Detail>
            </dl>
          </Card>

          <Section title="Ownership claims" count={data.claims.length} empty="No claims.">
            {data.claims.map((claim) => (
              <Row key={claim._id} main={claim.fullName} sub={claim.workEmail} status={claim.status} at={claim.createdAt} />
            ))}
          </Section>

          <Section title="Blog posts" count={data.posts.length} empty="Not in any post.">
            {data.posts.map((post) => (
              <li key={post._id} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                <Link href={`/blog/${post._id}`} className="min-w-0 truncate font-medium text-ink hover:text-accent hover:underline">
                  {post.title}
                </Link>
                <Pill tone={post.status === 'published' ? 'published' : 'pending'}>{post.status === 'published' ? 'Live' : 'Draft'}</Pill>
              </li>
            ))}
          </Section>

          <Section title="Admin history" count={data.activity.length} empty="No admin changes yet.">
            {data.activity.map((entry) => (
              <li key={entry._id} className="py-2.5 text-sm">
                <p className="text-ink">{describe(entry)}</p>
                <p className="text-xs text-ink-faint">
                  {entry.actor} · {formatDateTime(entry.at)}
                </p>
              </li>
            ))}
          </Section>
        </div>
      </div>
    </>
  );
}

function Tile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
      <dt className="text-xs text-ink-faint">{label}</dt>
      <dd className="mt-1 text-sm font-semibold text-ink">{children}</dd>
    </div>
  );
}

function Section({ title, count, empty, children }: { title: string; count: number; empty: string; children: ReactNode }) {
  return (
    <Card>
      <h2 className="font-display text-lg font-semibold">
        {title} <span className="text-ink-faint">({count})</span>
      </h2>
      {count === 0 ? <p className="mt-2 text-sm text-ink-faint">{empty}</p> : <ul className="mt-2 divide-y divide-line">{children}</ul>}
    </Card>
  );
}

function Row({ main, sub, status, at }: { main: string; sub: string; status: string; at: string }) {
  return (
    <li className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-ink">{main}</p>
        <p className="truncate text-xs text-ink-faint">
          {sub} · {formatDateTime(at)}
        </p>
      </div>
      <Pill tone={status}>{slugLabel(status)}</Pill>
    </li>
  );
}
