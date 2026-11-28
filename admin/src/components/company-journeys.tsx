import Link from 'next/link';
import { StatTile } from '@/components/stat-tile';
import { Card, Chips, Empty, Pill, QueryPager, serial, SerialNo } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { CompanyJourney, Page } from '@/lib/types';

type Params = Record<string, string>;

export const SOURCES = [
  { value: '', label: 'All' },
  { value: 'invite', label: 'Email invite' },
  { value: 'personal', label: 'Personal link' },
  { value: 'direct', label: 'Joined directly' },
  { value: 'import', label: 'Bulk import' },
  { value: 'team', label: 'Added by team' },
];
export const ACCOUNTS = [
  { value: '', label: 'All' },
  { value: 'created', label: 'Created' },
  { value: 'none', label: 'Not yet' },
];
export const APPROVERS = [
  { value: '', label: 'Anyone' },
  { value: 'me', label: 'Me' },
  { value: 'others', label: 'Other team members' },
  { value: 'none', label: 'No admin approval' },
];
export const BADGES = [
  { value: '', label: 'All' },
  { value: 'verified', label: 'Verified (live)' },
  { value: 'waiting', label: 'Check waiting' },
  { value: 'not', label: 'Not verified' },
];

const SOURCE_PILL: Record<CompanyJourney['source'], { label: string; tone: string }> = {
  invite: { label: 'Email invite', tone: 'approved' },
  personal: { label: 'Personal link', tone: 'new' },
  direct: { label: 'Joined directly', tone: 'none' },
  import: { label: 'Bulk import', tone: 'none' },
  team: { label: 'Added by team', tone: 'none' },
};

interface Step {
  title: string;
  lines: string[];
  state: 'done' | 'waiting' | 'todo';
}

const time = (value?: string | null) => (value ? formatDateTime(value) : 'Not recorded');
const who = (email: string | null | undefined, me: string) => (email ? (email === me ? `by Me (${email})` : `by ${email}`) : 'Admin not recorded');

/** Each step this company went through, oldest first. Only recorded facts; gaps say so. */
function steps(row: CompanyJourney, me: string): Step[] {
  const list: Step[] = [];
  const link = row.link ?? {};
  if (row.source === 'invite') {
    list.push({ title: link.prepared ? 'Invite email + ready profile' : 'Invite email sent', lines: [time(link.sentAt), `${link.emails ?? 0} email${link.emails === 1 ? '' : 's'}${link.sentBy ? `, by ${link.sentBy}` : ''}`], state: 'done' });
    list.push(link.openedAt ? { title: 'Link opened', lines: [time(link.openedAt), `${link.opens ?? 0} open${link.opens === 1 ? '' : 's'}`], state: 'done' } : { title: 'Link opened', lines: ['Not opened yet'], state: 'todo' });
  } else if (row.source === 'personal') {
    list.push({ title: 'Personal link made', lines: [time(link.sentAt), link.sentBy ? `by ${link.sentBy}` : ''], state: 'done' });
    list.push(link.openedAt ? { title: 'Link opened', lines: [time(link.openedAt), `${link.opens ?? 0} open${link.opens === 1 ? '' : 's'}`], state: 'done' } : { title: 'Link opened', lines: ['Not recorded'], state: 'todo' });
  } else if (row.source === 'import') {
    list.push({ title: 'Added by bulk import', lines: [time(link.importedAt), link.importedBy ? `by ${link.importedBy}` : ''], state: 'done' });
  } else if (row.source === 'direct') {
    list.push({ title: 'No link', lines: ['Came to the website on its own'], state: 'done' });
  } else {
    list.push({ title: 'Added by team', lines: ['How it was added is not recorded'], state: 'done' });
  }

  list.push(
    row.accountAt
      ? { title: 'Account created', lines: [time(row.accountAt), row.source === 'invite' && link.prepared ? 'set password from link' : row.source === 'personal' ? 'joined from the link' : ''], state: 'done' }
      : { title: 'Account', lines: [row.source === 'invite' && link.prepared ? 'Waiting for password' : 'No account yet'], state: 'todo' },
  );

  const listing = row.listing ?? {};
  if (listing.approvedAt) list.push({ title: 'Listing approved', lines: [time(listing.approvedAt), who(listing.approvedBy, me)], state: 'done' });
  else if (listing.direct) list.push({ title: 'Listing live', lines: ['Went live directly', row.source === 'invite' ? '(ready profile)' : '(no admin approval)'], state: 'done' });
  else if (row.status === 'pending') list.push({ title: 'Listing', lines: ['Waiting for approval', 'Listings → Waiting'], state: 'waiting' });
  else list.push({ title: 'Listing', lines: [row.status === 'rejected' ? 'Rejected' : row.status === 'suspended' ? 'Paused' : 'Not live'], state: 'todo' });

  const check = row.check ?? {};
  if (check.status === 'approved') list.push({ title: 'Verified check approved', lines: [time(check.decidedAt), who(check.approvedBy, me), row.badge ? 'Badge live' : 'Badge off: plan not paid'], state: 'done' });
  else if (check.status === 'pending') list.push({ title: 'Verified check', lines: ['Waiting for approval', `sent ${time(check.submittedAt)}`], state: 'waiting' });
  else if (check.status === 'rejected') list.push({ title: 'Verified check', lines: ['Rejected', time(check.decidedAt)], state: 'todo' });
  else list.push({ title: 'Verified check', lines: ['Not on the paid plan'], state: 'todo' });
  return list;
}

function Journey({ items }: { items: Step[] }) {
  return (
    <ol className="mt-4 grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
      {items.map((step, index) => (
        <li key={index} className="relative flex gap-3 sm:block">
          <span
            aria-hidden="true"
            className={`relative z-10 grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${
              step.state === 'done' ? 'bg-success text-white' : step.state === 'waiting' ? 'bg-saffron text-white' : 'bg-paper-deep text-ink-faint'
            }`}
          >
            {step.state === 'done' ? '✓' : step.state === 'waiting' ? '…' : index + 1}
          </span>
          {index < items.length - 1 && <span aria-hidden="true" className={`absolute top-3 left-7 hidden h-0.5 w-[calc(100%-1rem)] sm:block ${step.state === 'done' ? 'bg-success/40' : 'bg-line'}`} />}
          <div className="min-w-0 sm:mt-2 sm:pr-3">
            <p className="text-sm font-semibold text-ink">{step.title}</p>
            {step.lines.filter(Boolean).map((line, i) => (
              <p key={i} className="text-xs leading-5 text-ink-soft">
                {line}
              </p>
            ))}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** All companies: where each came from, with filters, and every step after that (IST). */
export async function CompanyJourneys({ params, adminEmail, page }: { params: Params; adminEmail: string; page: number }) {
  const me = adminEmail.toLowerCase();
  // Only known filter values reach the API; anything else means "all".
  const valid = (value: string | undefined, options: ReadonlyArray<{ value: string }>) => (value && options.some((option) => option.value === value) ? value : '');
  const q = params.q ?? '';
  const source = valid(params.source, SOURCES);
  const account = valid(params.account, ACCOUNTS);
  const approvedBy = valid(params.approvedBy, APPROVERS);
  const badge = valid(params.badge, BADGES);
  const data = await adminGet<Page<CompanyJourney> & { counts: Record<string, number>; updatedAt: string | null }>('/company-journeys', {
    q: q || undefined,
    source: source || undefined,
    account: account || 'all',
    approvedBy: approvedBy || 'all',
    actor: me,
    badge: badge || 'all',
    page,
    limit: 20,
  });
  const keep = { q, source, account, approvedBy, badge };
  const href = (value: string) => {
    const query = new URLSearchParams(Object.entries({ ...keep, source: value }).filter(([, v]) => v));
    return `/directory${query.size ? `?${query}` : ''}`;
  };
  const without = (name: keyof typeof keep) => Object.fromEntries(Object.entries(keep).filter(([key]) => key !== name));
  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {SOURCES.map((item) => (
          <StatTile key={item.value || 'all'} label={item.value ? item.label : 'All companies'} value={(data.counts[item.value || 'all'] ?? 0).toLocaleString('en-IN')} href={href(item.value)} active={source === item.value} />
        ))}
      </div>
      <Card className="mb-5">
        <div className="grid gap-3">
          {(
            [
              ['Came from', 'source', SOURCES],
              ['Account', 'account', ACCOUNTS],
              ['Approved by', 'approvedBy', APPROVERS],
              ['Badge', 'badge', BADGES],
            ] as const
          ).map(([label, name, options]) => (
            <div key={name} className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <span className="w-28 shrink-0 text-xs text-ink-faint">{label}</span>
              <Chips base="/directory" name={name} current={keep[name]} options={[...options]} keep={without(name)} />
            </div>
          ))}
        </div>
      </Card>
      {data.items.length === 0 ? (
        <Empty>No companies match.</Empty>
      ) : (
        <div className="space-y-4">
          {data.items.map((row, index) => (
            <Card key={row._id}>
              <div className="flex flex-wrap items-center gap-2">
                <SerialNo n={serial(data.page, data.limit || 20, index)} />
                <h2 className="font-display text-xl font-semibold">
                  <Link href={`/directory/${row._id}`} className="decoration-accent/40 underline-offset-4 hover:text-accent hover:underline">
                    {row.name}
                  </Link>
                </h2>
                <Pill tone={SOURCE_PILL[row.source].tone}>{SOURCE_PILL[row.source].label}</Pill>
                <Pill tone={row.accountAt ? 'approved' : 'none'}>{row.accountAt ? 'Account created' : 'No account yet'}</Pill>
                {row.badge ? <Pill tone="active">Verified</Pill> : row.check?.status === 'pending' ? <Pill tone="pending">Verified check waiting</Pill> : null}
              </div>
              <Journey items={steps(row, me)} />
            </Card>
          ))}
        </div>
      )}
      <QueryPager base="/directory" params={keep} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 20} />
      {data.updatedAt && <p className="mt-3 text-xs text-ink-faint">Updated {formatDateTime(data.updatedAt)}. Changes show within a few minutes.</p>}
    </>
  );
}
