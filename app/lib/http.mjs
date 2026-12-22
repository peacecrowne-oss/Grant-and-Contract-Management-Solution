// HTTP layer: routing, sessions, idempotency keys, JSON bodies and errors. No framework.
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Readable, pipeline } from 'node:stream';
import { extname, join, normalize, sep } from 'node:path';
import { nowIso, one, run } from './db.mjs';
import { AppError, audit, userById, publicUser } from './core.mjs';

const MAX_BODY = 256 * 1024;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
};

export function router() {
  const routes = [];
  const add = (method, pattern, handler, opts = {}) => {
    const keys = []; const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, handler, opts });
  };
  const match = (method, path) => {
    for (const r of routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(path);
      if (m) return { route: r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
    }
    return null;
  };
  return { add, match, routes };
}

// A route may raise the body limit (file uploads); every other route keeps MAX_BODY.
function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (declared > limit) return reject(new AppError(413, 'too_large', 'Request body is too large'));
    let size = 0; const chunks = []; let over = false;
    // Past the limit, keep draining without storing so the 413 answer reaches the client.
    req.on('data', (c) => { if (over) return; size += c.length; if (size > limit) { over = true; chunks.length = 0; } else chunks.push(c); });
    req.on('end', () => {
      if (over) return reject(new AppError(413, 'too_large', 'Request body is too large'));
      if (!chunks.length) return resolve({});
      try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(v && typeof v === 'object' ? v : {}); }
      catch (err) { reject(new AppError(400, 'bad_json', 'Request body is not valid JSON: ' + err.message)); }
    });
    req.on('error', reject);
  });
}

const cookieOf = (req, name) => {
  const m = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
};
export const SESSION_COOKIE = 'gcm_session';

export function sessionUser(db, req) {
  const token = cookieOf(req, SESSION_COOKIE);
  if (!token) return null;
  const s = one(db, 'SELECT user_id FROM session WHERE token = ?', token);
  return s ? userById(db, s.user_id) : null;
}
export function startSession(db, userId) {
  const token = randomBytes(32).toString('hex');
  run(db, 'INSERT INTO session (token, user_id, created_at) VALUES (?,?,?)', token, userId, nowIso());
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`;
}
export function endSession(db, req) {
  const token = cookieOf(req, SESSION_COOKIE);
  if (token) run(db, 'DELETE FROM session WHERE token = ?', token);
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
}

function send(res, status, body, headers = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers });
  res.end(text);
}

async function serveStatic(res, root, path) {
  const rel = path === '/' ? 'index.html' : path.slice(1);
  const file = normalize(join(root, rel));
  if (!file.startsWith(normalize(root) + sep) && file !== normalize(root)) { res.writeHead(404); return res.end('Not found'); }
  try {
    const buf = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', ...SECURITY_HEADERS });
    res.end(buf);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EISDIR') { res.writeHead(404, SECURITY_HEADERS); return res.end('Not found'); }
    throw err;
  }
}

/**
 * Build the request handler. Writes (POST, PUT, PATCH, DELETE) must be JSON, which a plain
 * cross-site form cannot send. A write carrying an Idempotency-Key header that was seen before
 * from the same user returns the first answer instead of acting twice.
 */
export function handler(db, r, { staticRoot, log = console } = {}) {
  return async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let user = null;
    try {
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new AppError(405, 'method', 'Method not allowed');
        return await serveStatic(res, staticRoot, url.pathname);
      }
      const hit = r.match(req.method, url.pathname);
      if (!hit) throw new AppError(404, 'not_found', 'No such endpoint');
      const write = req.method !== 'GET';
      if (write && !(req.headers['content-type'] || '').startsWith('application/json')) throw new AppError(415, 'json_only', 'Send JSON with Content-Type: application/json');
      user = sessionUser(db, req);
      if (!hit.route.opts.public && !user) throw new AppError(401, 'signed_out', 'Sign in first');
      const body = write ? await readBody(req, hit.route.opts.maxBody) : {};
      const key = write ? req.headers['idempotency-key'] : null;
      const routeId = `${req.method} ${url.pathname}`;
      if (key && user) {
        if (typeof key !== 'string' || key.length > 100) throw new AppError(400, 'bad_key', 'Idempotency-Key must be at most 100 characters');
        const seen = one(db, 'SELECT * FROM idempotency WHERE key = ? AND user_id = ?', key, user.id);
        if (seen) {
          if (seen.route !== routeId) throw new AppError(409, 'key_reused', 'This Idempotency-Key was already used for a different request');
          return send(res, seen.status, JSON.parse(seen.body), { 'Idempotent-Replay': 'true' });
        }
      }
      const ctx = { db, user, body, params: hit.params, query: Object.fromEntries(url.searchParams), req };
      const out = await hit.route.handler(ctx);
      // A handler may return a file ({ __file: { type, name, body, sha256 } }): sent as a download, never rendered.
      if (out && out.__file) {
        const f = out.__file;
        res.writeHead(200, { 'Content-Type': f.type, 'Content-Length': f.body.length, 'Content-Disposition': `attachment; filename="${String(f.name).replace(/[^\w.\-]/g, '_')}"`,
          'Cache-Control': 'no-store', ...(f.sha256 ? { 'X-Content-SHA256': f.sha256 } : {}), ...(f.headers || {}), ...SECURITY_HEADERS });
        // Sent in chunks at the pace the client reads, so a download cut off part-way fails the pipeline
        // and is reported to the handler (e.g. to audit it) instead of passing as delivered.
        const chunks = function* () { for (let i = 0; i < f.body.length; i += 65536) yield f.body.subarray(i, i + 65536); };
        return pipeline(Readable.from(chunks()), res, (err) => {
          if (!err) return;
          if (f.onAborted) { try { f.onAborted(err); } catch (e) { log.error('download abort handler failed', e); } } else log.error('download cut off', err.code || err.message);
        });
      }
      const status = (out && out.__status) || (req.method === 'POST' ? 201 : 200);
      const headers = (out && out.__headers) || {};
      const payload = out && out.__body !== undefined ? out.__body : out;
      if (key && user) run(db, 'INSERT OR IGNORE INTO idempotency (key, user_id, route, status, body, created_at) VALUES (?,?,?,?,?,?)', key, user.id, routeId, status, JSON.stringify(payload), nowIso());
      return send(res, status, payload, headers);
    } catch (err) {
      if (err instanceof AppError) return send(res, err.status, { error: err.code, message: err.message, ...err.extra });
      log.error(`[${nowIso()}] ${req.method} ${url.pathname} failed:`, err);
      try { audit(db, { actor: user, action: 'system.error', outcome: 'failed', detail: { method: req.method, path: url.pathname, message: String(err.message).slice(0, 300) } }); }
      catch (auditErr) { log.error('the audit trail could not record that error either:', auditErr); }
      if (!res.headersSent) send(res, 500, { error: 'server_error', message: 'Something went wrong; it has been logged.' });
      else res.end();
    }
  };
}

export { publicUser };
