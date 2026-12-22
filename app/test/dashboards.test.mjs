// STORY-011: each role's dashboard shows the information relevant to it, a person's
// customizations are saved, and every dashboard action is logged with the person.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa;
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
before(async () => {
  app = await startApp();
  rosa = await app.as('au_rosa');
  const set = app.db.prepare('UPDATE document SET due_at = ? WHERE id = ?');
  set.run(inDays(3), 'doc_fy28'); set.run(inDays(60), 'doc_pinehollow'); set.run(inDays(60), 'doc_loop12'); set.run(inDays(60), 'doc_wa07');
  set.run(inDays(2), 'doc_drainage'); // coastal district: outside Rosa's reach
  app.db.prepare("INSERT INTO task (id, document_id, summary, assigned_to, assigned_by, status, due_on, created_at) VALUES ('tk_d1','doc_fy28','Confirm FY28 totals','au_rosa','au_alicia','open',?,?)").run(inDays(1), new Date().toISOString());
});
after(() => app.close());

const ids = (d) => d.widgets.map((w) => w.id);
const widget = (d, id) => d.widgets.find((w) => w.id === id);

test('a grants coordinator sees the coordinator\'s widgets, with their district\'s data', async () => {
  const r = await rosa.get('/api/dashboard');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.role, 'Grants coordinator');
  assert.deepEqual(ids(r.body), ['unread_messages', 'my_tasks', 'my_reviews', 'my_signatures', 'applications_to_review', 'documents_due_soon', 'saved_reports']);
  assert.deepEqual(widget(r.body, 'documents_due_soon').items.map((d) => d.id), ['doc_fy28'], 'only her district, only the next 14 days');
  assert.deepEqual(widget(r.body, 'my_tasks').items.map((t) => [t.summary, t.document]), [['Confirm FY28 totals', 'FY28 district project programming']]);
});

test('other roles see what is relevant to them, and nothing their role does not grant', async () => {
  const imani = await (await app.as('au_imani')).get('/api/dashboard');
  assert.deepEqual(ids(imani.body), ['unread_messages', 'my_tasks', 'my_signatures', 'my_applications'], 'an external partner sees their own work only');
  const priya = await (await app.as('au_priya')).get('/api/dashboard');
  assert.ok(ids(priya.body).includes('payments_to_approve') && ids(priya.body).includes('amendments_in_review'), 'finance sees payments and amendments');
  assert.ok(!ids(priya.body).includes('applications_to_review'));
  const marcus = await (await app.as('au_marcus')).get('/api/dashboard');
  assert.deepEqual(widget(marcus.body, 'documents_due_soon').items.map((d) => d.id), ['doc_drainage'], 'the coastal coordinator sees the coastal document');
  const grace = await (await app.as('au_grace')).get('/api/dashboard');
  assert.ok(ids(grace.body).includes('access_denials'), 'the auditor sees access denials');
  assert.ok(!ids((await rosa.get('/api/dashboard')).body).includes('access_denials'), 'a coordinator does not');
});

test('when the dashboard is customized, the changes are saved', async () => {
  const report = await rosa.post('/api/reports', { name: 'Grants by status', query: { source: 'documents', group_by: ['status'] } });
  await rosa.post('/api/reports', { name: 'Everything', query: { source: 'documents' } });
  const r = await rosa.put('/api/dashboard', { revision: 0, order: ['documents_due_soon', 'my_tasks'], hidden: ['my_reviews', 'my_signatures'], pinned_reports: [report.body.id] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.layout.revision, 1);
  const later = await (await app.as('au_rosa')).get('/api/dashboard'); // a new sign-in
  assert.deepEqual(ids(later.body), ['documents_due_soon', 'my_tasks', 'unread_messages', 'applications_to_review', 'saved_reports']);
  assert.deepEqual(widget(later.body, 'saved_reports').items.map((x) => x.name), ['Grants by status'], 'only the pinned report is shown');
  assert.equal(widget(later.body, 'saved_reports').count, 2);
});

test('a stale or invalid customization is refused, and the saved layout is kept', async () => {
  const stale = await rosa.put('/api/dashboard', { revision: 0, hidden: [] });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.current_revision, 1);
  const cases = [
    [{ revision: 1, hidden: ['payments_to_approve'] }, /not a widget your role has: payments_to_approve/],
    [{ revision: 1, order: ['my_tasks', 'my_tasks'] }, /names something twice/],
    [{ revision: 1, hidden: ['unread_messages', 'my_tasks', 'my_reviews', 'my_signatures', 'applications_to_review', 'documents_due_soon', 'saved_reports'] }, /At least one widget must stay visible/],
    [{ revision: 1, pinned_reports: ['rp_not_mine'] }, /not one of your saved reports/],
    [{ hidden: [] }, /revision is required/],
    [{ revision: 1, order: 'my_tasks' }, /order must be a list/],
  ];
  for (const [body, msg] of cases) {
    const r = await rosa.put('/api/dashboard', body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.match(r.body.message, msg);
  }
  const imani = await app.as('au_imani');
  assert.equal((await imani.put('/api/dashboard', { revision: 0, pinned_reports: [] })).status, 422, 'a role without reports has none to pin');
  const kept = JSON.parse(app.db.prepare("SELECT value FROM user_preference WHERE user_id = 'au_rosa' AND key = 'dashboard'").get().value);
  assert.deepEqual([kept.revision, kept.hidden], [1, ['my_reviews', 'my_signatures']]);
});

test('a widget the role loses disappears, even from a saved layout', async () => {
  app.db.prepare("DELETE FROM role_permission WHERE role_id = 'ro_coord' AND permission = 'report.run'").run();
  const r = await rosa.get('/api/dashboard');
  assert.ok(!ids(r.body).includes('saved_reports'));
  app.db.prepare("INSERT INTO role_permission (role_id, permission) VALUES ('ro_coord', 'report.run')").run();
});

test('every dashboard action is logged with the person and a timestamp', () => {
  const views = auditRows(app.db, "action = 'dashboard.view' AND actor_id = 'au_rosa'");
  assert.ok(views.length >= 4);
  assert.equal(JSON.parse(views[0].detail).role, 'Grants coordinator');
  const custom = auditRows(app.db, "action = 'dashboard.customize'");
  const ok = custom.filter((r) => r.outcome === 'ok');
  assert.deepEqual(ok.map((r) => r.actor_id), ['au_rosa']);
  assert.deepEqual(JSON.parse(ok[0].detail).changes.hidden, { from: [], to: ['my_reviews', 'my_signatures'] }, 'the customization records what changed');
  assert.equal(custom.filter((r) => r.outcome === 'failed').length, 8, 'refused customizations are logged');
  for (const r of [...views, ...custom]) { assert.ok(r.actor_id); assert.ok(!Number.isNaN(Date.parse(r.at))); }
});
