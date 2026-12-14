// Start the app on a free port with a fresh in-memory database, and sign people in.
import { createApp } from '../server.mjs';

export async function startApp() {
  const errors = [];
  const { server, db, gw } = createApp({ dbFile: ':memory:', log: { error: (...a) => errors.push(a.join(' ')) } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const close = () => new Promise((r) => { server.closeAllConnections(); server.close(() => { db.close(); r(); }); });
  return { base, db, gw, errors, close, as: (userId) => client(base, userId) };
}

export async function client(base, userId) {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method, signal: AbortSignal.timeout(5000),
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
    return { status: res.status, body: json, headers: res.headers };
  };
  if (userId) {
    const r = await call('POST', '/api/session', { user_id: userId });
    if (r.status !== 200) throw new Error('sign-in failed: ' + JSON.stringify(r.body));
  }
  return {
    get: (p, h) => call('GET', p, undefined, h), post: (p, b = {}, h) => call('POST', p, b, h),
    put: (p, b = {}, h) => call('PUT', p, b, h), patch: (p, b = {}, h) => call('PATCH', p, b, h), del: (p) => call('DELETE', p, {}),
  };
}

export const auditRows = (db, where = '1=1', ...p) => db.prepare(`SELECT * FROM audit_event WHERE ${where} ORDER BY rowid`).all(...p);
