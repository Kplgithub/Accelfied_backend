import type { Metadata } from 'next';
import { StatTile } from '@/components/stat-tile';
import { InviteManyForm, InviteOneForm, InviteRowActions } from '@/components/company-invite-forms';
import { Card, Chips, Empty, PageHeader, param, QueryPager, readPage, SearchBox } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, profileUrl } from '@/lib/format';
import type { Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Company invites' };

const STATUSES = ['queued', 'sent', 'joined', 'unsubscribed', 'stopped'] as const;
type Status = (typeof STATUSES)[number];

const LABEL: Record<Status, string> = {
  queued: 'Waiting to send',
  sent: 'Sent',
  joined: 'Joined',
  unsubscribed: 'Unsubscribed',
  stopped: 'Stopped',
};
const TONE: Record<Status, string> = {
  queued: 'bg-saffron-tint text-saffron-ink',
  sent: 'bg-paper-deep text-ink-soft',
  joined: 'bg-accent-tint text-accent-strong',
  unsubscribed: 'bg-danger-tint text-danger',
  stopped: 'bg-paper-deep text-ink-faint',
};

interface Invite {
  id: string;
  email: string;
  companyName: string;
  contactName: string;
  website: string;
  companySlug: string;
  status: Status;
  sendCount: number;
  maxSends: number;
  lastSentAt: string | null;
  nextSendAt: string | null;
  joinedAt: string | null;
  invitedBy: string;
  clickCount: number;
  firstClickedAt: string | null;
  lastClickedAt: string | null;
  lastClickedLink: string | null;
  lastClickedStep: number | null;
  /** none: plain invite. prepared: live profile made by us, account waiting for a password. active: the company set its password. */
  profile?: 'none' | 'prepared' | 'active';
  createdAt: string;
}

const CLICKED = ['yes', 'no'] as const;
/** The tiles jump to the list, which sits below the forms. */
const LIST = '#all-invites';
type Clicked = (typeof CLICKED)[number];
const LINK_LABEL: Record<string, string> = { join: 'Join button', profile: 'Profile link' };
const STEP_LABEL = ['', 'first email', 'follow-up 1', 'last follow-up'];

export default async function InvitesPage({ searchParams }: PageProps<'/invites'>) {
  await requirePermission('companies');
  const params = await searchParams;
  const status = STATUSES.find((value) => value === params.status) ?? '';
  const clicked: Clicked | '' = CLICKED.find((value) => value === params.clicked) ?? '';
  const q = param(params, 'q');
  const page = readPage(params);
  const data = await adminGet<Page<Invite> & { counts: Record<Status, number>; clicked: number; emailOn: boolean }>('/company-invites', {
    status: status || undefined,
    clicked: clicked || undefined,
    q: q.length >= 2 ? q : undefined,
    page,
    limit: 25,
  });
  const all = STATUSES.reduce((sum, key) => sum + data.counts[key], 0);
  const sentAny = all - data.counts.queued;
  const joinRate = sentAny > 0 ? Math.round((data.counts.joined / sentAny) * 100) : 0;
  const clickRate = sentAny > 0 ? Math.round((data.clicked / sentAny) * 100) : 0;

  return (
    <>
      <PageHeader
        title="Company invites"
        intro="Invite companies to join Accelfied, one by one or from a CSV. Each gets a branded email, then up to two follow-ups that stop by themselves once they sign up, claim their listing or unsubscribe."
      />

      {!data.emailOn && (
        <p role="alert" className="mb-6 rounded-xl border border-saffron/40 bg-saffron-tint px-4 py-3 text-sm text-saffron-ink">
          Email sending is off on the server (no SMTP_URL yet). Invites are saved and wait here, and go out automatically once email is switched on.
        </p>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatTile label="Invited" value={all} href={`/invites${LIST}`} active={!status && !clicked} />
        <StatTile label="Waiting to send" value={data.counts.queued} href={`/invites?status=queued${LIST}`} active={status === 'queued' && !clicked} />
        <StatTile label="Clicked the link" value={data.clicked} href={`/invites?clicked=yes${LIST}`} active={clicked === 'yes' && !status} />
        <StatTile label="Click rate" value={`${clickRate}%`} />
        <StatTile label="Joined" value={data.counts.joined} href={`/invites?status=joined${LIST}`} active={status === 'joined' && !clicked} />
        <StatTile label="Join rate" value={`${joinRate}%`} />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <h2 className="mb-4 font-display text-lg font-semibold text-ink">Invite one company</h2>
          <InviteOneForm />
        </Card>
        <Card>
          <h2 className="mb-4 font-display text-lg font-semibold text-ink">Bulk invite from CSV</h2>
          <InviteManyForm />
        </Card>
      </div>

      <div className="mt-10 mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 id="all-invites" className="scroll-mt-20 font-display text-xl font-semibold text-ink">
          {clicked === 'yes' && !status ? 'Companies that clicked the link' : 'All invites'}
        </h2>
        <SearchBox
          action="/invites"
          defaultValue={q}
          placeholder="Search email or company"
          hidden={{ ...(status ? { status } : {}), ...(clicked ? { clicked } : {}) }}
        />
      </div>
      <div className="mb-4 flex flex-col gap-3">
      <Chips
        base="/invites"
        name="status"
        current={status}
        options={[{ value: '', label: `All (${all})` }, ...STATUSES.map((value) => ({ value, label: `${LABEL[value]} (${data.counts[value]})` }))]}
        keep={{ ...(q ? { q } : {}), ...(clicked ? { clicked } : {}) }}
      />
      <Chips
        base="/invites"
        name="clicked"
        current={clicked}
        options={[
          { value: '', label: 'Clicked or not' },
          { value: 'yes', label: `Clicked (${data.clicked})` },
          { value: 'no', label: 'Not clicked yet' },
        ]}
        keep={{ ...(q ? { q } : {}), ...(status ? { status } : {}) }}
      />
      </div>

      {data.items.length === 0 ? (
        <Empty>No invites here yet.</Empty>
      ) : (
        <Card flush>
          <div className="overflow-x-auto">
            <table className="table-cards w-full min-w-[1040px] text-left text-sm">
              <thead className="border-b border-line bg-paper/60 text-xs text-ink-faint">
                <tr>
                  <th className="px-5 py-3 font-medium">Company</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Emails sent</th>
                  <th className="px-5 py-3 font-medium">Clicked link</th>
                  <th className="px-5 py-3 font-medium">Next email</th>
                  <th className="px-5 py-3 font-medium">Invited</th>
                  <th className="px-5 py-3 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((invite) => {
                  const active = invite.status === 'queued' || invite.status === 'sent';
                  return (
                    <tr key={invite.id} className="align-top hover:bg-paper/60">
                      <td data-label="Company" className="px-5 py-3">
                        <p className="font-medium text-ink">{invite.companyName}</p>
                        <p className="text-xs text-ink-faint">
                          {invite.contactName ? `${invite.contactName} · ` : ''}
                          {invite.email}
                        </p>
                        {invite.companySlug && (invite.profile ?? 'none') === 'none' && (
                          <a href={profileUrl(invite.companySlug)} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline">
                            Asked to claim their listing
                          </a>
                        )}
                        {invite.profile && invite.profile !== 'none' && invite.companySlug && (
                          <a href={profileUrl(invite.companySlug)} target="_blank" rel="noreferrer" className="block text-xs text-accent hover:underline">
                            {invite.profile === 'active' ? 'Profile live, password set' : 'Profile live, waiting for password'}
                          </a>
                        )}
                      </td>
                      <td data-label="Status" className="px-5 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[invite.status]}`}>{LABEL[invite.status]}</span>
                        {invite.joinedAt && <p className="mt-1 text-xs text-ink-faint">{formatDateTime(invite.joinedAt)}</p>}
                      </td>
                      <td data-label="Emails sent" className="px-5 py-3 text-ink-soft tabular-nums">
                        {invite.sendCount} of {invite.maxSends}
                        {invite.lastSentAt && <p className="text-xs text-ink-faint">Last {formatDateTime(invite.lastSentAt)}</p>}
                      </td>
                      <td data-label="Clicked link" className="px-5 py-3 text-xs">
                        {invite.firstClickedAt ? (
                          <>
                            <span className="inline-flex rounded-full bg-accent-tint px-2.5 py-0.5 font-medium text-accent-strong">
                              Clicked{invite.clickCount > 1 ? ` ${invite.clickCount} times` : ''}
                            </span>
                            <p className="mt-1 text-ink-soft">First {formatDateTime(invite.firstClickedAt)}</p>
                            {invite.lastClickedAt && invite.lastClickedAt !== invite.firstClickedAt && (
                              <p className="text-ink-faint">Last {formatDateTime(invite.lastClickedAt)}</p>
                            )}
                            {invite.lastClickedLink && (
                              <p className="text-ink-faint">
                                {LINK_LABEL[invite.lastClickedLink] ?? invite.lastClickedLink}
                                {invite.lastClickedStep ? `, ${STEP_LABEL[invite.lastClickedStep] ?? `email ${invite.lastClickedStep}`}` : ''}
                              </p>
                            )}
                          </>
                        ) : (
                          <span className="text-ink-faint">{invite.sendCount > 0 ? 'Not yet' : '–'}</span>
                        )}
                      </td>
                      <td data-label="Next email" className="px-5 py-3 text-xs text-ink-soft">{active && invite.nextSendAt ? formatDateTime(invite.nextSendAt) : 'None'}</td>
                      <td data-label="Invited" className="px-5 py-3 text-xs text-ink-soft">
                        {formatDateTime(invite.createdAt)}
                        {invite.invitedBy && <p className="text-ink-faint">{invite.invitedBy}</p>}
                      </td>
                      <td data-label="" className="px-5 py-3">{active && <InviteRowActions id={invite.id} canFollowUp={invite.status === 'sent' && invite.sendCount < 3} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <QueryPager base="/invites" params={{ status: status || undefined, clicked: clicked || undefined, q: q || undefined }} page={data.page} totalPages={data.totalPages} total={data.total} />
    </>
  );
}
