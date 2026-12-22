// STORY-019: an administrator defines a security role with field-level permissions; a person in
// that role is denied restricted fields (hidden ones are not shown anywhere, read-only ones cannot
// be changed); every change to security roles is logged with the timestamp and the admin's id.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, jordan, roleId, tomas;
const DOC = 'doc_pinehollow';
before(async () => { app = await startApp(); jordan = await app.as('au_jordan'); });
after(() => app.close());

test('an administrator defines a new role with field-level permissions', async () => {
  const r = await jordan.post('/api/roles', {
    name: 'Grant clerk', description: 'Keeps grant records current; does not see budgets.',
    permissions: ['document.search', 'document.edit', 'report.run'],
    fields: { document: { budget_total: 'hidden', local_match_pct: 'read', applicant_org: 'edit' } },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  roleId = r.body.id;
  const rules = await jordan.get(`/api/roles/${roleId}/fields`);
  assert.deepEqual(rules.body, { document: { budget_total: 'hidden', local_match_pct: 'read' }, application: {} }, 'edit is the default, so only restrictions are stored');
  const a = await jordan.put('/api/users/au_tomas/role', { role_id: roleId });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  tomas = await app.as('au_tomas');
});

test('a person in the role does not see a hidden field, anywhere', async () => {
  const d = await tomas.get(`/api/documents/${DOC}`);
  assert.equal(d.status, 200);
  assert.ok(!('budget_total' in d.body.data), 'not in the record');
  assert.deepEqual(d.body.hidden_fields, ['budget_total']);
  assert.deepEqual(d.body.readonly_fields, ['local_match_pct']);
  const v = await tomas.get(`/api/documents/${DOC}/versions/1`);
  assert.ok(!('budget_total' in v.body.content), 'not in a version');
  const asked = await tomas.post('/api/reports/run', { query: { source: 'documents', columns: ['title', 'budget_total'] } });
  assert.equal(asked.status, 403, 'not through a report');
  assert.match(asked.body.message, /cannot see: budget_total/);
  const summed = await tomas.post('/api/reports/run', { query: { source: 'documents', group_by: ['status'], measures: [{ fn: 'sum', field: 'budget_total' }] } });
  assert.equal(summed.status, 403, 'not summed either');
  const plain = await tomas.post('/api/reports/run', { query: { source: 'documents' } });
  assert.equal(plain.status, 200);
  assert.ok(!plain.body.columns.includes('budget_total'), 'the default columns leave it out');
  const rosa = await app.as('au_rosa');
  assert.equal((await rosa.get(`/api/documents/${DOC}`)).body.data.budget_total, 1250000, 'other roles are unaffected');
});

test('a person in the role is denied changing a restricted field, but may change the others', async () => {
  const ro = await tomas.patch(`/api/documents/${DOC}`, { data: { local_match_pct: 50 } });
  assert.equal(ro.status, 403);
  assert.match(ro.body.message, /cannot change: local_match_pct/);
  const hidden = await tomas.patch(`/api/documents/${DOC}`, { data: { budget_total: 1 } });
  assert.equal(hidden.status, 403);
  const ok = await tomas.patch(`/api/documents/${DOC}`, { data: { applicant_org: 'Pine Hollow County Road Dept.' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const raw = JSON.parse(app.db.prepare('SELECT data FROM document WHERE id = ?').get(DOC).data);
  assert.deepEqual([raw.local_match_pct, raw.budget_total, raw.applicant_org], [20, 1250000, 'Pine Hollow County Road Dept.'], 'the restricted values were untouched');
});

test('the administrator changes the role\'s field rules, and access follows', async () => {
  const r = await jordan.put(`/api/roles/${roleId}/fields`, { fields: { document: { budget_total: 'read' } } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.document, { budget_total: 'read' });
  const d = await tomas.get(`/api/documents/${DOC}`);
  assert.equal(d.body.data.budget_total, 1250000, 'now visible');
  assert.equal((await tomas.patch(`/api/documents/${DOC}`, { data: { local_match_pct: 30 } })).status, 200, 'no longer read-only');
});

test('a role that does not validate is not saved', async () => {
  const cases = [
    [{ name: 'Bad access', permissions: [], fields: { document: { budget_total: 'maybe' } } }, 422, /must be hidden, read or edit/],
    [{ name: 'Bad entity', permissions: [], fields: { payroll: { salary: 'hidden' } } }, 422, /Unknown entity/],
    [{ name: 'Bad field', permissions: [], fields: { document: { 'Budget Total!': 'hidden' } } }, 422, /Bad field name/],
    [{ name: 'Grant clerk', permissions: [] }, 409, /already exists/],
  ];
  for (const [body, status, msg] of cases) {
    const r = await jordan.post('/api/roles', body);
    assert.equal(r.status, status, JSON.stringify(body));
    assert.match(r.body.message, msg);
  }
  assert.equal((await jordan.put(`/api/roles/${roleId}/fields`, { fields: { document: { title: 'secret' } } })).status, 422);
  const rosa = await app.as('au_rosa');
  assert.equal((await rosa.put(`/api/roles/${roleId}/fields`, { fields: {} })).status, 403, 'only administrators configure security');
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM role WHERE name IN ('Bad access','Bad entity','Bad field')").get().n, 0);
});

test('every change to security roles is logged with the timestamp and the admin id', () => {
  const create = auditRows(app.db, "action = 'role.create' AND outcome = 'ok' AND entity_id = ?", roleId);
  assert.equal(create.length, 1);
  assert.equal(JSON.parse(create[0].detail).admin_id, 'au_jordan');
  assert.deepEqual(JSON.parse(create[0].detail).fields, [{ entity: 'document', field: 'budget_total', access: 'hidden' }, { entity: 'document', field: 'local_match_pct', access: 'read' }]);
  const change = auditRows(app.db, "action = 'security.fields' AND outcome = 'ok' AND entity_id = ?", roleId);
  assert.equal(change.length, 1);
  const d = JSON.parse(change[0].detail);
  assert.equal(d.admin_id, 'au_jordan');
  assert.equal(d.before.length, 2, 'before');
  assert.deepEqual(d.after, [{ entity: 'document', field: 'budget_total', access: 'read' }], 'and after');
  assert.ok(auditRows(app.db, "action = 'role.assign' AND entity_id = 'au_tomas'").length >= 1, 'the assignment is logged');
  for (const r of [...create, ...change]) assert.ok(!Number.isNaN(Date.parse(r.at)));
  const blocked = auditRows(app.db, "action = 'field.blocked' AND actor_id = 'au_tomas'");
  assert.ok(blocked.length >= 4, 'each denied field access is logged: two edits, two reports');
  assert.ok(blocked.some((r) => JSON.parse(r.detail).via === 'report'));
});
