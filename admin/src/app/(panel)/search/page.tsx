import type { Metadata } from 'next';
import Link from 'next/link';
import { Card, Empty, PageHeader, param, Pill } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { can, requireAdmin } from '@/lib/auth';
import { STATUS_LABEL } from '@/lib/format';
import type { AdminUser, CompanyRow, Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Search' };

export default async function SearchPage({ searchParams }: PageProps<'/search'>) {
  const admin = await requireAdmin();
  const q = param(await searchParams, 'q');
  const [companies, users] = q
    ? await Promise.all([
        can(admin, 'companies') ? adminGet<Page<CompanyRow>>('/companies/search', { q, limit: 8 }) : null,
        can(admin, 'users') ? adminGet<Page<AdminUser>>('/users', { q, limit: 8 }) : null,
      ])
    : [null, null];

  return (
    <>
      <PageHeader title={q ? `Results for "${q}"` : 'Search'} intro="Find companies by name or applicant email, and people by email or name." />
      {!q ? (
        <Empty>Type in the search box at the top.</Empty>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {companies && (
            <Card>
              <h2 className="font-display text-lg font-semibold">
                Companies <span className="text-ink-faint">({companies.total})</span>
              </h2>
              {companies.items.length === 0 ? (
                <p className="mt-2 text-sm text-ink-faint">No companies match.</p>
              ) : (
                <ul className="mt-2 divide-y divide-line">
                  {companies.items.map((company) => (
                    <li key={company._id} className="flex items-center justify-between gap-3 py-2.5">
                      <Link href={`/directory/${company._id}`} className="min-w-0 truncate text-sm font-medium hover:text-accent hover:underline">
                        {company.name}
                      </Link>
                      <Pill tone={company.status}>{STATUS_LABEL[company.status]}</Pill>
                    </li>
                  ))}
                </ul>
              )}
              {companies.total > companies.items.length && (
                <Link href={`/directory?q=${encodeURIComponent(q)}`} className="mt-3 inline-block text-sm font-medium text-accent hover:underline">
                  See all {companies.total}
                </Link>
              )}
            </Card>
          )}
          {users && (
            <Card>
              <h2 className="font-display text-lg font-semibold">
                People <span className="text-ink-faint">({users.total})</span>
              </h2>
              {users.items.length === 0 ? (
                <p className="mt-2 text-sm text-ink-faint">No people match.</p>
              ) : (
                <ul className="mt-2 divide-y divide-line">
                  {users.items.map((user) => (
                    <li key={user._id} className="py-2.5">
                      <Link href={`/users/${user._id}`} className="text-sm font-medium hover:text-accent hover:underline">
                        {user.firstName} {user.lastName}
                      </Link>
                      <p className="text-xs text-ink-faint">{user.email}</p>
                    </li>
                  ))}
                </ul>
              )}
              {users.total > users.items.length && (
                <Link href={`/users?q=${encodeURIComponent(q)}`} className="mt-3 inline-block text-sm font-medium text-accent hover:underline">
                  See all {users.total}
                </Link>
              )}
            </Card>
          )}
        </div>
      )}
    </>
  );
}
