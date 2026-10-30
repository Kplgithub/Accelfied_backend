'use client';

import { BadgeCheck, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { inputClass } from './form';

export interface PickedCompany {
  slug: string;
  name: string;
  verified?: boolean;
  city?: string;
  country?: string;
}

/** Type a few letters of a live company and pick it from the list. */
export function CompanyPicker({ onPick, placeholder = 'Type a company name', exclude = [] }: { onPick: (company: PickedCompany) => void; placeholder?: string; exclude?: string[] }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [items, setItems] = useState<PickedCompany[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/companies?q=${encodeURIComponent(text)}`, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : { items: [] }))
        .then((data: { items: PickedCompany[] }) => {
          setItems(data.items.filter((item) => !exclude.includes(item.slug)));
          setActive(0);
          setOpen(true);
        })
        .catch(() => undefined);
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `exclude` changes identity each render; the query is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const shown = q.trim().length >= 2 ? items : [];
  const pick = (company: PickedCompany) => {
    onPick(company);
    setQ('');
    setItems([]);
    setOpen(false);
  };

  return (
    <div ref={box} className="relative" onBlur={(event) => !box.current?.contains(event.relatedTarget) && setOpen(false)}>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 mt-0.5 size-4 -translate-y-1/2 text-ink-faint" aria-hidden="true" />
        <input
          role="combobox"
          aria-expanded={open && shown.length > 0}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-label={placeholder}
          value={q}
          placeholder={placeholder}
          onChange={(event) => setQ(event.target.value)}
          onFocus={() => shown.length > 0 && setOpen(true)}
          onKeyDown={(event) => {
            if (!open || !shown.length) return;
            if (event.key === 'ArrowDown') setActive((index) => Math.min(shown.length - 1, index + 1));
            else if (event.key === 'ArrowUp') setActive((index) => Math.max(0, index - 1));
            else if (event.key === 'Enter') pick(shown[active]!);
            else if (event.key === 'Escape') setOpen(false);
            else return;
            event.preventDefault();
          }}
          className={`${inputClass} pl-9`}
        />
      </div>
      {open && q.trim().length >= 2 && (
        <ul id={`${id}-list`} role="listbox" className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-line bg-surface py-1 shadow-[var(--shadow-lift)]">
          {shown.length === 0 ? (
            <li className="px-3 py-2 text-sm text-ink-faint">No live company matches.</li>
          ) : (
            shown.map((item, index) => (
              <li key={item.slug} role="option" aria-selected={index === active}>
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(item)}
                  className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${index === active ? 'bg-accent-tint' : 'hover:bg-paper'}`}
                >
                  <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                    {item.name}
                    {item.verified && <BadgeCheck className="size-4 text-accent" aria-label="Verified" />}
                  </span>
                  <span className="truncate text-xs text-ink-faint">
                    {item.city}, {item.country}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
