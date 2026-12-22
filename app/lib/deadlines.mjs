// Time frames for required documents (STORY-022) and alerts when they are missing (STORY-023).
// A time frame says: documents of this type need this supporting document within N days of
// being opened. The system enforces it (a document cannot be sent for review with an overdue
// requirement) and alerts the owner as the deadline approaches.
import { newId, nowIso, one, all, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, bad, notFound, conflict, str } from './core.mjs';
import { DOCUMENT_TYPES, visibleDocument } from './documents.mjs';
import { notify } from './notify.mjs';
import { checkUpload } from './applications.mjs';

const DAY = 86400000;
const failed = (db, actor, err, detail) => { if (err instanceof AppError && ![401, 403, 404].includes(err.status)) audit(db, { actor, action: 'deadline.setup', outcome: 'failed', detail: { ...detail, reason: err.message } }); };

function int(body, key, min, max, dflt) {
  const v = body[key];
  if ((v === undefined || v === null || v === '') && dflt !== undefined) return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${key.replace(/_/g, ' ')} must be a whole number from ${min} to ${max}`, { field: key });
  return n;
}

export function listDeadlines(db, actor) {
  requirePerm(db, actor, 'document.search');
  return all(db, 'SELECT d.*, u.name set_by_name FROM submission_deadline d JOIN app_user u ON u.id = d.set_by ORDER BY d.document_type, d.required_document').map((d) => ({ ...d, active: !!d.active }));
}

export function setDeadline(db, actor, id, body) {
  requirePerm(db, actor, 'deadline.manage');
  try {
    if (actor.is_external) throw new AppError(403, 'forbidden', 'Only internal users set up time frames');
    const document_type = str(body, 'document_type', { max: 40 });
    if (!DOCUMENT_TYPES.includes(document_type)) throw bad('Unknown document type', { field: 'document_type' });
    const required_document = str(body, 'required_document', { max: 120 });
    const days = int(body, 'days_after_open', 1, 365);
    const alert = int(body, 'alert_days_before', 0, 60, 3);
    if (alert >= days) throw bad('The alert must come before the deadline: alert days before must be less than the days allowed', { field: 'alert_days_before' });
    const active = body.active === false ? 0 : 1;
    return tx(db, () => {
      const at = nowIso();
      let rowId = id;
      const before = id ? one(db, 'SELECT * FROM submission_deadline WHERE id = ?', id) : null;
      if (id && !before) throw notFound('Time frame');
      const clash = one(db, 'SELECT id FROM submission_deadline WHERE document_type = ? AND required_document = ? AND id <> IFNULL(?, \'\')', document_type, required_document, id || null);
      if (clash) throw conflict(`A time frame for "${required_document}" on ${document_type.replace(/_/g, ' ')} documents already exists`);
      if (id) run(db, 'UPDATE submission_deadline SET document_type = ?, required_document = ?, days_after_open = ?, alert_days_before = ?, active = ?, set_by = ?, set_at = ? WHERE id = ?', document_type, required_document, days, alert, active, actor.id, at, id);
      else { rowId = newId('sd'); run(db, 'INSERT INTO submission_deadline (id, document_type, required_document, days_after_open, alert_days_before, active, set_by, set_at) VALUES (?,?,?,?,?,?,?,?)', rowId, document_type, required_document, days, alert, active, actor.id, at); }
      audit(db, { actor, action: 'deadline.setup', entity: 'submission_deadline', entityId: rowId, detail: { before, after: { document_type, required_document, days_after_open: days, alert_days_before: alert, active: !!active } } });
      return { ...one(db, 'SELECT * FROM submission_deadline WHERE id = ?', rowId), active: !!active };
    });
  } catch (err) { failed(db, actor, err, { id }); throw err; }
}

// Each required document for a document: met, due (and when), or overdue.
export function requirementsFor(db, doc, now = Date.now()) {
  const attached = new Set(all(db, 'SELECT kind FROM attachment WHERE document_id = ?', doc.id).map((r) => r.kind));
  return all(db, 'SELECT * FROM submission_deadline WHERE document_type = ? AND active = 1', doc.document_type).map((d) => {
    const due = Date.parse(doc.opened_at) + d.days_after_open * DAY;
    const met = attached.has(d.required_document);
    return { deadline_id: d.id, required_document: d.required_document, due_at: new Date(due).toISOString(), met, overdue: !met && now > due, alert_from: new Date(due - d.alert_days_before * DAY).toISOString() };
  });
}

// A document's requirements, for people who can see it.
export function documentRequirements(db, actor, docId) {
  requirePerm(db, actor, 'document.search', { entity: 'document', entityId: docId, documentId: docId });
  const doc = visibleDocument(db, actor, docId);
  return { document_id: doc.id, opened_at: doc.opened_at, requirements: requirementsFor(db, doc) };
}

// Attach a required document straight to a document (contracts, RFPs and others that do not come
// from an application). The same file checks as application uploads; stored once per hash.
export function attachToDocument(db, actor, docId, body) {
  requirePerm(db, actor, 'document.edit', { entity: 'document', entityId: docId, documentId: docId });
  try {
    const doc = visibleDocument(db, actor, docId);
    if (['executed', 'closed', 'rejected'].includes(doc.status)) throw conflict(`A document that is ${doc.status} takes no more attachments`);
    const f = checkUpload(body);
    return tx(db, () => {
      run(db, 'INSERT OR IGNORE INTO file_blob (sha256, bytes, size) VALUES (?,?,?)', f.sha, f.bytes, f.bytes.length);
      const dup = one(db, 'SELECT id FROM attachment WHERE document_id = ? AND sha256 = ? AND kind = ?', docId, f.sha, f.kind);
      if (dup) return { ...one(db, 'SELECT * FROM attachment WHERE id = ?', dup.id), duplicate: true };
      const id = newId('at'); const at = nowIso();
      run(db, `INSERT INTO attachment (id, application_id, document_id, kind, file_name, file_type, size, sha256, uploaded_by, uploaded_at) VALUES (?,NULL,?,?,?,?,?,?,?,?)`,
        id, docId, f.kind, f.name, f.type, f.bytes.length, f.sha, actor.id, at);
      audit(db, { actor, action: 'attachment.upload', entity: 'document', entityId: docId, documentId: docId, detail: { attachment_id: id, file_name: f.name, kind: f.kind, size: f.bytes.length, sha256: f.sha, uploaded_at: at } });
      return one(db, 'SELECT * FROM attachment WHERE id = ?', id);
    });
  } catch (err) {
    if (err instanceof AppError && ![401, 403, 404].includes(err.status)) audit(db, { actor, action: 'attachment.upload', entity: 'document', entityId: docId, documentId: docId, outcome: 'failed', detail: { reason: err.message } });
    throw err;
  }
}

// Called before a document is sent for review: an overdue requirement blocks it.
export function enforceTimeFrames(db, actor, doc) {
  const overdue = requirementsFor(db, doc).filter((r) => r.overdue);
  if (!overdue.length) return;
  audit(db, { actor, action: 'deadline.enforced', entity: 'document', entityId: doc.id, documentId: doc.id, outcome: 'denied', detail: { overdue: overdue.map((r) => r.required_document) } });
  throw conflict(`Required documents are past their time frame: ${overdue.map((r) => `${r.required_document} (due ${r.due_at.slice(0, 10)})`).join('; ')}`, { overdue });
}

/**
 * Alert owners about required documents that are missing as their deadline approaches.
 * Each alert has a dedupe key per requirement and stage (approaching, overdue), so running this
 * every hour never repeats an alert. Documents with everything attached get nothing.
 */
export function runMissingDocumentAlerts(db, actor = null, now = Date.now()) {
  if (actor) requirePerm(db, actor, 'deadline.manage');
  const docs = all(db, `SELECT d.*, u.name owner FROM document d JOIN app_user u ON u.id = d.owner_id
    WHERE d.status IN ('draft','in_review','approved') AND d.document_type IN (SELECT document_type FROM submission_deadline WHERE active = 1)`);
  const out = { checked: docs.length, alerts_sent: 0, already_sent: 0, failures: [] };
  for (const doc of docs) {
    for (const r of requirementsFor(db, doc, now)) {
      if (r.met || now < Date.parse(r.alert_from)) continue;
      const stage = r.overdue ? 'overdue' : 'approaching';
      const recipients = [doc.owner_id];
      const app = JSON.parse(doc.data).application_id;
      if (app) { const a = one(db, 'SELECT applicant_id FROM application WHERE id = ?', app); if (a) recipients.push(a.applicant_id); }
      try {
        tx(db, () => {
          for (const to of recipients) {
            const n = notify(db, { recipientId: to, sender: actor, documentId: doc.id, kind: 'missing_document', subject: `${stage === 'overdue' ? 'Overdue' : 'Due soon'}: ${r.required_document} for ${doc.title}`, body: `Required by ${r.due_at.slice(0, 10)}. Attach it to keep the document moving.`, dedupeKey: `missing:${doc.id}:${r.deadline_id}:${r.due_at.slice(0, 10)}:${stage}:${to}` });
            if (n.sent) {
              out.alerts_sent++;
              audit(db, { actor, action: 'alert.missing_document', entity: 'document', entityId: doc.id, documentId: doc.id, detail: { recipient_id: to, required_document: r.required_document, due_at: r.due_at, stage } });
            } else out.already_sent++;
          }
        });
      } catch (err) {
        // One document's failure must not stop the others; it is recorded, not hidden.
        out.failures.push({ document_id: doc.id, reason: err.message });
        audit(db, { actor, action: 'alert.missing_document', entity: 'document', entityId: doc.id, documentId: doc.id, outcome: 'failed', detail: { required_document: r.required_document, reason: err.message } });
      }
    }
  }
  return out;
}

