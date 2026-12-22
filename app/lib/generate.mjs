// Every way a document's content changes, written through one path so each change is a version.
// STORY-014: generation carries forward everything known, warns about what is missing, refuses
//            bad formats and damaged earlier versions.
// STORY-006: generated documents have editable content areas; edits are saved as new versions.
// STORY-021: every modification and version is recorded with date, time and the person.
// STORY-027: fields added at runtime (field_definition) join the templates without code changes.
import { newId, nowIso, one, all, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, bad, conflict, str, isoDate, assertEditable, redact } from './core.mjs';
import { visibleDocument, cleanData, checksum } from './documents.mjs';

const money = (v) => typeof v === 'number' ? Number.isFinite(v) && v >= 0 : /^\d+(\.\d{1,2})?$/.test(String(v).replace(/[$,]/g, ''));
export const FORMATS = {
  money, number: (v) => !Number.isNaN(Number(v)) && v !== '',
  percent: (v) => !Number.isNaN(Number(v)) && Number(v) >= 0 && Number(v) <= 100,
  date: (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v)),
  email: (v) => typeof v === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v),
  text: (v) => typeof v === 'string',
};
// What each document type's template needs, and the format of each field.
export const TEMPLATES = {
  grant: { applicant_org: 'text', project_name: 'text', budget_total: 'money', local_match_pct: 'percent', start_date: 'date', end_date: 'date' },
  contract: { prime_contractor: 'text', contract_value: 'money', scope: 'text', start_date: 'date', end_date: 'date' },
  work_authorization: { contract_ref: 'text', scope: 'text', amount: 'money', start_date: 'date' },
  rfp: { scope: 'text', response_due: 'date', contact_email: 'email' },
  rfq: { scope: 'text', response_due: 'date', contact_email: 'email' },
  compliance: { program: 'text', reporting_period: 'text' },
  project_programming: { project_name: 'text', fiscal_year: 'number', budget_total: 'money' },
};
// The template's text: each area is filled from fields; people may then edit any area.
export const AREAS = {
  grant: { purpose: 'TxDOT will provide up to {budget_total} to {applicant_org} for {project_name}, with a local match of {local_match_pct} percent.', term: 'This agreement runs from {start_date} to {end_date}.', special_conditions: '' },
  contract: { scope_of_work: '{prime_contractor} will perform the following work: {scope}.', compensation: 'Total compensation shall not exceed {contract_value}.', term: 'Work begins {start_date} and ends {end_date}.', special_conditions: '' },
  work_authorization: { scope_of_work: 'Under {contract_ref}, the consultant will perform: {scope}.', compensation: 'Not to exceed {amount}, starting {start_date}.', special_conditions: '' },
  rfp: { solicitation: 'TxDOT requests proposals for: {scope}. Responses are due {response_due} to {contact_email}.', evaluation_criteria: '' },
  rfq: { solicitation: 'TxDOT requests qualifications for: {scope}. Responses are due {response_due} to {contact_email}.', evaluation_criteria: '' },
  compliance: { statement: 'Compliance filing for {program}, reporting period {reporting_period}.', findings: '' },
  project_programming: { summary: '{project_name}: fiscal year {fiscal_year}, total {budget_total}.', notes: '' },
};

// The template for a type: built-in fields plus any added at runtime (STORY-027).
export function templateFor(db, type) {
  const t = { ...(TEMPLATES[type] || {}) };
  for (const f of all(db, `SELECT name, type FROM field_definition WHERE entity = 'document' AND active = 1 AND (document_type = ? OR document_type IS NULL)`, type)) t[f.name] = f.type;
  return t;
}
function knownFormats(db) {
  const k = Object.assign({}, ...Object.values(TEMPLATES));
  for (const f of all(db, "SELECT name, type FROM field_definition WHERE entity = 'document' AND active = 1")) k[f.name] = f.type;
  return k;
}
const show = (v, fmt) => fmt === 'money' && v !== '' && v != null ? Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD' }) : String(v);
function renderArea(text, fields, tpl) {
  return text.replace(/\{(\w+)\}/g, (_, k) => (fields[k] === undefined || fields[k] === null || fields[k] === '' ? `[missing: ${k.replace(/_/g, ' ')}]` : show(fields[k], tpl[k])));
}

export function latestVersion(db, docId) {
  const v = one(db, 'SELECT * FROM document_version WHERE document_id = ? ORDER BY version_no DESC LIMIT 1', docId);
  if (!v) return null;
  if (checksum(v.content) !== v.checksum) throw new AppError(500, 'corrupt', `Version ${v.version_no} fails its checksum; nothing is built on a damaged copy`);
  return v;
}

function checkFormats(db, fields) {
  const known = knownFormats(db);
  const wrong = Object.entries(fields).filter(([k, v]) => known[k] && v !== null && v !== '' && !FORMATS[known[k]](v)).map(([k]) => `${k} should be ${known[k]}`);
  if (wrong.length) throw bad(`Some fields are in the wrong format: ${wrong.join('; ')}`, { fields: wrong });
}

/**
 * Write the next version. Must run inside a transaction. Fields from the previous version and
 * the document are merged under the new ones, the result is proven to have lost nothing, then
 * written with a checksum and read back before the caller commits.
 */
function writeVersion(db, actor, doc, prev, { updates = {}, areaEdits = null, summary, regenerate }) {
  const prevContent = prev ? JSON.parse(prev.content) : {};
  const fields = { ...stripMeta(prevContent), ...doc.data, ...updates, title: doc.title, document_type: doc.document_type };
  const lost = [...Object.keys(stripMeta(prevContent)), ...Object.keys(doc.data)].filter((k) => !(k in fields));
  if (lost.length) throw new AppError(500, 'carry_forward', `Fields would be lost: ${lost.join(', ')}`);
  checkFormats(db, fields);
  const tpl = templateFor(db, doc.document_type);
  const warnings = Object.keys(tpl).filter((k) => fields[k] === undefined || fields[k] === null || fields[k] === '').map((k) => `Missing ${k.replace(/_/g, ' ')}`);
  // Areas a person edited are kept as they wrote them; the rest are re-filled from the fields.
  const prevAreas = prevContent._areas || {}; const edited = new Set((prevContent._meta && prevContent._meta.edited_areas) || []);
  const areas = {};
  for (const [name, text] of Object.entries(AREAS[doc.document_type] || {})) areas[name] = edited.has(name) ? prevAreas[name] : regenerate || !(name in prevAreas) ? renderArea(text, fields, tpl) : prevAreas[name];
  if (areaEdits) for (const [name, text] of Object.entries(areaEdits)) { areas[name] = text; edited.add(name); }
  const version_no = (prev ? prev.version_no : 0) + 1;
  const content = JSON.stringify({ ...fields, _areas: areas, _meta: { owner: doc.owner, org_segment: doc.org_segment, due_at: doc.due_at, written_at: nowIso(), written_by: actor.name, generated_by: actor.name, from_version: prev ? prev.version_no : null, edited_areas: [...edited] } });
  const sum = checksum(content);
  run(db, `INSERT INTO document_version (id, document_id, version_no, change_summary, content, checksum, warnings, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('dv'), doc.id, version_no, summary, content, sum, JSON.stringify(warnings), actor.id, nowIso());
  const stored = { ...fields }; delete stored.title; delete stored.document_type;
  run(db, 'UPDATE document SET data = ? WHERE id = ?', JSON.stringify(stored), doc.id);
  const back = one(db, 'SELECT content FROM document_version WHERE document_id = ? AND version_no = ?', doc.id, version_no);
  if (!back || checksum(back.content) !== sum) throw new AppError(500, 'corrupt', 'The new version did not read back intact; nothing was saved');
  return { version_no, warnings, fields, areas, content: JSON.parse(content) };
}
const stripMeta = (c) => Object.fromEntries(Object.entries(c).filter(([k]) => !k.startsWith('_')));

function onFailure(db, actor, action, docId, err) {
  if (err instanceof AppError && !err.logged && err.status !== 401 && err.status !== 403 && err.status !== 404) audit(db, { actor, action, entity: 'document', entityId: docId, documentId: docId, outcome: 'failed', detail: { reason: err.message } });
}
function checkBase(prev, base) {
  if (base === undefined || base === null) return;
  if (!prev || Number(base) !== prev.version_no) throw conflict(`Someone saved version ${prev ? prev.version_no : 0} since you opened version ${base}. Reload to see their changes; yours were not saved.`, { current_version: prev ? prev.version_no : 0 });
}
const LOCKED = ['awaiting_signature', 'executed', 'closed'];

export function generateDocument(db, actor, docId, body = {}) {
  requirePerm(db, actor, 'document.generate', { entity: 'document', entityId: docId, documentId: docId });
  try {
    const doc = visibleDocument(db, actor, docId);
    const updates = cleanData(body.data);
    assertEditable(db, actor, 'document', updates, { entityId: docId, documentId: docId });
    const summary = str(body, 'change_summary', { max: 300, required: false }) || 'Generated from existing information';
    return tx(db, () => {
      const prev = latestVersion(db, docId);
      checkBase(prev, body.base_version);
      const v = writeVersion(db, actor, doc, prev, { updates, summary, regenerate: true });
      const carried = Object.keys(v.fields);
      audit(db, { actor, action: 'document.generate', entity: 'document', entityId: docId, documentId: docId, detail: { version_no: v.version_no, from_version: prev ? prev.version_no : null, carried_forward: carried.length, warnings: v.warnings } });
      return { version_no: v.version_no, warnings: v.warnings, carried_forward: carried, content: v.content };
    });
  } catch (err) { onFailure(db, actor, 'document.generate', docId, err); throw err; }
}

// Change a document's title, due date or fields (STORY-021). Each change is a version, and the
// history records exactly what changed, from what, to what.
export function modifyDocument(db, actor, docId, body = {}) {
  requirePerm(db, actor, 'document.edit', { entity: 'document', entityId: docId, documentId: docId });
  try {
    const doc = visibleDocument(db, actor, docId);
    if (LOCKED.includes(doc.status)) {
      audit(db, { actor, action: 'document.modify', entity: 'document', entityId: docId, documentId: docId, outcome: 'denied', detail: { reason: `locked while ${doc.status}` } });
      const err = conflict(`A document that is ${doc.status.replace(/_/g, ' ')} cannot be changed; amend the agreement instead`);
      err.logged = true; // recorded above as denied; not again as failed
      throw err;
    }
    const updates = cleanData(body.data);
    assertEditable(db, actor, 'document', updates, { entityId: docId, documentId: docId });
    const title = body.title !== undefined ? str(body, 'title', { max: 200 }) : doc.title;
    const due_at = body.due_at !== undefined ? isoDate(body, 'due_at') : doc.due_at;
    return tx(db, () => {
      const prev = latestVersion(db, docId);
      checkBase(prev, body.base_version);
      const diff = {};
      if (title !== doc.title) diff.title = { from: doc.title, to: title };
      if ((due_at || null) !== (doc.due_at || null)) diff.due_at = { from: doc.due_at, to: due_at };
      for (const [k, v] of Object.entries(updates)) if (JSON.stringify(doc.data[k]) !== JSON.stringify(v)) diff[k] = { from: doc.data[k] === undefined ? null : doc.data[k], to: v };
      if (!Object.keys(diff).length) return { version_no: prev ? prev.version_no : 0, changed: {} };
      run(db, 'UPDATE document SET title = ?, due_at = ? WHERE id = ?', title, due_at, docId);
      const fresh = { ...doc, title, due_at };
      const v = writeVersion(db, actor, fresh, prev, { updates, summary: str(body, 'change_summary', { max: 300, required: false }) || `Changed ${Object.keys(diff).map((k) => k.replace(/_/g, ' ')).join(', ')}` });
      audit(db, { actor, action: 'document.modify', entity: 'document', entityId: docId, documentId: docId, detail: { version_no: v.version_no, changes: diff } });
      return { version_no: v.version_no, changed: diff, warnings: v.warnings };
    });
  } catch (err) { onFailure(db, actor, 'document.modify', docId, err); throw err; }
}

// Edit the text of a generated document's content areas (STORY-006).
export function editAreas(db, actor, docId, body = {}) {
  requirePerm(db, actor, 'document.edit', { entity: 'document', entityId: docId, documentId: docId });
  try {
    const doc = visibleDocument(db, actor, docId);
    if (LOCKED.includes(doc.status)) throw conflict(`A document that is ${doc.status.replace(/_/g, ' ')} cannot be changed`);
    const allowed = Object.keys(AREAS[doc.document_type] || {});
    const edits = body.areas;
    if (!edits || typeof edits !== 'object' || Array.isArray(edits) || !Object.keys(edits).length) throw bad('areas must name at least one content area', { field: 'areas' });
    const unknown = Object.keys(edits).filter((k) => !allowed.includes(k));
    if (unknown.length) throw bad(`Not an editable area of this document: ${unknown.join(', ')}`, { field: 'areas' });
    for (const [k, v] of Object.entries(edits)) if (typeof v !== 'string' || v.length > 20000) throw bad(`${k} must be text of at most 20,000 characters`, { field: 'areas' });
    return tx(db, () => {
      const prev = latestVersion(db, docId);
      if (!prev || !JSON.parse(prev.content)._areas) throw conflict('Generate the document before editing its content');
      checkBase(prev, body.base_version);
      const before = JSON.parse(prev.content)._areas;
      const v = writeVersion(db, actor, doc, prev, { areaEdits: edits, summary: str(body, 'change_summary', { max: 300, required: false }) || `Edited ${Object.keys(edits).map((k) => k.replace(/_/g, ' ')).join(', ')}` });
      const changes = Object.fromEntries(Object.keys(edits).map((k) => [k, { from: before[k] === undefined ? null : before[k], to: edits[k] }]));
      audit(db, { actor, action: 'document.edit_areas', entity: 'document', entityId: docId, documentId: docId, detail: { version_no: v.version_no, changes } });
      return { version_no: v.version_no, areas: v.areas };
    });
  } catch (err) { onFailure(db, actor, 'document.edit_areas', docId, err); throw err; }
}

export function readVersion(db, actor, docId, versionNo) {
  requirePerm(db, actor, 'document.search', { entity: 'document', entityId: docId, documentId: docId });
  visibleDocument(db, actor, docId);
  const v = one(db, `SELECT v.*, u.name created_by_name FROM document_version v JOIN app_user u ON u.id = v.created_by WHERE v.document_id = ? AND v.version_no = ?`, docId, Number(versionNo));
  if (!v) throw new AppError(404, 'not_found', 'Version not found');
  const intact = checksum(v.content) === v.checksum;
  let content = null;
  if (intact) {
    const c = JSON.parse(v.content);
    const r = redact(db, actor, 'document', stripMeta(c));
    content = { ...r.data, _areas: c._areas || null, _meta: c._meta || null };
  }
  return { version_no: v.version_no, change_summary: v.change_summary, created_by: v.created_by_name, created_at: v.created_at, warnings: JSON.parse(v.warnings), intact, content };
}

// The document's history: every modification with what changed, and every version (STORY-021).
export function documentHistory(db, actor, docId) {
  requirePerm(db, actor, 'document.search', { entity: 'document', entityId: docId, documentId: docId });
  visibleDocument(db, actor, docId);
  const events = all(db, `SELECT a.at, a.action, a.outcome, a.detail, u.name actor FROM audit_event a LEFT JOIN app_user u ON u.id = a.actor_id
    WHERE a.document_id = ? AND a.action NOT LIKE 'access.%' AND a.action <> 'message.send' ORDER BY a.at, a.rowid`, docId).map((e) => ({ ...e, detail: JSON.parse(e.detail) }));
  const versions = all(db, `SELECT v.version_no, v.change_summary, v.created_at, u.name created_by, v.warnings FROM document_version v JOIN app_user u ON u.id = v.created_by
    WHERE v.document_id = ? ORDER BY v.version_no`, docId).map((v) => ({ ...v, warnings: JSON.parse(v.warnings) }));
  return { modifications: events, versions };
}
