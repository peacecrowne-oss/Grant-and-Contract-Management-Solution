// Search and initiate documents (STORY-001).
import { createHash } from 'node:crypto';
import { newId, nowIso, one, all, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, bad, notFound, str, isoDate, scopeSql, assertSegment, redact } from './core.mjs';

export const DOCUMENT_TYPES = ['project_programming', 'grant', 'rfq', 'rfp', 'contract', 'work_authorization', 'compliance'];
export const STATUSES = ['draft', 'in_review', 'approved', 'awaiting_signature', 'executed', 'closed', 'rejected'];
export const checksum = (text) => createHash('sha256').update(text).digest('hex');

const MAX_DATA_BYTES = 64 * 1024;
export function cleanData(v) {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw bad('data must be an object of named fields', { field: 'data' });
  const text = JSON.stringify(v);
  if (text.length > MAX_DATA_BYTES) throw bad('data is too large', { field: 'data' });
  return v;
}

export function searchDocuments(db, actor, q) {
  requirePerm(db, actor, 'document.search');
  const where = []; const p = [];
  if (q.q) { where.push('(d.title LIKE ? OR d.data LIKE ?)'); p.push(`%${q.q}%`, `%${q.q}%`); }
  if (q.document_type) { if (!DOCUMENT_TYPES.includes(q.document_type)) throw bad('Unknown document type', { field: 'document_type' }); where.push('d.document_type = ?'); p.push(q.document_type); }
  if (q.status) { if (!STATUSES.includes(q.status)) throw bad('Unknown status', { field: 'status' }); where.push('d.status = ?'); p.push(q.status); }
  if (q.org_segment_id) { where.push('d.org_segment_id = ?'); p.push(q.org_segment_id); }
  if (q.owner_id) { where.push('d.owner_id = ?'); p.push(q.owner_id); }
  if (q.due_before) { where.push('d.due_at <= ?'); p.push(q.due_before); }
  const scope = scopeSql(db, actor, 'd.org_segment_id'); where.push(scope.sql); p.push(...scope.params);
  const clause = 'WHERE ' + where.join(' AND ');
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
  const total = one(db, `SELECT COUNT(*) n FROM document d ${clause}`, ...p).n;
  const results = all(db, `SELECT d.id, d.title, d.document_type, d.status, d.org_segment_id, s.name org_segment, d.owner_id, u.name owner, d.opened_at, d.due_at
    FROM document d JOIN org_segment s ON s.id = d.org_segment_id JOIN app_user u ON u.id = d.owner_id ${clause}
    ORDER BY d.opened_at DESC LIMIT ${limit} OFFSET ${offset}`, ...p);
  const filters = Object.fromEntries(Object.entries(q).filter(([k, v]) => v && k !== 'limit' && k !== 'offset'));
  audit(db, { actor, action: 'document.search', detail: { filters, total } });
  return { results, total, message: total ? null : 'No documents match these filters.' };
}

export function createDocument(db, actor, body) {
  requirePerm(db, actor, 'document.create');
  try {
    const title = str(body, 'title', { max: 200 });
    const document_type = str(body, 'document_type', { max: 40 });
    if (!DOCUMENT_TYPES.includes(document_type)) throw bad('Unknown document type', { field: 'document_type' });
    const org_segment_id = str(body, 'org_segment_id', { max: 40 });
    const due_at = isoDate(body, 'due_at');
    const data = cleanData(body.data);
    return tx(db, () => {
      if (!one(db, 'SELECT id FROM org_segment WHERE id = ?', org_segment_id)) throw bad('Unknown district or division', { field: 'org_segment_id' });
      assertSegment(db, actor, org_segment_id, { what: 'District or division' });
      const wf = one(db, 'SELECT id FROM workflow_definition WHERE document_type = ? AND is_active = 1', document_type);
      const id = newId('doc'); const at = nowIso();
      run(db, `INSERT INTO document (id, title, document_type, status, workflow_definition_id, org_segment_id, owner_id, opened_at, due_at, data)
               VALUES (?,?,?,?,?,?,?,?,?,?)`, id, title, document_type, 'draft', wf ? wf.id : null, org_segment_id, actor.id, at, due_at, JSON.stringify(data));
      const content = JSON.stringify({ title, document_type, ...data });
      run(db, `INSERT INTO document_version (id, document_id, version_no, change_summary, content, checksum, created_by, created_at)
               VALUES (?,?,?,?,?,?,?,?)`, newId('dv'), id, 1, 'Initiated', content, checksum(content), actor.id, at);
      audit(db, { actor, action: 'document.create', entity: 'document', entityId: id, documentId: id, detail: { title, document_type, org_segment_id } });
      return getDocumentRaw(db, id);
    });
  } catch (err) {
    if (err instanceof AppError && err.status >= 400 && err.status < 500) audit(db, { actor, action: 'document.create', outcome: 'failed', detail: { reason: err.message, title: body && body.title } });
    throw err;
  }
}

export function getDocumentRaw(db, id) {
  const d = one(db, `SELECT d.*, s.name org_segment, u.name owner, w.name workflow FROM document d
    JOIN org_segment s ON s.id = d.org_segment_id JOIN app_user u ON u.id = d.owner_id
    LEFT JOIN workflow_definition w ON w.id = d.workflow_definition_id WHERE d.id = ?`, id);
  if (!d) throw notFound('Document');
  return { ...d, data: JSON.parse(d.data) };
}

// Load a document the actor is allowed to see: inside their part of the structure.
export function visibleDocument(db, actor, id) {
  const d = getDocumentRaw(db, id);
  assertSegment(db, actor, d.org_segment_id, { what: 'Document', entity: 'document', entityId: id, documentId: id });
  return d;
}

export function getDocument(db, actor, id) {
  requirePerm(db, actor, 'document.search', { entity: 'document', entityId: id, documentId: id });
  const d = visibleDocument(db, actor, id);
  const r = redact(db, actor, 'document', d.data);
  d.data = r.data; d.hidden_fields = r.hidden; d.readonly_fields = r.readonly;
  d.versions = all(db, `SELECT v.id, v.version_no, v.change_summary, v.warnings, v.created_at, u.name created_by
    FROM document_version v JOIN app_user u ON u.id = v.created_by WHERE v.document_id = ? ORDER BY v.version_no`, id)
    .map((v) => ({ ...v, warnings: JSON.parse(v.warnings) }));
  d.steps = d.workflow_definition_id ? all(db, `SELECT s.id, s.step_order, s.tier, s.name, r.name approver_role FROM workflow_step s
    JOIN role r ON r.id = s.approver_role_id WHERE s.workflow_definition_id = ? ORDER BY s.tier, s.step_order`, d.workflow_definition_id) : [];
  d.reviews = all(db, `SELECT rv.id, rv.workflow_step_id, s.name step, s.tier, rv.reviewer_id, u.name reviewer, rv.decision, rv.comment, rv.requested_at, rv.decided_at
    FROM review rv JOIN workflow_step s ON s.id = rv.workflow_step_id JOIN app_user u ON u.id = rv.reviewer_id
    WHERE rv.document_id = ? ORDER BY rv.requested_at, s.tier, s.step_order`, id);
  d.tasks = all(db, `SELECT t.*, a.name assignee, b.name assigner FROM task t JOIN app_user a ON a.id = t.assigned_to
    JOIN app_user b ON b.id = t.assigned_by WHERE t.document_id = ? ORDER BY t.created_at`, id);
  return d;
}
