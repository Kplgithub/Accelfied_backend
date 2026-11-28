import { CheckCircle2, CircleAlert, ExternalLink } from 'lucide-react';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Card, Detail, PageHeader, SnoCell, SnoHead } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, profileUrl, WEBSITE_URL } from '@/lib/format';
import type { ActiveSponsorship, BillingSettings, PriceItem } from '@/lib/types';
import { PriceEditor } from './price-editor';

export const metadata: Metadata = { title: 'Plan and prices' };

const ITEM_LABEL: Record<PriceItem, string> = {
  'verified-monthly': 'Verified plan, monthly',
  'verified-yearly': 'Verified plan, yearly',
  'sponsor-monthly': 'Sponsored place',
  'company-post': 'Company blog post',
};

const MODE = { live: 'Live payments', test: 'Test mode (no real money)', off: 'Not connected' };

const priceText = (minor: number, currency: 'USD' | 'INR') =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, maximumFractionDigits: 2, minimumFractionDigits: minor % 100 === 0 ? 0 : 2 }).format(minor / 100);

/** Links that open the website as a visitor in India or abroad sees it, for testing prices from anywhere. */
async function previewLinks(): Promise<{ india: string; abroad: string } | { error: string }> {
  try {
    const [india, abroad] = await Promise.all([
      adminGet<{ url: string }>('/currency-preview', { country: 'IN' }),
      adminGet<{ url: string }>('/currency-preview', { country: 'US' }),
    ]);
    return { india: india.url, abroad: abroad.url };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Preview links are not available.' };
  }
}

export default async function PlanPage() {
  await requirePermission('payments');
  const [settings, sponsorships, preview] = await Promise.all([
    adminGet<BillingSettings>('/settings/billing'),
    adminGet<{ items: ActiveSponsorship[] }>('/sponsorships'),
    previewLinks(),
  ]);
  const { seller } = settings;

  return (
    <>
      <PageHeader
        title="Plan and prices"
        intro="What companies pay in India (₹) and outside India ($). The website, checkout, emails and invoices all read these prices. Keys stay on the server and are never shown in full here."
      />
      <div className="grid grid-cols-1 max-w-5xl gap-6 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          <h2 className="font-display text-lg font-semibold">Prices</h2>
          <p className="mt-1 text-sm text-ink-soft">GST included in every price. Visitors in India see and pay in rupees (UPI, UPI Autopay, cards, netbanking); everyone else in dollars (cards).</p>
          <div className="mt-4">
            <PriceEditor prices={settings.prices} />
          </div>
          {settings.priceChanges.length > 0 && (
            <div className="mt-6 border-t border-line pt-4">
              <h3 className="text-sm font-semibold text-ink">Recent changes</h3>
              <ul className="mt-2 divide-y divide-dashed divide-line text-sm text-ink-soft">
                {settings.priceChanges.slice(0, 10).map((change, index) => (
                  <li key={`${change.at}-${change.item}-${change.currency}-${index}`} className="py-1.5">
                    {formatDateTime(change.at)} · {change.by || 'Admin'} changed {ITEM_LABEL[change.item]} ({change.currency === 'INR' ? '₹' : '$'}) from {priceText(change.from, change.currency)} to{' '}
                    {priceText(change.to, change.currency)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card>
          <h2 className="font-display text-lg font-semibold">See it as a visitor would</h2>
          <p className="mt-1 text-sm text-ink-soft">
            Open the website as a visitor from India or from abroad sees it: prices, checkout and payment options. Each link works on your browser for 7 days. Normal visitors cannot do this.
          </p>
          {'error' in preview ? (
            <p className="mt-4 rounded-xl bg-saffron-tint px-3 py-2 text-sm text-saffron-ink">{preview.error}</p>
          ) : (
            <div className="mt-4 flex flex-wrap gap-2">
              <a href={preview.india} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-sm font-medium text-white hover:bg-night-soft">
                As a visitor in India (₹) <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
              <a href={preview.abroad} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium text-ink ring-1 ring-line-strong hover:bg-paper">
                As a visitor in the US ($) <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
              <a href={`${WEBSITE_URL}/currency-preview?clear=1`} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center px-2 text-sm font-medium text-accent hover:underline">
                Back to my own country
              </a>
            </div>
          )}
        </Card>

        <Card>
          <h2 className="font-display text-lg font-semibold">Razorpay connection</h2>
          <ul className="mt-4 space-y-3 text-sm">
            <Check ok={settings.mode !== 'off'} label="API keys">
              {MODE[settings.mode]}
              {settings.keyId && <span className="block text-xs text-ink-faint">Key {settings.keyId}</span>}
            </Check>
            <Check ok={settings.webhookConfigured} label="Webhook secret">
              {settings.webhookConfigured ? 'Set. Renewals and failed payments update on their own.' : 'Not set. Renewals will not update until it is.'}
            </Check>
            <Check ok label="Plans in Razorpay">
              Made on their own with the first payment at each price and currency. A new price makes a new Razorpay plan.
            </Check>
          </ul>
          {!settings.enabled && (
            <p className="mt-4 rounded-xl bg-saffron-tint px-3 py-2 text-sm text-saffron-ink">
              Payments are off. Add RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET to the API server settings, then restart it.
            </p>
          )}
        </Card>

        <Card className="lg:col-span-2" flush>
          <div className="p-5 sm:p-6">
            <h2 className="font-display text-lg font-semibold">Sponsored places</h2>
            <p className="mt-1 text-sm text-ink-soft">Companies paying for one of the 3 places at the top of a directory page. Owners buy and cancel these from their dashboard.</p>
          </div>
          {sponsorships.items.length === 0 ? (
            <p className="border-t border-line px-6 py-5 text-sm text-ink-faint">No company sponsors a page yet.</p>
          ) : (
            <div className="overflow-x-auto border-t border-line">
              <table className="table-cards w-full min-w-[640px] text-left text-sm">
                <thead className="bg-paper text-xs text-ink-faint">
                  <tr>
                    <SnoHead />
                    <th className="px-6 py-3 font-medium">Page</th>
                    <th className="px-6 py-3 font-medium">Company</th>
                    <th className="px-6 py-3 font-medium">Paid until</th>
                    <th className="px-6 py-3 font-medium">Since</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {sponsorships.items.map((row, index) => (
                    <tr key={`${row.pageKey}:${row.company?.slug ?? row.since}`}>
                      <SnoCell n={index + 1} />
                      <td data-label="Page" className="px-6 py-3 text-ink">{row.pageLabel}</td>
                      <td data-label="Company" className="px-6 py-3">
                        {row.company ? (
                          <a href={profileUrl(row.company.slug)} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                            {row.company.name}
                          </a>
                        ) : (
                          'Removed company'
                        )}
                      </td>
                      <td data-label="Paid until" className="px-6 py-3 text-ink-soft">
                        {row.currentEnd ? formatDateTime(row.currentEnd) : 'First payment pending'}
                        {row.cancelAtCycleEnd && <span className="block text-xs text-saffron-ink">Cancelled, ends then</span>}
                      </td>
                      <td data-label="Since" className="px-6 py-3 text-ink-soft">{formatDateTime(row.since)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="lg:col-span-2">
          <h2 className="font-display text-lg font-semibold">Seller on GST invoices</h2>
          <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Detail label="Registered name">{seller.legalName || 'Not set'}</Detail>
            <Detail label="GSTIN">{seller.gstin || 'Not set'}</Detail>
            <Detail label="Address">{seller.address || 'Not set'}</Detail>
          </dl>
          {(!seller.gstin || !seller.address) && (
            <p className="mt-4 text-xs text-ink-faint">Set SELLER_LEGAL_NAME, SELLER_GSTIN and SELLER_ADDRESS on the API server so invoices carry them.</p>
          )}
        </Card>
      </div>
    </>
  );
}

function Check({ ok, label, children }: { ok: boolean; label: string; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      {ok ? <CheckCircle2 className="mt-0.5 size-4.5 shrink-0 text-success" aria-label="Done" /> : <CircleAlert className="mt-0.5 size-4.5 shrink-0 text-saffron-ink" aria-label="Needs setup" />}
      <div>
        <p className="font-medium text-ink">{label}</p>
        <p className="text-ink-soft">{children}</p>
      </div>
    </li>
  );
}
