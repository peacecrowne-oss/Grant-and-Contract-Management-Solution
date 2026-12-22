// Security configuration: TxDOT's structure for data segregation (STORY-013), field-level
// permissions per role (STORY-019) and the statuses external users see (STORY-020).
// Every change is audited with the administrator's id, the time, and before and after.
import { newId, one, all, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, bad, notFound, str, userById, publicUser } from './core.mjs';
import { DOCUMENT_TYPES, STATUSES } from './documents.mjs';

const failed = (db, actor, action, err, detail = {}) => {
  if (err instanceof AppError && err.status !== 401 && err.status !== 403) audit(db, { actor, action, outcome: 'failed', detail: { ...detail, reason: err.message } });
};

// ---------- structure ----------
const KIND_PARENT = { agency: [null], district: ['agency'], division: ['agency'], office: ['district', 'division'] };

export function listSegments(db) {
  return all(db, `SELECT s.*, (SELECT COUNT(*) FROM app_user u WHERE u.org_segment_id = s.id) people,
    (SELECT COUNT(*) FROM document d WHERE d.org_segment_id = s.id) documents FROM org_segment s ORDER BY s.kind = 'agency' DESC, s.name`);
}

export function createSegment(db, actor, body) {
  requirePerm(db, actor, 'segment.manage');
  try {
    const name = str(body, 'name', { max: 120 });
    const kind = str(body, 'kind', { max: 20 });
    if (!(kind in KIND_PARENT)) throw bad('kind must be agency, district, division or office', { field: 'kind' });
    const parentId = body.parent_id || null;
    return tx(db, () => {
      const parent = parentId ? one(db, 'SELECT * FROM org_segment WHERE id = ?', parentId) : null;
      if (parentId && !parent) throw bad('Unknown parent', { field: 'parent_id' });
      if (!KIND_PARENT[kind].includes(parent ? parent.kind : null)) throw bad(`A ${kind} must sit under ${KIND_PARENT[kind].map((k) => k || 'nothing').join(' or ')}`, { field: 'parent_id' });
      if (one(db, 'SELECT id FROM org_segment WHERE name = ? AND IFNULL(parent_id, \'\') = IFNULL(?, \'\')', name, parentId)) throw bad(`${name} already exists there`, { field: 'name' });
      const id = newId('os');
      run(db, 'INSERT INTO org_segment (id, name, kind, parent_id) VALUES (?,?,?,?)', id, name, kind, parentId);
      audit(db, { actor, action: 'segment.create', entity: 'org_segment', entityId: id, detail: { name, kind, parent_id: parentId } });
      return one(db, 'SELECT * FROM org_segment WHERE id = ?', id);
    });
  } catch (err) { failed(db, actor, 'segment.create', err, { body }); throw err; }
}

export function assignSegment(db, actor, userId, body) {
  requirePerm(db, actor, 'segment.manage');
  try {
    const segId = str(body, 'org_segment_id', { max: 40 });
    return tx(db, () => {
      const u = userById(db, userId);
      if (!u) throw notFound('User');
      if (!one(db, 'SELECT id FROM org_segment WHERE id = ?', segId)) throw bad('Unknown district or division', { field: 'org_segment_id' });
      run(db, 'UPDATE app_user SET org_segment_id = ? WHERE id = ?', segId, userId);
      audit(db, { actor, action: 'segment.assign', entity: 'app_user', entityId: userId, detail: { from: u.org_segment_id, to: segId } });
      return publicUser(db, userById(db, userId));
    });
  } catch (err) { failed(db, actor, 'segment.assign', err, { userId }); throw err; }
}

// ---------- field-level permissions ----------
export const FIELD_ENTITIES = ['document', 'application'];
const ACCESS = ['hidden', 'read', 'edit'];

export function checkFieldRules(rules) {
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) throw bad('fields must map entity to { field: access }', { field: 'fields' });
  const out = [];
  for (const [entity, fields] of Object.entries(rules)) {
    if (!FIELD_ENTITIES.includes(entity)) throw bad(`Unknown entity for field rules: ${entity}`, { field: 'fields' });
    if (!fields || typeof fields !== 'object') throw bad(`Rules for ${entity} must be an object`, { field: 'fields' });
    for (const [field, access] of Object.entries(fields)) {
      if (!/^[a-z][a-z0-9_]{0,59}$/.test(field)) throw bad(`Bad field name: ${field}`, { field: 'fields' });
      if (!ACCESS.includes(access)) throw bad(`Access for ${field} must be hidden, read or edit`, { field: 'fields' });
      out.push({ entity, field, access });
    }
  }
  return out;
}

export function writeFieldRules(db, roleId, rules) {
  run(db, 'DELETE FROM field_permission WHERE role_id = ?', roleId);
  // 'edit' is the default, so only restrictions are stored.
  for (const r of rules.filter((x) => x.access !== 'edit')) run(db, 'INSERT INTO field_permission (role_id, entity, field, access) VALUES (?,?,?,?)', roleId, r.entity, r.field, r.access);
}

export function getFieldRules(db, actor, roleId) {
  requirePerm(db, actor, 'security.configure');
  if (!one(db, 'SELECT id FROM role WHERE id = ?', roleId)) throw notFound('Role');
  const out = {}; for (const e of FIELD_ENTITIES) out[e] = {};
  for (const r of all(db, 'SELECT * FROM field_permission WHERE role_id = ?', roleId)) out[r.entity][r.field] = r.access;
  return out;
}

export function setFieldRules(db, actor, roleId, body) {
  requirePerm(db, actor, 'security.configure');
  try {
    const rules = checkFieldRules(body.fields);
    return tx(db, () => {
      if (!one(db, 'SELECT id FROM role WHERE id = ?', roleId)) throw notFound('Role');
      const before = all(db, 'SELECT entity, field, access FROM field_permission WHERE role_id = ?', roleId);
      writeFieldRules(db, roleId, rules);
      audit(db, { actor, action: 'security.fields', entity: 'role', entityId: roleId, detail: { admin_id: actor.id, before, after: rules.filter((x) => x.access !== 'edit') } });
      return getFieldRules(db, actor, roleId);
    });
  } catch (err) { failed(db, actor, 'security.fields', err, { roleId }); throw err; }
}

// ---------- statuses external users see ----------
export function listExternalStatuses(db) {
  return all(db, 'SELECT * FROM external_status ORDER BY document_type, status').map((r) => ({ ...r, visible: !!r.visible }));
}

export function viewExternalStatuses(db, actor) {
  requirePerm(db, actor, 'security.configure');
  return listExternalStatuses(db);
}

export function setExternalStatuses(db, actor, body) {
  requirePerm(db, actor, 'security.configure');
  try {
    const type = str(body, 'document_type', { max: 40 });
    if (type !== '*' && !DOCUMENT_TYPES.includes(type)) throw bad('Unknown document type', { field: 'document_type' });
    if (!Array.isArray(body.statuses) || !body.statuses.length) throw bad('statuses must be a list', { field: 'statuses' });
    const rows = body.statuses.map((s) => {
      if (!STATUSES.includes(s.status)) throw bad(`Unknown status: ${s.status}`, { field: 'statuses' });
      const label = s.label == null ? null : String(s.label).trim().slice(0, 60);
      return { status: s.status, label: label || null, visible: s.visible === false ? 0 : 1 };
    });
    return tx(db, () => {
      const before = all(db, 'SELECT status, label, visible FROM external_status WHERE document_type = ?', type);
      for (const r of rows) run(db, `INSERT INTO external_status (document_type, status, label, visible) VALUES (?,?,?,?)
        ON CONFLICT (document_type, status) DO UPDATE SET label = excluded.label, visible = excluded.visible`, type, r.status, r.label, r.visible);
      audit(db, { actor, action: 'security.external_status', detail: { admin_id: actor.id, document_type: type, before, after: rows } });
      return listExternalStatuses(db).filter((r) => r.document_type === type);
    });
  } catch (err) { failed(db, actor, 'security.external_status', err); throw err; }
}
