'use strict';
/*
 * Watchdog, run by pm2 as "accelfied-watchdog". Writes <CRASH_LOG_DIR>/watchdog.log (JSON lines, IST).
 *  - Every 30 s asks each app for a page. 3 failures in a row => "hung" with the server's memory,
 *    the top processes and the pm2 state (the evidence missing on 4 Dec). "recovered" when it answers again.
 *  - Notices a pm2 restart (restart count changed) and logs the last lines of that app's error log.
 *  - Logs any new "Out of memory / Killed process" line from the kernel log.
 * It only logs. Set WATCHDOG_RESTART=1 to also let it `pm2 restart` an app that stays hung.
 * URLs: WATCH_URLS="name=url,name=url" (defaults below). Names must match the pm2 app names.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

const DIR = process.env.CRASH_LOG_DIR || path.join(os.homedir(), 'accelfied-logs');
const FILE = path.join(DIR, 'watchdog.log');
const MAX_BYTES = 10 * 1024 * 1024;
const EVERY_MS = Number(process.env.WATCH_EVERY_MS) || 30 * 1000;
const TIMEOUT_MS = 10 * 1000;
const FAILS_TO_HUNG = 3;
const AUTO_RESTART = process.env.WATCHDOG_RESTART === '1';

const DEFAULT_URLS = 'accelfied-web=http://127.0.0.1:8081/,accelfied-api=http://127.0.0.1:8091/health,accelfied-admin=http://127.0.0.1:8093/';
const targets = (process.env.WATCH_URLS || DEFAULT_URLS).split(',').map((s) => {
  const i = s.indexOf('=');
  return { name: s.slice(0, i).trim(), url: s.slice(i + 1).trim(), fails: 0, hung: false, hungSince: 0, restarts: null };
}).filter((t) => t.name && t.url);

const ist = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function istNow() {
  const p = Object.fromEntries(ist.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} IST`;
}
function write(event, extra) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    try { if (fs.statSync(FILE).size > MAX_BYTES) fs.renameSync(FILE, `${FILE}.1`); } catch { /* no file yet */ }
    fs.appendFileSync(FILE, JSON.stringify({ time: istNow(), event, ...extra }) + '\n');
  } catch { /* never crash the watchdog */ }
}
function sh(cmd, args, timeout = 8000) {
  try { return execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; }
}
const mb = (n) => Math.round(n / 1048576);

function ping(url) {
  return new Promise((resolve) => {
    const started = Date.now();
    const req = http.get(url, { timeout: TIMEOUT_MS }, (res) => {
      res.resume();
      resolve({ ok: res.statusCode < 500, status: res.statusCode, ms: Date.now() - started });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: `no answer in ${TIMEOUT_MS / 1000}s`, ms: Date.now() - started }); });
    req.on('error', (e) => resolve({ ok: false, error: e.code || e.message, ms: Date.now() - started }));
  });
}

function pm2List() {
  try { return JSON.parse(sh('pm2', ['jlist'], 15000) || '[]'); } catch { return []; }
}
function snapshot() {
  return {
    systemFreeMB: mb(os.freemem()), systemTotalMB: mb(os.totalmem()), load: os.loadavg().map((n) => Number(n.toFixed(2))),
    memoryTop: sh('ps', ['-eo', 'pid,rss,pcpu,comm,args', '--sort=-rss']).split('\n').slice(0, 6).map((l) => l.trim().slice(0, 140)),
    pm2: pm2List().map((p) => ({ name: p.name, status: p.pm2_env && p.pm2_env.status, restarts: p.pm2_env && p.pm2_env.restart_time, memMB: p.monit && mb(p.monit.memory), cpu: p.monit && p.monit.cpu })),
  };
}
function tail(file, lines) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-lines); } catch { return []; }
}

let lastOom = '';
function checkKernelOom() {
  const out = sh('dmesg', ['-T']) || sh('journalctl', ['-k', '--no-pager', '-n', '400', '-o', 'short-iso']);
  const hits = out.split('\n').filter((l) => /out of memory|killed process/i.test(l));
  const newest = hits[hits.length - 1];
  if (newest && newest !== lastOom) {
    if (lastOom !== '' || hits.length) write('kernel-oom', { lines: hits.slice(-3) });
    lastOom = newest;
  }
}

async function check() {
  const list = pm2List();
  for (const t of targets) {
    const proc = list.find((p) => p.name === t.name);
    if (proc && proc.pm2_env) {
      const restarts = proc.pm2_env.restart_time;
      if (t.restarts !== null && restarts !== t.restarts) {
        write('pm2-restart', { app: t.name, restartsBefore: t.restarts, restartsNow: restarts, status: proc.pm2_env.status, memMB: proc.monit && mb(proc.monit.memory), lastErrorLines: tail(proc.pm2_env.pm_err_log_path, 15) });
      }
      t.restarts = restarts;
      if (proc.pm2_env.status !== 'online' && !t.stopped) { t.stopped = true; write('not-online', { app: t.name, status: proc.pm2_env.status }); }
      if (proc.pm2_env.status === 'online') t.stopped = false;
    }
    const r = await ping(t.url);
    if (r.ok) {
      if (t.hung) write('recovered', { app: t.name, hungForSec: Math.round((Date.now() - t.hungSince) / 1000), ...r });
      t.fails = 0; t.hung = false;
    } else {
      t.fails += 1;
      if (t.fails === FAILS_TO_HUNG && !t.hung) {
        t.hung = true; t.hungSince = Date.now();
        write('hung', { app: t.name, url: t.url, failedChecks: t.fails, lastResult: r, ...snapshot() });
        if (AUTO_RESTART) { sh('pm2', ['restart', t.name], 30000); write('auto-restarted', { app: t.name }); }
      }
    }
  }
  checkKernelOom();
}

write('watchdog-start', { watching: targets.map((t) => `${t.name} ${t.url}`), autoRestart: AUTO_RESTART });
let running = false;
setInterval(async () => {
  if (running) return;
  running = true;
  try { await check(); } catch (e) { write('watchdog-error', { message: String(e && e.message) }); } finally { running = false; }
}, EVERY_MS);
setInterval(() => write('watchdog-alive', { systemFreeMB: mb(os.freemem()), load1: Number(os.loadavg()[0].toFixed(2)) }), 60 * 60 * 1000).unref();
