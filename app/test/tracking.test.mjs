// STORY-024: payments, reimbursements and refunds are tracked without duplication, a duplicate
// attempt is refused with a message, and each is logged with the person and a timestamp.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa, priya, payId, reimbId, refundId;
const AG = 'ag_loop12';
before(async () => { app = await startApp(); [rosa, priya] = await Promise.all([app.as('au_rosa'), app.as('au_priya')]); });
after(() => app.close());

const rowCount = () => app.db.prepare('SELECT COUNT(*) n FROM payment_transaction WHERE agreement_id = ?').get(AG).n;
async function requestAndSend(body) {
  const r = await rosa.post('/api/payments', { agreement_id: AG, ...body });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const s = await priya.post(`/api/payments/${r.body.id}/submit`, {});
  assert.equal(s.status, 200, JSON.stringify(s.body));
  return r.body.id;
}

test('a processed payment and reimbursement are tracked once each on the agreement', async () => {
  payId = await requestAndSend({ kind: 'payment', amount: 100000, invoice_ref: 'PAY-001' });
  reimbId = await requestAndSend({ kind: 'reimbursement', amount: 5000, invoice_ref: 'RB-001' });
  await priya.post('/api/payments/sync', {});
  const l = await rosa.get(`/api/agreements/${AG}/ledger`);
  assert.equal(l.status, 200, JSON.stringify(l.body));
  assert.deepEqual(l.body.totals, { payments: 100000, reimbursements: 5000, refunds: 0, net_paid: 105000 });
  assert.deepEqual([l.body.committed, l.body.remaining], [105000, 4695000]);
  assert.deepEqual(l.body.transactions.map((t) => [t.kind, t.invoice_ref, t.status]).sort(), [['payment', 'PAY-001', 'paid'], ['reimbursement', 'RB-001', 'paid']]);
});

test('a refund is tracked against the payment it returns', async () => {
  refundId = await requestAndSend({ kind: 'refund', amount: 2000, invoice_ref: 'RF-001', related_payment_id: payId });
  const l = await rosa.get(`/api/agreements/${AG}/ledger`);
  assert.deepEqual(l.body.totals, { payments: 100000, reimbursements: 5000, refunds: 2000, net_paid: 103000 });
  assert.equal(l.body.transactions.find((t) => t.id === refundId).related_payment_id, payId);
});

test('a duplicate payment attempt is refused with a message, and nothing is recorded twice', async () => {
  const n = rowCount();
  const same = await rosa.post('/api/payments', { agreement_id: AG, kind: 'payment', amount: 100000, invoice_ref: 'PAY-001' });
  assert.equal(same.status, 409);
  assert.match(same.body.message, /Duplicate: payment PAY-001 was already requested \(paid, 100000\.00\)/);
  assert.equal(same.body.duplicate_of, payId);
  const changed = await rosa.post('/api/payments', { agreement_id: AG, kind: 'payment', amount: 99999, invoice_ref: 'PAY-001' });
  assert.equal(changed.status, 409, 'a different amount on the same invoice is still a duplicate');
  const overRefund = await rosa.post('/api/payments', { agreement_id: AG, kind: 'refund', amount: 98001, invoice_ref: 'RF-002', related_payment_id: payId });
  assert.equal(overRefund.status, 409);
  assert.match(overRefund.body.message, /Over-refund: 100001\.00 would exceed the 100000\.00 paid/);
  assert.equal(rowCount(), n);
});

test('two identical requests arriving at once record one payment', async () => {
  const n = rowCount();
  const body = { agreement_id: AG, kind: 'payment', amount: 7500, invoice_ref: 'PAY-RACE' };
  const results = await Promise.all([rosa.post('/api/payments', body), rosa.post('/api/payments', body)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.equal(rowCount(), n + 1);
});

test('a retried request with the same key returns the first answer instead of a second payment', async () => {
  const n = rowCount();
  const body = { agreement_id: AG, kind: 'reimbursement', amount: 640, invoice_ref: 'RB-002' };
  const a = await rosa.post('/api/payments', body, { 'Idempotency-Key': 'rb-002-try' });
  const b = await rosa.post('/api/payments', body, { 'Idempotency-Key': 'rb-002-try' });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(b.headers.get('idempotent-replay'), 'true');
  assert.equal(b.body.id, a.body.id);
  assert.equal(rowCount(), n + 1);
});

test('syncing again does not count a payment twice', async () => {
  const before = (await rosa.get(`/api/agreements/${AG}/ledger`)).body.totals;
  await priya.post('/api/payments/sync', {});
  await priya.post('/api/payments/sync', {});
  assert.deepEqual((await rosa.get(`/api/agreements/${AG}/ledger`)).body.totals, before);
  assert.equal(auditRows(app.db, "action = 'payment.paid' AND entity_id = ?", payId).length, 1, 'marked paid once');
});

test('the ledger is limited to people who deal with payments, inside the district', async () => {
  const marcus = await app.as('au_marcus');
  assert.equal((await marcus.get(`/api/agreements/${AG}/ledger`)).status, 404);
  const imani = await app.as('au_imani');
  assert.equal((await imani.get(`/api/agreements/${AG}/ledger`)).status, 403);
});

test('each payment, reimbursement and refund is logged with the person and a timestamp', () => {
  for (const [id, kind] of [[payId, 'payment'], [reimbId, 'reimbursement'], [refundId, 'refund']]) {
    const rows = auditRows(app.db, "entity_id = ? AND outcome = 'ok' AND action IN ('payment.request','payment.submit','payment.sent','payment.paid')", id);
    const actions = rows.map((r) => [r.action, r.actor_id]);
    assert.deepEqual(actions.slice(0, 3), [['payment.request', 'au_rosa'], ['payment.submit', 'au_priya'], ['payment.sent', 'au_priya']], kind);
    assert.equal(JSON.parse(rows[0].detail).kind, kind);
    for (const r of rows) assert.ok(!Number.isNaN(Date.parse(r.at)));
  }
  const dupes = auditRows(app.db, "action = 'payment.request' AND outcome = 'failed'").map((r) => JSON.parse(r.detail).reason);
  assert.ok(dupes.filter((m) => /^Duplicate/.test(m)).length >= 3, 'refused duplicates are logged, including the race');
});
