import type { Metadata } from 'next';
import { ActionForm, Submit } from '@/components/form';
import { Card, Detail, Empty, PageHeader, Pager, readQuery, serial, SerialNo, StatusTabs } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import type { ContactMessage, Page } from '@/lib/types';
import { setContactStatus } from '../../console-actions';

export const metadata: Metadata = { title: 'Contact messages' };

const STATUSES = ['new', 'done'] as const;
const TABS = [
  { value: 'new', label: 'To answer' },
  { value: 'done', label: 'Answered' },
];
const TOPICS: Record<ContactMessage['topic'], string> = {
  general: 'General question',
  reviews: 'A review',
  listing: 'Company listing',
  verified: 'Verified plan',
  billing: 'Billing or refund',
  partnership: 'Partnership',
  press: 'Press',
  other: 'Something else',
};

export default async function ContactMessagesPage({ searchParams }: PageProps<'/messages'>) {
  await requirePermission('leads');
  const { status, page } = readQuery(await searchParams, STATUSES, 'new');
  const data = await adminGet<Page<ContactMessage>>('/contact-messages', { status, page, limit: 20 });
  return (
    <>
      <PageHeader title="Contact messages" intro="Messages sent through the website's contact page. Reply by email, then mark them answered." />
      <StatusTabs base="/messages" current={status} tabs={TABS} />
      {data.items.length === 0 ? (
        <Empty>{status === 'new' ? 'Nothing waiting for an answer.' : 'No answered messages yet.'}</Empty>
      ) : (
        <div className="space-y-4">
          {data.items.map((item, index) => (
            <Card key={item._id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <SerialNo n={serial(data.page, data.limit || 20, index)} />
                  <h2 className="font-display text-xl font-semibold">{item.name}</h2>
                  <p className="text-sm text-ink-soft">{TOPICS[item.topic] ?? item.topic}</p>
                </div>
                <ActionForm action={setContactStatus} savedText={item.status === 'new' ? 'Marked answered' : 'Moved back'}>
                  <input type="hidden" name="id" value={item._id} />
                  <input type="hidden" name="status" value={item.status === 'new' ? 'done' : 'new'} />
                  <Submit tone={item.status === 'new' ? 'go' : 'plain'} pendingText="Saving…">
                    {item.status === 'new' ? 'Mark answered' : 'Move back to answer'}
                  </Submit>
                </ActionForm>
              </div>
              <p className="mt-3 text-[15px] whitespace-pre-line text-ink-soft">{item.message}</p>
              <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
                <Detail label="Email">
                  <a href={`mailto:${item.email}?subject=${encodeURIComponent('Re: your message to Accelfied')}`} className="text-accent hover:underline">
                    {item.email}
                  </a>
                </Detail>
                <Detail label="Phone">{item.phone || 'Not given'}</Detail>
                <Detail label="Company">{item.company || 'Not given'}</Detail>
                <Detail label="Sent">{formatDateTime(item.createdAt)}</Detail>
              </dl>
            </Card>
          ))}
        </div>
      )}
      <Pager base="/messages" status={status} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 20} />
    </>
  );
}
