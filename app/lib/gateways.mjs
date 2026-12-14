// Outside services: the e-signature provider (STORY-005), MuleSoft in front of PeopleSoft
// (STORY-012), and email (STORY-009). Each call has an explicit timeout and a capped number of
// retries, and carries an idempotency key so a retry can never act twice.
//
// When no real endpoint is configured, an in-process SIMULATOR answers instead. It behaves like
// the real service would (idempotent on the key, can be told to fail) and says so in every reply.
import { createHash } from 'node:crypto';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class GatewayError extends Error {
  constructor(service, message, { retryable = true, status = null } = {}) { super(message); this.service = service; this.retryable = retryable; this.status = status; }
}

// Call fn up to `attempts` times, each bounded by `timeoutMs`; back off between tries.
export async function withRetry(service, fn, { attempts = 3, timeoutMs = 10000, backoffMs = 200 } = {}) {
  let last;
  for (let i = 1; i <= attempts; i++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return { result: await fn(ctrl.signal), attempts: i };
    } catch (err) {
      last = err.name === 'AbortError' ? new GatewayError(service, `${service} did not answer within ${timeoutMs} ms`) : err;
      if (last instanceof GatewayError && !last.retryable) break;
      if (i < attempts) await sleep(backoffMs * 2 ** (i - 1));
    } finally { clearTimeout(timer); }
  }
  last.attemptsMade = attempts;
  throw last;
}

async function postJson(service, url, body, key, signal) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body) });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new GatewayError(service, `${service} unreachable: ${err.message}`);
  }
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { throw new GatewayError(service, `${service} sent an unreadable reply (${res.status})`, { status: res.status }); }
  if (res.status >= 500 || res.status === 429) throw new GatewayError(service, `${service} unavailable (${res.status})`, { status: res.status });
  if (!res.ok) throw new GatewayError(service, `${service} refused the request: ${data.message || res.status}`, { retryable: false, status: res.status });
  return data;
}

// A simulator shared by all three services: remembers keys, can be told to fail N times.
export function simulator(name) {
  const seen = new Map();
  const s = {
    simulated: true, failNext: 0, failMode: 'unavailable', calls: 0, mutate: null,
    async call(body, key) {
      s.calls++;
      if (s.failNext > 0) {
        s.failNext--;
        if (s.failMode === 'timeout') { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
        if (s.failMode === 'reject') throw new GatewayError(name, `${name} refused the request: rejected by simulator`, { retryable: false, status: 422 });
        throw new GatewayError(name, `${name} unavailable (503)`, { status: 503 });
      }
      if (seen.has(key)) return { ...seen.get(key), replay: true };
      const ref = `${name.slice(0, 2).toUpperCase()}-${createHash('sha256').update(key).digest('hex').slice(0, 10).toUpperCase()}`;
      let reply = { ref, echo: body, simulated: true, status: 'accepted' };
      if (s.mutate) reply = s.mutate(reply);
      seen.set(key, reply);
      return reply;
    },
  };
  return s;
}

function service(name, envUrl, sim) {
  return {
    name, simulated: !envUrl, sim,
    async send(body, key, opts) {
      return withRetry(name, (signal) => (envUrl ? postJson(name, envUrl, body, key, signal) : sim.call(body, key)), opts);
    },
  };
}

export function makeGateways(env = process.env) {
  return {
    esign: service('E-signature', env.ESIGN_URL, simulator('E-signature')),
    mulesoft: service('MuleSoft', env.MULESOFT_URL, simulator('MuleSoft')),
    email: service('Email', env.EMAIL_URL, simulator('Email')),
  };
}
