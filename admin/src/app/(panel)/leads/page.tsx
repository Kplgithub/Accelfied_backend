import type { Metadata } from 'next';
import { ClientBriefCard } from '@/components/client-brief-card';
import { MarkSeen } from '@/components/mark-seen';
import { Empty, PageHeader, Pager, readQuery, serial, StatusTabs } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import type { AdminLeadClient, Page } from '@/lib/types';
import { markLeadsSeen } from '../../seen-actions';

export const metadata: Metadata = { title: 'Client briefs' };

/** Clients per page. */
const PER_PAGE = 10;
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
  const data = await adminGet<Page<AdminLeadClient>>('/lead-clients', { status, page, limit: PER_PAGE });
  return (
    <>
      <MarkSeen mark={markLeadsSeen} />
      <PageHeader
        title="Client briefs"
        intro="Project briefs and quote requests that clients sent, one card per client. Use Previous and Next on a card to see that client's other briefs. A brief sent to several companies shows once, with every company it went to."
      />
      <StatusTabs base="/leads" current={status} tabs={TABS} />
      {data.items.length === 0 ? (
        <Empty>No briefs here.</Empty>
      ) : (
        <div className="space-y-4">
          {data.items.map((client, index) => (
            <ClientBriefCard key={client.email} client={client} n={serial(data.page, data.limit || PER_PAGE, index)} />
          ))}
        </div>
      )}
      <Pager base="/leads" status={status} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || PER_PAGE} />
    </>
  );
}
