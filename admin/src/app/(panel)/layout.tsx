import { LogOut, Search } from 'lucide-react';
import { Sidebar } from '@/components/sidebar';
import { adminGet } from '@/lib/api';
import { can, requireAdmin } from '@/lib/auth';
import { NAV } from '@/lib/nav';
import type { Overview } from '@/lib/types';
import { logout } from '../actions';

export default async function PanelLayout({ children }: LayoutProps<'/'>) {
  const admin = await requireAdmin();
  // The Client briefs badge counts only new briefs that came in since this admin last opened that page,
  // each brief once however many companies it went to.
  const [{ queues }, seen] = await Promise.all([
    adminGet<Overview>('/overview'),
    can(admin, 'leads') ? adminGet<{ leads: number }>('/seen', { admin: admin.email }).catch(() => null) : null,
  ]);
  const groups = NAV.map((group) => ({ ...group, items: group.items.filter((item) => !item.permission || can(admin, item.permission)) })).filter(
    (group) => group.items.length > 0,
  );
  const searchable = can(admin, 'companies') || can(admin, 'users');
  const initials = `${admin.firstName[0] ?? ''}${admin.lastName[0] ?? ''}`.toUpperCase();
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[256px_minmax(0,1fr)]">
      <Sidebar
        groups={groups}
        counts={seen ? { ...queues, leads: seen.leads } : queues}
        footer={
          <div className="flex items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-white">{initials}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {admin.firstName} {admin.lastName}
              </p>
              <p className="truncate text-xs text-paper/55 capitalize">{admin.owner ? 'Owner' : admin.role}</p>
            </div>
            <form action={logout}>
              <button type="submit" aria-label="Log out" title="Log out" className="cursor-pointer rounded-lg p-2 text-paper/60 hover:bg-white/10 hover:text-white">
                <LogOut className="size-4" aria-hidden="true" />
              </button>
            </form>
          </div>
        }
      />
      <div className="min-w-0">
        <header className="sticky top-14 z-20 border-b border-line bg-paper/85 backdrop-blur-md lg:top-0">
          <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-4 sm:px-8">
            {searchable ? (
              <form action="/search" className="flex h-9 w-full max-w-md items-center gap-2 rounded-lg border border-line bg-surface px-3 focus-within:border-accent">
                <Search className="size-4 shrink-0 text-ink-faint" aria-hidden="true" />
                <label htmlFor="global-search" className="sr-only">
                  Search companies and people
                </label>
                <input id="global-search" name="q" placeholder="Search companies, emails, people…" className="w-full bg-transparent text-sm outline-none placeholder:text-ink-faint" />
              </form>
            ) : (
              <span />
            )}
            <p className="ml-auto hidden text-xs text-ink-faint sm:block">All times in IST</p>
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
