import { Clock, LogOut, Search } from 'lucide-react';
import { Sidebar } from '@/components/sidebar';
import { adminGet } from '@/lib/api';
import { can, requireAdmin } from '@/lib/auth';
import { NAV } from '@/lib/nav';
import type { Overview } from '@/lib/types';
import { logout } from '../actions';

export default async function PanelLayout({ children }: LayoutProps<'/'>) {
  const admin = await requireAdmin();
  const { queues } = await adminGet<Overview>('/overview');
  const groups = NAV.map((group) => ({ ...group, items: group.items.filter((item) => !item.permission || can(admin, item.permission)) })).filter(
    (group) => group.items.length > 0,
  );
  const searchable = can(admin, 'companies') || can(admin, 'users');
  const initials = `${admin.firstName[0] ?? ''}${admin.lastName[0] ?? ''}`.toUpperCase();
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[288px_minmax(0,1fr)]">
      <Sidebar
        groups={groups}
        counts={queues}
        footer={
          <div className="flex items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-accent to-ink text-sm font-semibold text-white">{initials}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">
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
        <header className="sticky top-14 z-20 border-b border-white/60 bg-white/35 backdrop-blur-xl lg:top-0">
          <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-8">
            {searchable ? (
              <form action="/search" className="glass-chip flex h-10 w-full max-w-md items-center gap-2 rounded-xl px-3.5 focus-within:border-accent">
                <Search className="size-4 shrink-0 text-ink-faint" aria-hidden="true" />
                <label htmlFor="global-search" className="sr-only">
                  Search companies and people
                </label>
                <input id="global-search" name="q" placeholder="Search companies, emails, people…" className="w-full bg-transparent text-sm outline-none placeholder:text-ink-faint" />
              </form>
            ) : (
              <span />
            )}
            <p className="glass-chip ml-auto hidden items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium text-ink-soft sm:flex">
              <Clock className="size-3.5" aria-hidden="true" /> All times in IST
            </p>
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
