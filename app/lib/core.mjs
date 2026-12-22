// The trust spine: errors, the audit trail, and role-based access control (STORY-028).
import { newId, nowIso, one, all, run } from './db.mjs';

export class AppError extends Error {
  constructor(status, code, message, extra = {}) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
export const bad = (msg, extra) => new AppError(422, 'invalid', msg, extra);
export const notFound = (what) => new AppError(404, 'not_found', `${what} not found`);
export const conflict = (msg, extra) => new AppError(409, 'conflict', msg, extra);

// Every permission the system checks. A role grants a subset; the administrator role grants all.
export const PERMISSIONS = {
  'document.search': 'Search documents',
  'document.create': 'Initiate documents',
  'document.generate': 'Generate a document version from existing information',
  'workflow.manage': 'Define approval routes for document types',
  'workflow.start': 'Send a document into its approval route',
  'review.decide': 'Approve or return a review assigned to you',
  'task.create': 'Create tasks and assign them to others',
  'task.update': 'Update tasks assigned to you',
  'role.manage': 'Define roles, permissions and role assignments',
  'audit.read': 'Read the audit trail',
  'document.edit': 'Edit document fields and content',
  'signature.route': 'Route documents for electronic signature',
  'application.submit': 'Save and submit application forms',
  'application.review': 'Read submitted applications and decide on them',
  'note.write': 'Add and edit collaboration notes',
  'message.send': 'Create and send custom alerts and notifications',
  'agreement.manage': 'Create agreements and propose amendments',
  'agreement.approve': 'Approve or reject amendments',
  'deadline.manage': 'Set up time frames for required documents',
  'payment.request': 'Request payments, reimbursements and refunds',
  'payment.submit': 'Approve payment requests and send them to PeopleSoft',
  'invoice.manage': 'Generate and export invoices',
  'report.run': 'Build, run, save and export reports',
  'segment.manage': 'Define the TxDOT structure data is segregated by',
  'segment.all': 'See data across every district and division',
  'security.configure': 'Configure field-level permissions and external statuses',
  'system.architect': 'Propose and apply enhancements: new fields and forms',
};

/**
 * Append one audit event. It is written in the caller's transaction, so an action and its
 * audit record land together: if the audit write fails, the action fails with it.
 */
export function audit(db, { actor, action, entity = null, entityId = null, documentId = null, outcome = 'ok', field = null, justification = null, detail = {} }) {
  run(db, `INSERT INTO audit_event (id, at, actor_id, action, entity, entity_id, document_id, outcome, field, justification, detail)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    newId('ae'), nowIso(), actor ? actor.id : null, action, entity, entityId, documentId, outcome, field, justification, JSON.stringify(detail));
}

export function permissionsOf(db, user) {
  if (!user) return new Set();
  return new Set(all(db, 'SELECT permission FROM role_permission WHERE role_id = ?', user.role_id).map((r) => r.permission));
}

/**
 * Check a permission and log the attempt either way. A denial is written outside any action
 * transaction (the caller has not started one yet), so it survives the refusal it records.
 */
export function requirePerm(db, user, perm, context = {}) {
  if (!user) throw new AppError(401, 'signed_out', 'Sign in first');
  const ok = permissionsOf(db, user).has(perm);
  audit(db, { actor: user, action: `access.${perm}`, outcome: ok ? 'allowed' : 'denied', entity: context.entity || null, entityId: context.entityId || null, documentId: context.documentId || null, detail: { role_id: user.role_id } });
  if (!ok) throw new AppError(403, 'forbidden', `Your role does not allow: ${PERMISSIONS[perm] || perm}`);
}

// Allowed if the role holds any one of the permissions; the attempt is logged either way.
export function requireAny(db, user, perms, context = {}) {
  if (!user) throw new AppError(401, 'signed_out', 'Sign in first');
  const held = permissionsOf(db, user);
  return requirePerm(db, user, perms.find((p) => held.has(p)) || perms[0], context);
}

export function userById(db, id) {
  return one(db, 'SELECT * FROM app_user WHERE id = ?', id) || null;
}

export function publicUser(db, u) {
  const role = one(db, 'SELECT name FROM role WHERE id = ?', u.role_id);
  return { id: u.id, name: u.name, email: u.email, is_external: !!u.is_external, role_id: u.role_id, role: role ? role.name : null, org_segment_id: u.org_segment_id, permissions: [...permissionsOf(db, u)] };
}

// Read a required string field from a request body.
export function str(body, key, { max = 500, required = true } = {}) {
  const v = body[key];
  if (v === undefined || v === null || v === '') { if (required) throw bad(`${key} is required`, { field: key }); return null; }
  if (typeof v !== 'string') throw bad(`${key} must be text`, { field: key });
  const t = v.trim();
  if (required && !t) throw bad(`${key} is required`, { field: key });
  if (t.length > max) throw bad(`${key} is longer than ${max} characters`, { field: key });
  return t;
}
export function isoDate(body, key, { required = false } = {}) {
  const v = body[key];
  if (v === undefined || v === null || v === '') { if (required) throw bad(`${key} is required`, { field: key }); return null; }
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw bad(`${key} must be a date`, { field: key });
  return v;
}

// ---------- Data segregation (STORY-013) ----------
// Every record belongs to a node of TxDOT's structure. A user sees their own node and everything
// below it, unless their role grants segment.all. External users see only what is theirs.
export function segmentScope(db, user) {
  if (!user) return [];
  if (permissionsOf(db, user).has('segment.all')) return null; // null: no restriction
  if (!user.org_segment_id) return [];
  const rows = all(db, `WITH RECURSIVE sub(id) AS (SELECT ? UNION ALL SELECT s.id FROM org_segment s JOIN sub ON s.parent_id = sub.id) SELECT id FROM sub`, user.org_segment_id);
  return rows.map((r) => r.id);
}
export function canSeeSegment(db, user, segmentId) {
  const scope = segmentScope(db, user);
  return scope === null || scope.includes(segmentId);
}
// SQL fragment limiting a column to the user's segments, with its parameters.
export function scopeSql(db, user, column) {
  const scope = segmentScope(db, user);
  if (scope === null) return { sql: '1=1', params: [] };
  if (!scope.length) return { sql: '0=1', params: [] };
  return { sql: `${column} IN (${scope.map(() => '?').join(',')})`, params: scope };
}
export function assertSegment(db, user, segmentId, context = {}) {
  if (canSeeSegment(db, user, segmentId)) return;
  audit(db, { actor: user, action: 'segregation.blocked', outcome: 'denied', entity: context.entity || null, entityId: context.entityId || null, documentId: context.documentId || null, detail: { org_segment_id: segmentId, user_segment: user.org_segment_id } });
  throw new AppError(404, 'not_found', `${context.what || 'Record'} not found`); // outside your structure it does not exist for you
}

// ---------- Field-level permissions (STORY-019) ----------
// No rule means edit. 'read' fields cannot be changed; 'hidden' fields are removed from what is returned.
export function fieldAccess(db, user, entity) {
  const out = {};
  if (!user) return out;
  for (const r of all(db, 'SELECT field, access FROM field_permission WHERE role_id = ? AND entity = ?', user.role_id, entity)) out[r.field] = r.access;
  return out;
}
export function redact(db, user, entity, data) {
  const acc = fieldAccess(db, user, entity);
  const out = {}; const hidden = [];
  for (const [k, v] of Object.entries(data || {})) { if (acc[k] === 'hidden') hidden.push(k); else out[k] = v; }
  return { data: out, hidden, readonly: Object.keys(acc).filter((k) => acc[k] === 'read') };
}
export function assertEditable(db, user, entity, changes, context = {}) {
  const acc = fieldAccess(db, user, entity);
  const blocked = Object.keys(changes || {}).filter((k) => acc[k] === 'hidden' || acc[k] === 'read');
  if (!blocked.length) return;
  audit(db, { actor: user, action: 'field.blocked', outcome: 'denied', entity, entityId: context.entityId || null, documentId: context.documentId || null, detail: { fields: blocked } });
  throw new AppError(403, 'forbidden', `Your role cannot change: ${blocked.join(', ')}`, { fields: blocked });
}

// ---------- Statuses external users see (STORY-020) ----------
export function externalStatus(db, documentType, status) {
  const r = one(db, 'SELECT label, visible FROM external_status WHERE document_type = ? AND status = ?', documentType, status)
    || one(db, "SELECT label, visible FROM external_status WHERE document_type = '*' AND status = ?", status);
  if (!r) return { status, label: status.replace(/_/g, ' '), visible: true };
  // A status hidden from external users is not revealed by its label either: they see a neutral one.
  if (!r.visible) return { status: null, label: 'In progress', visible: false };
  return { status, label: r.label || status.replace(/_/g, ' '), visible: true };
}
