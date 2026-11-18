'use client';

import {
  BadgeCheck, BarChart3, Building2, CreditCard, FileBarChart, Flag, Inbox, LayoutDashboard, ListTree, Mail, MessageSquareQuote,
  Newspaper, Receipt, ScrollText, Settings, ShieldCheck, Sparkles, Store, TrendingUp, UserCog, Users,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { IconName } from '@/lib/nav';

const ICONS: Record<IconName, typeof LayoutDashboard> = {
  overview: LayoutDashboard,
  analytics: BarChart3,
  listings: Store,
  reviews: MessageSquareQuote,
  flag: Flag,
  claims: ShieldCheck,
  verified: BadgeCheck,
  users: Users,
  companies: Building2,
  briefs: Inbox,
  payments: Receipt,
  plan: CreditCard,
  blog: Newspaper,
  services: ListTree,
  featured: Sparkles,
  settings: Settings,
  team: UserCog,
  activity: ScrollText,
  reports: FileBarChart,
  growth: TrendingUp,
  mail: Mail,
};

export function NavLink({ href, label, icon, count, onNavigate }: { href: string; label: string; icon: IconName; count?: number; onNavigate?: () => void }) {
  const path = usePathname();
  const active = href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
  const Icon = ICONS[icon];
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={`group relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13.5px] transition-colors ${
        active ? 'bg-white/10 font-medium text-white' : 'text-paper/65 hover:bg-white/5 hover:text-white'
      }`}
    >
      {active && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brand" aria-hidden="true" />}
      <Icon className={`size-4 shrink-0 ${active ? 'text-accent-soft' : 'text-paper/45 group-hover:text-paper/80'}`} aria-hidden="true" />
      <span className="flex-1 truncate">{label}</span>
      {count ? <span className="min-w-5 rounded-full bg-brand px-1.5 py-0.5 text-center text-[11px] font-semibold text-white tabular-nums">{count > 99 ? '99+' : count}</span> : null}
    </Link>
  );
}
