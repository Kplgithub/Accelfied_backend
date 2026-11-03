'use client';

import { ArrowDown, ArrowUp, BadgeCheck, X } from 'lucide-react';
import { useState } from 'react';
import { saveFeatured } from '@/app/console-actions';
import type { FeaturedCompany } from '@/lib/types';
import { CompanyPicker, type PickedCompany } from './company-picker';
import { ActionForm, Submit } from './form';

const MAX = 12;

/** Ordered list of featured companies; saved together. */
export function FeaturedEditor({ initial }: { initial: FeaturedCompany[] }) {
  const [items, setItems] = useState<Array<PickedCompany & { status?: string }>>(initial);
  const move = (index: number, by: number) =>
    setItems((list) => {
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item!);
      return next;
    });

  return (
    <ActionForm action={saveFeatured} savedText="Saved. The home page shows them within a minute.">
      {items.map((item) => (
        <input key={item.slug} type="hidden" name="slugs" value={item.slug} />
      ))}
      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-soft">No featured companies. The home page section stays hidden until you add one.</p>
      ) : (
        <ol className="divide-y divide-line rounded-xl border border-line">
          {items.map((item, index) => (
            <li key={item.slug} className="flex items-center gap-3 px-4 py-3">
              <span className="w-6 text-sm text-ink-faint tabular-nums">{index + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                  {item.name}
                  {item.verified && <BadgeCheck className="size-4 text-accent" aria-label="Verified" />}
                </span>
                {item.status && item.status !== 'published' && <span className="block text-xs text-danger">Not live any more, so it is hidden on the site. Remove it.</span>}
              </span>
              <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move ${item.name} up`} className="rounded-lg p-1.5 text-ink-soft hover:bg-paper disabled:opacity-30">
                <ArrowUp className="size-4" aria-hidden="true" />
              </button>
              <button type="button" onClick={() => move(index, 1)} disabled={index === items.length - 1} aria-label={`Move ${item.name} down`} className="rounded-lg p-1.5 text-ink-soft hover:bg-paper disabled:opacity-30">
                <ArrowDown className="size-4" aria-hidden="true" />
              </button>
              <button type="button" onClick={() => setItems((list) => list.filter((entry) => entry.slug !== item.slug))} aria-label={`Remove ${item.name}`} className="rounded-lg p-1.5 text-danger hover:bg-danger-tint">
                <X className="size-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-4">
        {items.length < MAX ? (
          <CompanyPicker placeholder="Add a live company" exclude={items.map((item) => item.slug)} onPick={(company) => setItems((list) => [...list, company])} />
        ) : (
          <p className="text-sm text-ink-faint">The home page shows up to {MAX}. Remove one to add another.</p>
        )}
      </div>
      <div className="mt-5">
        <Submit>Save featured list</Submit>
      </div>
    </ActionForm>
  );
}
