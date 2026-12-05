# Server crash logs

Files (all new, no app code changed):
- `ops/crash-log.cjs` : loaded into each app with `node --require`. Writes `~/accelfied-logs/crash-<web|api|admin>.log`.
- `ops/watchdog.cjs` : pm2 app `accelfied-watchdog`. Writes `~/accelfied-logs/watchdog.log` (hung app, pm2 restarts, kernel out-of-memory kills).
- `ops/install-crash-logging.cjs` : one-time server setup (pm2-logrotate, re-register apps with crash logging, start watchdog).
- The website repo has its own copy of `ops/crash-log.cjs` for `accelfied-web`.

All times in the two log folders above are IST. pm2's own logs (`pm2 logs`) use the server's clock.

## One-time setup (after both PRs are merged and deployed)
```bash
cd /home/ubuntu/accelfied-backend
node ops/install-crash-logging.cjs --dry-run   # only prints
node ops/install-crash-logging.cjs             # does it (each app restarts once, a few seconds)
```
Memory limits (pm2 restarts an app above this): web 450 MB, api 300 MB, admin 350 MB. Change with `WEB_MAX_MB=600 API_MAX_MB=... node ops/install-crash-logging.cjs`.
Watchdog ports default to web 8081, api 8091 (`/health`), admin 8093. If different: `WATCH_URLS="accelfied-web=http://127.0.0.1:3101/,..." pm2 restart accelfied-watchdog --update-env`.
Optional: `WATCHDOG_RESTART=1` makes the watchdog also `pm2 restart` an app that stays hung.

## Reading the logs after a crash
```bash
tail -n 50 ~/accelfied-logs/crash-web.log          # also crash-api.log, crash-admin.log
cat ~/accelfied-logs/watchdog.log | tail -n 30
grep -E '"event":"(uncaughtException|unhandledRejection|signal|slow-loop|high-memory)"' ~/accelfied-logs/crash-*.log | tail
grep -E '"event":"(hung|kernel-oom|pm2-restart)"' ~/accelfied-logs/watchdog.log | tail
pm2 logs accelfied-web --lines 100 --nostream      # normal app output with timestamps
```
Events: `uncaughtException` / `unhandledRejection` = code error (stack included). `signal` = stopped by pm2/deploy. `hung` = app stopped answering (memory, top processes, pm2 state saved). `kernel-oom` = server killed it for memory. `heartbeat` (every 10 min) shows memory growth before a crash.
