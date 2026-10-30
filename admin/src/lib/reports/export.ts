import 'server-only';
import { PassThrough, Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { adminGet } from '../api';
import type { ExportPage } from '../types';

export const REPORT_TYPES = ['users', 'companies', 'reviews', 'leads', 'payments', 'verifications', 'claims', 'blog', 'activity'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export const REPORT_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

/** Rows per file. CSV streams, so it can hold the most; PDF is for reading, so it stays short. */
export const ROW_LIMITS: Record<ReportFormat, number> = { csv: 500_000, xlsx: 200_000, pdf: 2_000 };
const PAGE = 2000;

export interface ReportQuery {
  type: ReportType;
  from?: string;
  to?: string;
}

type Cell = string | number | boolean | null;

const istDateTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** ISO times become "30/10/2026, 14:05" in IST; booleans become Yes/No. */
function display(value: Cell): string | number {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' && ISO.test(value)) return istDateTime.format(new Date(value));
  return value;
}

/** Pages through the export API by id, newest first, up to `max` rows. */
async function* pages(query: ReportQuery, max: number): AsyncGenerator<ExportPage> {
  let after: string | undefined;
  let sent = 0;
  while (sent < max) {
    const page = await adminGet<ExportPage>(`/export/${query.type}`, { from: query.from, to: query.to, after, limit: Math.min(PAGE, max - sent) });
    sent += page.rows.length;
    yield page;
    if (!page.next || !page.rows.length) return;
    after = page.next;
  }
}

/** Stops spreadsheet apps from running a cell as a formula. */
function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvStream(query: ReportQuery): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const source = pages(query, ROW_LIMITS.csv);
  let header = false;
  return new ReadableStream({
    async pull(controller) {
      try {
        const { value: page, done } = await source.next();
        if (done) return controller.close();
        let chunk = '';
        // A byte-order mark so Excel opens the file as UTF-8 (₹, names in Hindi and so on).
        if (!header) {
          chunk += `﻿${page.columns.map((column) => csvCell(column.label)).join(',')}\r\n`;
          header = true;
        }
        for (const row of page.rows) chunk += `${page.columns.map((column) => csvCell(display(row[column.key] ?? null))).join(',')}\r\n`;
        controller.enqueue(encoder.encode(chunk));
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await source.return(undefined);
    },
  });
}

export function xlsxStream(query: ReportQuery, generatedBy: string): ReadableStream<Uint8Array> {
  const out = new PassThrough();
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true });
  workbook.creator = `Accelfied admin (${generatedBy})`;
  workbook.created = new Date();
  void (async () => {
    let sheet: ExcelJS.Worksheet | undefined;
    for await (const page of pages(query, ROW_LIMITS.xlsx)) {
      if (!sheet) {
        sheet = workbook.addWorksheet(page.title.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
        sheet.columns = page.columns.map((column) => ({ header: column.label, key: column.key, width: Math.min(40, Math.max(12, column.label.length + 4)) }));
        sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17313B' } };
        sheet.getRow(1).commit();
      }
      for (const row of page.rows) sheet.addRow(Object.fromEntries(page.columns.map((column) => [column.key, display(row[column.key] ?? null)]))).commit();
    }
    if (!sheet) workbook.addWorksheet('Report').addRow(['No rows in this range']).commit();
    await workbook.commit();
  })().catch((error) => out.destroy(error instanceof Error ? error : new Error(String(error))));
  return Readable.toWeb(out) as ReadableStream<Uint8Array>;
}

export async function pdfBuffer(query: ReportQuery, meta: { range: string; generatedBy: string }): Promise<{ buffer: Buffer; truncated: boolean }> {
  const all: ExportPage = { title: '', columns: [], rows: [], next: null };
  for await (const page of pages(query, ROW_LIMITS.pdf + 1)) {
    all.title = page.title;
    all.columns = page.columns;
    all.rows.push(...page.rows);
  }
  const truncated = all.rows.length > ROW_LIMITS.pdf;
  const rows = all.rows.slice(0, ROW_LIMITS.pdf);
  // Long text columns make a PDF table unreadable; the full data is in CSV and Excel.
  const columns = all.columns.filter((column) => !['description', 'detail', 'address'].includes(column.key)).slice(0, 9);

  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, info: { Title: `Accelfied ${all.title || 'report'}`, Author: 'Accelfied admin' } });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<void>((resolve, reject) => {
    doc.on('end', resolve);
    doc.on('error', reject);
  });

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const colWidth = columns.length ? width / columns.length : width;
  const bottom = doc.page.height - doc.page.margins.bottom;

  doc.fillColor('#17313B').font('Helvetica-Bold').fontSize(16).text(`Accelfied: ${all.title || 'Report'}`, left, 36);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#4A5F69')
    .text(`${meta.range} · ${rows.length.toLocaleString('en-IN')} rows · Made ${istDateTime.format(new Date())} IST by ${meta.generatedBy}${truncated ? ` · First ${ROW_LIMITS.pdf.toLocaleString('en-IN')} rows only, download CSV or Excel for all` : ''}`);
  doc.moveDown(0.8);

  const drawHeader = () => {
    const y = doc.y;
    doc.rect(left, y, width, 18).fill('#17313B');
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#FFFFFF');
    columns.forEach((column, index) => doc.text(column.label, left + index * colWidth + 4, y + 5, { width: colWidth - 8, height: 10, ellipsis: true, lineBreak: false }));
    doc.y = y + 18;
  };

  if (!rows.length) doc.font('Helvetica').fontSize(11).fillColor('#4A5F69').text('No rows in this range.');
  else drawHeader();
  rows.forEach((row, rowIndex) => {
    if (doc.y + 16 > bottom) {
      doc.addPage();
      doc.y = doc.page.margins.top;
      drawHeader();
    }
    const y = doc.y;
    if (rowIndex % 2 === 1) doc.rect(left, y, width, 16).fill('#F7F9FA');
    doc.font('Helvetica').fontSize(7.5).fillColor('#17313B');
    columns.forEach((column, index) => {
      // The built-in PDF fonts have no rupee sign, so money columns say INR in their heading.
      const text = String(display(row[column.key] ?? null)).replace(/₹/g, 'INR ');
      doc.text(text, left + index * colWidth + 4, y + 4.5, { width: colWidth - 8, height: 9, ellipsis: true, lineBreak: false });
    });
    doc.y = y + 16;
  });

  doc.end();
  await finished;
  return { buffer: Buffer.concat(chunks), truncated };
}
