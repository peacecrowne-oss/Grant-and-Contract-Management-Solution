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

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dbFile = process.env.DB_FILE || join(here, 'data', 'gcm.db');
  if (dbFile !== ':memory:') mkdirSync(dirname(dbFile), { recursive: true });
  const { server, db } = createApp({ dbFile, devSignIn: process.env.DEV_SIGNIN !== 'off' });
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '127.0.0.1', () => console.log(`Grant and Contract Management running at http://127.0.0.1:${port}`));
  const stop = () => server.close(() => { db.close(); process.exit(0); });
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
