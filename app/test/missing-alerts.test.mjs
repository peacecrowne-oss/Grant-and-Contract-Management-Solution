// STORY-023: when a required document is missing and its deadline approaches, the people
// responsible are alerted (once per stage, however often the check runs); when everything is
// attached, no alert is sent; each alert sent is logged with the person and a timestamp.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';
import { startAlertSchedule } from '../server.mjs';

let app, rosa, imani, appDoc;
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
const openedAt = (id, days) => app.db.prepare('UPDATE document SET opened_at = ? WHERE id = ?').run(daysAgo(days), id);
const alertsTo = (user, like = '%') => app.db.prepare("SELECT * FROM message WHERE recipient_id = ? AND kind = 'missing_document' AND subject LIKE ? ORDER BY sent_at").all(user, like);
const pdf = Buffer.from('%PDF-1.4\n% resolution\n').toString('base64');

before(async () => {
  app = await startApp();
  [rosa, imani] = await Promise.all([app.as('au_rosa'), app.as('au_imani')]);
  // A grant that came from an application with its County resolution attached.
  const a = (await imani.post('/api/applications', { form: { project_title: 'Aspen Road shoulders', applicant_org: 'Pine Hollow County', contact_email: 'imani.flores@example.com', project_description: 'Widen shoulders' } })).body.id;
  await imani.put(`/api/applications/${a}/budget`, { lines: [{ category: 'construction', source: 'state', amount: 40000 }] });
  await imani.post(`/api/applications/${a}/attachments`, { file_name: 'r.pdf', kind: 'County resolution', content_base64: pdf });
  appDoc = (await imani.post(`/api/applications/${a}/submit`, {})).body.document_id;
});
after(() => app.close());

test('a missing required document with its deadline approaching sends an alert to the owner', async () => {
  openedAt('doc_loop12', 12); // Performance bond: 14 days, alert 3 days before -> due in 2 days
  openedAt('doc_pinehollow', 8); // County resolution: 10 days, alert 3 before -> due in 2 days
  const r = await rosa.post('/api/deadlines/alerts', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.failures.length, 0);
  assert.deepEqual(alertsTo('au_rosa').map((m) => m.subject.replace(/ for .*/, '')).sort(), ['Due soon: County resolution', 'Due soon: Performance bond']);
  assert.match(alertsTo('au_rosa', '%Performance bond%')[0].body, /Required by \d{4}-\d{2}-\d{2}/);
});

test('when all required documents are submitted, no alert is sent', async () => {
  openedAt(appDoc, 8); // same window as Pine Hollow, but its County resolution came with the application
  const r = await rosa.post('/api/deadlines/alerts', {});
  assert.equal(r.status, 200);
  const forAppDoc = app.db.prepare("SELECT COUNT(*) n FROM message WHERE document_id = ? AND kind = 'missing_document'").get(appDoc).n;
  assert.equal(forAppDoc, 0, 'nothing for the complete document');
  assert.equal(alertsTo('au_imani').length, 0, 'and nothing to its applicant');
});

test('running the check again does not repeat an alert', async () => {
  const before = alertsTo('au_rosa').length;
  const r = await rosa.post('/api/deadlines/alerts', {});
  assert.equal(r.body.alerts_sent, 0);
  assert.ok(r.body.already_sent >= 2);
  assert.equal(alertsTo('au_rosa').length, before);
});

test('when the deadline passes, a second, overdue alert goes out once', async () => {
  openedAt('doc_loop12', 20);
  await rosa.post('/api/deadlines/alerts', {});
  await rosa.post('/api/deadlines/alerts', {});
  assert.equal(alertsTo('au_rosa', 'Overdue: Performance bond%').length, 1);
});

test('documents outside the alert window, or no longer active, get nothing', async () => {
  openedAt('doc_pinehollow', 1); // due in 9 days; alerts start 3 days before
  app.db.prepare("UPDATE document SET status = 'executed' WHERE id = 'doc_loop12'").run();
  const before = app.db.prepare("SELECT COUNT(*) n FROM message WHERE kind = 'missing_document'").get().n;
  const r = await rosa.post('/api/deadlines/alerts', {});
  assert.equal(r.body.alerts_sent, 0);
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM message WHERE kind = 'missing_document'").get().n, before);
});

test('the server runs the check on its own schedule', async () => {
  openedAt('doc_fy28', 0);
  app.db.prepare("INSERT INTO submission_deadline (id, document_type, required_document, days_after_open, alert_days_before, set_by, set_at) VALUES ('sd_fy','project_programming','District sign-off',2,2,'au_rosa',?)").run(new Date().toISOString());
  const errors = [];
  const t = startAlertSchedule(app.db, { error: (...a) => errors.push(a) }, 25);
  await new Promise((r) => setTimeout(r, 120));
  clearInterval(t);
  assert.deepEqual(errors, []);
  assert.equal(alertsTo('au_rosa', 'Due soon: District sign-off%').length, 1, 'sent once, though the check ran several times');
});

test('only coordinators can run the check by hand', async () => {
  const daniel = await app.as('au_daniel');
  assert.equal((await daniel.post('/api/deadlines/alerts', {})).status, 403);
});

test('each alert sent is logged with the recipient and a timestamp', () => {
  const rows = auditRows(app.db, "action = 'alert.missing_document'");
  assert.equal(rows.filter((r) => r.outcome === 'ok').length, 4, 'two due-soon, one overdue, one from the schedule');
  for (const r of rows) {
    const d = JSON.parse(r.detail);
    assert.equal(d.recipient_id, 'au_rosa');
    assert.ok(d.required_document && d.due_at && d.stage);
    assert.ok(!Number.isNaN(Date.parse(r.at)));
  }
  assert.ok(rows.some((r) => r.actor_id === 'au_rosa'), 'a manual run names who ran it');
  assert.ok(rows.some((r) => r.actor_id === null), 'a scheduled run is the system');
  assert.equal(auditRows(app.db, "action = 'access.deadline.manage' AND outcome = 'denied' AND actor_id = 'au_daniel'").length, 1);
});
