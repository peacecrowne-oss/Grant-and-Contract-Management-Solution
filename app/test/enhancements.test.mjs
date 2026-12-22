// STORY-027: new requirements are accommodated without redesign (fields and forms are applied at
// runtime; features are assessed against the extension points), field modifications go through
// smoothly and safely, and every enhancement proposal is logged with a timestamp and the architect.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, noah, jordan, rosa, imani;
const fieldCount = () => app.db.prepare('SELECT COUNT(*) n FROM field_definition').get().n;
async function proposeAndAccept(body) {
  const p = await noah.post('/api/enhancements', body);
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const d = await jordan.post(`/api/enhancements/${p.body.id}/decision`, { decision: 'accept', note: 'ok' });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  return p.body;
}

before(async () => {
  app = await startApp();
  [noah, jordan, rosa, imani] = await Promise.all([app.as('au_noah'), app.as('au_jordan'), app.as('au_rosa'), app.as('au_imani')]);
});
after(() => app.close());

test('a new application field is proposed, checked, accepted and applied, and the form takes it at once', async () => {
  const before = await imani.post('/api/applications', { form: { project_title: 'Bridge rail', federal_aid_number: 'FA-1' } });
  assert.ok(before.status >= 400, 'not a field of the form yet');

  const p = await noah.post('/api/enhancements', { title: 'Federal aid number on applications', description: 'FHWA asks for it on every application.', kind: 'field',
    spec: { action: 'add', entity: 'application', name: 'federal_aid_number', label: 'Federal aid number', type: 'text' } });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  assert.equal(p.body.status, 'proposed');
  assert.equal(p.body.compatibility.compatible, true);
  assert.equal(p.body.compatibility.redesign_required, false);
  assert.deepEqual(p.body.compatibility.extension_points.map((x) => x.id), ['field']);

  const own = await noah.post(`/api/enhancements/${p.body.id}/decision`, { decision: 'accept' });
  assert.equal(own.status, 403, 'the proposer cannot decide');
  const d = await jordan.post(`/api/enhancements/${p.body.id}/decision`, { decision: 'accept' });
  assert.equal(d.body.status, 'accepted');

  const a = await noah.post(`/api/enhancements/${p.body.id}/apply`, {});
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.status, 'applied');
  assert.equal(a.body.changes[0].action, 'add');

  const after = await imani.post('/api/applications', { form: { project_title: 'Bridge rail', federal_aid_number: 'FA-1' } });
  assert.equal(after.status, 201, JSON.stringify(after.body));
  assert.ok((await rosa.get('/api/fields')).body.some((f) => f.name === 'federal_aid_number' && f.label === 'Federal aid number'));
});

test('a new data entry form for a document type is applied in one step and used by document generation', async () => {
  const p = await proposeAndAccept({ title: 'Grant federal reporting form', description: 'Two fields for federal reporting.', kind: 'form',
    spec: { entity: 'document', document_type: 'grant', form_name: 'Federal reporting', fields: [
      { name: 'federal_project_id', label: 'Federal project ID', type: 'text', required: true },
      { name: 'lane_miles', label: 'Lane miles', type: 'number' }] } });
  const n = fieldCount();
  const a = await noah.post(`/api/enhancements/${p.id}/apply`, {});
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(fieldCount(), n + 2, 'both fields, together');

  // The template now asks for the new fields and checks their format, with no code change.
  const wrong = await rosa.post('/api/documents/doc_pinehollow/generate', { data: { lane_miles: 'a lot' } });
  assert.equal(wrong.status, 422);
  assert.match(wrong.body.message, /lane_miles should be number/);
  const g = await rosa.post('/api/documents/doc_pinehollow/generate', { data: { lane_miles: 12.5 } });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  assert.ok(g.body.warnings.some((w) => /federal project id/i.test(w)), JSON.stringify(g.body.warnings));
});

test('a field modification goes through smoothly when the data allows it', async () => {
  const p = await proposeAndAccept({ title: 'Rename lane miles and require it', description: 'Clearer label.', kind: 'field',
    spec: { action: 'modify', entity: 'document', document_type: 'grant', name: 'lane_miles', label: 'Lane miles (total)', required: true } });
  assert.equal(p.compatibility.compatible, true);
  const a = await noah.post(`/api/enhancements/${p.id}/apply`, {});
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.deepEqual(a.body.changes[0].from, { label: 'Lane miles', type: 'number', required: false });
  assert.deepEqual(a.body.changes[0].to, { label: 'Lane miles (total)', type: 'number', required: true });
  const f = (await rosa.get('/api/fields')).body.find((x) => x.name === 'lane_miles');
  assert.equal(f.label, 'Lane miles (total)');
  // Existing documents keep their values: generation still carries lane_miles forward.
  const g = await rosa.post('/api/documents/doc_pinehollow/generate', { data: {} });
  assert.equal(g.status, 201);
  assert.ok(!g.body.warnings.some((w) => /lane miles/i.test(w)), 'the stored value was kept');
});

test('an incompatible enhancement is flagged when proposed and cannot be accepted', async () => {
  const builtin = await noah.post('/api/enhancements', { title: 'Retype project title', description: 'x', kind: 'field', spec: { action: 'add', entity: 'application', name: 'project_title', label: 'Title', type: 'number' } });
  assert.equal(builtin.status, 201);
  assert.equal(builtin.body.compatibility.compatible, false);
  assert.match(builtin.body.compatibility.issues[0], /built-in application field/);
  const accept = await jordan.post(`/api/enhancements/${builtin.body.id}/decision`, { decision: 'accept' });
  assert.equal(accept.status, 409);
  assert.equal(accept.body.error, 'incompatible');

  // Changing lane_miles to email would strand the stored 12.5.
  const retype = await noah.post('/api/enhancements', { title: 'Lane miles as email', description: 'x', kind: 'field', spec: { action: 'modify', entity: 'document', document_type: 'grant', name: 'lane_miles', type: 'email' } });
  assert.equal(retype.body.compatibility.compatible, false);
  assert.match(retype.body.compatibility.issues[0], /1 existing record\(s\) hold "lane_miles" values that are not email/);

  const bad = await noah.post('/api/enhancements', { title: 'x', description: 'x', kind: 'field', spec: { action: 'add', entity: 'application', name: 'Bad Name', label: 'x', type: 'text' } });
  assert.equal(bad.status, 422);
  assert.ok(auditRows(app.db, "action = 'enhancement.propose' AND outcome = 'failed'").length >= 1, 'refused proposals are logged too');
});

test('a feature is assessed against the extension points: fits the design, or needs a redesign', async () => {
  const fits = await noah.post('/api/enhancements', { title: 'Grant pipeline report', description: 'Report and widget on grant pipeline.', kind: 'feature',
    spec: { summary: 'A grant pipeline source in reports and a dashboard widget.', extension_points: ['report_source', 'dashboard_widget'] } });
  assert.equal(fits.status, 201);
  assert.equal(fits.body.compatibility.compatible, true);
  assert.equal(fits.body.compatibility.redesign_required, false);
  assert.equal(fits.body.compatibility.runtime_applicable, false);
  assert.deepEqual(fits.body.compatibility.extension_points.map((x) => x.id), ['report_source', 'dashboard_widget']);
  await jordan.post(`/api/enhancements/${fits.body.id}/decision`, { decision: 'accept' });
  const apply = await noah.post(`/api/enhancements/${fits.body.id}/apply`, {});
  assert.equal(apply.status, 409, 'a feature is built and released, not applied at runtime');

  const redesign = await noah.post('/api/enhancements', { title: 'Mainframe bridge', description: 'x', kind: 'feature', spec: { summary: 'Live link to a mainframe.', extension_points: ['mainframe_bridge'] } });
  assert.equal(redesign.body.compatibility.redesign_required, true);
});

test('applying twice (a retry after a lost reply) changes nothing the second time', async () => {
  const p = await proposeAndAccept({ title: 'Inspection date', description: 'x', kind: 'field', spec: { action: 'add', entity: 'document', document_type: 'contract', name: 'inspection_date', label: 'Inspection date', type: 'date' } });
  const first = await noah.post(`/api/enhancements/${p.id}/apply`, {});
  const n = fieldCount();
  const again = await noah.post(`/api/enhancements/${p.id}/apply`, {});
  assert.equal(first.body.already_applied, false);
  assert.equal(again.status, 200);
  assert.equal(again.body.already_applied, true);
  assert.equal(fieldCount(), n);
  assert.equal(auditRows(app.db, "action = 'enhancement.apply' AND entity_id = ? AND outcome = 'ok'", p.id).length, 1);
});

test('if the data changes after approval, the enhancement is not applied and goes back for a decision', async () => {
  const p = (await noah.post('/api/enhancements', { title: 'Aid number as number', description: 'x', kind: 'field', spec: { action: 'modify', entity: 'application', name: 'federal_aid_number', type: 'number' } })).body;
  assert.deepEqual([p.compatibility.compatible, p.compatibility.affected[0].not_matching], [false, 1], 'FA-1 is not a number...');
  // ...so it was flagged; fix the data, then propose again.
  app.db.prepare("UPDATE application SET form = json_set(form, '$.federal_aid_number', '101') WHERE json_extract(form, '$.federal_aid_number') = 'FA-1'").run();
  const q = await proposeAndAccept({ title: 'Aid number as number (2)', description: 'x', kind: 'field', spec: { action: 'modify', entity: 'application', name: 'federal_aid_number', type: 'number' } });
  // After approval, someone saves another value: still valid, but not the data it was approved on.
  const s = await imani.post('/api/applications', { form: { project_title: 'Culvert', federal_aid_number: '202' } });
  assert.equal(s.status, 201);
  const a = await noah.post(`/api/enhancements/${q.id}/apply`, {});
  assert.equal(a.status, 409);
  assert.equal(a.body.error, 'data_mismatch');
  const now = (await noah.get(`/api/enhancements/${q.id}`)).body;
  assert.equal(now.status, 'proposed', 'back for a decision');
  assert.equal(now.compatibility.affected[0].records_with_value, 2, 'with the new check');
  assert.equal(app.db.prepare("SELECT type FROM field_definition WHERE name = 'federal_aid_number'").get().type, 'text', 'nothing applied');
});

test('someone without the architect role cannot propose or apply, and the attempt is logged', async () => {
  const r = await rosa.post('/api/enhancements', { title: 'x', description: 'x', kind: 'feature', spec: { summary: 'x', extension_points: ['field'] } });
  assert.equal(r.status, 403);
  assert.equal(auditRows(app.db, "action = 'access.system.architect' AND actor_id = 'au_rosa' AND outcome = 'denied'").length, 1);
  assert.equal((await imani.get('/api/enhancements')).status, 403);
});

test('a database error while applying changes nothing, is logged, and can be retried', async () => {
  const p = await proposeAndAccept({ title: 'Retainage percent', description: 'x', kind: 'field', spec: { action: 'add', entity: 'document', document_type: 'contract', name: 'retainage_pct', label: 'Retainage', type: 'percent' } });
  app.db.exec('ALTER TABLE field_definition RENAME TO field_definition_away');
  let r;
  try { r = await noah.post(`/api/enhancements/${p.id}/apply`, {}); } finally { app.db.exec('ALTER TABLE field_definition_away RENAME TO field_definition'); }
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'enhancement_unavailable');
  assert.equal((await noah.get(`/api/enhancements/${p.id}`)).body.status, 'accepted', 'still waiting to be applied');
  assert.match(JSON.parse(auditRows(app.db, "action = 'enhancement.apply' AND outcome = 'failed'").at(-1).detail).reason, /no such table/);
  const retry = await noah.post(`/api/enhancements/${p.id}/apply`, {});
  assert.equal(retry.status, 200);
  assert.equal(retry.body.status, 'applied');
});

test('each enhancement proposal is logged with a timestamp and the architect\'s details', async () => {
  const p = await noah.post('/api/enhancements', { title: 'Audit check', description: 'x', kind: 'feature', spec: { summary: 'x', extension_points: ['notification'] } });
  const row = auditRows(app.db, "action = 'enhancement.propose' AND entity_id = ?", p.body.id)[0];
  assert.equal(row.actor_id, 'au_noah');
  assert.equal(row.outcome, 'ok');
  assert.ok(Math.abs(Date.parse(row.at) - Date.now()) < 5000, 'timestamped now');
  const d = JSON.parse(row.detail);
  assert.equal(d.architect.id, 'au_noah');
  assert.equal(d.architect.role, 'Solution architect');
  assert.ok(d.architect.name);
  assert.equal(d.proposed_at, p.body.created_at);
  assert.equal(d.title, 'Audit check');
});
