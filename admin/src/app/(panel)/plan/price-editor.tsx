'use client';

import { useState } from 'react';
import { ActionForm, buttonClass, Submit } from '@/components/form';
import type { BillingSettings, PriceItem } from '@/lib/types';
import { savePlanPrices } from '../../console-actions';

type Currency = 'USD' | 'INR';
const ITEMS: Array<{ key: PriceItem; name: string; note: string }> = [
  { key: 'verified-monthly', name: 'Verified plan, monthly', note: 'Autopay every month' },
  { key: 'verified-yearly', name: 'Verified plan, yearly', note: 'Autopay every year' },
  { key: 'sponsor-monthly', name: 'Sponsored place', note: 'Per directory page, every month' },
  { key: 'company-post', name: 'Company blog post', note: 'One payment' },
];
const CURRENCIES: Array<{ key: Currency; symbol: string; title: string }> = [
  { key: 'INR', symbol: '₹', title: 'India (₹: UPI, cards, netbanking)' },
  { key: 'USD', symbol: '$', title: 'Outside India ($: cards)' },
];
const GST = 0.18;

/** Minor units to what the admin types: 52000 → "520", 550 → "5.50". */
const toText = (minor: number) => (minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2));
const toMinor = (value: string): number | null => {
  const num = Number(value.replace(/[,\s₹$]/g, ''));
  return Number.isFinite(num) && num >= 1 ? Math.round(num * 100) : null;
};
const money = (minor: number, currency: Currency) =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: currency === 'INR' || minor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);

/** Every price in rupees and dollars, with the GST split shown as you type. */
export function PriceEditor({ prices }: { prices: BillingSettings['prices'] }) {
  const initial = () => Object.fromEntries(ITEMS.flatMap(({ key }) => CURRENCIES.map(({ key: c }) => [`${key}.${c}`, toText(prices[key][c])]))) as Record<string, string>;
  const [values, setValues] = useState(initial);
  const changed = ITEMS.flatMap(({ key }) => CURRENCIES.filter(({ key: c }) => toMinor(values[`${key}.${c}`] ?? '') !== prices[key][c]).map(({ key: c }) => `${key}.${c}`));

  return (
    <ActionForm action={savePlanPrices} savedText="Prices saved. New checkouts use them now.">
      <div className="-mx-5 overflow-x-auto sm:-mx-6">
        <table className="table-cards w-full min-w-[640px] text-left text-sm">
          <thead className="border-b border-line text-xs text-ink-faint">
            <tr>
              <th scope="col" className="w-[34%] px-5 py-2.5 font-medium sm:px-6">What companies pay for</th>
              {CURRENCIES.map((c) => (
                <th key={c.key} scope="col" className="px-3 py-2.5 font-medium">
                  {c.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {ITEMS.map((item) => (
              <tr key={item.key}>
                <td data-label="" className="px-5 py-3.5 align-top sm:px-6">
                  <p className="font-semibold text-ink">{item.name}</p>
                  <p className="text-xs text-ink-faint">{item.note}</p>
                </td>
                {CURRENCIES.map((c) => {
                  const name = `${item.key}.${c.key}`;
                  const minor = toMinor(values[name] ?? '');
                  const isChanged = changed.includes(name);
                  const taxable = minor === null ? 0 : Math.round(minor / (1 + GST));
                  return (
                    <td key={c.key} data-label={c.title} className="px-3 py-3.5 align-top">
                      <label className={`flex max-w-[190px] items-center overflow-hidden rounded-xl border bg-surface transition-shadow ${isChanged ? 'border-accent ring-3 ring-accent/15' : 'border-line-strong'}`}>
                        <span className="border-r border-line bg-paper px-3 py-2 font-semibold text-ink-soft" aria-hidden="true">
                          {c.symbol}
                        </span>
                        <span className="sr-only">
                          {item.name}, {c.title}
                        </span>
                        <input
                          name={name}
                          inputMode="decimal"
                          required
                          value={values[name] ?? ''}
                          onChange={(event) => setValues((current) => ({ ...current, [name]: event.target.value }))}
                          className="w-full min-w-0 px-3 py-2 font-semibold text-ink tabular-nums outline-none"
                        />
                      </label>
                      <p className="mt-1.5 text-xs text-ink-faint tabular-nums">
                        {minor === null ? (
                          <span className="text-danger">Enter at least {c.symbol}1</span>
                        ) : (
                          <>
                            {money(taxable, c.key)} + {money(minor - taxable, c.key)} GST
                          </>
                        )}
                        {isChanged && (
                          <span className="ml-1.5 rounded-full bg-accent-tint px-2 py-0.5 font-semibold text-accent-strong">was {money(prices[item.key][c.key], c.key)}</span>
                        )}
                      </p>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-4 rounded-xl bg-accent-tint px-3.5 py-2.5 text-sm text-ink">
        A new price is used for new payments from the moment you save. Companies already on autopay keep paying their old price until they cancel and start again.
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-soft">{changed.length === 0 ? 'No changes' : `${changed.length} ${changed.length === 1 ? 'price' : 'prices'} changed`}</p>
        <div className="flex gap-2">
          <button type="button" disabled={changed.length === 0} onClick={() => setValues(initial())} className={buttonClass('plain')}>
            Undo
          </button>
          <Submit pendingText="Saving…">Save prices</Submit>
        </div>
      </div>
    </ActionForm>
  );
}
