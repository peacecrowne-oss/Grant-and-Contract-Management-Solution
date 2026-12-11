// STORY-028: role-based access control, with every role assignment and access attempt logged.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app;
before(async () => { app = await startApp(); });
after(() => app.close());

test('an administrator defines a role, and access follows it', async () => {
  const admin = await app.as('au_jordan');
  const made = await admin.post('/api/roles', { name: 'Report reader', description: 'Reads only', permissions: ['document.search'] });
  assert.equal(made.status, 201);
  const assigned = await admin.put('/api/users/au_grace/role', { role_id: made.body.id });
  assert.equal(assigned.status, 200);
  assert.deepEqual(assigned.body.permissions, ['document.search']);
  const grace = await app.as('au_grace');
  assert.equal((await grace.get('/api/documents')).status, 200);
  assert.equal((await grace.get('/api/audit')).status, 403, 'audit.read was removed with the old role');
  // and granting it back restores access
  await admin.put(`/api/roles/${made.body.id}/permissions`, { permissions: ['document.search', 'audit.read'] });
  assert.equal((await grace.get('/api/audit')).status, 200);
});

test('a user without the role is denied a sensitive action, and the attempt is logged', async () => {
  const daniel = await app.as('au_daniel'); // compliance reviewer: cannot manage roles or initiate documents
  const r1 = await daniel.post('/api/roles', { name: 'Sneaky', permissions: ['role.manage'] });
  assert.equal(r1.status, 403);
  const r2 = await daniel.put('/api/users/au_daniel/role', { role_id: 'ro_admin' });
  assert.equal(r2.status, 403);
  const r3 = await daniel.post('/api/documents', { title: 'x', document_type: 'grant', org_segment_id: 'os_central' });
  assert.equal(r3.status, 403);
  const denied = auditRows(app.db, "actor_id = 'au_daniel' AND outcome = 'denied'");
  assert.deepEqual(denied.map((a) => a.action), ['access.role.manage', 'access.role.manage', 'access.document.create']);
  assert.equal(app.db.prepare("SELECT role_id FROM app_user WHERE id = 'au_daniel'").get().role_id, 'ro_compliance');
});

test('allowed access attempts and role assignments are logged too', async () => {
  const admin = await app.as('au_jordan');
  await admin.put('/api/users/au_tomas/role', { role_id: 'ro_finance' });
  const a = auditRows(app.db, "action = 'role.assign' AND entity_id = 'au_tomas'");
  assert.equal(a.length, 1);
  assert.deepEqual(JSON.parse(a[0].detail), { from: 'ro_legal', to: 'ro_finance' });
  assert.ok(auditRows(app.db, "actor_id = 'au_jordan' AND action = 'access.role.manage' AND outcome = 'allowed'").length >= 1);
  await admin.put('/api/users/au_tomas/role', { role_id: 'ro_legal' });
});

test('a role assignment that fails is refused, changes nothing, and is logged', async () => {
  const admin = await app.as('au_jordan');
  const unknownRole = await admin.put('/api/users/au_priya/role', { role_id: 'ro_nope' });
  assert.equal(unknownRole.status, 404);
  const lastAdmin = await admin.put('/api/users/au_jordan/role', { role_id: 'ro_finance' });
  assert.equal(lastAdmin.status, 409, 'nobody would be left to manage roles');
  assert.equal(app.db.prepare("SELECT role_id FROM app_user WHERE id = 'au_jordan'").get().role_id, 'ro_admin');
  const failed = auditRows(app.db, "action = 'role.assign' AND outcome = 'failed'");
  assert.equal(failed.length, 2);
  const badPerm = await admin.post('/api/roles', { name: 'Odd', permissions: ['launch.rockets'] });
  assert.equal(badPerm.status, 422);
});

test('if the audit trail cannot be written, the action does not happen', async () => {
  const admin = await app.as('au_jordan');
  app.db.exec(`CREATE TRIGGER audit_down BEFORE INSERT ON audit_event WHEN NEW.action = 'role.create' BEGIN SELECT RAISE(ABORT, 'audit store unavailable'); END;`);
  try {
    const r = await admin.post('/api/roles', { name: 'Unlogged role', permissions: [] });
    assert.equal(r.status, 500);
    assert.equal(app.db.prepare("SELECT COUNT(*) n FROM role WHERE name = 'Unlogged role'").get().n, 0, 'no role without its audit record');
  } finally { app.db.exec('DROP TRIGGER audit_down'); }
  assert.match(app.errors.join('\n'), /audit store unavailable/);
});

test('the audit trail cannot be edited or deleted', () => {
  assert.throws(() => app.db.exec("UPDATE audit_event SET action = 'x'"), /append-only/);
  assert.throws(() => app.db.exec('DELETE FROM audit_event'), /append-only/);
});

test('signed-out requests are refused', async () => {
  const anon = await app.as(null);
  assert.equal((await anon.get('/api/documents')).status, 401);
});
