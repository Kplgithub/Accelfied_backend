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
      className={`group relative flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] font-semibold ring-1 transition-colors ${
        active ? 'bg-white/14 text-white ring-white/20' : 'text-paper/85 ring-transparent hover:bg-white/8 hover:text-white'
      }`}
    >
      <Icon className={`size-4 shrink-0 ${active ? 'text-[#ff8a80]' : 'text-paper/60 group-hover:text-paper'}`} aria-hidden="true" />
      <span className="flex-1 truncate">{label}</span>
      {count ? <span className="min-w-5 rounded-full bg-brand px-1.5 py-0.5 text-center text-[11px] font-semibold text-white tabular-nums">{count > 99 ? '99+' : count}</span> : null}
    </Link>
  );
}
