import { Download, FileSpreadsheet, FileText, Sheet } from 'lucide-react';
import type { Metadata } from 'next';
import { inputClass } from '@/components/form';
import { Card, PageHeader } from '@/components/ui';
import { requirePermission } from '@/lib/auth';
import { ROW_LIMITS } from '@/lib/reports/export';

export const metadata: Metadata = { title: 'Reports' };

const REPORTS = [
  { value: 'payments', label: 'Payments with GST', hint: 'Every Verified plan payment: invoice number, taxable value, CGST, SGST, IGST and total. For your accountant.' },
  { value: 'companies', label: 'Companies', hint: 'All listings with status, badge, location, size, rating and applicant.' },
  { value: 'users', label: 'Accounts', hint: 'Everyone who joined: name, email, type, status and last login.' },
  { value: 'reviews', label: 'Reviews', hint: 'Every review with its five ratings, project and reviewer.' },
  { value: 'leads', label: 'Client briefs', hint: 'Every brief: service, budget, start time, contact and the brief itself.' },
  { value: 'verifications', label: 'Verified checks', hint: 'Business details sent for the badge and what our team decided.' },
  { value: 'claims', label: 'Ownership claims', hint: 'Who claimed which company and the decision.' },
  { value: 'blog', label: 'Blog posts', hint: 'Every post with its type, company, status and dates.' },
  { value: 'activity', label: 'Admin activity', hint: 'Every change made in this panel and by whom.' },
];

const FORMATS = [
  { value: 'xlsx', label: 'Excel', icon: FileSpreadsheet, note: `Up to ${ROW_LIMITS.xlsx.toLocaleString('en-IN')} rows` },
  { value: 'csv', label: 'CSV', icon: Sheet, note: `Up to ${ROW_LIMITS.csv.toLocaleString('en-IN')} rows` },
  { value: 'pdf', label: 'PDF', icon: FileText, note: `First ${ROW_LIMITS.pdf.toLocaleString('en-IN')} rows, to print or share` },
];

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

export default async function ReportsPage() {
  await requirePermission('reports');
  const end = today();
  const start = `${end.slice(0, 8)}01`;

  return (
    <>
      <PageHeader title="Reports" intro="Download any list as Excel, CSV or PDF. Dates are whole days in IST, newest rows first." />
      <form action="/reports/download" method="get" className="grid grid-cols-1 max-w-5xl gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          <fieldset>
            <legend className="font-display text-lg font-semibold">1. Pick a report</legend>
            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {REPORTS.map((report, index) => (
                <label key={report.value} className="cursor-pointer rounded-xl border border-line p-3 transition-colors hover:border-line-strong has-checked:border-accent has-checked:bg-accent-tint">
                  <span className="flex items-center gap-2">
                    <input type="radio" name="type" value={report.value} defaultChecked={index === 0} required className="accent-[var(--accent)]" />
                    <span className="text-sm font-semibold text-ink">{report.label}</span>
                  </span>
                  <span className="mt-1 block pl-5 text-xs text-ink-faint">{report.hint}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </Card>
        <div className="space-y-6">
          <Card>
            <h2 className="font-display text-lg font-semibold">2. Dates</h2>
            <p className="mt-1 text-xs text-ink-faint">Leave both empty for all time.</p>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <label className="block text-sm font-medium text-ink">
                From
                <input type="date" name="from" defaultValue={start} max={end} className={inputClass} />
              </label>
              <label className="block text-sm font-medium text-ink">
                To
                <input type="date" name="to" defaultValue={end} max={end} className={inputClass} />
              </label>
            </div>
          </Card>
          <Card>
            <fieldset>
              <legend className="font-display text-lg font-semibold">3. Format</legend>
              <div className="mt-3 space-y-2">
                {FORMATS.map((format, index) => (
                  <label key={format.value} className="flex cursor-pointer items-center gap-3 rounded-xl border border-line p-3 hover:border-line-strong has-checked:border-accent has-checked:bg-accent-tint">
                    <input type="radio" name="format" value={format.value} defaultChecked={index === 0} required className="accent-[var(--accent)]" />
                    <format.icon className="size-5 text-accent" aria-hidden="true" />
                    <span>
                      <span className="block text-sm font-semibold text-ink">{format.label}</span>
                      <span className="block text-xs text-ink-faint">{format.note}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <button type="submit" className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-brand text-sm font-medium text-white hover:bg-brand-strong">
              <Download className="size-4" aria-hidden="true" /> Download report
            </button>
          </Card>
        </div>
      </form>
    </>
  );
}
