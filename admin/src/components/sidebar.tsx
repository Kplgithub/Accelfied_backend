'use client';

import { Menu, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { NavItem } from '@/lib/nav';
import { Logo } from './logo';
import { NavLink } from './nav-link';

/** Fixed sidebar on large screens; a slide-in menu on phones and tablets. */
export function Sidebar({ groups, counts, footer }: { groups: Array<{ title: string; items: NavItem[] }>; counts: Record<string, number>; footer: ReactNode }) {
  const [open, setOpen] = useState(false);

  const nav = (
    <nav aria-label="Admin" className="flex-1 space-y-5 overflow-y-auto px-3 py-2">
      {groups.map((group) => (
        <div key={group.title}>
          <p className="px-3 pb-1.5 text-[10.5px] font-semibold tracking-[0.14em] text-paper/35 uppercase">{group.title}</p>
          <div className="space-y-0.5">
            {group.items.map((item) => (
              <NavLink key={item.href} href={item.href} label={item.label} icon={item.icon} count={item.count ? counts[item.count] : undefined} onNavigate={() => setOpen(false)} />
            ))}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <>
      <div className="sticky top-0 z-30 flex h-14 items-center justify-between bg-night px-4 lg:hidden">
        <Logo />
        <button type="button" onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open} className="rounded-lg p-2 text-paper/80 hover:bg-white/10">
          <Menu className="size-5" aria-hidden="true" />
        </button>
      </div>
      {open && <div className="fixed inset-0 z-40 bg-night/50 backdrop-blur-[2px] lg:hidden" onClick={() => setOpen(false)} aria-hidden="true" />}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col bg-night text-paper transition-transform duration-300 ease-out lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 shrink-0 items-center justify-between px-5">
          <Logo />
          <button type="button" onClick={() => setOpen(false)} aria-label="Close menu" className="rounded-lg p-1.5 text-paper/70 hover:bg-white/10 lg:hidden">
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        {nav}
        <div className="shrink-0 border-t border-white/10 px-5 py-4">{footer}</div>
      </aside>
    </>
  );
}
