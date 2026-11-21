import { Crown, UserPlus } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ActionForm, Field, inputClass, Submit } from '@/components/form';
import { MemberFields } from '@/components/member-fields';
import { Card, Empty, PageHeader, Pill } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import { PERMISSIONS, ROLES } from '@/lib/permissions';
import type { TeamMember } from '@/lib/types';
import { addMember, setMemberStatus, updateMember } from '../../console-actions';

export const metadata: Metadata = { title: 'Team' };

const label = (key: string) => PERMISSIONS.find((item) => item.key === key)?.label ?? key;

export default async function TeamPage() {
  const admin = await requirePermission('team');
  const { items } = await adminGet<{ items: TeamMember[] }>('/team');
  const owners = (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

  return (
    <>
      <PageHeader title="Team" intro="Give people their own login to the admin panel, with only the sections they need. Every change they make is in the Activity log." />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-4">
          <Card>
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
              <Crown className="size-4.5 text-saffron" aria-hidden="true" /> Owners
            </h2>
            <p className="mt-1 text-sm text-ink-faint">Owners can do everything. They are set on the server in ADMIN_EMAILS, not here.</p>
            <ul className="mt-3 flex flex-wrap gap-2">
              {owners.map((email) => (
                <li key={email} className="rounded-full bg-paper px-3 py-1 text-sm text-ink ring-1 ring-line">
                  {email}
                  {email === admin.email && <span className="text-ink-faint"> (you)</span>}
                </li>
              ))}
            </ul>
          </Card>

          {items.length === 0 ? (
            <Empty>No team members yet. Add the first one with the form.</Empty>
          ) : (
            items.map((member) => (
              <Card key={member._id}>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-lg font-semibold">{member.name}</h2>
                      <Pill tone={member.status === 'active' ? 'active' : 'suspended'}>{member.status === 'active' ? 'Active' : 'Disabled'}</Pill>
                      <Pill tone="plain">{ROLES[member.role]?.label ?? member.role}</Pill>
                    </div>
                    <a href={`mailto:${member.email}`} className="block text-sm text-ink-soft hover:text-accent hover:underline">
                      {member.email}
                    </a>
                    <p className="mt-1 text-xs text-ink-faint">
                      Added {formatDateTime(member.createdAt)}
                      {member.addedBy ? ` by ${member.addedBy}` : ''} · {member.lastActiveAt ? `Last seen ${formatDateTime(member.lastActiveAt)}` : 'Not signed in yet'}
                    </p>
                    <p className="mt-3 text-sm text-ink-soft">{member.permissions.map(label).join(', ')}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Link href={`/activity?actor=${encodeURIComponent(member.email)}`} className="inline-flex h-9 items-center rounded-full px-4 text-sm font-medium text-accent ring-1 ring-line hover:ring-line-strong">
                      Their activity
                    </Link>
                    <ActionForm action={setMemberStatus}>
                      <input type="hidden" name="id" value={member._id} />
                      <Submit tone={member.status === 'active' ? 'stop' : 'plain'} name="status" value={member.status === 'active' ? 'disabled' : 'active'} className="h-9 px-4">
                        {member.status === 'active' ? 'Disable login' : 'Enable login'}
                      </Submit>
                    </ActionForm>
                  </div>
                </div>
                <details className="mt-4 border-t border-line pt-4">
                  <summary className="cursor-pointer text-sm font-medium text-accent">Change role or sections</summary>
                  <ActionForm action={updateMember} className="mt-4">
                    <input type="hidden" name="id" value={member._id} />
                    <Field label="Name">
                      <input name="name" defaultValue={member.name} required minLength={2} maxLength={120} className={inputClass} />
                    </Field>
                    <div className="mt-4">
                      <MemberFields role={member.role} permissions={member.permissions} />
                    </div>
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                      <Submit>Save changes</Submit>
                    </div>
                  </ActionForm>
                  <ActionForm action={setMemberStatus} className="mt-3">
                    <input type="hidden" name="id" value={member._id} />
                    <Submit tone="stop" name="status" value="remove" pendingText="Removing…" className="h-9 px-4">
                      Remove from team
                    </Submit>
                  </ActionForm>
                </details>
              </Card>
            ))
          )}
        </div>

        <Card className="h-fit xl:sticky xl:top-24">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
            <UserPlus className="size-4.5 text-accent" aria-hidden="true" /> Add a team member
          </h2>
          <p className="mt-1 text-sm text-ink-faint">They sign in with their own Accelfied account using this email. If they do not have one yet, they make it on the website with Join.</p>
          <ActionForm action={addMember} reset savedText="Added. They can sign in now." className="mt-4 space-y-4">
            <Field label="Name">
              <input name="name" required minLength={2} maxLength={120} className={inputClass} />
            </Field>
            <Field label="Work email">
              <input name="email" type="email" required maxLength={200} className={inputClass} />
            </Field>
            <MemberFields />
            <Submit>Add to team</Submit>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
