// Approval routes per document type (STORY-002) and concurrent, multi-tier reviews (STORY-003).
// A route is a list of steps grouped into tiers. Every step in a tier is reviewed at the same time
// by a different person; the next tier opens only when every review in the tier before is approved.
import { newId, nowIso, one, all, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, bad, notFound, conflict, str, canSeeSegment, userById } from './core.mjs';
import { DOCUMENT_TYPES, getDocumentRaw, visibleDocument } from './documents.mjs';
import { notify } from './notify.mjs';
import { enforceTimeFrames } from './deadlines.mjs';

export function listWorkflows(db, actor) {
  requirePerm(db, actor, 'document.search');
  return all(db, 'SELECT * FROM workflow_definition ORDER BY document_type, is_active DESC, name').map((w) => ({
    ...w, is_active: !!w.is_active,
    steps: all(db, `SELECT s.*, r.name approver_role FROM workflow_step s JOIN role r ON r.id = s.approver_role_id
                    WHERE s.workflow_definition_id = ? ORDER BY s.tier, s.step_order`, w.id),
  }));
}

export function defineWorkflow(db, actor, body) {
  requirePerm(db, actor, 'workflow.manage');
  try {
    const name = str(body, 'name', { max: 120 });
    const document_type = str(body, 'document_type', { max: 40 });
    if (!DOCUMENT_TYPES.includes(document_type)) throw bad('Unknown document type', { field: 'document_type' });
    const steps = body.steps;
    if (!Array.isArray(steps) || !steps.length) throw bad('A route needs at least one step', { field: 'steps' });
    const tiers = [...new Set(steps.map((s) => s.tier))].sort((a, b) => a - b);
    if (tiers.some((t, i) => !Number.isInteger(t) || t !== i + 1)) throw bad('Tiers must be whole numbers counting up from 1 with no gaps', { field: 'steps' });
    return tx(db, () => {
      for (const s of steps) {
        str(s, 'name', { max: 120 });
        if (!one(db, 'SELECT id FROM role WHERE id = ?', s.approver_role_id)) throw bad(`Unknown approver role on step "${s.name}"`, { field: 'steps' });
      }
      const old = one(db, 'SELECT id FROM workflow_definition WHERE document_type = ? AND is_active = 1', document_type);
      if (old) run(db, 'UPDATE workflow_definition SET is_active = 0 WHERE id = ?', old.id);
      const id = newId('wd');
      run(db, 'INSERT INTO workflow_definition (id, name, document_type, is_active) VALUES (?,?,?,1)', id, name, document_type);
      steps.forEach((s, i) => run(db, `INSERT INTO workflow_step (id, workflow_definition_id, step_order, tier, name, approver_role_id, visible_to_external)
        VALUES (?,?,?,?,?,?,?)`, newId('ws'), id, i + 1, s.tier, s.name.trim(), s.approver_role_id, s.visible_to_external ? 1 : 0));
      // Drafts not yet sent pick up the new route; documents already in review keep the one they started on.
      const moved = run(db, `UPDATE document SET workflow_definition_id = ? WHERE document_type = ? AND status = 'draft'`, id, document_type);
      audit(db, { actor, action: 'workflow.define', entity: 'workflow_definition', entityId: id, detail: { name, document_type, replaced: old ? old.id : null, steps: steps.length, drafts_moved: Number(moved.changes) } });
      return listWorkflows(db, actor).find((w) => w.id === id);
    });
  } catch (err) {
    if (err instanceof AppError && err.status === 422) audit(db, { actor, action: 'workflow.define', outcome: 'failed', detail: { reason: err.message } });
    throw err;
  }
}

// Choose who reviews one step: someone holding the step's role, not the document's owner,
// preferring the document's own district, then whoever has the fewest reviews waiting.
// Only someone who can see the document under data segregation is eligible.
function pickReviewer(db, doc, step) {
  return all(db, `SELECT u.id, u.name FROM app_user u WHERE u.role_id = ? AND u.id <> ? AND u.is_external = 0
    ORDER BY (u.org_segment_id = ?) DESC,
             (SELECT COUNT(*) FROM review r WHERE r.reviewer_id = u.id AND r.decision = 'pending') ASC, u.name ASC`,
  step.approver_role_id, doc.owner_id, doc.org_segment_id).find((u) => canSeeSegment(db, userById(db, u.id), doc.org_segment_id)) || null;
}

/**
 * Move a document in review as far as its approvals allow: open the next tier's reviews, or mark
 * it approved after the last tier. Safe to call again at any point; it never opens a review twice.
 * Must run inside a transaction.
 */
function advance(db, actor, docId) {
  const doc = getDocumentRaw(db, docId);
  if (doc.status !== 'in_review') return { status: doc.status, opened: [] };
  const steps = all(db, `SELECT s.*, r.name role_name FROM workflow_step s JOIN role r ON r.id = s.approver_role_id
                         WHERE s.workflow_definition_id = ? ORDER BY s.tier, s.step_order`, doc.workflow_definition_id);
  const reviews = all(db, 'SELECT * FROM review WHERE document_id = ? AND round = ?', docId, doc.review_round);
  const tiers = [...new Set(steps.map((s) => s.tier))];
  for (const tier of tiers) {
    const inTier = steps.filter((s) => s.tier === tier);
    const missing = inTier.filter((s) => !reviews.some((r) => r.workflow_step_id === s.id));
    if (missing.length) {
      const opened = [];
      for (const s of missing) {
        const who = pickReviewer(db, doc, s);
        if (!who) throw conflict(`Nobody holds the role "${s.role_name}" to review step "${s.name}"`, { step: s.name, tier });
        const id = newId('rv');
        run(db, `INSERT INTO review (id, document_id, workflow_step_id, reviewer_id, decision, requested_at, round) VALUES (?,?,?,?,'pending',?,?)`,
          id, docId, s.id, who.id, nowIso(), doc.review_round);
        audit(db, { actor, action: 'review.request', entity: 'review', entityId: id, documentId: docId, detail: { step: s.name, tier, reviewer_id: who.id } });
        notify(db, { recipientId: who.id, sender: actor, documentId: docId, subject: `Review requested: ${doc.title}`, body: `Step "${s.name}" (tier ${tier}) is waiting on you.`, dedupeKey: `review:${id}:requested` });
        opened.push({ id, step: s.name, tier, reviewer: who.name });
      }
      return { status: 'in_review', tier, opened };
    }
    const mine = reviews.filter((r) => inTier.some((s) => s.id === r.workflow_step_id));
    if (mine.some((r) => r.decision !== 'approved')) return { status: 'in_review', tier, opened: [] };
  }
  run(db, `UPDATE document SET status = 'approved' WHERE id = ?`, docId);
  audit(db, { actor, action: 'workflow.complete', entity: 'document', entityId: docId, documentId: docId, detail: { round: doc.review_round } });
  notify(db, { recipientId: doc.owner_id, sender: actor, documentId: docId, subject: `Approved: ${doc.title}`, body: 'Every review on the route is approved.', dedupeKey: `doc:${docId}:round:${doc.review_round}:approved` });
  return { status: 'approved', opened: [] };
}

// When routing fails, the owner hears about it and the failure is on the record.
function routingFailed(db, actor, doc, action, err) {
  tx(db, () => {
    audit(db, { actor, action, entity: 'document', entityId: doc.id, documentId: doc.id, outcome: 'failed', detail: { reason: err.message, ...err.extra } });
    notify(db, { recipientId: doc.owner_id, sender: actor, documentId: doc.id, kind: 'alert', subject: `Routing stopped: ${doc.title}`, body: err.message, dedupeKey: `doc:${doc.id}:round:${doc.review_round}:${action}:failed:${err.extra.step || ''}` });
  });
}

export function startWorkflow(db, actor, docId) {
  requirePerm(db, actor, 'workflow.start', { entity: 'document', entityId: docId, documentId: docId });
  const doc = visibleDocument(db, actor, docId);
  if (doc.status !== 'draft') throw conflict(`Only a draft can be sent for review; this one is ${doc.status.replace('_', ' ')}`);
  if (!doc.workflow_definition_id) {
    const err = conflict(`No approval route is defined for ${doc.document_type.replace('_', ' ')} documents`, { step: '' });
    audit(db, { actor, action: 'workflow.start', entity: 'document', entityId: docId, documentId: docId, outcome: 'failed', detail: { reason: err.message } });
    throw err;
  }
  enforceTimeFrames(db, actor, doc); // STORY-022: an overdue required document blocks review
  try {
    return tx(db, () => {
      run(db, `UPDATE document SET status = 'in_review', review_round = review_round + 1 WHERE id = ?`, docId);
      audit(db, { actor, action: 'workflow.start', entity: 'document', entityId: docId, documentId: docId, detail: { workflow_definition_id: doc.workflow_definition_id, round: doc.review_round + 1 } });
      return advance(db, actor, docId);
    });
  } catch (err) {
    if (err instanceof AppError && err.status === 409) routingFailed(db, actor, doc, 'workflow.start', err);
    throw err;
  }
}

// Retry routing for a document whose next tier could not be assigned earlier.
export function retryRouting(db, actor, docId) {
  requirePerm(db, actor, 'workflow.start', { entity: 'document', entityId: docId, documentId: docId });
  const doc = visibleDocument(db, actor, docId);
  try {
    return tx(db, () => advance(db, actor, docId));
  } catch (err) {
    if (err instanceof AppError && err.status === 409) routingFailed(db, actor, doc, 'workflow.advance', err);
    throw err;
  }
}

export function myReviews(db, actor) {
  requirePerm(db, actor, 'review.decide');
  return all(db, `SELECT rv.id, rv.document_id, d.title, d.document_type, s.name step, s.tier, rv.requested_at, o.name owner
    FROM review rv JOIN document d ON d.id = rv.document_id JOIN workflow_step s ON s.id = rv.workflow_step_id JOIN app_user o ON o.id = d.owner_id
    WHERE rv.reviewer_id = ? AND rv.decision = 'pending' ORDER BY rv.requested_at`, actor.id);
}

export function decideReview(db, actor, reviewId, body) {
  const rv = one(db, 'SELECT * FROM review WHERE id = ?', reviewId);
  if (!rv) throw notFound('Review');
  requirePerm(db, actor, 'review.decide', { entity: 'review', entityId: reviewId, documentId: rv.document_id });
  if (rv.reviewer_id !== actor.id) {
    audit(db, { actor, action: 'review.decide', entity: 'review', entityId: reviewId, documentId: rv.document_id, outcome: 'denied', detail: { reason: 'not the assigned reviewer' } });
    throw new AppError(403, 'forbidden', 'This review is assigned to someone else');
  }
  const decision = str(body, 'decision', { max: 20 });
  if (!['approved', 'returned'].includes(decision)) throw bad('decision must be approved or returned', { field: 'decision' });
  const comment = str(body, 'comment', { max: 2000, required: decision === 'returned' });
  if (rv.decision !== 'pending') throw conflict(`This review was already ${rv.decision}`);
  const doc = getDocumentRaw(db, rv.document_id);
  const out = tx(db, () => {
    run(db, 'UPDATE review SET decision = ?, comment = ?, decided_at = ? WHERE id = ?', decision, comment, nowIso(), reviewId);
    audit(db, { actor, action: 'review.decide', entity: 'review', entityId: reviewId, documentId: doc.id, detail: { decision, comment } });
    if (decision === 'returned') {
      const w = run(db, `UPDATE review SET decision = 'withdrawn', decided_at = ? WHERE document_id = ? AND round = ? AND decision = 'pending'`, nowIso(), doc.id, rv.round);
      run(db, `UPDATE document SET status = 'draft' WHERE id = ?`, doc.id);
      audit(db, { actor, action: 'workflow.returned', entity: 'document', entityId: doc.id, documentId: doc.id, detail: { by_review: reviewId, withdrawn: Number(w.changes) } });
      notify(db, { recipientId: doc.owner_id, sender: actor, documentId: doc.id, subject: `Returned: ${doc.title}`, body: comment, dedupeKey: `review:${reviewId}:returned` });
      return { decision, document_status: 'draft' };
    }
    return null;
  });
  if (out) return out;
  try {
    const adv = tx(db, () => advance(db, actor, doc.id));
    return { decision, document_status: adv.status, opened: adv.opened };
  } catch (err) {
    // The approval stands; only the next tier failed to open. The owner is told and can retry.
    if (err instanceof AppError && err.status === 409) {
      routingFailed(db, actor, doc, 'workflow.advance', err);
      return { decision, document_status: 'in_review', routing_error: err.message };
    }
    throw err;
  }
}
