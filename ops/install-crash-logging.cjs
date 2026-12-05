'use strict';
/*
 * One-time setup on the server (after the PRs are merged and deployed):
 *   cd /home/ubuntu/accelfied-backend && node ops/install-crash-logging.cjs
 * - installs pm2-logrotate (pm2 log files are cut at 10 MB, 14 kept, zipped)
 * - re-registers accelfied-web / accelfied-api / accelfied-admin in pm2 with the SAME start command,
 *   plus: crash-log preload, timestamps in pm2 logs, and a memory-limit restart
 * - starts accelfied-watchdog
 * Safe to run again. Add --dry-run to only print what it would do.
 * Later deploys keep this setup because they use `pm2 reload` on the existing apps.
 */
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const DRY = process.argv.includes('--dry-run');
const BACKEND = path.resolve(__dirname, '..');
const WEBSITE = process.env.WEBSITE_DIR || path.join(path.dirname(BACKEND), 'accelfied-website');
const LIMITS = { // MB; pm2 restarts the app when it passes this (the crash log then shows the reason)
  'accelfied-web': Number(process.env.WEB_MAX_MB) || 450,
  'accelfied-api': Number(process.env.API_MAX_MB) || 300,
  'accelfied-admin': Number(process.env.ADMIN_MAX_MB) || 350,
};
const PRELOAD = {
  'accelfied-web': path.join(WEBSITE, 'ops', 'crash-log.cjs'),
  'accelfied-api': path.join(BACKEND, 'ops', 'crash-log.cjs'),
  'accelfied-admin': path.join(BACKEND, 'ops', 'crash-log.cjs'),
};

const run = (args, opts = {}) => {
  console.log('  pm2 ' + args.join(' '));
  if (DRY) return '';
  return execFileSync('pm2', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts });
};

let list = [];
try { list = JSON.parse(execFileSync('pm2', ['jlist'], { encoding: 'utf8' })); } catch (e) { console.error('pm2 not found or not running.'); process.exit(1); }

console.log('1. Log rotation');
try { run(['install', 'pm2-logrotate']); } catch { console.log('  (already installed or install failed; continuing)'); }
for (const [k, v] of Object.entries({ max_size: '10M', retain: '14', compress: 'true', rotateInterval: '0 0 * * *' })) run(['set', `pm2-logrotate:${k}`, v]);

console.log('2. Apps');
for (const name of Object.keys(LIMITS)) {
  const p = list.find((x) => x.name === name);
  if (!p) { console.log(`  ${name}: not in pm2, skipped`); continue; }
  const preload = PRELOAD[name];
  if (!fs.existsSync(preload)) { console.log(`  ${name}: ${preload} missing (deploy first), skipped`); continue; }
  const e = p.pm2_env;
  const nodeArgs = [].concat(e.node_args || []).filter((a) => !/crash-log\.cjs|^--require$/.test(a));
  const args = ['start', e.pm_exec_path, '--name', name, '--cwd', e.pm_cwd, '--time', '--max-memory-restart', `${LIMITS[name]}M`,
    `--node-args=${[...nodeArgs, '--require', preload].join(' ')}`]; // one token: pm2 mis-splits it otherwise
  const appArgs = e.args && e.args.length ? ['--', ...[].concat(e.args)] : [];
  args.push(...appArgs);
  console.log(`  ${name}: restarting with the same command plus crash logging (a few seconds of downtime)`);
  run(['delete', name]);
  try {
    run(args, { env: { ...process.env, CRASH_LOG_APP: name.replace('accelfied-', '') } });
  } catch (err) {
    // Never leave an app down: start it again exactly as before, without crash logging.
    console.log(`  ${name}: new start failed, putting the old command back`);
    const old = ['start', e.pm_exec_path, '--name', name, '--cwd', e.pm_cwd];
    if (nodeArgs.length) old.push(`--node-args=${nodeArgs.join(' ')}`);
    run([...old, ...appArgs]);
  }
}

console.log('3. Watchdog');
if (list.some((x) => x.name === 'accelfied-watchdog')) run(['delete', 'accelfied-watchdog']);
run(['start', path.join(BACKEND, 'ops', 'watchdog.cjs'), '--name', 'accelfied-watchdog', '--cwd', BACKEND, '--time', '--max-memory-restart', '80M']);
run(['save']);
console.log('Done. Crash logs: ~/accelfied-logs/   (see ops/README.md)');
