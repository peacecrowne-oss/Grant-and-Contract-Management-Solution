// STORY-006: a document is generated from its type's template, the generated text can be edited
// and the edits are saved (as a new version, never lost on regeneration), and every generation
// and edit is logged with a timestamp and the person.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa;
before(async () => { app = await startApp(); rosa = await app.as('au_rosa'); });
after(() => app.close());

const DOC = 'doc_pinehollow';
const versions = () => app.db.prepare('SELECT COUNT(*) n FROM document_version WHERE document_id = ?').get(DOC).n;

test('editing before the document is generated is refused: there is no generated text yet', async () => {
  const r = await rosa.patch(`/api/documents/${DOC}/areas`, { areas: { purpose: 'Too early' } });
  assert.equal(r.status, 409);
  assert.match(r.body.message, /Generate the document before editing/);
  assert.equal(versions(), 1);
});

test('when generation is initiated, the document is created from its template', async () => {
  const r = await rosa.post(`/api/documents/${DOC}/generate`, {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.version_no, 2);
  const areas = r.body.content._areas;
  assert.equal(areas.purpose, 'TxDOT will provide up to $1,250,000.00 to Pine Hollow County for Rural intersection safety, with a local match of 20 percent.');
  assert.equal(areas.term, 'This agreement runs from 2027-02-01 to 2028-01-31.');
  assert.equal(areas.special_conditions, '');
});

test('when the generated document is edited, the changes are saved as a new version', async () => {
  const r = await rosa.patch(`/api/documents/${DOC}/areas`, { base_version: 2, areas: { special_conditions: 'Quarterly progress reports are due 15 days after each quarter.' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.version_no, 3);
  const v = await rosa.get(`/api/documents/${DOC}/versions/3`);
  assert.equal(v.body.content._areas.special_conditions, 'Quarterly progress reports are due 15 days after each quarter.');
  assert.equal(v.body.created_by, 'Rosa Vega');
  assert.equal(v.body.change_summary, 'Edited special conditions');
  const v2 = await rosa.get(`/api/documents/${DOC}/versions/2`);
  assert.equal(v2.body.content._areas.special_conditions, '', 'the earlier version is kept as it was');
});

test('regenerating keeps the text a person edited', async () => {
  const r = await rosa.post(`/api/documents/${DOC}/generate`, { data: { local_match_pct: 25 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.match(r.body.content._areas.purpose, /local match of 25 percent/, 'untouched areas are refilled');
  assert.equal(r.body.content._areas.special_conditions, 'Quarterly progress reports are due 15 days after each quarter.', 'edited areas survive');
});

test('an edit based on an old version is refused, and the newer text is kept', async () => {
  const r = await rosa.patch(`/api/documents/${DOC}/areas`, { base_version: 3, areas: { special_conditions: 'From an old tab' } });
  assert.equal(r.status, 409);
  assert.equal(r.body.current_version, 4);
  assert.equal(versions(), 4);
});

test('bad edits are refused and nothing is saved', async () => {
  assert.equal((await rosa.patch(`/api/documents/${DOC}/areas`, { areas: { not_an_area: 'x' } })).status, 422);
  assert.equal((await rosa.patch(`/api/documents/${DOC}/areas`, { areas: {} })).status, 422);
  assert.equal((await rosa.patch(`/api/documents/${DOC}/areas`, { areas: { purpose: 42 } })).status, 422);
  const daniel = await app.as('au_daniel'); // compliance reviewer: may read, may not edit
  assert.equal((await daniel.patch(`/api/documents/${DOC}/areas`, { areas: { purpose: 'Changed' } })).status, 403);
  app.db.prepare("UPDATE document SET status = 'executed' WHERE id = ?").run(DOC);
  assert.equal((await rosa.patch(`/api/documents/${DOC}/areas`, { areas: { purpose: 'After signing' } })).status, 409, 'an executed document is locked');
  assert.equal(versions(), 4);
});

test('every generation and edit is logged with a timestamp and the person', () => {
  const rows = auditRows(app.db, "document_id = ? AND action IN ('document.generate','document.edit_areas')", DOC);
  assert.deepEqual(rows.map((r) => [r.action, r.actor_id, r.outcome]), [
    ['document.edit_areas', 'au_rosa', 'failed'],
    ['document.generate', 'au_rosa', 'ok'], ['document.edit_areas', 'au_rosa', 'ok'], ['document.generate', 'au_rosa', 'ok'],
    ['document.edit_areas', 'au_rosa', 'failed'], ['document.edit_areas', 'au_rosa', 'failed'], ['document.edit_areas', 'au_rosa', 'failed'],
    ['document.edit_areas', 'au_rosa', 'failed'], ['document.edit_areas', 'au_rosa', 'failed'],
  ]);
  for (const r of rows) assert.ok(!Number.isNaN(Date.parse(r.at)), 'each entry has a timestamp');
  const edit = JSON.parse(rows[2].detail);
  assert.deepEqual(edit.changes.special_conditions, { from: '', to: 'Quarterly progress reports are due 15 days after each quarter.' }, 'the edit records what changed');
  assert.equal(auditRows(app.db, "action = 'access.document.edit' AND outcome = 'denied' AND actor_id = 'au_daniel'").length, 1);
});
