'use client';

import { useState } from 'react';

/** Shows the first few lines of a long message, with "View more" to read all of it. */
export function ExpandableText({ text, lines = 4 }: { text: string; lines?: number }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 320 || text.split('\n').length > lines;
  return (
    <div>
      <p className={`text-[15px] leading-relaxed whitespace-pre-line text-ink-soft ${long && !open ? 'line-clamp-4' : ''}`}>{text}</p>
      {long && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="mt-2 cursor-pointer text-sm font-medium text-accent hover:underline">
          {open ? 'View less' : 'View more'}
        </button>
      )}
    </div>
  );
}
