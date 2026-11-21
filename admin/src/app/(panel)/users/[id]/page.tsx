import { ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Decision } from '@/components/decision';
import { Card, Detail, PageHeader, Pill } from '@/components/ui';
import { adminGet, ApiError } from '@/lib/api';
import { can, requirePermission } from '@/lib/auth';
import { formatDateTime, SIGN_IN, slugLabel } from '@/lib/format';
import type { UserDetail } from '@/lib/types';

export const metadata: Metadata = { title: 'Account' };

const companyName = (company: { name: string } | string | null) => (typeof company === 'string' ? company : (company?.name ?? 'No company'));

export default async function UserPage({ params }: PageProps<'/users/[id]'>) {
  const admin = await requirePermission('users');
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  const data = await adminGet<UserDetail>(`/users/${id}`).catch((error) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  const { user } = data;

  return (
    <>
      <Link href="/users" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" /> All users
      </Link>
      <PageHeader
        title={`${user.firstName} ${user.lastName}`}
        intro={user.email}
        action={
          <Decision
            queue="users"
            id={user._id}
            choices={user.status === 'active' ? [{ status: 'suspended', label: 'Suspend account', tone: 'stop' }] : [{ status: 'active', label: 'Activate account', tone: 'go' }]}
          />
        }
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <dl className="grid gap-4">
            <Detail label="Status">
              <Pill tone={user.status}>{user.status === 'active' ? 'Active' : 'Suspended'}</Pill>
            </Detail>
            <Detail label="Account type">{user.accountType === 'provider' ? 'Company (agency or vendor)' : 'Client'}</Detail>
            <Detail label="Email">{user.emailVerified ? 'Confirmed' : 'Not confirmed yet'}</Detail>
            <Detail label="Signs in with">{user.signIn.map((item) => SIGN_IN[item] ?? item).join(', ') || 'None'}</Detail>
            <Detail label="Joined">{formatDateTime(user.createdAt)}</Detail>
            <Detail label="Last login">{user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Never'}</Detail>
            <Detail label="Signed in on">{data.activeSessions} {data.activeSessions === 1 ? 'device' : 'devices'} now</Detail>
            <Detail label="Company">
              {data.company ? (
                can(admin, 'companies') ? (
                  <Link href={`/directory/${data.company._id}`} className="text-accent hover:underline">
                    {data.company.name}
                  </Link>
                ) : (
                  data.company.name
                )
              ) : (
                'None'
              )}
            </Detail>
          </dl>
          <p className="mt-5 text-xs text-ink-faint">Suspending signs them out everywhere and blocks new logins. Their reviews and listing stay as they are.</p>
        </Card>
        <div className="space-y-6 lg:col-span-2">
          <List
            title="Reviews written"
            empty="No reviews."
            rows={data.reviews.map((review) => ({ id: review._id, main: review.project.title, sub: `${companyName(review.company)} · ${review.ratings.overall.toFixed(1)} stars`, status: review.status, at: review.createdAt }))}
          />
          <List
            title="Client briefs sent"
            empty="No briefs."
            rows={data.leads.map((lead) => ({ id: lead._id, main: lead.serviceName, sub: `${lead.company ? `To ${companyName(lead.company)}` : 'Open brief'} · ${slugLabel(lead.budget)}`, status: lead.status, at: lead.createdAt }))}
          />
          <List
            title="Ownership claims"
            empty="No claims."
            rows={data.claims.map((claim) => ({ id: claim._id, main: companyName(claim.company), sub: claim.workEmail, status: claim.status, at: claim.createdAt }))}
          />
        </div>
      </div>
    </>
  );
}

function List({ title, rows, empty }: { title: string; empty: string; rows: Array<{ id: string; main: string; sub: string; status: string; at: string }> }) {
  return (
    <Card>
      <h2 className="font-display text-lg font-semibold">
        {title} <span className="text-ink-faint">({rows.length})</span>
      </h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-ink-faint">{empty}</p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {rows.map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-4 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink">{row.main}</p>
                <p className="truncate text-xs text-ink-faint">
                  {row.sub} · {formatDateTime(row.at)}
                </p>
              </div>
              <Pill tone={row.status}>{slugLabel(row.status)}</Pill>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
