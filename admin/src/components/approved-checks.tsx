import { Card, Chips, CompanyLink, Detail, Empty, Pill, QueryPager, serial, SerialNo, param, readPage } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { formatDateTime, profileUrl } from '@/lib/format';
import type { ApprovedCheck, Page } from '@/lib/types';

type Params = Record<string, string | string[] | undefined>;

const BY = [
  { value: '', label: 'All admins' },
  { value: 'me', label: 'Me' },
  { value: 'others', label: 'Other team members' },
];
const BADGE = [
  { value: '', label: 'All' },
  { value: 'live', label: 'Live' },
  { value: 'off', label: 'Off (plan not paid)' },
];
const PLAN: Record<string, string> = {
  authenticated: 'Paid',
  active: 'Paid',
  pending: 'Payment retrying',
  halted: 'Payment failed',
  cancelled: 'Cancelled',
  completed: 'Ended',
  expired: 'Ended',
  created: 'Not paid',
};

/** Approved tab of Verified checks: who approved each company and when, with filters for "approved by me". */
export async function ApprovedChecks({ params, adminEmail }: { params: Params; adminEmail: string }) {
  const by = BY.some((item) => item.value && item.value === param(params, 'by')) ? param(params, 'by') : '';
  const badge = BADGE.some((item) => item.value && item.value === param(params, 'badge')) ? param(params, 'badge') : '';
  const me = adminEmail.toLowerCase();
  const data = await adminGet<Page<ApprovedCheck>>('/verified-approvals', {
    approvedBy: by || 'all',
    actor: me,
    badge: badge || 'all',
    page: readPage(params),
    limit: 20,
  });
  const keep = { status: 'approved', by, badge };
  return (
    <>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-ink-faint">Approved by</span>
          <Chips base="/verifications" name="by" current={by} options={BY} keep={{ status: 'approved', badge }} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-ink-faint">Badge</span>
          <Chips base="/verifications" name="badge" current={badge} options={BADGE} keep={{ status: 'approved', by }} />
        </div>
      </div>
      {data.items.length === 0 ? (
        <Empty>{by === 'me' ? 'You have not approved any company yet.' : 'No approved checks here.'}</Empty>
      ) : (
        <div className="space-y-4">
          {data.items.map((check, index) => (
            <Card key={check._id}>
              <div className="flex flex-wrap items-center gap-2">
                <SerialNo n={serial(data.page, data.limit || 20, index)} />
                <h2 className="font-display text-xl font-semibold">
                  <CompanyLink company={check.company} />
                </h2>
                <Pill tone="approved">Approved</Pill>
                {check.badgeLive ? <Pill tone="active">Badge live</Pill> : <Pill tone="pending">Badge off: plan not paid</Pill>}
                <Pill tone={check.subscriptionStatus ?? 'none'}>Plan: {check.subscriptionStatus ? PLAN[check.subscriptionStatus] ?? check.subscriptionStatus : 'none'}</Pill>
              </div>
              <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 rounded-xl border border-dashed border-accent/30 bg-accent-tint/40 px-4 py-3 sm:grid-cols-3">
                <Detail label="Approved by">
                  <span className="font-medium">
                    {check.approvedBy ? (check.approvedBy === me ? `Me (${check.approvedBy})` : check.approvedBy) : 'Not recorded'}
                  </span>
                </Detail>
                <Detail label="Approved on">
                  <span className="font-medium">{check.approvedAt ? formatDateTime(check.approvedAt) : 'Not recorded'}</span>
                </Detail>
                <Detail label="Details sent">{formatDateTime(check.submittedAt)}</Detail>
              </dl>
              <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-soft">
                <span>GSTIN {check.gstin ? <span className="font-mono">{check.gstin}</span> : 'not given'}</span>
                <span>
                  PAN <span className="font-mono">{check.pan}</span>
                </span>
                {check.company?.city && <span>{[check.company.city, check.company.region].filter(Boolean).join(', ')}</span>}
                {check.company && (
                  <a href={profileUrl(check.company.slug)} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                    Profile on site
                  </a>
                )}
              </p>
            </Card>
          ))}
        </div>
      )}
      <QueryPager base="/verifications" params={keep} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 20} />
    </>
  );
}
