import type { Metadata } from 'next';
import Link from 'next/link';
import { Card, Chips, Empty, PageHeader, param, Pill, QueryPager, readPage, SearchBox, serial, SnoCell, SnoHead } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, SIGN_IN } from '@/lib/format';
import type { AdminUser, Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Users' };

const TYPES = [
  { value: '', label: 'Everyone' },
  { value: 'client', label: 'Clients' },
  { value: 'provider', label: 'Companies' },
];
const STATUSES = [
  { value: '', label: 'Any status' },
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' },
];

export default async function UsersPage({ searchParams }: PageProps<'/users'>) {
  await requirePermission('users');
  const params = await searchParams;
  const q = param(params, 'q');
  const type = TYPES.some((item) => item.value === param(params, 'type')) ? param(params, 'type') : '';
  const status = STATUSES.some((item) => item.value === param(params, 'status')) ? param(params, 'status') : '';
  const data = await adminGet<Page<AdminUser>>('/users', { q, type, status, page: readPage(params), limit: 25 });

  return (
    <>
      <PageHeader title="Users" intro="Everyone with an Accelfied account. Search by email or name." action={<SearchBox action="/users" defaultValue={q} placeholder="Email or name" hidden={{ type, status }} />} />
      <div className="mb-5 flex flex-wrap gap-4">
        <Chips base="/users" name="type" current={type} options={TYPES} keep={{ q, status }} />
        <Chips base="/users" name="status" current={status} options={STATUSES} keep={{ q, type }} />
      </div>
      {data.items.length === 0 ? (
        <Empty>No accounts match.</Empty>
      ) : (
        <Card flush>
          <div className="overflow-x-auto">
            <table className="table-cards w-full min-w-[720px] text-left text-sm">
              <thead className="border-b border-line bg-paper/60 text-xs text-ink-faint">
                <tr>
                  <SnoHead />
                  <th className="px-5 py-3 font-medium">Name</th>
                  <th className="px-5 py-3 font-medium">Type</th>
                  <th className="px-5 py-3 font-medium">Signs in with</th>
                  <th className="px-5 py-3 font-medium">Joined</th>
                  <th className="px-5 py-3 font-medium">Last login</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((user, index) => (
                  <tr key={user._id} className="hover:bg-paper/60">
                    <SnoCell n={serial(data.page, data.limit || 25, index)} />
                    <td data-label="Name" className="px-5 py-3">
                      <Link href={`/users/${user._id}`} className="font-medium text-ink hover:text-accent hover:underline">
                        {user.firstName} {user.lastName}
                      </Link>
                      <p className="text-xs text-ink-faint">
                        {user.email}
                        {!user.emailVerified && <span className="ml-1.5 text-saffron-ink">· not confirmed</span>}
                      </p>
                    </td>
                    <td data-label="Type" className="px-5 py-3 text-ink-soft">{user.accountType === 'provider' ? 'Company' : 'Client'}</td>
                    <td data-label="Signs in with" className="px-5 py-3 text-ink-soft">{user.signIn.map((item) => SIGN_IN[item] ?? item).join(', ') || 'None'}</td>
                    <td data-label="Joined" className="px-5 py-3 text-ink-soft tabular-nums">{formatDateTime(user.createdAt)}</td>
                    <td data-label="Last login" className="px-5 py-3 text-ink-soft tabular-nums">{user.lastLoginAt ? formatDateTime(user.lastLoginAt) : 'Never'}</td>
                    <td data-label="Status" className="px-5 py-3">
                      <Pill tone={user.status}>{user.status === 'active' ? 'Active' : 'Suspended'}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <QueryPager base="/users" params={{ q, type, status }} page={data.page} totalPages={data.totalPages} total={data.total} perPage={data.limit || 25} />
    </>
  );
}
