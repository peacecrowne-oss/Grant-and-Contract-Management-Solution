// STORY-012: a valid payment request, submitted by a finance officer, is processed via PeopleSoft
// (through MuleSoft); an invalid one is refused with a message; each request's submission and
// processing is logged with a timestamp. PeopleSoft here is the gateway's simulator.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa, priya, first;
const AG = 'ag_loop12';
before(async () => { app = await startApp(); [rosa, priya] = await Promise.all([app.as('au_rosa'), app.as('au_priya')]); });
after(() => app.close());

const pay = (id) => app.db.prepare('SELECT * FROM payment_transaction WHERE id = ?').get(id);
const request = (who, body) => who.post('/api/payments', { agreement_id: AG, kind: 'payment', ...body });

test('a valid payment request, submitted by a finance officer, is processed via PeopleSoft', async () => {
  const r = await request(rosa, { amount: '$250,000.00', invoice_ref: 'RP-2027-001' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual([r.body.status, r.body.amount, r.body.requested_by_name], ['pending', 250000, 'Rosa Vega']);
  first = r.body.id;
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM message WHERE recipient_id = 'au_priya' AND subject LIKE 'Payment waiting for approval%'").get().n, 1, 'finance is told');

  const calls = app.gw.mulesoft.sim.calls;
  const s = await priya.post(`/api/payments/${first}/submit`, {});
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.status, 'sent');
  assert.match(s.body.peoplesoft_ref, /^MU-[0-9A-F]{10}$/);
  assert.equal(s.body.approved_by_name, 'Priya Nair');
  assert.equal(s.body.simulated, true, 'the reply says it came from the simulator');
  assert.equal(app.gw.mulesoft.sim.calls, calls + 1);
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM message WHERE recipient_id = 'au_rosa' AND subject = 'Sent to PeopleSoft: RP-2027-001'").get().n, 1);

  const again = await priya.post(`/api/payments/${first}/submit`, {});
  assert.equal(again.status, 409, 'a sent payment is not sent again');
  assert.equal(app.gw.mulesoft.sim.calls, calls + 1, 'PeopleSoft was not called a second time');
});

test('PeopleSoft settles the payment on the next status sync', async () => {
  const r = await priya.post('/api/payments/sync', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.checked, r.body.paid, r.body.failed], [1, 1, 0]);
  assert.equal(pay(first).status, 'paid');
  assert.ok(r.body.synced_at);
});

test('an invalid payment request is refused with a message, and nothing is created', async () => {
  const count = () => app.db.prepare('SELECT COUNT(*) n FROM payment_transaction').get().n;
  const n = count();
  const cases = [
    [{ amount: -5, invoice_ref: 'RP-X1' }, 422, /amount must be a positive amount/],
    [{ amount: 'lots', invoice_ref: 'RP-X2' }, 422, /amount must be a positive amount/],
    [{ amount: 10.001, invoice_ref: 'RP-X3' }, 422, /dollars and cents/],
    [{ kind: 'bonus', amount: 10, invoice_ref: 'RP-X4' }, 422, /kind must be payment, reimbursement or refund/],
    [{ amount: 10, invoice_ref: 'bad ref!' }, 422, /invoice_ref may contain only/],
    [{ amount: 10 }, 422, /invoice_ref is required/],
    [{ kind: 'refund', amount: 10, invoice_ref: 'RF-1' }, 422, /must name a sent or paid payment/],
    [{ amount: 4600000, invoice_ref: 'RP-BIG' }, 409, /Over-payment: 4850000\.00 would exceed the agreement value of 4800000\.00/],
    [{ amount: 1000, invoice_ref: 'RP-2027-001' }, 409, /Duplicate: payment RP-2027-001 was already requested/],
  ];
  for (const [body, status, msg] of cases) {
    const r = await request(rosa, body);
    assert.equal(r.status, status, JSON.stringify(body));
    assert.match(r.body.message, msg);
  }
  const lena = await app.as('au_lena');
  assert.equal((await request(lena, { amount: 10, invoice_ref: 'RP-L1' })).status, 403, 'a compliance reviewer cannot request payments');
  const marcus = await app.as('au_marcus');
  assert.equal((await request(marcus, { amount: 10, invoice_ref: 'RP-M1' })).status, 404, 'another district\'s agreement does not exist for them');
  assert.equal(count(), n);
});

test('when PeopleSoft is unavailable the request is kept, and sending again pays once', async () => {
  const r = await request(rosa, { amount: 1000, invoice_ref: 'RP-2027-002' });
  app.gw.mulesoft.sim.failNext = 3; // every attempt of the first send fails
  const down = await priya.post(`/api/payments/${r.body.id}/submit`, {});
  assert.equal(down.status, 502);
  assert.match(down.body.message, /PeopleSoft could not be reached.*will not be paid twice/);
  assert.deepEqual([pay(r.body.id).status, pay(r.body.id).attempts], ['failed', 1]);
  const ok = await priya.post(`/api/payments/${r.body.id}/submit`, {});
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.status, 'sent');
  assert.equal(pay(r.body.id).idempotency_key, `gcm-${r.body.id}`, 'every attempt carried the same key');
});

test('a PeopleSoft reply that does not match the request is not treated as paid', async () => {
  const r = await request(rosa, { amount: 2000, invoice_ref: 'RP-2027-003' });
  app.gw.mulesoft.sim.mutate = (reply) => ({ ...reply, echo: { ...reply.echo, amount: reply.echo.amount + 1 } });
  const s = await priya.post(`/api/payments/${r.body.id}/submit`, {});
  app.gw.mulesoft.sim.mutate = null;
  assert.equal(s.status, 502);
  assert.match(s.body.message, /did not match the request \(amount\)/);
  assert.equal(pay(r.body.id).status, 'failed');
  assert.equal(pay(r.body.id).peoplesoft_ref, null);
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM message WHERE recipient_id = 'au_priya' AND subject = 'PeopleSoft mismatch on RP-2027-003'").get().n, 1, 'the officer is alerted');
});

test('a rejected request is closed, and its reference is not silently reused', async () => {
  const r = await request(rosa, { amount: 500, invoice_ref: 'RP-2027-004' });
  const no = await priya.post(`/api/payments/${r.body.id}/submit`, { decision: 'reject', reason: 'Missing timesheets' });
  assert.equal(no.status, 200, JSON.stringify(no.body));
  assert.equal(no.body.status, 'rejected');
  const reuse = await request(rosa, { amount: 500, invoice_ref: 'RP-2027-004' });
  assert.equal(reuse.status, 409, 'a clear refusal, not a server error');
  assert.match(reuse.body.message, /was rejected\. Submit the corrected invoice under a new reference/);
});

test('the requester cannot approve their own payment', async () => {
  const jordan = await app.as('au_jordan'); // administrator: holds both permissions
  const r = await request(jordan, { amount: 100, invoice_ref: 'RP-2027-005' });
  const s = await jordan.post(`/api/payments/${r.body.id}/submit`, {});
  assert.equal(s.status, 403);
  assert.equal(pay(r.body.id).status, 'pending');
});

test('a status sync with PeopleSoft down records the failure and does not claim to be fresh', async () => {
  const before = (await priya.post('/api/payments/sync', {})).body.synced_at;
  const r0 = await request(rosa, { amount: 300, invoice_ref: 'RP-2027-006' });
  assert.equal((await priya.post(`/api/payments/${r0.body.id}/submit`, {})).body.status, 'sent');
  app.gw.mulesoft.sim.failNext = 4;
  const r = await priya.post('/api/payments/sync', {});
  assert.equal(r.status, 200);
  assert.ok(r.body.failed >= 1);
  assert.equal(r.body.synced_at, before, '"last synced" did not move');
  app.gw.mulesoft.sim.failNext = 0;
  assert.equal(pay(r0.body.id).status, 'sent', 'still waiting; the next sync tries again');
});

test('the submission and processing of each payment request are logged with a timestamp', () => {
  const rows = auditRows(app.db, "entity_id = ? AND action LIKE 'payment.%'", first);
  assert.deepEqual(rows.map((r) => [r.action, r.actor_id, r.outcome]), [
    ['payment.request', 'au_rosa', 'ok'], ['payment.submit', 'au_priya', 'ok'], ['payment.sent', 'au_priya', 'ok'], ['payment.submit', 'au_priya', 'failed'], ['payment.paid', 'au_priya', 'ok'],
  ]);
  for (const r of rows) assert.ok(!Number.isNaN(Date.parse(r.at)), 'each entry has a timestamp');
  assert.match(JSON.parse(rows[2].detail).peoplesoft_ref, /^MU-/, 'processing records the PeopleSoft reference');
  assert.ok(auditRows(app.db, "action = 'payment.sent' AND outcome = 'failed'").length >= 1, 'the outage is logged');
  assert.equal(auditRows(app.db, "action = 'payment.mismatch'").length, 1, 'the mismatch is logged with what was sent and received');
  assert.equal(auditRows(app.db, "action = 'payment.reject' AND actor_id = 'au_priya'").length, 1);
  assert.equal(auditRows(app.db, "action = 'payment.submit' AND outcome = 'denied' AND actor_id = 'au_jordan'").length, 1, 'the self-approval attempt is logged');
  assert.ok(auditRows(app.db, "action = 'payment.request' AND outcome = 'failed'").length >= 9, 'refused requests are logged');
  assert.ok(auditRows(app.db, "action = 'payment.status_check' AND outcome = 'failed'").length >= 1);
});
