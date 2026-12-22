// Start the Grant and Contract Management app: node app/server.mjs
// PORT (default 3000), DB_FILE (default app/data/gcm.db), DEV_SIGNIN=off to disable the
// development sign-in picker.
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './lib/db.mjs';
import { seedIfEmpty } from './lib/seed.mjs';
import { buildRoutes } from './lib/routes.mjs';
import { handler } from './lib/http.mjs';
import { makeGateways } from './lib/gateways.mjs';
import { runMissingDocumentAlerts } from './lib/deadlines.mjs';

const here = dirname(fileURLToPath(import.meta.url));

export function createApp({ dbFile = ':memory:', devSignIn = true, log = console, gw = makeGateways() } = {}) {
  const db = openDb(dbFile);
  seedIfEmpty(db);
  const server = createServer(handler(db, buildRoutes({ devSignIn, gw }), { staticRoot: join(here, 'public'), log }));
  server.requestTimeout = 15000;   // a client that stalls mid-request is cut off
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 5000;
  return { db, server, gw };
}

// Missing-document alerts (STORY-023), checked on a schedule. Each alert carries a dedupe key, so
// running this every hour never repeats one; a failed run is logged and the next run tries again.
export function startAlertSchedule(db, log, everyMs) {
  const tick = () => {
    try {
      const out = runMissingDocumentAlerts(db);
      if (out.failures.length) log.error(`[${new Date().toISOString()}] missing-document alerts: ${out.failures.length} failed`, out.failures);
    } catch (err) { log.error(`[${new Date().toISOString()}] missing-document alert run failed:`, err); }
  };
  const t = setInterval(tick, everyMs);
  t.unref();
  return t;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dbFile = process.env.DB_FILE || join(here, 'data', 'gcm.db');
  if (dbFile !== ':memory:') mkdirSync(dirname(dbFile), { recursive: true });
  const { server, db } = createApp({ dbFile, devSignIn: process.env.DEV_SIGNIN !== 'off' });
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '127.0.0.1', () => console.log(`Grant and Contract Management running at http://127.0.0.1:${port}`));
  const alerts = startAlertSchedule(db, console, Number(process.env.ALERT_EVERY_MS) || 3600000);
  const stop = () => { clearInterval(alerts); server.close(() => { db.close(); process.exit(0); }); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
