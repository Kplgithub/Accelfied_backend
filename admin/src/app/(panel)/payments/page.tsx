import type { Metadata } from 'next';
import { Card, Empty, PageHeader, Pager, readPage } from '@/components/ui';
import { adminGet } from '@/lib/api';
import { requirePermission } from '@/lib/auth';
import { formatDateTime, formatCents } from '@/lib/format';
import type { AdminPayment, Page } from '@/lib/types';

export const metadata: Metadata = { title: 'Payments' };

export default async function PaymentsPage({ searchParams }: PageProps<'/payments'>) {
  await requirePermission('payments');
  const page = readPage(await searchParams);
  const data = await adminGet<Page<AdminPayment>>('/payments', { page, limit: 25 });
  return (
    <>
      <PageHeader title="Payments" intro="Every payment from Razorpay, in dollars or rupees, with its GST invoice number. Newest first." />
      {data.items.length === 0 ? (
        <Empty>No payments yet.</Empty>
      ) : (
        <Card flush>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-line bg-paper text-ink-faint">
                <tr>
                  {['Invoice', 'Company', 'Paid on', 'Before GST', 'GST', 'Total', 'Razorpay ref.'].map((label, index) => (
                    <th key={label} scope="col" className={`px-4 py-3 font-medium ${index >= 3 && index <= 5 ? 'text-right' : ''}`}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((payment) => (
                  <tr key={payment._id} className="hover:bg-paper/60">
                    <td className="px-4 py-3 font-medium">{payment.number}</td>
                    <td className="px-4 py-3">
                      {payment.company?.name ?? payment.billedTo.name}
                      {payment.billedTo.gstin && <span className="block font-mono text-xs text-ink-faint">{payment.billedTo.gstin}</span>}
                    </td>
                    <td className="px-4 py-3 text-ink-soft">{formatDateTime(payment.paidAt)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatCents(payment.taxable, payment.currency ?? 'INR')}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatCents(payment.cgst + payment.sgst + payment.igst, payment.currency ?? 'INR')}
                      <span className="block text-xs text-ink-faint">{payment.igst ? 'IGST' : 'CGST + SGST'}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">{formatCents(payment.total, payment.currency ?? 'INR')}</td>
                    <td className="px-4 py-3 font-mono text-xs text-ink-soft">{payment.razorpayPaymentId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <Pager base="/payments" page={data.page} totalPages={data.totalPages} total={data.total} />
    </>
  );
}
