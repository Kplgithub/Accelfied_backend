'use client';

import { useEffect, useRef } from 'react';

/**
 * Runs `mark` once when the page opens, to clear that page's sidebar badge. Renders nothing.
 * `mark` refreshes the page, which passes a new `mark` reference; the ref keeps it from
 * running again (otherwise every refresh would mark and refresh again, in a loop).
 */
export function MarkSeen({ mark }: { mark: () => Promise<void> }) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    void mark();
  }, [mark]);
  return null;
}
