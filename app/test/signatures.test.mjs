// STORY-005: approved documents are routed for electronic signature, signing updates the
// document's status, and every signature action is logged with the person who took it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa;
before(async () => { app = await startApp(); rosa = await app.as('au_rosa'); });
after(() => app.close());

const status = (id) => app.db.prepare('SELECT status FROM document WHERE id = ?').get(id).status;
const requests = (id) => app.db.prepare('SELECT * FROM signature_request WHERE document_id = ? ORDER BY created_at, sign_order').all(id);
const approve = (id) => app.db.prepare("UPDATE document SET status = 'approved' WHERE id = ?").run(id);

test('an approved document is routed to its signers in order, and the first is asked to sign', async () => {
  approve('doc_pinehollow');
  const r = await rosa.post('/api/documents/doc_pinehollow/signatures', { signers: ['au_alicia', 'au_imani'] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.document_status, 'awaiting_signature');
  assert.deepEqual(r.body.requests.map((q) => [q.signer, q.order, q.status]), [['Alicia Moreno', 1, 'sent'], ['Imani Flores', 2, 'queued']]);
  assert.equal(status('doc_pinehollow'), 'awaiting_signature');
  assert.ok(requests('doc_pinehollow')[0].provider_ref, 'the provider reference is kept');
  const msg = app.db.prepare("SELECT * FROM message WHERE recipient_id = 'au_alicia' AND subject LIKE 'Please sign:%'").all();
  assert.equal(msg.length, 1);
  const mine = await (await app.as('au_alicia')).get('/api/signatures/mine');
  assert.equal(mine.body.length, 1);
});

test('when each signer signs, the status updates, and the last signature executes the document', async () => {
  const alicia = await app.as('au_alicia');
  const [first, second] = requests('doc_pinehollow');
  const wrongName = await alicia.post(`/api/signatures/${first.id}/decision`, { decision: 'sign', signature_name: 'Someone Else' });
  assert.equal(wrongName.status, 422, 'a signature needs the signer\'s own name');
  const a = await alicia.post(`/api/signatures/${first.id}/decision`, { decision: 'sign', signature_name: 'Alicia Moreno' });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.deepEqual([a.body.status, a.body.document_status, a.body.next_signer], ['signed', 'awaiting_signature', 'Imani Flores']);
  const after1 = requests('doc_pinehollow');
  assert.equal(after1[1].status, 'sent');
  assert.ok(after1[1].provider_ref, 'the next signer\'s provider reference is kept');

  const imani = await app.as('au_imani');
  const ext = await imani.get('/api/signatures/mine');
  assert.equal(ext.body[0].document_status, 'Ready for your signature', 'an external signer sees the external label');
  const b = await imani.post(`/api/signatures/${second.id}/decision`, { decision: 'sign', signature_name: 'imani  flores' });
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.equal(b.body.document_status, 'executed');
  assert.equal(status('doc_pinehollow'), 'executed');
  const again = await imani.post(`/api/signatures/${second.id}/decision`, { decision: 'sign', signature_name: 'Imani Flores' });
  assert.equal(again.status, 409, 'a request is signed only once');
  const done = app.db.prepare("SELECT * FROM message WHERE recipient_id = 'au_rosa' AND subject LIKE 'Fully signed:%'").all();
  assert.equal(done.length, 1, 'the owner hears once that it is fully signed');
});

test('every signature action is logged with the person and a timestamp', () => {
  const rows = auditRows(app.db, "document_id = 'doc_pinehollow' AND action IN ('signature.route','signature.sign','document.executed')");
  assert.deepEqual(rows.map((r) => [r.action, r.actor_id, r.outcome]), [
    ['signature.route', 'au_rosa', 'ok'], ['signature.sign', 'au_alicia', 'ok'], ['signature.sign', 'au_imani', 'ok'], ['document.executed', 'au_imani', 'ok'],
  ]);
  for (const r of rows) assert.ok(!Number.isNaN(Date.parse(r.at)), 'each entry has a timestamp');
});

test('when the signature service fails, routing stops cleanly, the owner is alerted, and a retry works', async () => {
  approve('doc_loop12');
  app.gw.esign.sim.failNext = 3;
  const r = await rosa.post('/api/documents/doc_loop12/signatures', { signers: ['au_tomas'] });
  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'provider_failed');
  assert.equal(status('doc_loop12'), 'approved', 'the document status is not left half-changed');
  assert.equal(requests('doc_loop12')[0].status, 'failed');
  const fail = auditRows(app.db, "document_id = 'doc_loop12' AND action = 'signature.route'");
  assert.deepEqual(fail.map((x) => [x.actor_id, x.outcome]), [['au_rosa', 'failed']]);
  assert.match(JSON.parse(fail[0].detail).reason, /unavailable/);
  const alert = app.db.prepare("SELECT * FROM message WHERE recipient_id = 'au_rosa' AND subject LIKE 'Signature routing failed:%'").all();
  assert.equal(alert.length, 1);

  const retry = await rosa.post('/api/documents/doc_loop12/signatures', { signers: ['au_tomas'] });
  assert.equal(retry.status, 201, JSON.stringify(retry.body));
  assert.deepEqual(requests('doc_loop12').map((q) => q.status), ['expired', 'sent'], 'the failed attempt is retired, not duplicated');
  assert.equal(status('doc_loop12'), 'awaiting_signature');
});

test('a retried routing request with the same Idempotency-Key routes once', async () => {
  approve('doc_wa07');
  const marcus = await app.as('au_marcus');
  const h = { 'Idempotency-Key': 'route-wa07-1' };
  const [a, b] = [await marcus.post('/api/documents/doc_wa07/signatures', { signers: ['au_omar'] }, h), await marcus.post('/api/documents/doc_wa07/signatures', { signers: ['au_omar'] }, h)];
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  assert.equal(b.headers.get('idempotent-replay'), 'true');
  assert.equal(requests('doc_wa07').length, 1);
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM message WHERE recipient_id = 'au_omar' AND subject LIKE 'Please sign:%'").get().n, 1);
});

test('a signer who declines sends the document back to approved and stops the queue', async () => {
  const omar = await app.as('au_omar');
  const [q] = requests('doc_wa07');
  const noReason = await omar.post(`/api/signatures/${q.id}/decision`, { decision: 'decline' });
  assert.equal(noReason.status, 422);
  const r = await omar.post(`/api/signatures/${q.id}/decision`, { decision: 'decline', reason: 'Scope does not match the contract' });
  assert.equal(r.status, 200);
  assert.equal(status('doc_wa07'), 'approved');
  assert.deepEqual(auditRows(app.db, "document_id = 'doc_wa07' AND action = 'signature.decline'").map((x) => x.actor_id), ['au_omar']);
});

test('only approved documents go for signature, and the refusal is logged', async () => {
  const r = await rosa.post('/api/documents/doc_fy28/signatures', { signers: ['au_alicia'] });
  assert.equal(r.status, 409);
  const rows = auditRows(app.db, "document_id = 'doc_fy28' AND action = 'signature.route'");
  assert.deepEqual(rows.map((x) => [x.actor_id, x.outcome]), [['au_rosa', 'failed']]);
  approve('doc_fy28');
  const bad = await rosa.post('/api/documents/doc_fy28/signatures', { signers: ['au_alicia', 'au_alicia'] });
  assert.equal(bad.status, 422);
  const unknown = await rosa.post('/api/documents/doc_fy28/signatures', { signers: ['au_nobody'] });
  assert.equal(unknown.status, 422);
  assert.equal(status('doc_fy28'), 'approved');
});

test('someone without the permission cannot route, and someone else cannot sign; both are logged', async () => {
  const priya = await app.as('au_priya');
  const r = await priya.post('/api/documents/doc_fy28/signatures', { signers: ['au_alicia'] });
  assert.equal(r.status, 403);
  assert.equal(auditRows(app.db, "actor_id = 'au_priya' AND action = 'access.signature.route' AND outcome = 'denied'").length, 1);

  const [q] = requests('doc_loop12').filter((x) => x.status === 'sent');
  const r2 = await priya.post(`/api/signatures/${q.id}/decision`, { decision: 'sign', signature_name: 'Priya Nair' });
  assert.equal(r2.status, 403);
  assert.equal(auditRows(app.db, "actor_id = 'au_priya' AND action = 'signature.sign' AND outcome = 'denied'").length, 1);
  assert.equal(requests('doc_loop12').find((x) => x.id === q.id).status, 'sent', 'nothing changed');
});
