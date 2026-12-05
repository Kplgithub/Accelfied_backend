import 'server-only';
import { open } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Reads the crash logs written on this server by ops/crash-log.cjs and ops/watchdog.cjs
 * (JSON lines in ~/accelfied-logs, times in IST). Only the end of each file is read, so a big file
 * never costs much memory.
 */
const DIR = process.env.CRASH_LOG_DIR || path.join(os.homedir(), 'accelfied-logs');
const TAIL_BYTES = 2 * 1024 * 1024;
const DAYS = 14;
const MAX_EVENTS = 200;

export type LogKind = 'crash' | 'hung' | 'restart' | 'recovered' | 'oom' | 'warning';
export type LogApp = 'web' | 'api' | 'admin' | 'server';
export const LOG_APPS: Array<{ key: LogApp | 'watchdog'; label: string }> = [
  { key: 'web', label: 'Website' },
  { key: 'api', label: 'API' },
  { key: 'admin', label: 'Admin' },
  { key: 'watchdog', label: 'Watchdog' },
];

export interface LogEvent {
  at: string; // ISO
  app: LogApp;
  source: 'app' | 'watchdog';
  kind: LogKind;
  message: string;
  memoryMB?: number;
  uptimeSec?: number;
  details?: string;
}

type Raw = Record<string, unknown> & { time?: string; event?: string; app?: string };

/** "2026-12-05 15:04:05 IST" to an ISO string. */
function parseIst(time: unknown): string | null {
  const match = typeof time === 'string' ? /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) IST$/.exec(time) : null;
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}+05:30`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function readTail(file: string): Promise<Raw[]> {
  let handle;
  try {
    handle = await open(file, 'r');
    const { size } = await handle.stat();
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    const lines = buffer.toString('utf8').split('\n');
    if (size > length) lines.shift(); // first line is cut in the middle
    const rows: Raw[] = [];
    for (const line of lines) {
      if (!line.startsWith('{')) continue;
      try {
        rows.push(JSON.parse(line) as Raw);
      } catch {
        /* a half-written line */
      }
    }
    return rows;
  } catch {
    return []; // no log yet
  } finally {
    await handle?.close();
  }
}

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const appOf = (value: unknown): LogApp => {
  const name = String(value ?? '').replace(/^accelfied-/, '');
  return name === 'web' || name === 'api' || name === 'admin' ? name : 'server';
};
const errorText = (error: unknown): { message: string; stack?: string } => {
  const e = (error ?? {}) as { name?: string; message?: string; stack?: string; value?: string };
  const message = e.message ? `${e.name ? `${e.name}: ` : ''}${e.message}` : (e.value ?? 'Unknown error');
  return { message: message.slice(0, 300), stack: e.stack?.slice(0, 4000) };
};

function toEvent(row: Raw, source: LogEvent['source']): LogEvent | null {
  const at = parseIst(row.time);
  if (!at) return null;
  const base = { at, source, app: appOf(row.app), memoryMB: num(row.rssMB), uptimeSec: num(row.uptimeSec) };
  switch (row.event) {
    case 'uncaughtException':
    case 'unhandledRejection': {
      const { message, stack } = errorText(row.error);
      return { ...base, kind: 'crash', message: `${row.event === 'unhandledRejection' ? 'Unhandled rejection: ' : ''}${message}`, details: stack };
    }
    case 'signal':
      return { ...base, kind: 'restart', message: `Stopped by pm2 or a deploy (${String(row.signal)})` };
    case 'high-memory':
      return { ...base, kind: 'warning', message: `Memory passed ${String(row.thresholdMB)} MB` };
    case 'slow-loop':
      return { ...base, kind: 'warning', message: `Frozen for ${((num(row.lagMs) ?? 0) / 1000).toFixed(1)} s (event loop blocked)` };
    case 'hung': {
      const state: Raw = { ...row };
      delete state.app;
      delete state.time;
      delete state.event;
      return { ...base, kind: 'hung', message: `Stopped answering (${String((row.lastResult as { error?: string } | undefined)?.error ?? 'no reply')})`, details: JSON.stringify(state, null, 2).slice(0, 4000) };
    }
    case 'recovered':
      return { ...base, kind: 'recovered', message: `Answering again after ${String(row.hungForSec)} s` };
    case 'pm2-restart':
      return { ...base, memoryMB: num(row.memMB), kind: 'restart', message: 'Restarted by pm2 without a shutdown note (likely killed)', details: Array.isArray(row.lastErrorLines) && row.lastErrorLines.length ? row.lastErrorLines.join('\n') : undefined };
    case 'kernel-oom':
      return { ...base, app: 'server', kind: 'oom', message: 'The server ran out of memory and killed a process', details: Array.isArray(row.lines) ? row.lines.join('\n') : undefined };
    default:
      return null;
  }
}

export async function readServerLogs(): Promise<LogEvent[]> {
  const files: Array<[string, LogEvent['source']]> = [['watchdog.log', 'watchdog'], ['watchdog.log.1', 'watchdog']];
  for (const app of ['web', 'api', 'admin']) files.push([`crash-${app}.log`, 'app'], [`crash-${app}.log.1`, 'app']);

  const events: LogEvent[] = [];
  for (const [name, source] of files) {
    const base = name.startsWith('crash-') ? name.replace(/^crash-/, '').replace(/\.log(\.1)?$/, '') : undefined;
    for (const row of await readTail(path.join(DIR, name))) {
      const event = toEvent(base && !row.app ? { ...row, app: base } : row, source);
      if (event) events.push(event);
    }
  }

  const since = Date.now() - DAYS * 86_400_000;
  const recent = events.filter((event) => Date.parse(event.at) >= since);
  // A pm2 restart the app itself explained (a crash or a stop note within 2 minutes) is already listed.
  const explained = recent.filter((event) => event.source === 'app' && (event.kind === 'crash' || event.kind === 'restart'));
  const kept = recent.filter((event) => {
    if (event.source !== 'watchdog' || event.kind !== 'restart') return true;
    const t = Date.parse(event.at);
    return !explained.some((other) => other.app === event.app && Date.parse(other.at) >= t - 120_000 && Date.parse(other.at) <= t + 10_000);
  });
  return kept.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, MAX_EVENTS);
}

export const LOG_DAYS = DAYS;
