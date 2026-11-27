import type { Metadata } from 'next';
import { MarkSeen } from '@/components/mark-seen';
import { Card, CompanyLink, Detail, Empty, PageHeader, Pager, Pill, readQuery, serial, SerialNo, StatusTabs } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { budgetLabel, formatDateTime, slugLabel } from '@/lib/format';
import type { AdminLead, Page } from '@/lib/types';
import { markLeadsSeen } from '../../seen-actions';

export const metadata: Metadata = { title: 'Client briefs' };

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
  const data = await adminGet<Page<AdminLead>>('/leads', { status, page, limit: 20 });
  return (
    <>
      <MarkSeen mark={markLeadsSeen} />
      <PageHeader title="Client briefs" intro="Project briefs and quote requests that clients sent. Use these to follow up and match clients with companies." />
      <StatusTabs base="/leads" current={status} tabs={TABS} />
      {data.items.length === 0 ? (
        <Empty>No briefs here.</Empty>
      ) : (
        <div className="space-y-4">
          {data.items.map((lead, index) => (
            <Card key={lead._id}>
              <div className="flex flex-wrap items-center gap-2">
                <SerialNo n={serial(data.page, data.limit || 20, index)} />
                <h2 className="font-display text-xl font-semibold">{slugLabel(lead.serviceSlug)}</h2>
                <Pill tone={lead.status}>{TABS.find((tab) => tab.value === lead.status)?.label}</Pill>
                <span className="text-sm text-ink-soft">
                  {lead.company ? (
                    <>
                      to <CompanyLink company={lead.company} className="font-medium text-ink" />
                    </>
                  ) : (
                    'open brief, no company chosen'
                  )}
                </span>
              </div>
              <p className="mt-3 text-[15px] whitespace-pre-line text-ink-soft">{lead.description}</p>
              <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-5">
                <Detail label="Client">
                  {lead.contact.name}
                  {lead.contact.companyName ? `, ${lead.contact.companyName}` : ''}
                </Detail>
                <Detail label="Email">
                  <a href={`mailto:${lead.contact.email}`} className="text-accent hover:underline">
                    {lead.contact.email}
                  </a>
                </Detail>
                <Detail label="Budget">{budgetLabel(lead.budget)}</Detail>
                <Detail label="Start">{slugLabel(lead.timeline)}</Detail>
                <Detail label="Sent">{formatDateTime(lead.createdAt)}</Detail>
              </dl>
            </Card>
          ))}
        </div>
      )}
      <Pager base="/leads" status={status} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 20} />
    </>
  );
}
