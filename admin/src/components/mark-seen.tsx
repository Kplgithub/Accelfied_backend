'use client';

import { useEffect } from 'react';

/** Runs `mark` once when the page opens, to clear that page's sidebar badge. Renders nothing. */
export function MarkSeen({ mark }: { mark: () => Promise<void> }) {
  useEffect(() => {
    void mark();
  }, [mark]);
  return null;
}
