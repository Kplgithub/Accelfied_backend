'use client';

import { Menu, X } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { NavItem } from '@/lib/nav';
import { Logo } from './logo';
import { NavLink } from './nav-link';

/** Fixed sidebar on large screens; a slide-in menu on phones and tablets. */
export function Sidebar({ groups, counts, footer }: { groups: Array<{ title: string; items: NavItem[] }>; counts: Record<string, number>; footer: ReactNode }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const navRef = useRef<HTMLElement>(null);
  // Which edges have more links hidden past them, so a soft fade can hint at it.
  const [more, setMore] = useState({ above: false, below: false });

  const measure = useCallback(() => {
    const el = navRef.current;
    if (!el) return;
    setMore({ above: el.scrollTop > 4, below: el.scrollTop + el.clientHeight < el.scrollHeight - 4 });
  }, []);

  // Keep the open page's link in view: the menu is longer than most laptop screens.
  useEffect(() => {
    const el = navRef.current;
    const active = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && active) {
      const top = active.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
      if (top < el.scrollTop || top + active.offsetHeight > el.scrollTop + el.clientHeight) {
        el.scrollTop = Math.max(0, top - el.clientHeight / 2 + active.offsetHeight / 2);
      }
    }
    measure();
  }, [path, open, measure]);

  useEffect(() => {
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  const nav = (
    <nav
      ref={navRef}
      onScroll={measure}
      aria-label="Admin"
      className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-3 py-2 [scrollbar-color:rgb(255_255_255/0.18)_transparent] [scrollbar-width:thin]"
    >
      {groups.map((group) => (
        <div key={group.title}>
          <p className="px-3 pb-1.5 text-[10.5px] font-bold tracking-[0.14em] text-paper/45 uppercase">{group.title}</p>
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
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col bg-night/90 text-paper backdrop-blur-2xl transition-transform duration-300 ease-out lg:sticky lg:top-4 lg:z-auto lg:my-4 lg:ml-4 lg:h-[calc(100dvh-2rem)] lg:w-auto lg:translate-x-0 lg:rounded-[26px] lg:border lg:border-white/15 lg:shadow-[0_30px_60px_-30px_rgb(23_49_59/0.6)] ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 shrink-0 items-center justify-between px-5">
          <Logo />
          <button type="button" onClick={() => setOpen(false)} aria-label="Close menu" className="rounded-lg p-1.5 text-paper/70 hover:bg-white/10 lg:hidden">
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col">
          {nav}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 top-0 h-6 bg-gradient-to-b from-night/90 to-transparent transition-opacity ${more.above ? 'opacity-100' : 'opacity-0'}`}
          />
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-night/90 to-transparent transition-opacity ${more.below ? 'opacity-100' : 'opacity-0'}`}
          />
        </div>
        <div className="shrink-0 p-3">
          <div className="rounded-2xl bg-white/8 px-3 py-3">{footer}</div>
        </div>
      </aside>
    </>
  );
}
