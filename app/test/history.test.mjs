// STORY-021: each modification of a document updates its history with what changed, each new
// version updates the version history, and both are logged with the person and a timestamp.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa;
const DOC = 'doc_pinehollow';
before(async () => { app = await startApp(); rosa = await app.as('au_rosa'); });
after(() => app.close());

const versions = () => app.db.prepare('SELECT COUNT(*) n FROM document_version WHERE document_id = ?').get(DOC).n;

test('when a document is modified, its history records what changed, from what, to what', async () => {
  const r = await rosa.patch(`/api/documents/${DOC}`, { base_version: 1, title: 'Pine Hollow County intersection safety grant', data: { local_match_pct: 25 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.version_no, 2);
  assert.deepEqual(r.body.changed, {
    title: { from: 'Pine Hollow County safety improvement grant', to: 'Pine Hollow County intersection safety grant' },
    local_match_pct: { from: 20, to: 25 },
  });
  const h = await rosa.get(`/api/documents/${DOC}/history`);
  assert.equal(h.status, 200);
  const mod = h.body.modifications.find((m) => m.action === 'document.modify');
  assert.deepEqual([mod.actor, mod.outcome], ['Rosa Vega', 'ok']);
  assert.deepEqual(mod.detail.changes.local_match_pct, { from: 20, to: 25 });
  assert.ok(!Number.isNaN(Date.parse(mod.at)));
});

test('when a new version is created, the version history is updated', async () => {
  const g = await rosa.post(`/api/documents/${DOC}/generate`, {});
  assert.equal(g.status, 201);
  const h = await rosa.get(`/api/documents/${DOC}/history`);
  assert.deepEqual(h.body.versions.map((v) => [v.version_no, v.created_by, v.change_summary]), [
    [1, 'Rosa Vega', 'Initiated'], [2, 'Rosa Vega', 'Changed title, local match pct'], [3, 'Rosa Vega', 'Generated from existing information'],
  ]);
  for (const v of h.body.versions) assert.ok(!Number.isNaN(Date.parse(v.created_at)));
  assert.ok(h.body.modifications.some((m) => m.action === 'document.generate'));
  assert.ok(!h.body.modifications.some((m) => m.action.startsWith('access.')), 'permission checks are not shown as modifications');
  const v2 = await rosa.get(`/api/documents/${DOC}/versions/2`);
  assert.equal(v2.body.content.title, 'Pine Hollow County intersection safety grant', 'each version keeps its own content');
});

test('saving with nothing changed adds no version', async () => {
  const r = await rosa.patch(`/api/documents/${DOC}`, { data: { local_match_pct: 25 } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.changed, {});
  assert.equal(versions(), 3);
});

test('a modification that cannot be saved is refused, and the history is unchanged', async () => {
  const stale = await rosa.patch(`/api/documents/${DOC}`, { base_version: 1, data: { local_match_pct: 30 } });
  assert.equal(stale.status, 409, 'based on an old version');
  assert.equal(stale.body.current_version, 3);
  const bad = await rosa.patch(`/api/documents/${DOC}`, { data: { budget_total: 'a lot' } });
  assert.equal(bad.status, 422, 'wrong format');
  const daniel = await app.as('au_daniel');
  assert.equal((await daniel.patch(`/api/documents/${DOC}`, { title: 'Changed' })).status, 403, 'a reviewer cannot modify');
  const marcus = await app.as('au_marcus');
  assert.equal((await marcus.patch(`/api/documents/${DOC}`, { title: 'Changed' })).status, 404, 'outside the district');
  assert.equal((await marcus.get(`/api/documents/${DOC}/history`)).status, 404, 'nor read its history');
  app.db.prepare("UPDATE document SET status = 'executed' WHERE id = ?").run(DOC);
  const locked = await rosa.patch(`/api/documents/${DOC}`, { title: 'After signing' });
  assert.equal(locked.status, 409);
  assert.match(locked.body.message, /executed cannot be changed; amend the agreement instead/);
  assert.equal(versions(), 3);
});

test('each modification and version creation is logged with the person and a timestamp', () => {
  const rows = auditRows(app.db, "document_id = ? AND action IN ('document.modify','document.generate')", DOC);
  assert.deepEqual(rows.map((r) => [r.action, r.actor_id, r.outcome]), [
    ['document.modify', 'au_rosa', 'ok'], ['document.generate', 'au_rosa', 'ok'],
    ['document.modify', 'au_rosa', 'failed'], ['document.modify', 'au_rosa', 'failed'], ['document.modify', 'au_rosa', 'denied'],
  ]);
  assert.equal(JSON.parse(rows[0].detail).version_no, 2);
  for (const r of rows) assert.ok(!Number.isNaN(Date.parse(r.at)));
  assert.equal(auditRows(app.db, "action = 'access.document.edit' AND outcome = 'denied' AND actor_id = 'au_daniel'").length, 1);
});
