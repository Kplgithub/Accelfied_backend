/** Accelfied mark with an "Admin" tag. */
export function Logo({ tone = 'light' }: { tone?: 'dark' | 'light' }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${tone === 'light' ? 'text-paper' : 'text-ink'}`}>
      <svg viewBox="0 0 36 36" className="size-8 shrink-0" aria-hidden="true">
        <rect width="36" height="36" rx="10" className="fill-brand" />
        <path d="M9.5 26.5L18 9.5l8.5 17" fill="none" stroke="#ffffff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M13 21.2c3.6-1.6 7.6-1.9 12.4-.6" fill="none" className="stroke-accent-soft" strokeWidth="3" strokeLinecap="round" />
      </svg>
      <span className="font-display text-xl leading-none font-semibold tracking-[-0.02em]">Accelfied</span>
      <span className="rounded-md bg-brand/90 px-1.5 py-0.5 text-[11px] font-semibold tracking-wider text-white uppercase">Admin</span>
    </span>
  );
}
