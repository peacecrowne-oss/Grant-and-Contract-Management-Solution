// STORY-007: an applicant saves an application form, resumes it later exactly as saved, and
// submits it; submission processes it into a grant document. Every action is logged with the person.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, imani, appId;
before(async () => { app = await startApp(); imani = await app.as('au_imani'); });
after(() => app.close());

const row = (id) => app.db.prepare('SELECT * FROM application WHERE id = ?').get(id);
const pdf = Buffer.from('%PDF-1.4\n% county resolution\n').toString('base64');

test('a new application form is saved as a draft', async () => {
  const r = await imani.post('/api/applications', { form: { project_title: 'Elm Street sidewalks', applicant_org: 'Pine Hollow County' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.status, 'saved');
  assert.equal(r.body.revision, 1);
  appId = r.body.id;
  const bad = await imani.post('/api/applications', { form: { contact_email: 'not-an-email' } });
  assert.equal(bad.status, 422, 'an invalid field is refused');
  const unknown = await imani.post('/api/applications', { form: { favourite_colour: 'blue' } });
  assert.equal(unknown.status, 422, 'an unknown field is refused');
});

test('a saved application is restored when resumed, in a new session', async () => {
  const later = await app.as('au_imani'); // a fresh sign-in: nothing kept in the client
  const opened = await later.get(`/api/applications/${appId}`);
  assert.equal(opened.status, 200);
  assert.deepEqual(opened.body.form, { project_title: 'Elm Street sidewalks', applicant_org: 'Pine Hollow County' });
  const saved = await later.put(`/api/applications/${appId}`, { revision: opened.body.revision, form: { contact_email: 'imani.flores@example.com', project_description: 'New sidewalks near the school', local_match_pct: 20 } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.revision, 2);
  const resumed = await imani.get(`/api/applications/${appId}`);
  assert.deepEqual(resumed.body.form, { project_title: 'Elm Street sidewalks', applicant_org: 'Pine Hollow County', contact_email: 'imani.flores@example.com', project_description: 'New sidewalks near the school', local_match_pct: 20 });
  const list = await imani.get('/api/applications?status=saved');
  assert.deepEqual(list.body.applications.map((a) => a.id), [appId]);
});

test('a stale save is refused rather than overwriting what was saved', async () => {
  const before = row(appId).form;
  const r = await imani.put(`/api/applications/${appId}`, { revision: 1, form: { project_title: 'Overwritten' } });
  assert.equal(r.status, 409);
  assert.equal(r.body.current_revision, 2);
  assert.equal(row(appId).form, before, 'the saved form is untouched');
});

test('someone else cannot open or change another person\'s draft', async () => {
  const sam = await app.as('au_sam');
  assert.equal((await sam.get(`/api/applications/${appId}`)).status, 404);
  assert.equal((await sam.put(`/api/applications/${appId}`, { revision: 2, form: { project_title: 'Hijacked' } })).status, 404);
  const rosa = await app.as('au_rosa');
  assert.equal((await rosa.get(`/api/applications/${appId}`)).status, 404, 'a reviewer does not see a draft before it is submitted');
});

test('an incomplete application is not submitted, and says what is missing', async () => {
  const r = await imani.post(`/api/applications/${appId}/submit`, {});
  assert.equal(r.status, 422);
  assert.ok(r.body.missing.includes('budget summary'));
  assert.ok(r.body.missing.includes('attachment: County resolution'));
  assert.equal(row(appId).status, 'saved');
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM document WHERE data LIKE ?").get(`%${appId}%`).n, 0, 'no document is created');
});

test('a complete application, when submitted, is processed into a grant document', async () => {
  const b = await imani.put(`/api/applications/${appId}/budget`, { lines: [{ category: 'construction', source: 'state', amount: 80000 }, { category: 'design', source: 'local', amount: 20000 }], budget_total: 100000 });
  assert.equal(b.status, 200, JSON.stringify(b.body));
  const f = await imani.post(`/api/applications/${appId}/attachments`, { file_name: 'resolution.pdf', kind: 'County resolution', content_base64: pdf });
  assert.equal(f.status, 201, JSON.stringify(f.body));

  const r = await imani.post(`/api/applications/${appId}/submit`, { revision: row(appId).revision }, { 'Idempotency-Key': 'submit-elm-1' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, 'submitted');
  assert.ok(r.body.document_id);
  const doc = app.db.prepare('SELECT * FROM document WHERE id = ?').get(r.body.document_id);
  assert.deepEqual([doc.document_type, doc.status, doc.owner_id, doc.org_segment_id], ['grant', 'draft', 'au_rosa', 'os_central']);
  const data = JSON.parse(doc.data);
  assert.deepEqual([data.applicant_org, data.project_name, data.budget_total, data.application_id], ['Pine Hollow County', 'Elm Street sidewalks', 100000, appId]);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM document_version WHERE document_id = ?').get(doc.id).n, 1);
  assert.equal(app.db.prepare('SELECT document_id FROM attachment WHERE application_id = ?').get(appId).document_id, doc.id, 'attachments travel with it');
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM message WHERE recipient_id = 'au_rosa' AND document_id = ?").get(doc.id).n, 1, 'the coordinator is told');

  const replay = await imani.post(`/api/applications/${appId}/submit`, { revision: row(appId).revision }, { 'Idempotency-Key': 'submit-elm-1' });
  assert.equal(replay.headers.get('idempotent-replay'), 'true');
  assert.equal(replay.body.document_id, doc.id);
  const again = await imani.post(`/api/applications/${appId}/submit`, {});
  assert.equal(again.status, 409, 'a second submission is refused');
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM document WHERE data LIKE ?').get(`%${appId}%`).n, 1, 'never two documents');
  assert.equal((await imani.put(`/api/applications/${appId}`, { revision: row(appId).revision, form: { project_title: 'Changed' } })).status, 409, 'a submitted form is locked');

  const rosa = await app.as('au_rosa');
  const seen = await rosa.get(`/api/applications/${appId}`);
  assert.equal(seen.status, 200, 'the reviewer can open it once submitted');
});

test('every submission action is logged with the person, the outcome and a timestamp', () => {
  const rows = auditRows(app.db, "entity = 'application' AND entity_id = ? AND action LIKE 'application.%'", appId);
  const seen = rows.map((r) => [r.action, r.actor_id, r.outcome]);
  for (const want of [
    ['application.save', 'au_imani', 'ok'], ['application.save', 'au_imani', 'failed'], ['application.submit', 'au_imani', 'failed'],
    ['application.budget', 'au_imani', 'ok'], ['application.submit', 'au_imani', 'ok'], ['application.open', 'au_rosa', 'ok'],
  ]) assert.ok(seen.some((s) => s.join() === want.join()), `logged: ${want.join(' ')}`);
  for (const r of rows) {
    assert.ok(r.actor_id, 'each entry names the person');
    assert.ok(!Number.isNaN(Date.parse(r.at)), 'each entry has a timestamp');
  }
  const ok = rows.find((r) => r.action === 'application.submit' && r.outcome === 'ok');
  assert.ok(ok.document_id, 'the submission names the document it created');
  const failed = rows.find((r) => r.action === 'application.submit' && r.outcome === 'failed');
  assert.match(JSON.parse(failed.detail).reason, /Missing/);
  const denied = auditRows(app.db, "action = 'application.access' AND entity_id = ? AND actor_id = 'au_sam'", appId);
  assert.equal(denied.length, 1, 'the refused look is logged too');
  assert.equal(denied[0].outcome, 'denied');
  assert.equal(auditRows(app.db, "action = 'application.submit' AND outcome = 'ok' AND entity_id = ?", appId).length, 1, 'the replay did not log a second submission');
});
