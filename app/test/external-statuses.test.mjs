// STORY-020: external users see only a limited set of statuses on their documents; an
// administrator configures which statuses they see and how they are worded; each configuration
// change is logged with the admin's id and a timestamp.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, jordan, imani, rosa, appId, docId;
const pdf = Buffer.from('%PDF-1.4\n% resolution\n').toString('base64');

before(async () => {
  app = await startApp();
  [jordan, imani, rosa] = await Promise.all([app.as('au_jordan'), app.as('au_imani'), app.as('au_rosa')]);
  appId = (await imani.post('/api/applications', { form: { project_title: 'Willow Creek crossing', applicant_org: 'Pine Hollow County', contact_email: 'imani.flores@example.com', project_description: 'Low-water crossing' } })).body.id;
  await imani.put(`/api/applications/${appId}/budget`, { lines: [{ category: 'construction', source: 'state', amount: 90000 }] });
  await imani.post(`/api/applications/${appId}/attachments`, { file_name: 'r.pdf', kind: 'County resolution', content_base64: pdf });
  docId = (await imani.post(`/api/applications/${appId}/submit`, {})).body.document_id;
});
after(() => app.close());

const setStatus = (s) => app.db.prepare('UPDATE document SET status = ? WHERE id = ?').run(s, docId);
const externalView = async () => (await imani.get(`/api/applications/${appId}`)).body.document_status;

test('an external user sees the limited, plain-language status, not the internal one', async () => {
  setStatus('approved');
  assert.equal(await externalView(), 'Under review', 'internal approval is not revealed before signature');
  assert.equal((await rosa.get(`/api/applications/${appId}`)).body.document_status, 'approved', 'staff see the real status');
  const list = await imani.get('/api/applications');
  assert.deepEqual(list.body.statuses, ['saved', 'submitted'], 'an external user can filter only by the statuses that apply to them');
  const filtered = await imani.get('/api/applications?status=approved');
  assert.equal(filtered.status, 422);
});

test('an administrator restricts and rewords the statuses external users see', async () => {
  const r = await jordan.put('/api/security/external-statuses', { document_type: 'grant', statuses: [{ status: 'draft', label: 'Received' }, { status: 'in_review', visible: false }, { status: 'approved', visible: false }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.map((s) => [s.status, s.label, s.visible]), [['approved', null, false], ['draft', 'Received', true], ['in_review', null, false]]);
  setStatus('draft');
  assert.equal(await externalView(), 'Received');
  setStatus('in_review');
  assert.equal(await externalView(), 'In progress', 'a hidden status is not revealed by its name either');
  setStatus('approved');
  assert.equal(await externalView(), 'In progress');
  setStatus('executed');
  assert.equal(await externalView(), 'Executed', 'statuses not configured for grants fall back to the agency-wide wording');
  const all = await jordan.get('/api/security/external-statuses');
  assert.ok(all.body.some((s) => s.document_type === '*' && s.status === 'in_review'), 'the agency-wide defaults are still there');
});

test('a configuration that does not validate is refused, and nothing changes', async () => {
  const before = app.db.prepare('SELECT COUNT(*) n FROM external_status').get().n;
  const cases = [
    [{ document_type: 'grant', statuses: [{ status: 'lost_in_mail' }] }, /Unknown status: lost_in_mail/],
    [{ document_type: 'spaceship', statuses: [{ status: 'draft' }] }, /Unknown document type/],
    [{ document_type: 'grant', statuses: [] }, /statuses must be a list/],
    [{ statuses: [{ status: 'draft' }] }, /document_type is required/],
  ];
  for (const [body, msg] of cases) {
    const r = await jordan.put('/api/security/external-statuses', body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.match(r.body.message, msg);
  }
  assert.equal((await rosa.put('/api/security/external-statuses', { document_type: 'grant', statuses: [{ status: 'draft', label: 'x' }] })).status, 403, 'only administrators configure it');
  assert.equal((await imani.get('/api/security/external-statuses')).status, 403, 'external users cannot read the configuration');
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM external_status').get().n, before);
});

test('each change to status configuration is logged with the admin id and a timestamp', () => {
  const rows = auditRows(app.db, "action = 'security.external_status'");
  const ok = rows.filter((r) => r.outcome === 'ok');
  assert.equal(ok.length, 1);
  const d = JSON.parse(ok[0].detail);
  assert.deepEqual([ok[0].actor_id, d.admin_id, d.document_type], ['au_jordan', 'au_jordan', 'grant']);
  assert.deepEqual(d.before, [], 'before: nothing grant-specific');
  assert.equal(d.after.length, 3, 'after: the three rules');
  assert.equal(rows.filter((r) => r.outcome === 'failed').length, 4, 'refused changes are logged');
  for (const r of rows) assert.ok(!Number.isNaN(Date.parse(r.at)));
  assert.equal(auditRows(app.db, "action = 'access.security.configure' AND outcome = 'denied' AND actor_id = 'au_rosa'").length, 1);
});
