import { Building2, Mail, Phone } from 'lucide-react';
import type { Metadata } from 'next';
import { ExpandableText } from '@/components/expandable-text';
import { MarkSeen } from '@/components/mark-seen';
import { Card, CompanyLink, Detail, Empty, PageHeader, Pager, Pill, readQuery, serial, SerialNo, StatusTabs } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { budgetLabel, formatDateTime, slugLabel } from '@/lib/format';
import type { AdminLeadGroup, Page } from '@/lib/types';
import { markLeadsSeen } from '../../seen-actions';

export const metadata: Metadata = { title: 'Client briefs' };

const PER_PAGE = 10;
const START: Record<string, string> = { asap: 'As soon as possible', '1-3-months': 'In 1–3 months', '3-6-months': 'In 3–6 months', '6-months-plus': 'In 6+ months', flexible: 'Flexible' };
const STATUSES = ['new', 'contacted', 'closed', 'spam'] as const;
const TABS = [
  { value: 'new', label: 'New' },
  { value: 'contacted', label: 'Replied' },
  { value: 'closed', label: 'Closed' },
  { value: 'spam', label: 'Spam' },
];

export default async function LeadsPage({ searchParams }: PageProps<'/leads'>) {
  await requirePermission('leads');
  const { status, page } = readQuery(await searchParams, STATUSES, 'new');
  const data = await adminGet<Page<AdminLeadGroup>>('/lead-groups', { status, page, limit: PER_PAGE });
  return (
    <>
      <MarkSeen mark={markLeadsSeen} />
      <PageHeader
        title="Client briefs"
        intro="Project briefs and quote requests that clients sent. A brief sent to several companies shows once, with every company it went to."
      />
      <StatusTabs base="/leads" current={status} tabs={TABS} />
      {data.items.length === 0 ? (
        <Empty>No briefs here.</Empty>
      ) : (
        <div className="space-y-4">
          {data.items.map((brief, index) => (
            <BriefCard key={brief.id} brief={brief} n={serial(data.page, data.limit || PER_PAGE, index)} />
          ))}
        </div>
      )}
      <Pager base="/leads" status={status} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || PER_PAGE} />
    </>
  );
}

function BriefCard({ brief, n }: { brief: AdminLeadGroup; n: number }) {
  const { contact } = brief;
  const companies = brief.sentTo.filter((sent) => sent.company || sent.removed);
  return (
    <Card>
      {/* Who sent it and when */}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <SerialNo n={n} />
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="font-display text-xl font-semibold">{contact.name}</h2>
            {contact.companyName && <span className="text-sm text-ink-soft">from {contact.companyName}</span>}
            <Pill tone={brief.status}>{TABS.find((tab) => tab.value === brief.status)?.label}</Pill>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <a href={`mailto:${contact.email}`} className="inline-flex items-center gap-1.5 text-accent hover:underline">
              <Mail className="size-3.5" aria-hidden="true" />
              {contact.email}
            </a>
            {contact.phone && (
              <a href={`tel:${contact.phone}`} className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink-soft hover:text-accent">
                <Phone className="size-3.5 shrink-0" aria-hidden="true" />
                {contact.phone}
              </a>
            )}
          </div>
        </div>
        <p className="w-full text-sm text-ink-faint sm:w-auto">{formatDateTime(brief.lastSentAt)}</p>
      </div>

      {/* The project */}
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl bg-paper px-4 py-3 sm:grid-cols-4">
        <Detail label="Service">{brief.serviceName || slugLabel(brief.serviceSlug)}</Detail>
        <Detail label="Budget">{budgetLabel(brief.budget)}</Detail>
        <Detail label="Start">{START[brief.timeline] ?? slugLabel(brief.timeline)}</Detail>
        <Detail label="Location">{brief.preferredLocation || 'Any'}</Detail>
      </dl>

      <div className="mt-4">
        <ExpandableText text={brief.description} />
      </div>

      {/* Where it went */}
      <div className="mt-5 border-t border-line pt-4">
        <p className="flex items-center gap-1.5 text-xs font-medium text-ink-faint">
          <Building2 className="size-3.5" aria-hidden="true" />
          {companies.length === 0
            ? 'Open brief, no company chosen'
            : `Sent to ${companies.length} ${companies.length === 1 ? 'company' : 'companies'}`}
        </p>
        {companies.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-2">
            {companies.map((sent) => (
              <li key={sent.leadId} className="rounded-full border border-line bg-surface px-3 py-1 text-sm" title={`Sent ${formatDateTime(sent.sentAt)}`}>
                <CompanyLink company={sent.company} className="text-ink" />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
