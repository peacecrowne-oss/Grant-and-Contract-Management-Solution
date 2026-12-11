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
