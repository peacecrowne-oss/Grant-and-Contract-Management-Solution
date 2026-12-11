// STORY-004: tasks for document building, assigned to others, who are notified; assignments logged.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa;
before(async () => { app = await startApp(); rosa = await app.as('au_rosa'); });
after(() => app.close());

test('a task on a document is assigned to another user, who is notified', async () => {
  const r = await rosa.post('/api/documents/doc_pinehollow/tasks', { summary: 'Attach the county resolution', assigned_to: 'au_imani', due_on: '2026-12-15' });
  assert.equal(r.status, 201);
  assert.equal(r.body.assignee, 'Imani Flores');
  assert.equal(r.body.notified, true);
  const imani = await app.as('au_imani');
  const inbox = await imani.get('/api/messages');
  assert.equal(inbox.body.length, 1);
  assert.match(inbox.body[0].subject, /New task on Pine Hollow/);
  const mine = await imani.get('/api/tasks/mine');
  assert.deepEqual(mine.body.map((t) => t.summary), ['Attach the county resolution']);
});

test('the assignee updates the task, and the assigner hears when it is done', async () => {
  const imani = await app.as('au_imani');
  const [t] = (await imani.get('/api/tasks/mine')).body;
  assert.equal((await imani.patch(`/api/tasks/${t.id}`, { status: 'done' })).status, 200);
  const inbox = await rosa.get('/api/messages');
  assert.ok(inbox.body.some((m) => m.subject === 'Task done'));
  const sam = await app.as('au_sam');
  assert.equal((await sam.patch(`/api/tasks/${t.id}`, { status: 'open' })).status, 403, 'someone else cannot change it');
});

test('reassigning notifies the new assignee once, even when retried', async () => {
  const t = await rosa.post('/api/documents/doc_loop12/tasks', { summary: 'Check the bid tab', assigned_to: 'au_priya' });
  const h = { 'Idempotency-Key': 'reassign-bidtab' };
  await rosa.post(`/api/tasks/${t.body.id}/assign`, { assigned_to: 'au_tomas' }, h);
  await rosa.post(`/api/tasks/${t.body.id}/assign`, { assigned_to: 'au_tomas' }, h);
  const n = app.db.prepare("SELECT COUNT(*) n FROM message WHERE recipient_id = 'au_tomas' AND body = 'Check the bid tab'").get().n;
  assert.equal(n, 1);
});

test('task creation that fails is refused and logged', async () => {
  const noOne = await rosa.post('/api/documents/doc_pinehollow/tasks', { summary: 'Orphan', assigned_to: 'au_nobody' });
  assert.equal(noOne.status, 422);
  const noSummary = await rosa.post('/api/documents/doc_pinehollow/tasks', { assigned_to: 'au_priya' });
  assert.equal(noSummary.status, 422);
  assert.equal((await rosa.post('/api/documents/doc_nope/tasks', { summary: 'x', assigned_to: 'au_priya' })).status, 404);
  assert.equal(auditRows(app.db, "action = 'task.assign' AND outcome = 'failed'").length, 2);
  const daniel = await app.as('au_daniel');
  assert.equal((await daniel.post('/api/documents/doc_pinehollow/tasks', { summary: 'x', assigned_to: 'au_priya' })).status, 403);
});

test('if the assignment notice cannot be sent, the task is not assigned', async () => {
  app.db.exec(`CREATE TRIGGER notices_down BEFORE INSERT ON message BEGIN SELECT RAISE(ABORT, 'message store unavailable'); END;`);
  try {
    const r = await rosa.post('/api/documents/doc_wa07/tasks', { summary: 'Silent task', assigned_to: 'au_priya' });
    assert.equal(r.status, 500);
  } finally { app.db.exec('DROP TRIGGER notices_down'); }
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM task WHERE summary = 'Silent task'").get().n, 0);
});

test('every task assignment is logged with a timestamp', () => {
  const rows = auditRows(app.db, "action = 'task.assign' AND outcome = 'ok'");
  assert.equal(rows.length, 3);
  assert.ok(rows.every((a) => a.at && !Number.isNaN(Date.parse(a.at)) && a.actor_id === 'au_rosa' && JSON.parse(a.detail).assigned_to));
});
