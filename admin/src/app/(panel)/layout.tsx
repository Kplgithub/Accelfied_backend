import { BadgeCheck, Building2, CreditCard, Inbox, LayoutDashboard, LogOut, MessageSquareQuote, ShieldCheck } from 'lucide-react';
import { Logo } from '@/components/logo';
import { NavLink } from '@/components/nav-link';
import { adminGet } from '@/lib/api';
import { requireAdmin } from '@/lib/auth';
import type { Overview } from '@/lib/types';
import { logout } from '../actions';

export default async function PanelLayout({ children }: LayoutProps<'/'>) {
  const admin = await requireAdmin();
  const { queues } = await adminGet<Overview>('/overview');
  const links = [
    { href: '/', label: 'Overview', icon: <LayoutDashboard className="size-4.5" aria-hidden="true" /> },
    { href: '/companies', label: 'Listings', icon: <Building2 className="size-4.5" aria-hidden="true" />, count: queues.companies },
    { href: '/reviews', label: 'Reviews', icon: <MessageSquareQuote className="size-4.5" aria-hidden="true" />, count: queues.reviews },
    { href: '/claims', label: 'Ownership claims', icon: <ShieldCheck className="size-4.5" aria-hidden="true" />, count: queues.claims },
    { href: '/verifications', label: 'Verified checks', icon: <BadgeCheck className="size-4.5" aria-hidden="true" />, count: queues.verifications },
    { href: '/leads', label: 'Client briefs', icon: <Inbox className="size-4.5" aria-hidden="true" />, count: queues.leads },
    { href: '/payments', label: 'Payments', icon: <CreditCard className="size-4.5" aria-hidden="true" /> },
  ];
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      <aside className="bg-night text-paper lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
        <div className="flex items-center justify-between px-5 py-4 lg:py-6">
          <Logo />
        </div>
        <nav aria-label="Admin" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-1 lg:flex-col lg:overflow-visible lg:pb-0">
          {links.map((link) => (
            <NavLink key={link.href} {...link} />
          ))}
        </nav>
        <div className="hidden border-t border-white/10 px-5 py-4 lg:block">
          <p className="truncate text-sm font-medium">
            {admin.firstName} {admin.lastName}
          </p>
          <p className="truncate text-xs text-paper/60">{admin.email}</p>
          <form action={logout} className="mt-3">
            <button type="submit" className="inline-flex cursor-pointer items-center gap-1.5 text-sm text-paper/70 hover:text-white">
              <LogOut className="size-4" aria-hidden="true" /> Log out
            </button>
          </form>
        </div>
      </aside>
      <main className="min-w-0 px-4 py-6 sm:px-8 lg:py-10">
        <div className="mx-auto max-w-6xl">{children}</div>
        <form action={logout} className="mt-10 lg:hidden">
          <button type="submit" className="text-sm text-ink-soft underline">
            Log out ({admin.email})
          </button>
        </form>
      </main>
    </div>
  );
}
