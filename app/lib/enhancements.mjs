// Future enhancements (STORY-027, REQ-083). An architect proposes an enhancement; the system checks
// it against the design and the live data before anyone decides; someone other than the proposer
// accepts or rejects it; field and form changes are then applied at runtime, with no code change:
// document templates (generate.mjs) and application forms (applications.mjs) read field_definition,
// so a new field is validated, carried forward and reported missing from the moment it is applied.
// A feature that needs code is assessed against the system's extension points, so it is clear
// whether it fits the existing design or would need a redesign. Applying is one transaction and
// idempotent; the data is re-checked at apply time so nothing is applied on a stale assessment.
// Every proposal, check, decision and application is audited with the person and their role.
import { createHash } from 'node:crypto';
import { newId, nowIso, one, all, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, bad, notFound, conflict, str, permissionsOf } from './core.mjs';
import { TEMPLATES, FORMATS } from './generate.mjs';
import { FORM_FIELDS } from './applications.mjs';

const KINDS = ['field', 'form', 'feature'];
const ACTIONS = ['add', 'modify', 'retire'];
const NAME = /^[a-z][a-z0-9_]{1,39}$/;
// Where the design is meant to grow. A feature that fits these needs no redesign.
export const EXTENSION_POINTS = {
  field: 'Runtime fields: field_definition rows, read by templates and forms',
  form: 'Electronic data entry forms: a set of runtime fields for a document type or the application form',
  report_source: 'A new reportable source in reports.SOURCES (allow-listed fields, segment column)',
  dashboard_widget: 'A widget in dashboards.WIDGETS, keyed by permission',
  insight: 'A figure or chart in insights.compute',
  workflow: 'Approval routes are data: workflow_definition rows per document type',
  notification: 'Messages and alerts through notify (deduplicated, emailed through the outbox)',
  gateway: 'An outside system behind gateways.withRetry (timeout, capped retries, simulator)',
  export_format: 'An export format in reports.EXPORT_FORMATS',
  permission: 'A permission in core.PERMISSIONS, granted to roles as data',
  document_type: 'A new document type: a template entry plus a schema migration of the type list',
};

const who = (db, actor) => {
  const role = one(db, 'SELECT name FROM role WHERE id = ?', actor.role_id);
  return { id: actor.id, name: actor.name, role: role ? role.name : null };
};
const failed = (db, actor, action, err, id, by) => {
  if (err instanceof AppError && !err.logged && ![401, 403, 404].includes(err.status)) audit(db, { actor, action, entity: 'enhancement_proposal', entityId: id || null, outcome: 'failed', detail: { reason: err.message, user: by } });
};

// ---------- spec validation ----------
function fieldSpec(raw, at, { action } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad(`${at} must be an object`, { field: at });
  const act = action || raw.action || 'add';
  if (!ACTIONS.includes(act)) throw bad(`${at}.action must be one of: ${ACTIONS.join(', ')}`, { field: at });
  const entity = raw.entity;
  if (!['document', 'application'].includes(entity)) throw bad(`${at}.entity must be document or application`, { field: at });
  let documentType = raw.document_type ?? null;
  if (entity === 'application' && documentType) throw bad(`${at}.document_type applies only to document fields`, { field: at });
  if (documentType !== null && !TEMPLATES[documentType]) throw bad(`${at}.document_type must be one of: ${Object.keys(TEMPLATES).join(', ')}`, { field: at });
  if (typeof raw.name !== 'string' || !NAME.test(raw.name)) throw bad(`${at}.name must be 2-40 lower-case letters, digits or underscores, starting with a letter`, { field: at });
  const out = { action: act, entity, document_type: documentType, name: raw.name };
  if (act === 'add' || raw.label !== undefined) out.label = str(raw, 'label', { max: 80 });
  if (act === 'add' || raw.type !== undefined) {
    if (!FORMATS[raw.type]) throw bad(`${at}.type must be one of: ${Object.keys(FORMATS).join(', ')}`, { field: at });
    out.type = raw.type;
  }
  if (raw.required !== undefined) { if (typeof raw.required !== 'boolean') throw bad(`${at}.required must be true or false`, { field: at }); out.required = raw.required; }
  else if (act === 'add') out.required = false;
  if (act === 'modify' && out.label === undefined && out.type === undefined && out.required === undefined) throw bad(`${at}: say what to change (label, type or required)`, { field: at });
  return out;
}
function cleanSpec(kind, spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw bad('spec must be an object', { field: 'spec' });
  if (kind === 'field') return fieldSpec(spec, 'spec');
  if (kind === 'form') {
    const entity = spec.entity; const documentType = spec.document_type ?? null;
    if (!Array.isArray(spec.fields) || !spec.fields.length || spec.fields.length > 30) throw bad('spec.fields must list 1 to 30 fields', { field: 'spec.fields' });
    const fields = spec.fields.map((f, i) => fieldSpec({ ...f, entity, document_type: documentType }, `spec.fields[${i}]`, { action: 'add' }));
    if (new Set(fields.map((f) => f.name)).size !== fields.length) throw bad('A field appears twice in the form', { field: 'spec.fields' });
    return { entity, document_type: documentType, form_name: str(spec, 'form_name', { max: 120 }), fields };
  }
  const points = spec.extension_points;
  if (!Array.isArray(points) || !points.length || points.some((p) => typeof p !== 'string')) throw bad('spec.extension_points must list the parts of the system the feature touches', { field: 'spec.extension_points', known: Object.keys(EXTENSION_POINTS) });
  return { summary: str(spec, 'summary', { max: 2000 }), extension_points: [...new Set(points)] };
}

// ---------- compatibility: checked against the design and the data as it is now ----------
const definitions = (db, entity) => all(db, 'SELECT * FROM field_definition WHERE entity = ? AND active = 1', entity);
const builtIn = (entity) => (entity === 'application' ? FORM_FIELDS : Object.assign({}, ...Object.values(TEMPLATES)));

// Values stored today for a field: application forms, or document data of the type (any type if none).
function storedValues(db, f) {
  const rows = f.entity === 'application'
    ? all(db, "SELECT id, json_extract(form, '$.' || ?) v FROM application WHERE json_extract(form, '$.' || ?) IS NOT NULL", f.name, f.name)
    : all(db, `SELECT id, json_extract(data, '$.' || ?) v FROM document WHERE json_extract(data, '$.' || ?) IS NOT NULL${f.document_type ? ' AND document_type = ?' : ''}`, f.name, f.name, ...(f.document_type ? [f.document_type] : []));
  return rows.filter((r) => r.v !== '');
}

function assessField(db, f, issues, notes, affected) {
  const defs = definitions(db, f.entity);
  const same = defs.filter((d) => d.name === f.name && (d.document_type ?? null) === f.document_type);
  if (f.action === 'add') {
    if (builtIn(f.entity)[f.name]) issues.push(`"${f.name}" is a built-in ${f.entity} field; built-in fields change in a release, not at runtime`);
    if (same.length) issues.push(`"${f.name}" already exists for ${f.document_type || f.entity}`);
    // Document field formats are looked up by name across types, so one name must keep one type.
    const clash = defs.find((d) => d.name === f.name && d.type !== f.type);
    if (clash) issues.push(`"${f.name}" is already a ${clash.type} field for ${clash.document_type || 'all types'}; one name must keep one format`);
    const values = storedValues(db, f);
    const bad = values.filter((r) => !FORMATS[f.type](r.v));
    affected.push({ field: f.name, records_with_value: values.length, not_matching: bad.length });
    if (bad.length) issues.push(`${bad.length} existing record(s) already hold "${f.name}" values that are not ${f.type}`);
    return;
  }
  if (builtIn(f.entity)[f.name]) { issues.push(`"${f.name}" is a built-in ${f.entity} field; built-in fields change in a release, not at runtime`); return; }
  if (!same.length) { issues.push(`There is no active runtime field "${f.name}" for ${f.document_type || f.entity}`); return; }
  const cur = same[0];
  const values = storedValues(db, { ...f, document_type: cur.document_type });
  if (f.action === 'modify') {
    const type = f.type || cur.type;
    const bad = values.filter((r) => !FORMATS[type](r.v));
    affected.push({ field: f.name, records_with_value: values.length, not_matching: bad.length });
    if (f.type && f.type !== cur.type) {
      if (bad.length) issues.push(`${bad.length} existing record(s) hold "${f.name}" values that are not ${f.type}; correct them first`);
      else notes.push(`All ${values.length} stored value(s) of "${f.name}" are valid ${f.type}`);
      const other = definitions(db, f.entity).find((d) => d.name === f.name && d.id !== cur.id && d.type !== f.type);
      if (other) issues.push(`"${f.name}" is also a ${other.type} field for ${other.document_type || 'all types'}; one name must keep one format`);
    }
    if (f.required === true && !cur.required && f.entity === 'application') {
      const missing = one(db, "SELECT COUNT(*) n FROM application WHERE status = 'saved' AND COALESCE(json_extract(form, '$.' || ?), '') = ''", f.name).n;
      affected.push({ field: f.name, drafts_missing_value: missing });
      if (missing) notes.push(`${missing} draft application(s) will need "${f.name}" before they can be submitted; submitted ones are unaffected`);
    }
  } else {
    affected.push({ field: f.name, records_with_value: values.length });
    notes.push(`Retiring keeps the ${values.length} stored value(s); the field stops being asked for and checked`);
  }
}

export function assess(db, kind, spec) {
  const issues = []; const notes = []; const affected = []; let points = [];
  if (kind === 'field') { assessField(db, spec, issues, notes, affected); points = ['field']; }
  if (kind === 'form') { for (const f of spec.fields) assessField(db, f, issues, notes, affected); points = ['form', 'field']; }
  if (kind === 'feature') {
    points = spec.extension_points;
    const unknown = points.filter((p) => !EXTENSION_POINTS[p]);
    if (unknown.length) issues.push(`Not an extension point of this design: ${unknown.join(', ')}. This would need a redesign; known points: ${Object.keys(EXTENSION_POINTS).join(', ')}`);
    if (points.includes('document_type')) notes.push('A new document type also needs a schema migration of the document type list');
    notes.push('A feature is built and released; it is not applied at runtime');
  }
  const redesign = kind === 'feature' && issues.length > 0;
  const fingerprint = createHash('sha256').update(JSON.stringify({ issues, affected })).digest('hex').slice(0, 16);
  return { compatible: issues.length === 0, redesign_required: redesign, runtime_applicable: kind !== 'feature', issues, notes, affected,
    extension_points: points.filter((p) => EXTENSION_POINTS[p]).map((p) => ({ id: p, how: EXTENSION_POINTS[p] })), checked_at: nowIso(), fingerprint };
}

// ---------- the workflow ----------
const shape = (r) => ({ id: r.id, title: r.title, description: r.description, kind: r.kind, spec: JSON.parse(r.spec), compatibility: JSON.parse(r.compatibility), status: r.status, proposed_by: r.proposed_by, created_at: r.created_at, decided_by: r.decided_by, decided_at: r.decided_at });
function canSee(db, actor) {
  if (!actor) throw new AppError(401, 'signed_out', 'Sign in first');
  const p = permissionsOf(db, actor);
  if (p.has('system.architect')) return requirePerm(db, actor, 'system.architect');
  return requirePerm(db, actor, 'role.manage');
}
function load(db, id) { const r = one(db, 'SELECT * FROM enhancement_proposal WHERE id = ?', id); if (!r) throw notFound('Enhancement proposal'); return r; }

export function listProposals(db, actor) { canSee(db, actor); return all(db, 'SELECT * FROM enhancement_proposal ORDER BY created_at DESC').map(shape); }
export function getProposal(db, actor, id) { canSee(db, actor); return shape(load(db, id)); }

export function proposeEnhancement(db, actor, body) {
  requirePerm(db, actor, 'system.architect');
  const by = who(db, actor);
  try {
    const title = str(body, 'title', { max: 160 }); const description = str(body, 'description', { max: 4000 });
    if (!KINDS.includes(body.kind)) throw bad(`kind must be one of: ${KINDS.join(', ')}`, { field: 'kind' });
    const spec = cleanSpec(body.kind, body.spec);
    const c = assess(db, body.kind, spec);
    return tx(db, () => {
      const id = newId('en'); const at = nowIso();
      run(db, `INSERT INTO enhancement_proposal (id, title, description, kind, spec, compatibility, status, proposed_by, created_at) VALUES (?,?,?,?,?,?, 'proposed', ?, ?)`, id, title, description, body.kind, JSON.stringify(spec), JSON.stringify(c), actor.id, at);
      audit(db, { actor, action: 'enhancement.propose', entity: 'enhancement_proposal', entityId: id, detail: { title, kind: body.kind, spec, compatible: c.compatible, redesign_required: c.redesign_required, issues: c.issues, proposed_at: at, architect: by } });
      return shape(load(db, id));
    });
  } catch (err) { failed(db, actor, 'enhancement.propose', err, null, by); throw err; }
}

// Accept or reject. Someone other than the proposer decides; an incompatible proposal cannot be accepted.
export function decideEnhancement(db, actor, id, body) {
  requirePerm(db, actor, 'role.manage', { entity: 'enhancement_proposal', entityId: id });
  const by = who(db, actor);
  try {
    const p = load(db, id);
    if (p.proposed_by === actor.id) {
      audit(db, { actor, action: 'enhancement.decide', entity: 'enhancement_proposal', entityId: id, outcome: 'denied', detail: { reason: 'own proposal', user: by } });
      throw new AppError(403, 'forbidden', 'Someone other than the proposer must decide');
    }
    if (!['accept', 'reject'].includes(body.decision)) throw bad('decision must be accept or reject', { field: 'decision' });
    const note = body.note == null ? null : str(body, 'note', { max: 2000 });
    const c = assess(db, p.kind, JSON.parse(p.spec)); // re-checked: the data may have moved since it was proposed
    if (body.decision === 'accept' && !c.compatible) {
      run(db, 'UPDATE enhancement_proposal SET compatibility = ? WHERE id = ?', JSON.stringify(c), id);
      throw new AppError(409, 'incompatible', `This enhancement is not compatible: ${c.issues.join('; ')}`, { issues: c.issues });
    }
    return tx(db, () => {
      const status = body.decision === 'accept' ? 'accepted' : 'rejected';
      const u = run(db, `UPDATE enhancement_proposal SET status = ?, compatibility = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'proposed'`, status, JSON.stringify(c), actor.id, nowIso(), id);
      if (Number(u.changes) !== 1) throw conflict(`This proposal was already ${load(db, id).status}`);
      audit(db, { actor, action: 'enhancement.decide', entity: 'enhancement_proposal', entityId: id, detail: { decision: status, note, compatible: c.compatible, user: by } });
      return shape(load(db, id));
    });
  } catch (err) { failed(db, actor, 'enhancement.decide', err, id, by); throw err; }
}

// Apply an accepted field or form enhancement: all of it in one transaction, or none of it.
// Applying again after a lost reply reports it as already applied and changes nothing.
export function applyEnhancement(db, actor, id) {
  requirePerm(db, actor, 'system.architect', { entity: 'enhancement_proposal', entityId: id });
  const by = who(db, actor);
  try {
    const p = load(db, id);
    if (p.status === 'applied') return { ...shape(p), already_applied: true };
    if (p.kind === 'feature') throw conflict('A feature proposal is built and released, not applied at runtime');
    if (p.status !== 'accepted') throw conflict(`Only an accepted proposal can be applied; this one is ${p.status}`);
    const spec = JSON.parse(p.spec);
    const before = JSON.parse(p.compatibility);
    let result;
    try {
      result = tx(db, () => {
        const c = assess(db, p.kind, spec);
        if (!c.compatible) throw new AppError(409, 'incompatible', `This enhancement is no longer compatible: ${c.issues.join('; ')}`, { issues: c.issues });
        // The data it was approved on must still be the data it is applied to.
        if (c.fingerprint !== before.fingerprint) {
          const e = new AppError(409, 'data_mismatch', 'The data changed after this proposal was approved; it is back for a decision with the new check.', { before: before.affected, now: c.affected });
          e.recheck = c; throw e;
        }
        const fields = p.kind === 'form' ? spec.fields : [spec];
        const changes = fields.map((f) => applyField(db, actor, f));
        const u = run(db, `UPDATE enhancement_proposal SET status = 'applied' WHERE id = ? AND status = 'accepted'`, id);
        if (Number(u.changes) !== 1) throw conflict('This proposal was changed while it was being applied; nothing was applied');
        audit(db, { actor, action: 'enhancement.apply', entity: 'enhancement_proposal', entityId: id, detail: { kind: p.kind, changes, applied_at: nowIso(), architect: by } });
        return { ...shape(load(db, id)), changes, already_applied: false };
      });
    } catch (err) {
      if (err.recheck) run(db, `UPDATE enhancement_proposal SET status = 'proposed', compatibility = ?, decided_by = NULL, decided_at = NULL WHERE id = ? AND status = 'accepted'`, JSON.stringify(err.recheck), id);
      if (err instanceof AppError) throw err;
      audit(db, { actor, action: 'enhancement.apply', entity: 'enhancement_proposal', entityId: id, outcome: 'failed', detail: { reason: err.message, user: by } });
      const e = new AppError(503, 'enhancement_unavailable', 'The enhancement could not be applied: the database did not answer. Nothing was changed; try again.');
      e.logged = true; throw e;
    }
    return result;
  } catch (err) { failed(db, actor, 'enhancement.apply', err, id, by); throw err; }
}

function applyField(db, actor, f) {
  if (f.action === 'add') {
    const fid = newId('fd');
    run(db, 'INSERT INTO field_definition (id, entity, document_type, name, label, type, required, active, created_by, created_at) VALUES (?,?,?,?,?,?,?,1,?,?)',
      fid, f.entity, f.document_type, f.name, f.label, f.type, f.required ? 1 : 0, actor.id, nowIso());
    return { action: 'add', field_id: fid, name: f.name, entity: f.entity, document_type: f.document_type, type: f.type, required: !!f.required };
  }
  const cur = one(db, 'SELECT * FROM field_definition WHERE entity = ? AND name = ? AND COALESCE(document_type, \'\') = COALESCE(?, \'\') AND active = 1', f.entity, f.name, f.document_type);
  if (f.action === 'retire') {
    run(db, 'UPDATE field_definition SET active = 0 WHERE id = ?', cur.id);
    return { action: 'retire', field_id: cur.id, name: f.name };
  }
  const next = { label: f.label ?? cur.label, type: f.type ?? cur.type, required: f.required ?? !!cur.required };
  run(db, 'UPDATE field_definition SET label = ?, type = ?, required = ? WHERE id = ?', next.label, next.type, next.required ? 1 : 0, cur.id);
  return { action: 'modify', field_id: cur.id, name: f.name, from: { label: cur.label, type: cur.type, required: !!cur.required }, to: next };
}

// The runtime fields in force, for forms to render.
export function listFields(db, actor) {
  if (!actor) throw new AppError(401, 'signed_out', 'Sign in first');
  return all(db, 'SELECT id, entity, document_type, name, label, type, required FROM field_definition WHERE active = 1 ORDER BY entity, document_type, name').map((r) => ({ ...r, required: !!r.required }));
}
