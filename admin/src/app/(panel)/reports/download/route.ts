import { can, getAdmin } from '@/lib/auth';
import { csvStream, pdfBuffer, REPORT_FORMATS, REPORT_TYPES, xlsxStream, type ReportFormat, type ReportType } from '@/lib/reports/export';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = { csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf' } as const;

/** Builds a report file for download. Same permission as the Reports page. */
export async function GET(request: Request): Promise<Response> {
  const admin = await getAdmin();
  if (!admin) return Response.redirect(new URL('/login', request.url), 303);
  if (!can(admin, 'reports')) return new Response('You do not have access to reports.', { status: 403 });

  const params = new URL(request.url).searchParams;
  const type = params.get('type') as ReportType;
  const format = params.get('format') as ReportFormat;
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  if (!REPORT_TYPES.includes(type) || !REPORT_FORMATS.includes(format) || (from && !DAY.test(from)) || (to && !DAY.test(to)) || (from && to && from > to)) {
    return new Response('Pick a report, a format and a valid date range.', { status: 400 });
  }

  const query = { type, from: from || undefined, to: to || undefined };
  const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const filename = `accelfied-${type}-${from || 'start'}-to-${to || stamp}.${format}`;
  const headers = {
    'content-type': TYPES[format],
    'content-disposition': `attachment; filename="${filename}"`,
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
  };

  if (format === 'pdf') {
    const range = from || to ? `${from || 'Start'} to ${to || 'today'} (IST)` : 'All time';
    const { buffer } = await pdfBuffer(query, { range, generatedBy: admin.email });
    return new Response(new Uint8Array(buffer), { headers: { ...headers, 'content-length': String(buffer.length) } });
  }
  return new Response(format === 'csv' ? csvStream(query) : xlsxStream(query, admin.email), { headers });
}
