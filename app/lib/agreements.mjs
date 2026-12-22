// Agreements and their amendments (STORY-017). An amendment is proposed against the revision
// it was written for, approved by someone else, and applied with before and after on record.
import { newId, nowIso, one, all, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, bad, notFound, conflict, str, isoDate, scopeSql, assertSegment } from './core.mjs';
import { visibleDocument } from './documents.mjs';
import { notify } from './notify.mjs';

const TYPES = ['project', 'grant', 'contract', 'work_authorization', 'ramp'];
const AMENDABLE = ['value', 'ends_on', 'starts_on', 'prime_contractor'];
const failed = (db, actor, action, err, detail) => { if (err instanceof AppError && ![401, 403, 404].includes(err.status)) audit(db, { actor, action, entity: 'agreement', entityId: detail.agreementId || null, outcome: 'failed', detail: { reason: err.message } }); };

function money(v, field) {
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,]/g, ''));
  if (!Number.isFinite(n) || n <= 0 || Math.round(n * 100) / 100 !== n) throw bad(`${field} must be a positive amount in dollars and cents`, { field });
  return n;
}

// Paid out so far: payments and reimbursements sent or paid, less refunds.
export function paidAgainst(db, agreementId) {
  return one(db, `SELECT IFNULL(SUM(CASE WHEN kind = 'refund' THEN -amount ELSE amount END), 0) n FROM payment_transaction
    WHERE agreement_id = ? AND status IN ('approved','sent','paid')`, agreementId).n;
}

export function listAgreements(db, actor) {
  requirePerm(db, actor, 'document.search');
  const s = scopeSql(db, actor, 'a.org_segment_id');
  return all(db, `SELECT a.*, o.name org_segment FROM agreement a JOIN org_segment o ON o.id = a.org_segment_id WHERE ${s.sql} ORDER BY a.created_at DESC`, ...s.params)
    .map((a) => ({ ...a, paid: paidAgainst(db, a.id) }));
}

export function getAgreement(db, actor, id) {
  requirePerm(db, actor, 'document.search');
  const a = one(db, 'SELECT a.*, o.name org_segment FROM agreement a JOIN org_segment o ON o.id = a.org_segment_id WHERE a.id = ?', id);
  if (!a) throw notFound('Agreement');
  assertSegment(db, actor, a.org_segment_id, { what: 'Agreement', entity: 'agreement', entityId: id });
  a.paid = paidAgainst(db, id);
  a.amendments = all(db, `SELECT m.*, u.name created_by_name, d.name decided_by_name FROM amendment m JOIN app_user u ON u.id = m.created_by
    LEFT JOIN app_user d ON d.id = m.decided_by WHERE m.agreement_id = ? ORDER BY m.created_at DESC`, id).map((m) => ({ ...m, changes: JSON.parse(m.changes), before: JSON.parse(m.before) }));
  return a;
}

export function createAgreement(db, actor, body) {
  requirePerm(db, actor, 'agreement.manage');
  try {
    const doc = visibleDocument(db, actor, str(body, 'document_id', { max: 40 }));
    if (!['approved', 'executed'].includes(doc.status)) throw conflict('An agreement is recorded from an approved or executed document');
    const name = str(body, 'name', { max: 200 });
    const agreement_type = str(body, 'agreement_type', { max: 30 });
    if (!TYPES.includes(agreement_type)) throw bad('agreement_type must be project, grant, contract, work_authorization or ramp', { field: 'agreement_type' });
    const prime = str(body, 'prime_contractor', { max: 200 });
    const value = money(body.value, 'value');
    const starts = isoDate(body, 'starts_on', { required: true }); const ends = isoDate(body, 'ends_on', { required: true });
    if (ends <= starts) throw bad('ends_on must be after starts_on', { field: 'ends_on' });
    return tx(db, () => {
      const id = newId('ag');
      run(db, `INSERT INTO agreement (id, name, document_id, org_segment_id, agreement_type, prime_contractor, value, status, starts_on, ends_on, created_by, created_at)
        VALUES (?,?,?,?,?,?,?,'active',?,?,?,?)`, id, name, doc.id, doc.org_segment_id, agreement_type, prime, value, starts, ends, actor.id, nowIso());
      audit(db, { actor, action: 'agreement.create', entity: 'agreement', entityId: id, documentId: doc.id, detail: { name, value, agreement_type } });
      return getAgreement(db, actor, id);
    });
  } catch (err) { failed(db, actor, 'agreement.create', err, {}); throw err; }
}

export function proposeAmendment(db, actor, agreementId, body) {
  requirePerm(db, actor, 'agreement.manage', { entity: 'agreement', entityId: agreementId });
  try {
    const a = getAgreement(db, actor, agreementId);
    if (a.status === 'closed') throw conflict('A closed agreement cannot be amended');
    const reason = str(body, 'reason', { max: 2000 });
    const raw = body.changes;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('changes must name what is amended', { field: 'changes' });
    const unknown = Object.keys(raw).filter((k) => !AMENDABLE.includes(k));
    if (unknown.length) throw bad(`These cannot be amended: ${unknown.join(', ')}`, { field: 'changes' });
    const changes = {};
    if ('value' in raw) changes.value = money(raw.value, 'value');
    if ('starts_on' in raw) changes.starts_on = isoDate(raw, 'starts_on', { required: true });
    if ('ends_on' in raw) changes.ends_on = isoDate(raw, 'ends_on', { required: true });
    if ('prime_contractor' in raw) changes.prime_contractor = str(raw, 'prime_contractor', { max: 200 });
    for (const k of Object.keys(changes)) if (changes[k] === a[k]) delete changes[k];
    if (!Object.keys(changes).length) throw bad('The amendment changes nothing', { field: 'changes' });
    const after = { ...a, ...changes };
    if (after.ends_on <= after.starts_on) throw bad('The amended end date must be after the start date', { field: 'changes' });
    const effective_on = isoDate(body, 'effective_on', { required: true });
    if (body.base_revision !== undefined && Number(body.base_revision) !== a.revision) throw conflict(`The agreement changed since you opened it (now revision ${a.revision}). Reload and try again.`);
    return tx(db, () => {
      const id = newId('am');
      const before = Object.fromEntries(Object.keys(changes).map((k) => [k, a[k]]));
      run(db, `INSERT INTO amendment (id, agreement_id, reason, changes, before, base_revision, status, effective_on, created_by, created_at) VALUES (?,?,?,?,?,?,'in_review',?,?,?)`,
        id, agreementId, reason, JSON.stringify(changes), JSON.stringify(before), a.revision, effective_on, actor.id, nowIso());
      audit(db, { actor, action: 'amendment.propose', entity: 'agreement', entityId: agreementId, documentId: a.document_id, detail: { amendment_id: id, before, changes, reason } });
      return { id, status: 'in_review', changes, before };
    });
  } catch (err) { failed(db, actor, 'amendment.propose', err, { agreementId }); throw err; }
}

export function decideAmendment(db, actor, amendmentId, body) {
  const m = one(db, 'SELECT * FROM amendment WHERE id = ?', amendmentId);
  if (!m) throw notFound('Amendment');
  requirePerm(db, actor, 'agreement.approve', { entity: 'agreement', entityId: m.agreement_id });
  try {
    const a = getAgreement(db, actor, m.agreement_id);
    if (m.status !== 'in_review') throw conflict(`This amendment was already ${m.status}`);
    if (m.created_by === actor.id) throw new AppError(403, 'forbidden', 'Someone other than the proposer must decide an amendment');
    const decision = str(body, 'decision', { max: 10 });
    if (!['approved', 'rejected'].includes(decision)) throw bad('decision must be approved or rejected', { field: 'decision' });
    const note = str(body, 'note', { max: 2000, required: decision === 'rejected' });
    const changes = JSON.parse(m.changes);
    return tx(db, () => {
      // Both writes check their own preconditions, so of two decisions racing on the same
      // amendment, or two amendments racing on the same agreement, only one lands.
      const d = run(db, "UPDATE amendment SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ? AND status = 'in_review'", decision, actor.id, nowIso(), note, amendmentId);
      if (Number(d.changes) !== 1) throw conflict('This amendment was already decided');
      if (decision === 'approved') {
        const paid = paidAgainst(db, a.id);
        if (changes.value !== undefined && changes.value < paid) throw conflict(`The new value is less than the ${paid.toFixed(2)} already paid against this agreement`);
        const keys = Object.keys(changes).filter((k) => AMENDABLE.includes(k));
        const sets = keys.map((k) => `${k} = ?`).join(', ');
        const u = run(db, `UPDATE agreement SET ${sets}, status = 'amended', revision = revision + 1 WHERE id = ? AND revision = ?`, ...keys.map((k) => changes[k]), a.id, m.base_revision);
        if (Number(u.changes) !== 1) throw conflict('The agreement was amended after this amendment was written; it must be re-proposed against the current terms');
      }
      audit(db, { actor, action: `amendment.${decision}`, entity: 'agreement', entityId: a.id, documentId: a.document_id, detail: { amendment_id: amendmentId, before: JSON.parse(m.before), after: changes, note } });
      notify(db, { recipientId: m.created_by, sender: actor, documentId: a.document_id, subject: `Amendment ${decision}: ${a.name}`, body: note || 'Applied to the agreement.', dedupeKey: `amendment:${amendmentId}:${decision}` });
      return getAgreement(db, actor, a.id);
    });
  } catch (err) { failed(db, actor, 'amendment.decide', err, { agreementId: m.agreement_id }); throw err; }
}
