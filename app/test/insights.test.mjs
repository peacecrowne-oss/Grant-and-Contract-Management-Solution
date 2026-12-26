// STORY-025: real-time insights reflect the data as it is now, outdated data is called out with a
// warning, and every generation is logged with a timestamp and the person.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, daniel, priya, imani;
const kpi = (b, id) => b.kpis.find((k) => k.id === id);
const chart = (b, id) => b.charts.find((c) => c.id === id);
const codes = (b) => b.warnings.map((w) => w.code);
const hoursAgo = (h) => new Date(Date.now() - h * 3600000).toISOString();
let n = 0;
function addPayment({ status = 'sent', amount = 1000, ref = 'PS-X', paidAt = null } = {}) {
  const id = `pt_ins${++n}`;
  app.db.prepare(`INSERT INTO payment_transaction (id, agreement_id, kind, amount, invoice_ref, status, idempotency_key, peoplesoft_ref, requested_by, requested_at, sent_at, paid_at)
    VALUES (?, 'ag_loop12', 'payment', ?, ?, ?, ?, ?, 'au_rosa', ?, ?, ?)`).run(id, amount, `INV-INS-${n}`, status, `key-ins-${n}`, ref ? `${ref}-${n}` : null, hoursAgo(5), hoursAgo(5), paidAt);
  return id;
}
const setSynced = (at) => app.db.prepare(`INSERT INTO system_state (key, value, updated_at) VALUES ('peoplesoft.synced_at', ?, ?)
  ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(at, at);

before(async () => {
  app = await startApp();
  [daniel, priya, imani] = await Promise.all([app.as('au_daniel'), app.as('au_priya'), app.as('au_imani')]);
});
after(() => app.close());

test('insights reflect the data as it is at that moment, within the person\'s district', async () => {
  const count = (seg) => app.db.prepare('SELECT COUNT(*) n FROM document WHERE org_segment_id = ?').get(seg).n;
  const r = await daniel.get('/api/insights');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(kpi(r.body, 'documents').value, count('os_central'), 'central district only');
  assert.ok(Math.abs(Date.parse(r.body.generated_at) - Date.now()) < 5000, 'generated now');
  assert.equal(r.body.sources.database.live, true);
  const byStatus = chart(r.body, 'documents_by_status');
  assert.equal(byStatus.series.reduce((s, x) => s + x.value, 0), kpi(r.body, 'documents').value, 'the parts add up to the whole');
  assert.deepEqual(r.body.warnings, [], 'nothing out of date while no payment awaits settlement');

  // A change made a moment ago shows on the next request: nothing is cached.
  app.db.prepare(`INSERT INTO document (id, title, document_type, org_segment_id, owner_id, status, data, opened_at, due_at)
    VALUES ('doc_ins1', 'Insights check', 'grant', 'os_central', 'au_rosa', 'draft', '{}', ?, ?)`).run(new Date().toISOString(), '2020-01-01');
  const r2 = await daniel.get('/api/insights');
  assert.equal(kpi(r2.body, 'documents').value, kpi(r.body, 'documents').value + 1);
  assert.equal(kpi(r2.body, 'documents_overdue').value, kpi(r.body, 'documents_overdue').value + 1, 'the overdue count moves with it');

  // Finance sees every district; the agreement value is the live sum.
  const p = await priya.get('/api/insights');
  assert.equal(kpi(p.body, 'documents').value, app.db.prepare('SELECT COUNT(*) n FROM document').get().n);
  assert.equal(kpi(p.body, 'agreements_value').value, app.db.prepare("SELECT SUM(value) v FROM agreement WHERE status <> 'closed'").get().v);
});

test('outdated PeopleSoft data produces a warning, and the affected figures are marked', async () => {
  addPayment({ amount: 2500 });
  setSynced(hoursAgo(3));
  const r = await priya.get('/api/insights');
  assert.equal(r.status, 200);
  const w = r.body.warnings.find((x) => x.code === 'stale_data');
  assert.ok(w, JSON.stringify(r.body.warnings));
  assert.match(w.message, /last synced from PeopleSoft 3 hours ago, longer than the 60 minutes allowed\. 1 payment sent to PeopleSoft may have been paid since/);
  assert.ok(Math.abs(Date.parse(r.body.sources.peoplesoft.last_synced_at) - (Date.now() - 3 * 3600000)) < 5000, 'the exact time is in the data');
  assert.equal(r.body.sources.peoplesoft.stale, true);
  assert.equal(kpi(r.body, 'payments_awaiting_settlement').stale, true);
  assert.equal(chart(r.body, 'payments_by_status').stale, true);
  assert.equal(kpi(r.body, 'documents').stale, undefined, 'database figures are live, not marked');

  // Refreshing pulls settlement from PeopleSoft; the warning goes and the paid figure moves.
  const f = await priya.post('/api/insights/refresh', {});
  assert.equal(f.status, 200, JSON.stringify(f.body));
  assert.equal(f.body.refreshed.ok, true);
  assert.ok(!codes(f.body).includes('stale_data'), JSON.stringify(f.body.warnings));
  assert.equal(kpi(f.body, 'payments_paid').value, kpi(r.body, 'payments_paid').value + 2500);
  assert.equal(kpi(f.body, 'payments_awaiting_settlement').value, 0);
});

test('a network failure during refresh still produces the report, with a warning that it is out of date', async () => {
  addPayment({ amount: 700 });
  setSynced(hoursAgo(2));
  app.gw.mulesoft.sim.failNext = 10;
  const r = await priya.post('/api/insights/refresh', {});
  app.gw.mulesoft.sim.failNext = 0;
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.refreshed.ok, false);
  assert.deepEqual(codes(r.body).slice(0, 2), ['refresh_failed', 'stale_data']);
  assert.equal(kpi(r.body, 'payments_awaiting_settlement').value, 700, 'shows what is known, marked as possibly out of date');
  assert.equal(kpi(r.body, 'payments_awaiting_settlement').stale, true);
  assert.equal(auditRows(app.db, "action = 'payment.sync' AND outcome = 'failed'").length, 1, 'the failure is recorded');
});

test('a role that cannot refresh from PeopleSoft is told so, and gets the last synced figures', async () => {
  const r = await daniel.post('/api/insights/refresh', {});
  assert.equal(r.status, 200);
  assert.equal(r.body.refreshed.ok, false);
  assert.equal(codes(r.body)[0], 'refresh_not_allowed');
});

test('figures that contradict each other are flagged as a data mismatch', async () => {
  const id = addPayment({ status: 'paid', amount: 300, paidAt: null });
  const r = await priya.get('/api/insights');
  const m = r.body.warnings.filter((w) => w.code === 'data_mismatch');
  assert.equal(m.length, 1, JSON.stringify(r.body.warnings));
  assert.match(m[0].message, /marked paid without a payment date/);
  app.db.prepare('DELETE FROM payment_transaction WHERE id = ?').run(id);
});

test('a person without reporting rights is refused, and the attempt is logged', async () => {
  const r = await imani.get('/api/insights');
  assert.equal(r.status, 403);
  const denied = auditRows(app.db, "action = 'access.report.run' AND actor_id = 'au_imani' AND outcome = 'denied'");
  assert.equal(denied.length, 1);
  assert.equal(auditRows(app.db, "action = 'insights.generate' AND actor_id = 'au_imani'").length, 0, 'nothing was generated');
});

test('a database error is reported as unavailable, logged, and nothing partial is returned', async () => {
  app.db.exec('ALTER TABLE payment_transaction RENAME TO payment_transaction_away');
  let r;
  try { r = await priya.get('/api/insights'); } finally { app.db.exec('ALTER TABLE payment_transaction_away RENAME TO payment_transaction'); }
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'insights_unavailable');
  assert.equal(r.body.kpis, undefined);
  const f = auditRows(app.db, "action = 'insights.generate' AND outcome = 'failed'");
  assert.equal(f.length, 1);
  assert.match(JSON.parse(f[0].detail).reason, /no such table/);
  assert.equal((await priya.get('/api/insights')).status, 200, 'works again once the database answers');
});

test('every generation is logged with a timestamp and the person\'s details', async () => {
  const before = auditRows(app.db, "action = 'insights.generate' AND outcome = 'ok'").length;
  const r = await daniel.get('/api/insights');
  const rows = auditRows(app.db, "action = 'insights.generate' AND outcome = 'ok'");
  assert.equal(rows.length, before + 1);
  const last = rows.at(-1);
  assert.equal(last.actor_id, 'au_daniel');
  assert.ok(Math.abs(Date.parse(last.at) - Date.now()) < 5000, 'timestamped now');
  const d = JSON.parse(last.detail);
  assert.equal(d.generated_at, r.body.generated_at);
  assert.equal(d.user.name, r.body.generated_by.name);
  assert.equal(d.user.role, 'Compliance reviewer');
  assert.equal(d.segment, 'os_central');
});
