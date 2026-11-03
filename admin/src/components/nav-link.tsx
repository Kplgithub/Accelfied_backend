'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

export function NavLink({ href, label, icon, count }: { href: string; label: string; icon: ReactNode; count?: number }) {
  const path = usePathname();
  const active = href === '/' ? path === '/' : path.startsWith(href);
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-sm whitespace-nowrap transition-colors ${
        active ? 'bg-white/12 font-medium text-white' : 'text-paper/70 hover:bg-white/6 hover:text-white'
      }`}
    >
      {icon}
      <span className="flex-1">{label}</span>
      {count ? <span className="rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-white tabular-nums">{count}</span> : null}
    </Link>
  );
}
