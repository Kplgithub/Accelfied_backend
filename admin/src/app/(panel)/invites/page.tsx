import type { Metadata } from 'next';
import { StatTile } from '@/components/stat-tile';
import { ConnectRepliesForm, InviteManyForm, InviteOneForm, InviteRowActions } from '@/components/company-invite-forms';
import Link from 'next/link';
import { Card, CompanyLink, Chips, Empty, PageHeader, param, QueryPager, readPage, SearchBox, serial, SnoCell, SnoHead } from '@/components/ui';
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
  replyCount?: number;
  lastRepliedAt?: string | null;
  replies?: Array<{ from: string; name: string; subject: string; text: string; receivedAt: string }>;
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
  const replied: Clicked | '' = CLICKED.find((value) => value === params.replied) ?? '';
  const q = param(params, 'q');
  const page = readPage(params);
  const [data, replies] = await Promise.all([
    adminGet<Page<Invite> & { counts: Record<Status, number>; clicked: number; replied?: number; emailOn: boolean }>('/company-invites', {
    status: status || undefined,
    clicked: clicked || undefined,
    replied: replied || undefined,
    q: q.length >= 2 ? q : undefined,
    page,
    limit: 25,
  }),
    adminGet<{ connected: boolean; domain: string }>('/invite-replies').catch(() => ({ connected: false, domain: '' })),
  ]);
  const all = STATUSES.reduce((sum, key) => sum + data.counts[key], 0);
  const sentAny = all - data.counts.queued;
  const joinRate = sentAny > 0 ? Math.round((data.counts.joined / sentAny) * 100) : 0;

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
        <StatTile label="Replied" value={data.replied ?? 0} href={`/invites?replied=yes${LIST}`} active={replied === 'yes' && !status && !clicked} />
        <StatTile label="Joined" value={data.counts.joined} href={`/invites?status=joined${LIST}`} active={status === 'joined' && !clicked} />
        <StatTile label="Join rate" value={`${joinRate}%`} />
      </div>

      {!replies.connected && (
        <Card className="mb-6">
          <h2 className="mb-1 font-display text-lg font-semibold text-ink">Show company replies here</h2>
          <p className="mb-4 text-sm text-ink-soft">
            When a company answers an invite email, the reply shows under that company below and a copy goes to the support inbox. Follow-ups stop for companies that reply.
          </p>
          <ConnectRepliesForm />
        </Card>
      )}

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
          {replied === 'yes' && !status ? 'Companies that replied' : clicked === 'yes' && !status ? 'Companies that clicked the link' : 'All invites'}
        </h2>
        <SearchBox
          action="/invites"
          defaultValue={q}
          placeholder="Search email or company"
          hidden={{ ...(status ? { status } : {}), ...(clicked ? { clicked } : {}), ...(replied ? { replied } : {}) }}
        />
      </div>
      <div className="mb-4 rounded-2xl border border-line bg-surface p-3 sm:p-4">
        <Chips
          base="/invites"
          name="status"
          current={status}
          options={[{ value: '', label: `All (${all})` }, ...STATUSES.map((value) => ({ value, label: `${LABEL[value]} (${data.counts[value]})` }))]}
          keep={{ ...(q ? { q } : {}), ...(clicked ? { clicked } : {}), ...(replied ? { replied } : {}) }}
        />
        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line pt-3">
          <Segment
            label="Clicked link"
            name="clicked"
            current={clicked}
            options={[
              { value: '', label: 'Any' },
              { value: 'yes', label: `Yes (${data.clicked})` },
              { value: 'no', label: 'No' },
            ]}
            keep={{ ...(q ? { q } : {}), ...(status ? { status } : {}), ...(replied ? { replied } : {}) }}
          />
          <Segment
            label="Replied"
            name="replied"
            current={replied}
            options={[
              { value: '', label: 'Any' },
              { value: 'yes', label: `Yes (${data.replied ?? 0})` },
              { value: 'no', label: 'No' },
            ]}
            keep={{ ...(q ? { q } : {}), ...(status ? { status } : {}), ...(clicked ? { clicked } : {}) }}
          />
        </div>
      </div>

      {data.items.length === 0 ? (
        <Empty>No invites here yet.</Empty>
      ) : (
        <Card flush>
          <div className="overflow-x-auto">
            <table className="table-cards w-full min-w-[1000px] text-left text-sm">
              <thead className="border-b border-line bg-paper/60 text-xs text-ink-faint">
                <tr>
                  <SnoHead />
                  <th className="px-5 py-3 font-medium">Company</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Emails</th>
                  <th className="px-5 py-3 font-medium">Clicked link</th>
                  <th className="px-5 py-3 font-medium">Invited</th>
                  <th className="px-5 py-3 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((invite, index) => {
                  const active = invite.status === 'queued' || invite.status === 'sent';
                  return (
                    <tr key={invite.id} className="align-top hover:bg-paper/60">
                      <SnoCell n={serial(data.page, data.limit || 25, index)} />
                      <td data-label="Company" className="min-w-[13rem] px-5 py-3">
                        <p className="font-medium text-ink">
                          {invite.companySlug ? <CompanyLink company={{ slug: invite.companySlug, name: invite.companyName }} /> : invite.companyName}
                        </p>
                        <p className="text-xs text-ink-faint">
                          {invite.contactName ? `${invite.contactName} · ` : ''}
                          <a href={`mailto:${invite.email}`} className="hover:text-accent hover:underline">
                            {invite.email}
                          </a>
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
                        {invite.replies && invite.replies.length > 0 && (
                          <details className="mt-2 max-w-md rounded-lg border border-accent/30 bg-accent-tint/40 px-3 py-2 text-xs">
                            <summary className="cursor-pointer font-medium text-accent-strong">
                              Replied{(invite.replyCount ?? 0) > 1 ? ` ${invite.replyCount} times` : ''}
                              {invite.lastRepliedAt ? `, ${formatDateTime(invite.lastRepliedAt)}` : ''}
                            </summary>
                            <ul className="mt-2 space-y-3">
                              {invite.replies.map((reply) => (
                                <li key={`${reply.receivedAt}-${reply.from}`}>
                                  <p className="text-ink-faint">
                                    {reply.name ? `${reply.name} · ` : ''}
                                    <a href={`mailto:${reply.from}`} className="text-accent hover:underline">{reply.from}</a> · {formatDateTime(reply.receivedAt)}
                                  </p>
                                  {reply.subject && <p className="font-medium text-ink">{reply.subject}</p>}
                                  <p className="mt-1 whitespace-pre-line text-ink-soft">{reply.text || '(empty message)'}</p>
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </td>
                      <td data-label="Status" className="px-5 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[invite.status]}`}>{LABEL[invite.status]}</span>
                        {invite.joinedAt && <p className="mt-1 sm:whitespace-nowrap text-xs text-ink-faint">{formatDateTime(invite.joinedAt)}</p>}
                      </td>
                      <td data-label="Emails" className="px-5 py-3 text-xs text-ink-soft">
                        <p className="text-sm text-ink tabular-nums">
                          {invite.sendCount} of {invite.maxSends} sent
                        </p>
                        {invite.lastSentAt && <p className="sm:whitespace-nowrap text-ink-faint">Last {formatDateTime(invite.lastSentAt)}</p>}
                        {active && invite.nextSendAt && <p className="sm:whitespace-nowrap">Next {formatDateTime(invite.nextSendAt)}</p>}
                      </td>
                      <td data-label="Clicked link" className="px-5 py-3 text-xs">
                        {invite.firstClickedAt ? (
                          <>
                            <span className="inline-flex rounded-full bg-accent-tint px-2.5 py-0.5 font-medium text-accent-strong">
                              Clicked{invite.clickCount > 1 ? ` ${invite.clickCount} times` : ''}
                            </span>
                            <p className="mt-1 sm:whitespace-nowrap text-ink-soft">First {formatDateTime(invite.firstClickedAt)}</p>
                            {invite.lastClickedAt && invite.lastClickedAt !== invite.firstClickedAt && (
                              <p className="sm:whitespace-nowrap text-ink-faint">Last {formatDateTime(invite.lastClickedAt)}</p>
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
                      <td data-label="Invited" className="px-5 py-3 text-xs text-ink-soft">
                        <p className="sm:whitespace-nowrap">{formatDateTime(invite.createdAt)}</p>
                        {invite.invitedBy && <p className="text-ink-faint">{invite.invitedBy}</p>}
                      </td>
                      <td data-label="" className="px-5 py-3 text-right">{active && <InviteRowActions id={invite.id} canFollowUp={invite.status === 'sent' && invite.sendCount < 3} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <QueryPager base="/invites" params={{ status: status || undefined, clicked: clicked || undefined, replied: replied || undefined, q: q || undefined }} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 25} hash={LIST} />
    </>
  );
}

/** A small "Any / Yes / No" switch for one filter. */
function Segment({ label, name, current, options, keep }: { label: string; name: string; current: string; options: Array<{ value: string; label: string }>; keep: Record<string, string> }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-medium text-ink-faint">{label}</span>
      <div className="inline-flex rounded-full bg-paper p-0.5 ring-1 ring-line">
        {options.map((option) => {
          const query = new URLSearchParams(keep);
          if (option.value) query.set(name, option.value);
          const active = option.value === current;
          return (
            <Link
              key={option.value || 'any'}
              href={`/invites${query.size ? `?${query}` : ''}${LIST}`}
              aria-current={active ? 'page' : undefined}
              className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition-colors ${active ? 'bg-gradient-to-br from-night-soft to-ink text-white shadow-[0_8px_18px_-8px_rgb(23_49_59/0.7)]' : 'text-ink-soft hover:text-ink'}`}
            >
              {option.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
