// Application forms (STORY-007) with budget summaries (STORY-015), supporting documents
// (STORY-016) and collaboration notes (STORY-008).
// An applicant saves a form, comes back to it, and submits it; submission creates the grant
// document that then runs through review. Every action is audited with the person.
import { createHash } from 'node:crypto';
import { newId, nowIso, one, all, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, permissionsOf, bad, notFound, conflict, str, assertSegment, scopeSql, redact, assertEditable, externalStatus } from './core.mjs';
import { notify } from './notify.mjs';
import { checksum } from './documents.mjs';

const failed = (db, actor, action, err, appId) => { if (err instanceof AppError && ![401, 403, 404].includes(err.status)) audit(db, { actor, action, entity: 'application', entityId: appId || null, outcome: 'failed', detail: { reason: err.message } }); };

// Form fields an application carries. Fields added at runtime (STORY-027) join them.
export const FORM_FIELDS = { project_title: 'text', applicant_org: 'text', contact_email: 'email', project_description: 'text', start_date: 'date', end_date: 'date', local_match_pct: 'percent' };
const REQUIRED_TO_SUBMIT = ['project_title', 'applicant_org', 'contact_email', 'project_description'];
export function formFields(db) {
  const f = { ...FORM_FIELDS };
  for (const d of all(db, "SELECT name, type FROM field_definition WHERE entity = 'application' AND active = 1")) f[d.name] = d.type;
  return f;
}
const requiredFields = (db) => [...REQUIRED_TO_SUBMIT, ...all(db, "SELECT name FROM field_definition WHERE entity = 'application' AND active = 1 AND required = 1").map((r) => r.name)];

// Who may open an application: its applicant, or an internal reviewer inside its district.
function loadApp(db, actor, id) {
  const a = one(db, 'SELECT * FROM application WHERE id = ?', id);
  if (!a) throw notFound('Application');
  if (a.applicant_id === actor.id) return a;
  if (!permissionsOf(db, actor).has('application.review')) {
    audit(db, { actor, action: 'application.access', entity: 'application', entityId: id, outcome: 'denied', detail: { reason: 'not the applicant or a reviewer' } });
    throw notFound('Application');
  }
  assertSegment(db, actor, a.org_segment_id, { what: 'Application', entity: 'application', entityId: id });
  if (a.status === 'saved') throw notFound('Application'); // a draft is the applicant's own until submitted
  return a;
}

function view(db, actor, a) {
  const form = JSON.parse(a.form);
  const r = redact(db, actor, 'application', form);
  const budget = JSON.parse(a.budget);
  const out = {
    ...a, form: r.data, hidden_fields: r.hidden, readonly_fields: r.readonly, budget, budget_sum: sumBudget(budget),
    attachments: all(db, `SELECT t.id, t.kind, t.file_name, t.file_type, t.size, t.sha256, t.uploaded_at, u.name uploaded_by FROM attachment t JOIN app_user u ON u.id = t.uploaded_by WHERE t.application_id = ? ORDER BY t.uploaded_at`, a.id),
    notes: all(db, `SELECT n.id, n.body, n.created_at, n.updated_at, n.revision, n.author_id, u.name author FROM note n JOIN app_user u ON u.id = n.author_id WHERE n.application_id = ? ORDER BY n.created_at`, a.id),
    applicant: (one(db, 'SELECT name FROM app_user WHERE id = ?', a.applicant_id) || {}).name,
  };
  if (a.document_id) {
    const d = one(db, 'SELECT status, document_type FROM document WHERE id = ?', a.document_id);
    // External users see the limited, plain-language statuses an administrator configured (STORY-020).
    out.document_status = actor.is_external ? externalStatus(db, d.document_type, d.status).label : d.status;
  }
  return out;
}

export function listApplications(db, actor, q = {}) {
  if (!actor) throw new AppError(401, 'signed_out', 'Sign in first');
  const perms = permissionsOf(db, actor);
  let rows;
  if (perms.has('application.review')) {
    const s = scopeSql(db, actor, 'a.org_segment_id');
    rows = all(db, `SELECT a.*, u.name applicant FROM application a JOIN app_user u ON u.id = a.applicant_id WHERE (${s.sql} AND a.status <> 'saved') OR a.applicant_id = ? ORDER BY a.saved_at DESC`, ...s.params, actor.id);
  } else {
    requirePerm(db, actor, 'application.submit');
    rows = all(db, `SELECT a.*, u.name applicant FROM application a JOIN app_user u ON u.id = a.applicant_id WHERE a.applicant_id = ? ORDER BY a.saved_at DESC`, actor.id);
  }
  // External users can filter only by the statuses that apply to them.
  const statuses = actor.is_external ? ['saved', 'submitted'] : ['saved', 'submitted', 'under_review', 'approved', 'declined'];
  if (q.status && !statuses.includes(q.status)) throw bad(`Status must be one of: ${statuses.join(', ')}`, { field: 'status' });
  return { statuses, applications: rows.filter((r) => !q.status || r.status === q.status).map((r) => ({ id: r.id, project_title: r.project_title, applicant_org: r.applicant_org, applicant: r.applicant, status: r.status, saved_at: r.saved_at, submitted_at: r.submitted_at, revision: r.revision })) };
}

export function getApplication(db, actor, id) {
  const a = loadApp(db, actor, id);
  audit(db, { actor, action: 'application.open', entity: 'application', entityId: id, detail: { status: a.status } });
  return view(db, actor, a);
}

function cleanForm(db, raw) {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('form must be an object of named fields', { field: 'form' });
  const fields = formFields(db);
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!(k in fields)) throw bad(`Unknown form field: ${k}`, { field: k });
    if (v === null || v === '') { out[k] = null; continue; }
    const t = fields[k];
    if (t === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v))) throw bad(`${k} must be an email address`, { field: k });
    if (t === 'date' && (typeof v !== 'string' || Number.isNaN(Date.parse(v)))) throw bad(`${k} must be a date`, { field: k });
    if (['percent', 'number', 'money'].includes(t) && Number.isNaN(Number(v))) throw bad(`${k} must be a number`, { field: k });
    if (t === 'percent' && (Number(v) < 0 || Number(v) > 100)) throw bad(`${k} must be between 0 and 100`, { field: k });
    if (String(v).length > 5000) throw bad(`${k} is too long`, { field: k });
    out[k] = ['percent', 'number', 'money'].includes(t) ? Number(v) : String(v);
  }
  return out;
}

// Start or save an application. Saving sends the revision it was based on; a stale save is
// refused rather than overwriting someone else's work, so what is resumed is what was saved.
export function saveApplication(db, actor, id, body) {
  requirePerm(db, actor, 'application.submit', { entity: 'application', entityId: id || null });
  try {
    const form = cleanForm(db, body.form);
    if (!id) {
      const seg = actor.org_segment_id || 'os_txdot';
      return tx(db, () => {
        const newIdv = newId('ap'); const at = nowIso();
        run(db, `INSERT INTO application (id, applicant_id, org_segment_id, applicant_org, project_title, form, status, revision, saved_at) VALUES (?,?,?,?,?,?, 'saved', 1, ?)`,
          newIdv, actor.id, body.org_segment_id || seg, form.applicant_org || '', form.project_title || '', JSON.stringify(form), at);
        audit(db, { actor, action: 'application.save', entity: 'application', entityId: newIdv, detail: { revision: 1, fields: Object.keys(form) } });
        return view(db, actor, one(db, 'SELECT * FROM application WHERE id = ?', newIdv));
      });
    }
    return tx(db, () => {
      const a = one(db, 'SELECT * FROM application WHERE id = ?', id);
      if (!a || a.applicant_id !== actor.id) throw notFound('Application');
      if (a.status !== 'saved') throw conflict('This application was submitted and can no longer be changed');
      if (Number(body.revision) !== a.revision) throw conflict(`This form was saved elsewhere (revision ${a.revision}) after you opened revision ${body.revision}. Reload to resume the latest.`, { current_revision: a.revision });
      assertEditable(db, actor, 'application', form, { entityId: id });
      const merged = { ...JSON.parse(a.form), ...form };
      run(db, `UPDATE application SET form = ?, applicant_org = ?, project_title = ?, revision = revision + 1, saved_at = ? WHERE id = ?`,
        JSON.stringify(merged), merged.applicant_org || '', merged.project_title || '', nowIso(), id);
      audit(db, { actor, action: 'application.save', entity: 'application', entityId: id, detail: { revision: a.revision + 1, fields: Object.keys(form) } });
      return view(db, actor, one(db, 'SELECT * FROM application WHERE id = ?', id));
    });
  } catch (err) { failed(db, actor, 'application.save', err, id); throw err; }
}

// ---------- budget summaries (STORY-015) ----------
export const BUDGET_CATEGORIES = ['construction', 'design', 'right_of_way', 'utilities', 'environmental', 'administration', 'contingency', 'other'];
export const FUNDING_SOURCES = ['federal', 'state', 'local', 'other'];
const sumBudget = (lines) => Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;

export function setBudget(db, actor, id, body) {
  requirePerm(db, actor, 'application.submit', { entity: 'application', entityId: id });
  try {
    const lines = body.lines;
    if (!Array.isArray(lines) || !lines.length) throw bad('A budget summary needs at least one line', { field: 'lines' });
    if (lines.length > 100) throw bad('A budget summary has at most 100 lines', { field: 'lines' });
    const clean = lines.map((l, i) => {
      const where = `line ${i + 1}`;
      if (!l || typeof l !== 'object') throw bad(`${where} is not a budget line`, { field: 'lines' });
      if (!BUDGET_CATEGORIES.includes(l.category)) throw bad(`${where}: category must be one of ${BUDGET_CATEGORIES.join(', ')}`, { field: 'lines' });
      if (!FUNDING_SOURCES.includes(l.source)) throw bad(`${where}: source must be federal, state, local or other`, { field: 'lines' });
      const amount = typeof l.amount === 'number' ? l.amount : Number(String(l.amount ?? '').replace(/[$,]/g, ''));
      if (!Number.isFinite(amount) || amount < 0 || Math.round(amount * 100) / 100 !== amount) throw bad(`${where}: amount must be a non-negative amount in dollars and cents`, { field: 'lines' });
      return { category: l.category, source: l.source, amount, note: l.note ? String(l.note).slice(0, 300) : '' };
    });
    const total = sumBudget(clean);
    // The stated total must agree with the lines: a mismatch is refused, not silently corrected.
    if (body.budget_total !== undefined && body.budget_total !== null && Math.abs(Number(body.budget_total) - total) > 0.005) throw bad(`The lines add up to ${total.toFixed(2)}, not the stated total of ${Number(body.budget_total).toFixed(2)}`, { field: 'budget_total' });
    return tx(db, () => {
      const a = one(db, 'SELECT * FROM application WHERE id = ?', id);
      if (!a || a.applicant_id !== actor.id) throw notFound('Application');
      if (a.status !== 'saved') throw conflict('A submitted application\'s budget cannot be changed');
      if (body.revision !== undefined && Number(body.revision) !== a.revision) throw conflict(`This form was saved elsewhere (revision ${a.revision}). Reload first.`, { current_revision: a.revision });
      run(db, 'UPDATE application SET budget = ?, budget_total = ?, revision = revision + 1, saved_at = ? WHERE id = ?', JSON.stringify(clean), total, nowIso(), id);
      const back = one(db, 'SELECT budget FROM application WHERE id = ?', id);
      if (checksum(back.budget) !== checksum(JSON.stringify(clean))) throw new AppError(500, 'save_failed', 'The budget did not save intact');
      audit(db, { actor, action: 'application.budget', entity: 'application', entityId: id, detail: { lines: clean.length, total } });
      return view(db, actor, one(db, 'SELECT * FROM application WHERE id = ?', id));
    });
  } catch (err) { failed(db, actor, 'application.budget', err, id); throw err; }
}

// ---------- supporting documents (STORY-016) ----------
export const MAX_UPLOAD = 10 * 1024 * 1024;
const TYPES = { pdf: 'pdf', docx: 'docx', xlsx: 'xlsx', png: 'image', jpg: 'image', jpeg: 'image', csv: 'csv' };
// The file's first bytes must match its extension, so a renamed file is caught.
const MAGIC = { pdf: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-', docx: (b) => b[0] === 0x50 && b[1] === 0x4b, xlsx: (b) => b[0] === 0x50 && b[1] === 0x4b,
  png: (b) => b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG', jpg: (b) => b[0] === 0xff && b[1] === 0xd8, jpeg: (b) => b[0] === 0xff && b[1] === 0xd8, csv: (b) => !b.includes(0) };

// Check an uploaded file: type by extension and by content, size, and the checksum the client sent.
export function checkUpload(body) {
  const name = str(body, 'file_name', { max: 200 }).replace(/[\\/]/g, '_');
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (!(ext in TYPES)) throw new AppError(415, 'unsupported_type', `Files of type .${ext} are not accepted. Upload PDF, Word, Excel, CSV, PNG or JPEG.`);
  if (typeof body.content_base64 !== 'string' || !body.content_base64) throw bad('content_base64 is required', { field: 'content_base64' });
  const bytes = Buffer.from(body.content_base64, 'base64');
  if (!bytes.length) throw bad('The file is empty');
  if (bytes.length > MAX_UPLOAD) throw new AppError(413, 'too_large', `The file is ${(bytes.length / 1048576).toFixed(1)} MB; the limit is ${MAX_UPLOAD / 1048576} MB`);
  const sha = createHash('sha256').update(bytes).digest('hex');
  // The client states the hash of what it sent; a difference means the file was damaged in transit.
  if (body.sha256 && body.sha256.toLowerCase() !== sha) throw new AppError(422, 'corrupt', 'The file arrived damaged (its checksum does not match). Upload it again.');
  if (!MAGIC[ext](bytes)) throw new AppError(415, 'unsupported_type', `The file's contents are not a valid .${ext} file`);
  const kind = body.kind ? str(body, 'kind', { max: 120 }) : 'supporting';
  return { name, ext, type: TYPES[ext], bytes, sha, kind };
}

export function uploadAttachment(db, actor, appId, body) {
  requirePerm(db, actor, 'application.submit', { entity: 'application', entityId: appId });
  try {
    const { name, ext, bytes, sha, kind } = checkUpload(body);
    return tx(db, () => {
      const a = one(db, 'SELECT * FROM application WHERE id = ?', appId);
      if (!a || a.applicant_id !== actor.id) throw notFound('Application');
      if (a.status !== 'saved') throw conflict('Attach files before submitting');
      run(db, 'INSERT OR IGNORE INTO file_blob (sha256, bytes, size) VALUES (?,?,?)', sha, bytes, bytes.length);
      const dup = one(db, 'SELECT id FROM attachment WHERE application_id = ? AND sha256 = ? AND kind = ?', appId, sha, kind);
      if (dup) return { ...one(db, 'SELECT * FROM attachment WHERE id = ?', dup.id), duplicate: true };
      const id = newId('at'); const at = nowIso();
      run(db, `INSERT INTO attachment (id, application_id, document_id, kind, file_name, file_type, size, sha256, uploaded_by, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        id, appId, a.document_id, kind, name, TYPES[ext], bytes.length, sha, actor.id, at);
      audit(db, { actor, action: 'attachment.upload', entity: 'application', entityId: appId, detail: { attachment_id: id, file_name: name, kind, size: bytes.length, sha256: sha, uploaded_at: at } });
      return one(db, 'SELECT * FROM attachment WHERE id = ?', id);
    });
  } catch (err) { failed(db, actor, 'attachment.upload', err, appId); throw err; }
}

export function downloadAttachment(db, actor, id) {
  const t = one(db, 'SELECT * FROM attachment WHERE id = ?', id);
  if (!t) throw notFound('Attachment');
  if (t.application_id) loadApp(db, actor, t.application_id);
  else { const d = one(db, 'SELECT org_segment_id FROM document WHERE id = ?', t.document_id); requirePerm(db, actor, 'document.search'); assertSegment(db, actor, d.org_segment_id, { what: 'Attachment' }); }
  const b = one(db, 'SELECT bytes FROM file_blob WHERE sha256 = ?', t.sha256);
  const bytes = Buffer.from(b.bytes);
  if (createHash('sha256').update(bytes).digest('hex') !== t.sha256) throw new AppError(500, 'corrupt', 'The stored file fails its checksum');
  audit(db, { actor, action: 'attachment.download', entity: 'attachment', entityId: id, detail: { file_name: t.file_name } });
  const mime = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', image: 'application/octet-stream', csv: 'text/csv' };
  return { type: mime[t.file_type], name: t.file_name, body: bytes };
}

// ---------- submission (STORY-007) ----------
// Who receives a submitted application: an internal person who can both start the approval route
// and review applications, in the application's own segment first. An administrator holds every
// permission, so administrators are the fallback only when no grants coordinator is set up.
function receiverFor(db, segmentId) {
  const pick = (segmentSql, ...p) => one(db, `SELECT u.id FROM app_user u
    WHERE u.is_external = 0 ${segmentSql}
      AND EXISTS (SELECT 1 FROM role_permission r WHERE r.role_id = u.role_id AND r.permission = 'workflow.start')
      AND EXISTS (SELECT 1 FROM role_permission r WHERE r.role_id = u.role_id AND r.permission = 'application.review')
    ORDER BY EXISTS (SELECT 1 FROM role_permission r WHERE r.role_id = u.role_id AND r.permission = 'role.manage'), u.name LIMIT 1`, ...p);
  return pick('AND u.org_segment_id = ?', segmentId) || pick('');
}
export function submitApplication(db, actor, id, body) {
  requirePerm(db, actor, 'application.submit', { entity: 'application', entityId: id });
  try {
    return tx(db, () => {
      const a = one(db, 'SELECT * FROM application WHERE id = ?', id);
      if (!a || a.applicant_id !== actor.id) throw notFound('Application');
      if (a.status !== 'saved') throw conflict(`This application was already ${a.status}`);
      if (body.revision !== undefined && Number(body.revision) !== a.revision) throw conflict(`This form changed since you opened it (revision ${a.revision}). Reload and check before submitting.`);
      const form = JSON.parse(a.form);
      const missing = requiredFields(db).filter((k) => form[k] === undefined || form[k] === null || form[k] === '');
      const budget = JSON.parse(a.budget);
      if (!budget.length) missing.push('budget summary');
      // Required documents with a time frame for grants (STORY-022) must be attached.
      const required = all(db, "SELECT required_document FROM submission_deadline WHERE document_type = 'grant' AND active = 1").map((r) => r.required_document);
      const attached = new Set(all(db, 'SELECT kind FROM attachment WHERE application_id = ?', id).map((r) => r.kind));
      for (const r of required) if (!attached.has(r)) missing.push(`attachment: ${r}`);
      if (missing.length) throw bad(`The application cannot be submitted yet. Missing: ${missing.map((m) => m.replace(/_/g, ' ')).join('; ')}`, { missing });
      const coordinator = receiverFor(db, a.org_segment_id);
      if (!coordinator) throw new AppError(409, 'no_owner', 'No grants coordinator is set up to receive applications');
      // Processing: the application becomes a grant document, carrying its fields forward.
      const docId = newId('doc'); const at = nowIso();
      const wf = one(db, "SELECT id FROM workflow_definition WHERE document_type = 'grant' AND is_active = 1");
      const data = { applicant_org: form.applicant_org, project_name: form.project_title, budget_total: sumBudget(budget), local_match_pct: form.local_match_pct ?? null, start_date: form.start_date ?? null, end_date: form.end_date ?? null, application_id: id, contact_email: form.contact_email };
      run(db, `INSERT INTO document (id, title, document_type, status, workflow_definition_id, org_segment_id, owner_id, opened_at, data) VALUES (?,?, 'grant', 'draft', ?,?,?,?,?)`,
        docId, `${form.project_title} (${form.applicant_org})`, wf ? wf.id : null, a.org_segment_id, coordinator.id, at, JSON.stringify(data));
      const content = JSON.stringify({ title: form.project_title, document_type: 'grant', ...data });
      run(db, `INSERT INTO document_version (id, document_id, version_no, change_summary, content, checksum, created_by, created_at) VALUES (?,?,1,'Created from application',?,?,?,?)`, newId('dv'), docId, content, checksum(content), actor.id, at);
      run(db, `UPDATE application SET status = 'submitted', submitted_at = ?, document_id = ? WHERE id = ?`, at, docId, id);
      run(db, 'UPDATE attachment SET document_id = ? WHERE application_id = ?', docId, id);
      audit(db, { actor, action: 'application.submit', entity: 'application', entityId: id, documentId: docId, detail: { document_id: docId, budget_total: sumBudget(budget), attachments: attached.size } });
      notify(db, { recipientId: coordinator.id, sender: actor, documentId: docId, subject: `New application: ${form.project_title}`, body: `${form.applicant_org} submitted an application.`, dedupeKey: `application:${id}:submitted` });
      notify(db, { recipientId: actor.id, documentId: docId, subject: `Received: ${form.project_title}`, body: 'Your application was submitted. You will be told when its status changes.', dedupeKey: `application:${id}:received` });
      return view(db, actor, one(db, 'SELECT * FROM application WHERE id = ?', id));
    });
  } catch (err) { failed(db, actor, 'application.submit', err, id); throw err; }
}

// ---------- notes (STORY-008) ----------
export function addNote(db, actor, appId, body) {
  requirePerm(db, actor, 'note.write', { entity: 'application', entityId: appId });
  try {
    const a = loadApp(db, actor, appId);
    const text = str(body, 'body', { max: 5000 });
    return tx(db, () => {
      const id = newId('nt'); const at = nowIso();
      run(db, 'INSERT INTO note (id, application_id, document_id, author_id, body, created_at) VALUES (?,?,?,?,?,?)', id, appId, a.document_id, actor.id, text, at);
      audit(db, { actor, action: 'note.add', entity: 'application', entityId: appId, documentId: a.document_id, detail: { note_id: id, length: text.length } });
      // Collaborators: the applicant, the document owner, and everyone who has noted before.
      const doc = a.document_id ? one(db, 'SELECT owner_id FROM document WHERE id = ?', a.document_id) : null;
      const who = new Set([a.applicant_id, doc && doc.owner_id, ...all(db, 'SELECT DISTINCT author_id FROM note WHERE application_id = ?', appId).map((r) => r.author_id)].filter(Boolean));
      who.delete(actor.id);
      for (const r of who) notify(db, { recipientId: r, sender: actor, documentId: a.document_id, subject: `New note on ${a.project_title || 'an application'}`, body: text.slice(0, 200), dedupeKey: `note:${id}:${r}` });
      return one(db, 'SELECT n.*, u.name author FROM note n JOIN app_user u ON u.id = n.author_id WHERE n.id = ?', id);
    });
  } catch (err) { failed(db, actor, 'note.add', err, appId); throw err; }
}

export function editNote(db, actor, noteId, body) {
  const n = one(db, 'SELECT * FROM note WHERE id = ?', noteId);
  if (!n) throw notFound('Note');
  requirePerm(db, actor, 'note.write', { entity: 'note', entityId: noteId });
  try {
    if (n.application_id) loadApp(db, actor, n.application_id);
    if (n.author_id !== actor.id) {
      audit(db, { actor, action: 'note.edit', entity: 'note', entityId: noteId, outcome: 'denied', detail: { reason: 'not the author' } });
      throw new AppError(403, 'forbidden', 'Only the author can edit a note');
    }
    const text = str(body, 'body', { max: 5000 });
    return tx(db, () => {
      // The revision is checked by the update itself, so of two edits racing from the same revision only one lands.
      const r = run(db, 'UPDATE note SET body = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ?', text, nowIso(), noteId, Number(body.revision));
      if (Number(r.changes) !== 1) {
        const cur = one(db, 'SELECT revision FROM note WHERE id = ?', noteId).revision;
        throw conflict(`This note was edited elsewhere (revision ${cur}). Reload first; your edit was not saved.`, { current_revision: cur });
      }
      audit(db, { actor, action: 'note.edit', entity: 'note', entityId: noteId, documentId: n.document_id, detail: { application_id: n.application_id, from: n.body, to: text, revision: n.revision + 1 } });
      return one(db, 'SELECT n.*, u.name author FROM note n JOIN app_user u ON u.id = n.author_id WHERE n.id = ?', noteId);
    });
  } catch (err) { failed(db, actor, 'note.edit', err, n.application_id); throw err; }
}

