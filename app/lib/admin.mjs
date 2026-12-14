// Roles, permissions and role assignments (STORY-028), plus reading the audit trail.
import { newId, one, all, run, tx } from './db.mjs';
import { AppError, PERMISSIONS, audit, requirePerm, bad, notFound, conflict, str, publicUser, userById } from './core.mjs';
import { checkFieldRules, writeFieldRules } from './security.mjs';

function checkPerms(list) {
  if (!Array.isArray(list)) throw bad('permissions must be a list', { field: 'permissions' });
  const unknown = list.filter((p) => !(p in PERMISSIONS));
  if (unknown.length) throw bad(`Unknown permission: ${unknown.join(', ')}`, { field: 'permissions' });
  return [...new Set(list)];
}

// A failed admin action is recorded after its transaction rolls back, so the record survives.
function recordFailure(db, actor, action, err, detail) {
  if (err instanceof AppError && err.status !== 401 && err.status !== 403) audit(db, { actor, action, outcome: 'failed', detail: { ...detail, reason: err.message } });
}

export function listRoles(db, actor) {
  requirePerm(db, actor, 'role.manage');
  return all(db, 'SELECT * FROM role ORDER BY name').map((r) => ({
    ...r,
    permissions: all(db, 'SELECT permission FROM role_permission WHERE role_id = ? ORDER BY permission', r.id).map((x) => x.permission),
    users: all(db, 'SELECT id, name FROM app_user WHERE role_id = ? ORDER BY name', r.id),
  }));
}

const managersAfter = (db) => one(db, `SELECT COUNT(*) n FROM app_user u JOIN role_permission p ON p.role_id = u.role_id AND p.permission = 'role.manage'`).n;

export function createRole(db, actor, body) {
  requirePerm(db, actor, 'role.manage');
  try {
    const name = str(body, 'name', { max: 80 });
    const description = str(body, 'description', { max: 300, required: false }) || '';
    const perms = checkPerms(body.permissions || []);
    // A new role may carry field-level rules from the start (STORY-019).
    const fields = body.fields ? checkFieldRules(body.fields) : [];
    return tx(db, () => {
      if (one(db, 'SELECT id FROM role WHERE name = ?', name)) throw conflict(`A role named ${name} already exists`);
      const id = newId('ro');
      run(db, 'INSERT INTO role (id, name, description) VALUES (?,?,?)', id, name, description);
      for (const p of perms) run(db, 'INSERT INTO role_permission (role_id, permission) VALUES (?,?)', id, p);
      writeFieldRules(db, id, fields);
      audit(db, { actor, action: 'role.create', entity: 'role', entityId: id, detail: { admin_id: actor.id, name, permissions: perms, fields: fields.filter((f) => f.access !== 'edit') } });
      return { id, name, description, permissions: perms, fields };
    });
  } catch (err) { recordFailure(db, actor, 'role.create', err, { body }); throw err; }
}

export function setRolePermissions(db, actor, roleId, body) {
  requirePerm(db, actor, 'role.manage');
  try {
    const perms = checkPerms(body.permissions);
    return tx(db, () => {
      const role = one(db, 'SELECT * FROM role WHERE id = ?', roleId);
      if (!role) throw notFound('Role');
      const before = all(db, 'SELECT permission FROM role_permission WHERE role_id = ?', roleId).map((r) => r.permission);
      run(db, 'DELETE FROM role_permission WHERE role_id = ?', roleId);
      for (const p of perms) run(db, 'INSERT INTO role_permission (role_id, permission) VALUES (?,?)', roleId, p);
      if (managersAfter(db) === 0) throw conflict('That would leave nobody able to manage roles');
      audit(db, { actor, action: 'role.permissions', entity: 'role', entityId: roleId, detail: { before, after: perms } });
      return { id: roleId, name: role.name, permissions: perms };
    });
  } catch (err) { recordFailure(db, actor, 'role.permissions', err, { roleId }); throw err; }
}

export function assignRole(db, actor, userId, body) {
  requirePerm(db, actor, 'role.manage');
  try {
    const roleId = str(body, 'role_id', { max: 40 });
    return tx(db, () => {
      const target = userById(db, userId);
      if (!target) throw notFound('User');
      if (!one(db, 'SELECT id FROM role WHERE id = ?', roleId)) throw notFound('Role');
      run(db, 'UPDATE app_user SET role_id = ? WHERE id = ?', roleId, userId);
      if (managersAfter(db) === 0) throw conflict('That would leave nobody able to manage roles');
      audit(db, { actor, action: 'role.assign', entity: 'app_user', entityId: userId, detail: { from: target.role_id, to: roleId } });
      return publicUser(db, userById(db, userId));
    });
  } catch (err) { recordFailure(db, actor, 'role.assign', err, { userId, body }); throw err; }
}

export function listUsers(db) {
  return all(db, 'SELECT * FROM app_user ORDER BY name').map((u) => publicUser(db, u));
}

export function readAudit(db, actor, q) {
  requirePerm(db, actor, 'audit.read');
  const where = []; const p = [];
  if (q.document_id) { where.push('a.document_id = ?'); p.push(q.document_id); }
  if (q.action) { where.push('a.action LIKE ?'); p.push(q.action + '%'); }
  if (q.outcome) { where.push('a.outcome = ?'); p.push(q.outcome); }
  if (q.actor_id) { where.push('a.actor_id = ?'); p.push(q.actor_id); }
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 100, 1), 500);
  return all(db, `SELECT a.*, u.name actor_name FROM audit_event a LEFT JOIN app_user u ON u.id = a.actor_id
                  ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.at DESC, a.rowid DESC LIMIT ${limit}`, ...p)
    .map((r) => ({ ...r, detail: JSON.parse(r.detail) }));
}
