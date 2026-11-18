import { CheckCircle2, CircleAlert } from 'lucide-react';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Card, Detail, PageHeader } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatCents } from '@/lib/format';
import type { BillingSettings } from '@/lib/types';

export const metadata: Metadata = { title: 'Plan and Razorpay' };

const MODE = { live: 'Live payments', test: 'Test mode (no real money)', off: 'Not connected' };

export default async function PlanPage() {
  await requirePermission('payments');
  const settings = await adminGet<BillingSettings>('/settings/billing');
  const { plan, seller } = settings;

  return (
    <>
      <PageHeader title="Plan and Razorpay" intro="How the Verified plan is charged. Keys are kept on the server only and never shown in full here." />
      <div className="grid max-w-5xl gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="font-display text-lg font-semibold">{plan.name}</h2>
          <dl className="mt-4 grid grid-cols-3 gap-4">
            <Detail label="Before GST">{formatCents(plan.taxable)}</Detail>
            <Detail label={`GST ${Math.round(plan.gstRate * 100)}%`}>{formatCents(plan.gst)}</Detail>
            <Detail label="Charged monthly">
              <span className="font-semibold">{formatCents(plan.total)}</span>
            </Detail>
          </dl>
          <p className="mt-4 text-xs text-ink-faint">
            Companies pay {formatCents(plan.total)} a month, GST included. Charging in US dollars needs International Payments switched on in your Razorpay
            dashboard. The price is set in the API code so every invoice matches. Ask a developer to change it.
          </p>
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
            <Check ok={Boolean(settings.planId)} label="Monthly plan in Razorpay">
              {settings.planId ? settings.planId : 'Made on its own with the first payment.'}
            </Check>
          </ul>
          {!settings.enabled && (
            <p className="mt-4 rounded-xl bg-saffron-tint px-3 py-2 text-sm text-saffron-ink">
              Payments are off. Add RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET to the API server settings, then restart it.
            </p>
          )}
        </Card>

        <Card className="lg:col-span-2">
          <h2 className="font-display text-lg font-semibold">Seller on GST invoices</h2>
          <dl className="mt-4 grid gap-4 sm:grid-cols-3">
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
