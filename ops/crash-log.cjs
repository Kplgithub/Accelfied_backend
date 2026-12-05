'use strict';
/*
 * Crash log. Loaded into a server process with `node --require ops/crash-log.cjs ...`
 * (ops/install-crash-logging.cjs sets this up in pm2). It does not change how the app runs.
 *
 * Writes one JSON line per event to <CRASH_LOG_DIR>/crash-<app>.log (default ~/accelfied-logs):
 *   start, heartbeat (memory every 10 min), slow-loop (event loop stalled), high-memory,
 *   signal (SIGTERM/SIGINT: who stopped us, e.g. pm2 restart or max-memory restart),
 *   uncaughtException, unhandledRejection (logged, then the process exits as Node does by default),
 *   exit. Times are in IST.
 * A kill -9 or an out-of-memory kill cannot be caught here: the last "heartbeat" / "high-memory"
 * line shows the memory before it, and ops/watchdog.cjs records the kernel's OOM message.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP = process.env.CRASH_LOG_APP || process.env.name || path.basename(process.cwd());
const DIR = process.env.CRASH_LOG_DIR || path.join(os.homedir(), 'accelfied-logs');
const FILE = path.join(DIR, `crash-${APP.replace(/[^\w.-]/g, '_')}.log`);
const MAX_BYTES = 10 * 1024 * 1024;
const HEARTBEAT_MS = 10 * 60 * 1000;
const LOOP_TICK_MS = 1000;
const LOOP_LAG_LOG_MS = 2000;
const MEM_WARN_MB = Number(process.env.CRASH_LOG_MEM_WARN_MB) || 400;

const ist = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function istNow() {
  const p = Object.fromEntries(ist.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} IST`;
}

const mb = (n) => Math.round(n / 1048576);
function memory() {
  const m = process.memoryUsage();
  return {
    rssMB: mb(m.rss), heapUsedMB: mb(m.heapUsed), heapTotalMB: mb(m.heapTotal), externalMB: mb(m.external),
    systemFreeMB: mb(os.freemem()), load1: Number(os.loadavg()[0].toFixed(2)),
  };
}

function write(event, extra) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    try { if (fs.statSync(FILE).size > MAX_BYTES) fs.renameSync(FILE, `${FILE}.1`); } catch { /* no file yet */ }
    const line = JSON.stringify({ time: istNow(), app: APP, pid: process.pid, event, ...extra }) + '\n';
    fs.appendFileSync(FILE, line); // sync on purpose: it must finish before the process dies
  } catch { /* logging must never break the app */ }
}

const errInfo = (e) => (e instanceof Error ? { name: e.name, message: e.message, stack: e.stack } : { value: String(e) });
const uptimeSec = () => Math.round(process.uptime());

write('start', { node: process.version, ...memory() });

let exiting = false;
function fatal(event, err) {
  if (exiting) return;
  exiting = true;
  write(event, { uptimeSec: uptimeSec(), ...memory(), error: errInfo(err) });
  process.exit(1);
}
process.on('uncaughtException', (err) => fatal('uncaughtException', err));
process.on('unhandledRejection', (reason) => fatal('unhandledRejection', reason));

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    write('signal', { signal: sig, uptimeSec: uptimeSec(), ...memory(), note: 'stopped by pm2 / deploy / system; the app may also shut itself down' });
    // Our listener replaces Node's default exit, so keep the default unless the app has its own handler.
    if (process.listenerCount(sig) === 1) process.exit(0);
  });
}

process.on('exit', (code) => { if (!exiting) write('exit', { code, uptimeSec: uptimeSec() }); });

setInterval(() => write('heartbeat', { uptimeSec: uptimeSec(), ...memory() }), HEARTBEAT_MS).unref();

let last = Date.now();
let warned = false;
setInterval(() => {
  const now = Date.now();
  const lag = now - last - LOOP_TICK_MS;
  last = now;
  if (lag > LOOP_LAG_LOG_MS) write('slow-loop', { lagMs: lag, ...memory() });
  const rss = process.memoryUsage().rss;
  if (rss > MEM_WARN_MB * 1048576 && !warned) { warned = true; write('high-memory', { thresholdMB: MEM_WARN_MB, ...memory() }); }
  if (rss < MEM_WARN_MB * 0.8 * 1048576) warned = false;
}, LOOP_TICK_MS).unref();
