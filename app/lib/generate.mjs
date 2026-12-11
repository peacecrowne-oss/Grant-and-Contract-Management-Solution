// Generate a new version of a document from everything already known about it (STORY-014).
// Nothing is dropped: every field of the last version and of the document carries forward,
// fields a template needs but nobody has supplied come back as warnings, and fields in the
// wrong format stop the generation before anything is written.
import { newId, nowIso, one, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, bad, str } from './core.mjs';
import { getDocumentRaw, cleanData, checksum } from './documents.mjs';

const money = (v) => typeof v === 'number' ? Number.isFinite(v) && v >= 0 : /^\d+(\.\d{1,2})?$/.test(String(v).replace(/[$,]/g, ''));
const FORMATS = {
  money, number: (v) => !Number.isNaN(Number(v)),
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
// Formats checked wherever a field of this name appears, required by the template or not.
const KNOWN = Object.assign({}, ...Object.values(TEMPLATES));

function latestVersion(db, docId) {
  const v = one(db, 'SELECT * FROM document_version WHERE document_id = ? ORDER BY version_no DESC LIMIT 1', docId);
  if (!v) return null;
  if (checksum(v.content) !== v.checksum) throw new AppError(500, 'corrupt', `Version ${v.version_no} fails its checksum; generation stopped so a damaged copy is not carried forward`);
  return v;
}

export function generateDocument(db, actor, docId, body = {}) {
  requirePerm(db, actor, 'document.generate', { entity: 'document', entityId: docId, documentId: docId });
  try {
    const doc = getDocumentRaw(db, docId);
    const updates = cleanData(body.data);
    const summary = str(body, 'change_summary', { max: 300, required: false }) || 'Generated from existing information';
    return tx(db, () => {
      const prev = latestVersion(db, docId);
      const prevContent = prev ? JSON.parse(prev.content) : {};
      const fields = { ...prevContent, ...doc.data, ...updates, title: doc.title, document_type: doc.document_type };
      delete fields._meta;
      // Carry-forward check: every field already known must be in the output.
      const lost = [...Object.keys(prevContent), ...Object.keys(doc.data)].filter((k) => k !== '_meta' && !(k in fields));
      if (lost.length) throw new AppError(500, 'carry_forward', `Fields would be lost: ${lost.join(', ')}`);
      const wrong = Object.entries(fields).filter(([k, v]) => KNOWN[k] && v !== null && v !== '' && !FORMATS[KNOWN[k]](v)).map(([k]) => `${k} should be ${KNOWN[k]}`);
      if (wrong.length) throw bad(`Some fields are in the wrong format: ${wrong.join('; ')}`, { fields: wrong });
      const template = TEMPLATES[doc.document_type] || {};
      const warnings = Object.keys(template).filter((k) => fields[k] === undefined || fields[k] === null || fields[k] === '').map((k) => `Missing ${k.replace(/_/g, ' ')}`);
      const version_no = (prev ? prev.version_no : 0) + 1;
      const content = JSON.stringify({ ...fields, _meta: { owner: doc.owner, org_segment: doc.org_segment, due_at: doc.due_at, generated_at: nowIso(), generated_by: actor.name, from_version: prev ? prev.version_no : null } });
      const sum = checksum(content);
      run(db, `INSERT INTO document_version (id, document_id, version_no, change_summary, content, checksum, warnings, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
        newId('dv'), docId, version_no, summary, content, sum, JSON.stringify(warnings), actor.id, nowIso());
      const stored = { ...fields }; delete stored.title; delete stored.document_type;
      run(db, 'UPDATE document SET data = ? WHERE id = ?', JSON.stringify(stored), docId);
      // Read back what was written before committing it.
      const back = one(db, 'SELECT content, checksum FROM document_version WHERE document_id = ? AND version_no = ?', docId, version_no);
      if (!back || checksum(back.content) !== sum) throw new AppError(500, 'corrupt', 'The generated version did not read back intact');
      const carried = Object.keys(fields);
      audit(db, { actor, action: 'document.generate', entity: 'document', entityId: docId, documentId: docId, detail: { version_no, from_version: prev ? prev.version_no : null, carried_forward: carried.length, warnings } });
      return { version_no, warnings, carried_forward: carried, content: JSON.parse(content) };
    });
  } catch (err) {
    if (err instanceof AppError && err.status !== 401 && err.status !== 403) audit(db, { actor, action: 'document.generate', entity: 'document', entityId: docId, documentId: docId, outcome: 'failed', detail: { reason: err.message } });
    throw err;
  }
}

export function readVersion(db, actor, docId, versionNo) {
  requirePerm(db, actor, 'document.search', { entity: 'document', entityId: docId, documentId: docId });
  const v = one(db, `SELECT v.*, u.name created_by_name FROM document_version v JOIN app_user u ON u.id = v.created_by WHERE v.document_id = ? AND v.version_no = ?`, docId, Number(versionNo));
  if (!v) throw new AppError(404, 'not_found', 'Version not found');
  const intact = checksum(v.content) === v.checksum;
  return { version_no: v.version_no, change_summary: v.change_summary, created_by: v.created_by_name, created_at: v.created_at, warnings: JSON.parse(v.warnings), intact, content: intact ? JSON.parse(v.content) : null };
}
