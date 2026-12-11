// STORY-002: a unique approval route per document type, routed correctly, every action logged.
// STORY-003: concurrent reviews within a tier, tiers in order, every review action logged.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa;
before(async () => { app = await startApp(); rosa = await app.as('au_rosa'); });
after(() => app.close());

const pending = (docId) => app.db.prepare("SELECT r.*, s.name step, s.tier FROM review r JOIN workflow_step s ON s.id = r.workflow_step_id WHERE r.document_id = ? AND r.decision = 'pending' ORDER BY s.step_order").all(docId);

test('each document type follows its own route', async () => {
  const grant = await rosa.post('/api/documents/doc_pinehollow/start');
  assert.equal(grant.status, 200);
  assert.deepEqual(grant.body.opened.map((o) => o.step), ['Compliance review', 'Finance review']);
  const contract = await rosa.post('/api/documents/doc_loop12/start');
  assert.deepEqual(contract.body.opened.map((o) => o.step), ['Legal review', 'Finance review']);
  assert.equal(app.db.prepare("SELECT status FROM document WHERE id = 'doc_loop12'").get().status, 'in_review');
});

test('approval is routed to someone holding the step\'s role, never the owner', async () => {
  const p = pending('doc_pinehollow');
  assert.deepEqual(p.map((r) => [r.step, r.reviewer_id]), [['Compliance review', 'au_daniel'], ['Finance review', 'au_priya']]);
  const msgs = app.db.prepare("SELECT recipient_id FROM message WHERE document_id = 'doc_pinehollow' AND subject LIKE 'Review requested%'").all();
  assert.deepEqual(msgs.map((m) => m.recipient_id).sort(), ['au_daniel', 'au_priya']);
});

test('two reviewers review at the same time, and tier 2 opens only after both approve', async () => {
  const daniel = await app.as('au_daniel'); const priya = await app.as('au_priya');
  const [rc, rf] = pending('doc_pinehollow');
  const [a, b] = await Promise.all([
    daniel.post(`/api/reviews/${rc.id}/decision`, { decision: 'approved', comment: 'Resolution matches' }),
    priya.post(`/api/reviews/${rf.id}/decision`, { decision: 'approved' }),
  ]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const opened = [...(a.body.opened || []), ...(b.body.opened || [])];
  assert.deepEqual(opened.map((o) => o.step), ['Director approval'], 'tier 2 opened exactly once');
  const t2 = pending('doc_pinehollow');
  assert.deepEqual(t2.map((r) => [r.step, r.tier, r.reviewer_id]), [['Director approval', 2, 'au_alicia']]);
  const alicia = await app.as('au_alicia');
  const done = await alicia.post(`/api/reviews/${t2[0].id}/decision`, { decision: 'approved' });
  assert.equal(done.body.document_status, 'approved');
});

test('a tier does not open while a review in the tier before is still pending', async () => {
  const p = pending('doc_loop12');
  const tomas = await app.as('au_tomas');
  const r = await tomas.post(`/api/reviews/${p[0].id}/decision`, { decision: 'approved' });
  assert.deepEqual(r.body.opened, []);
  assert.deepEqual(pending('doc_loop12').map((x) => x.step), ['Finance review']);
});

test('a reviewer returns a document: the other reviews are withdrawn and it goes back to draft', async () => {
  const priya = await app.as('au_priya');
  const [rf] = pending('doc_loop12');
  const noReason = await priya.post(`/api/reviews/${rf.id}/decision`, { decision: 'returned' });
  assert.equal(noReason.status, 422, 'a return needs a reason');
  const r = await priya.post(`/api/reviews/${rf.id}/decision`, { decision: 'returned', comment: 'Value does not match the bid tab' });
  assert.equal(r.body.document_status, 'draft');
  const again = await rosa.post('/api/documents/doc_loop12/start');
  assert.equal(again.status, 200);
  assert.equal(again.body.opened.length, 2, 'a new round starts from tier 1');
});

test('only the assigned reviewer can decide, and only once', async () => {
  const [rl] = pending('doc_loop12');
  const daniel = await app.as('au_daniel');
  assert.equal((await daniel.post(`/api/reviews/${rl.id}/decision`, { decision: 'approved' })).status, 403);
  const tomas = await app.as('au_tomas');
  assert.equal((await tomas.post(`/api/reviews/${rl.id}/decision`, { decision: 'approved' })).status, 200);
  assert.equal((await tomas.post(`/api/reviews/${rl.id}/decision`, { decision: 'approved' })).status, 409);
});

test('a document type with no route does not start, and says why', async () => {
  const r = await rosa.post('/api/documents/doc_fy28/start');
  assert.equal(r.status, 409);
  assert.match(r.body.message, /No approval route/);
  assert.equal(app.db.prepare("SELECT status FROM document WHERE id = 'doc_fy28'").get().status, 'draft');
  assert.equal(auditRows(app.db, "action = 'workflow.start' AND outcome = 'failed' AND document_id = 'doc_fy28'").length, 1);
});

test('when nobody can take a step, routing stops, nothing is half-done, and the owner is alerted', async () => {
  const admin = await app.as('au_jordan');
  const role = await admin.post('/api/roles', { name: 'Environmental reviewer', permissions: ['review.decide'] });
  const wf = await admin.post('/api/workflows', { name: 'Compliance with environmental step', document_type: 'compliance', steps: [{ name: 'Environmental review', tier: 1, approver_role_id: role.body.id }] });
  assert.equal(wf.status, 201);
  const doc = await rosa.post('/api/documents', { title: 'Noise compliance filing', document_type: 'compliance', org_segment_id: 'os_central' });
  assert.equal(doc.body.workflow_definition_id, wf.body.id);
  const r = await rosa.post(`/api/documents/${doc.body.id}/start`);
  assert.equal(r.status, 409);
  assert.match(r.body.message, /Nobody holds the role "Environmental reviewer"/);
  assert.equal(app.db.prepare('SELECT status FROM document WHERE id = ?').get(doc.body.id).status, 'draft');
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM message WHERE document_id = ? AND kind = 'alert'").get(doc.body.id).n, 1);
  // Once someone holds the role, the same document goes through.
  await admin.put('/api/users/au_grace/role', { role_id: role.body.id });
  const ok = await rosa.post(`/api/documents/${doc.body.id}/start`);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.opened[0].reviewer, 'Grace Kim');
});

test('a user without workflow permission cannot start or define routes', async () => {
  const daniel = await app.as('au_daniel');
  assert.equal((await daniel.post('/api/documents/doc_wa07/start')).status, 403);
  assert.equal((await rosa.post('/api/workflows', { name: 'x', document_type: 'grant', steps: [{ name: 'a', tier: 1, approver_role_id: 'ro_finance' }] })).status, 403);
});

test('a route with gaps between tiers is refused', async () => {
  const admin = await app.as('au_jordan');
  const r = await admin.post('/api/workflows', { name: 'Gappy', document_type: 'rfq', steps: [{ name: 'a', tier: 1, approver_role_id: 'ro_legal' }, { name: 'b', tier: 3, approver_role_id: 'ro_director' }] });
  assert.equal(r.status, 422);
});

test('every workflow and review action is logged with a timestamp and the person', async () => {
  const rows = auditRows(app.db, "(action LIKE 'workflow.%' OR action LIKE 'review.%') AND outcome = 'ok'");
  const actions = new Set(rows.map((a) => a.action));
  for (const a of ['workflow.start', 'review.request', 'review.decide', 'workflow.complete', 'workflow.returned', 'workflow.define']) assert.ok(actions.has(a), a);
  assert.ok(rows.every((a) => a.at && !Number.isNaN(Date.parse(a.at)) && a.actor_id));
  const decided = rows.filter((a) => a.action === 'review.decide');
  assert.ok(decided.every((a) => JSON.parse(a.detail).decision));
});
