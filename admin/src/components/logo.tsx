import {
  LOGO_HEIGHT,
  LOGO_WIDTH,
  MARK_ARROW_BOTTOM,
  MARK_ARROW_TOP,
  MARK_TILE,
  WORDMARK_DOT,
  WORDMARK_PATH,
} from './brand-mark';

/** Accelfied logo (red tile with rising arrows + "accelfied" wordmark) with an "Admin" tag. */
export function Logo({ tone = 'light' }: { tone?: 'dark' | 'light' }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${tone === 'light' ? 'text-paper' : 'text-ink'}`}>
      <svg viewBox={`0 0 ${LOGO_WIDTH} ${LOGO_HEIGHT}`} className="h-8 w-auto shrink-0" role="img" aria-label="Accelfied">
        <path d={MARK_TILE} className="fill-brand" />
        <g fill="none" stroke="#ffffff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round">
          <path d={MARK_ARROW_TOP} />
          <path d={MARK_ARROW_BOTTOM} strokeOpacity="0.6" />
        </g>
        <path d={WORDMARK_PATH} fill="currentColor" />
        <circle cx={WORDMARK_DOT.cx} cy={WORDMARK_DOT.cy} r={WORDMARK_DOT.r} className="fill-brand" />
      </svg>
      <span className="rounded-md border border-white/25 bg-white/14 px-1.5 py-0.5 text-[11px] font-semibold tracking-wider text-white uppercase">Admin</span>
    </span>
  );
}
