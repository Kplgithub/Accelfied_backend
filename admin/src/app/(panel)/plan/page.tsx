import { CheckCircle2, CircleAlert } from 'lucide-react';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ActionForm, Field, inputClass, Submit } from '@/components/form';
import { Card, Detail, PageHeader, SnoCell, SnoHead } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatCents, formatDateTime, profileUrl } from '@/lib/format';
import type { ActiveSponsorship, BillingSettings } from '@/lib/types';
import { savePlanPrices } from '../../console-actions';

export const metadata: Metadata = { title: 'Plan and Razorpay' };

const PLAN_LABEL: Record<BillingSettings['plans'][number]['key'], string> = {
  'verified-monthly': 'Verified, monthly',
  'verified-yearly': 'Verified, yearly',
  'sponsor-monthly': 'Sponsored place, per page',
};

const MODE = { live: 'Live payments', test: 'Test mode (no real money)', off: 'Not connected' };

export default async function PlanPage() {
  await requirePermission('payments');
  const [settings, sponsorships] = await Promise.all([
    adminGet<BillingSettings>('/settings/billing'),
    adminGet<{ items: ActiveSponsorship[] }>('/sponsorships'),
  ]);
  const { seller } = settings;

  return (
    <>
      <PageHeader title="Plan and Razorpay" intro="How the Verified plan and sponsored places are charged. Keys are kept on the server only and never shown in full here." />
      <div className="grid grid-cols-1 max-w-5xl gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="font-display text-lg font-semibold">Prices</h2>
          <ActionForm action={savePlanPrices} className="mt-4 space-y-4">
            {settings.plans.map((plan) => (
              <div key={`${plan.key}-${plan.currency}`} className="border-b border-line pb-4 last:border-b-0 last:pb-0">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <Field label={`${PLAN_LABEL[plan.key]} (USD)`}>
                      <input
                        type="number"
                        name={plan.key}
                        min={1}
                        max={100000}
                        step="0.01"
                        required
                        defaultValue={(plan.total / 100).toString()}
                        className={inputClass}
                      />
                    </Field>
                  </div>
                  <span className="pb-2.5 text-sm font-semibold text-ink">
                    {formatCents(plan.total, plan.currency)}{' '}
                    <span className="text-xs font-normal text-ink-faint">/ {plan.interval === 'yearly' ? 'year' : 'month'}</span>
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-ink-faint">
                  {formatCents(plan.taxable, plan.currency)} before GST + {formatCents(plan.gst, plan.currency)} GST {Math.round(plan.gstRate * 100)}%
                  {plan.planId ? ` · Razorpay plan ${plan.planId}` : ' · Razorpay plan made with the first payment'}
                </p>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="min-w-0 flex-1 text-xs text-ink-faint">
                All prices include 18% GST and are charged in US dollars. Existing subscriptions keep their current price; new checkouts use the updated price.
              </p>
              <Submit pendingText="Saving…" className="shrink-0 whitespace-nowrap">
                Save prices
              </Submit>
            </div>
          </ActionForm>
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
            <Check ok={Boolean(settings.planId)} label="Plans in Razorpay">
              {settings.planId ? 'The monthly Verified plan is ready. The others are made with their first payment.' : 'Made on their own with the first payment.'}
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
