// STORY-008: notes on an application are visible to everyone collaborating on it, edits are
// saved (and a stale edit never overwrites a newer one), and every note action is logged with the person.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, imani, rosa, daniel, sam, appId, noteId;
const pdf = Buffer.from('%PDF-1.4\n% county resolution\n').toString('base64');

before(async () => {
  app = await startApp();
  [imani, rosa, daniel, sam] = await Promise.all(['au_imani', 'au_rosa', 'au_daniel', 'au_sam'].map((u) => app.as(u)));
  const a = await imani.post('/api/applications', { form: { project_title: 'Cedar Creek trail', applicant_org: 'Pine Hollow County', contact_email: 'imani.flores@example.com', project_description: 'A shared-use trail' } });
  appId = a.body.id;
});
after(() => app.close());

const inboxOf = (user) => app.db.prepare("SELECT * FROM message WHERE recipient_id = ? AND subject LIKE 'New note on%'").all(user);

test('the applicant can note a draft, and only the applicant sees it before submission', async () => {
  const r = await imani.post(`/api/applications/${appId}/notes`, { body: 'Still waiting on the county resolution.' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.author, 'Imani Flores');
  assert.equal((await rosa.post(`/api/applications/${appId}/notes`, { body: 'Too early' })).status, 404, 'a draft is the applicant\'s own');
});

test('once submitted, a note added by a reviewer is visible to every collaborator', async () => {
  await imani.put(`/api/applications/${appId}/budget`, { lines: [{ category: 'construction', source: 'state', amount: 50000 }] });
  await imani.post(`/api/applications/${appId}/attachments`, { file_name: 'resolution.pdf', kind: 'County resolution', content_base64: pdf });
  const s = await imani.post(`/api/applications/${appId}/submit`, {});
  assert.equal(s.status, 200, JSON.stringify(s.body));

  const r = await rosa.post(`/api/applications/${appId}/notes`, { body: 'Please confirm the local match percentage.' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  noteId = r.body.id;
  for (const who of [imani, rosa, daniel]) {
    const v = await who.get(`/api/applications/${appId}`);
    assert.equal(v.status, 200);
    assert.deepEqual(v.body.notes.map((n) => [n.author, n.body]), [
      ['Imani Flores', 'Still waiting on the county resolution.'], ['Rosa Vega', 'Please confirm the local match percentage.'],
    ]);
  }
  assert.equal(inboxOf('au_imani').length, 1, 'the applicant is told about the new note');
  assert.equal(inboxOf('au_rosa').length, 0, 'the author is not told about her own note');
});

test('someone outside the application can neither see nor add notes', async () => {
  assert.equal((await sam.get(`/api/applications/${appId}`)).status, 404);
  assert.equal((await sam.post(`/api/applications/${appId}/notes`, { body: 'Hello' })).status, 404);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM note WHERE application_id = ?').get(appId).n, 2);
});

test('an empty note is refused and nothing is saved', async () => {
  const r = await rosa.post(`/api/applications/${appId}/notes`, { body: '   ' });
  assert.equal(r.status, 422);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM note WHERE application_id = ?').get(appId).n, 2);
});

test('when the author edits a note, the change is saved and collaborators see it', async () => {
  const r = await rosa.patch(`/api/notes/${noteId}`, { body: 'Please confirm the 20% local match.', revision: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.revision, 2);
  assert.ok(r.body.updated_at);
  const v = await imani.get(`/api/applications/${appId}`);
  assert.equal(v.body.notes.find((n) => n.id === noteId).body, 'Please confirm the 20% local match.');
});

test('a stale edit is refused and the saved note is kept', async () => {
  const r = await rosa.patch(`/api/notes/${noteId}`, { body: 'Overwrite from an old tab', revision: 1 });
  assert.equal(r.status, 409);
  assert.equal(r.body.current_revision, 2);
  assert.equal(app.db.prepare('SELECT body FROM note WHERE id = ?').get(noteId).body, 'Please confirm the 20% local match.');
});

test('only the author can edit a note', async () => {
  const r = await daniel.patch(`/api/notes/${noteId}`, { body: 'Changed by someone else', revision: 2 });
  assert.equal(r.status, 403);
  assert.equal(app.db.prepare('SELECT revision FROM note WHERE id = ?').get(noteId).revision, 2);
});

test('every note action is logged with the person, the outcome and a timestamp', () => {
  const adds = auditRows(app.db, "action = 'note.add' AND entity_id = ?", appId);
  assert.deepEqual(adds.map((r) => [r.actor_id, r.outcome]), [['au_imani', 'ok'], ['au_rosa', 'ok'], ['au_rosa', 'failed']]);
  const edits = auditRows(app.db, "action = 'note.edit' AND (entity_id = ? OR entity_id = ?)", noteId, appId);
  assert.deepEqual(edits.map((r) => [r.actor_id, r.outcome]), [['au_rosa', 'ok'], ['au_rosa', 'failed'], ['au_daniel', 'denied']]);
  const saved = JSON.parse(edits[0].detail);
  assert.deepEqual([saved.from, saved.to], ['Please confirm the local match percentage.', 'Please confirm the 20% local match.'], 'the edit records what changed');
  for (const r of [...adds, ...edits]) {
    assert.ok(r.actor_id, 'each entry names the person');
    assert.ok(!Number.isNaN(Date.parse(r.at)), 'each entry has a timestamp');
  }
  assert.ok(auditRows(app.db, "action = 'application.access' AND outcome = 'denied' AND actor_id = 'au_sam' AND entity_id = ?", appId).length >= 1, 'the outsider\'s attempts are logged');
});
