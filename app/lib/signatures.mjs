// Electronic signature routing (STORY-005). An approved document is sent to its signers in
// order; when the last one signs, the document is executed. Every step is audited.
import { newId, nowIso, one, all, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, bad, notFound, conflict, str, userById, externalStatus } from './core.mjs';
import { visibleDocument, getDocumentRaw } from './documents.mjs';
import { notify } from './notify.mjs';

export async function routeForSignature(db, gw, actor, docId, body) {
  requirePerm(db, actor, 'signature.route', { entity: 'document', entityId: docId, documentId: docId });
  const doc = visibleDocument(db, actor, docId);
  const fail = (err) => { audit(db, { actor, action: 'signature.route', entity: 'document', entityId: docId, documentId: docId, outcome: 'failed', detail: { reason: err.message } }); return err; };
  if (doc.status !== 'approved') throw fail(conflict(`Only an approved document goes for signature; this one is ${doc.status.replace(/_/g, ' ')}`));
  const signerIds = body.signers;
  if (!Array.isArray(signerIds) || !signerIds.length || signerIds.length > 10) throw fail(bad('Name between one and ten signers, in signing order', { field: 'signers' }));
  if (new Set(signerIds).size !== signerIds.length) throw fail(bad('A signer appears twice', { field: 'signers' }));
  const signers = signerIds.map((id) => userById(db, id));
  if (signers.some((s) => !s)) throw fail(bad('Unknown signer', { field: 'signers' }));

  // Record the requests first, so a failure part-way is visible and retryable.
  const requests = tx(db, () => {
    run(db, `UPDATE signature_request SET status = 'expired' WHERE document_id = ? AND status IN ('queued','failed')`, docId);
    return signers.map((s, i) => {
      const id = newId('sr');
      run(db, `INSERT INTO signature_request (id, document_id, signer_id, sign_order, status, created_by, created_at) VALUES (?,?,?,?, 'queued', ?, ?)`, id, docId, s.id, i + 1, actor.id, nowIso());
      return { id, signer: s };
    });
  });
  const first = requests[0];
  try {
    const { result, attempts } = await gw.esign.send({ document_id: docId, title: doc.title, signer: { name: first.signer.name, email: first.signer.email }, order: 1 }, first.id, { attempts: 3, timeoutMs: 10000 });
    return tx(db, () => {
      run(db, `UPDATE signature_request SET status = 'sent', provider_ref = ?, sent_at = ? WHERE id = ?`, result.ref, nowIso(), first.id);
      run(db, `UPDATE document SET status = 'awaiting_signature' WHERE id = ?`, docId);
      if (one(db, 'SELECT status FROM document WHERE id = ?', docId).status !== 'awaiting_signature') throw new AppError(500, 'status', 'Document status did not update');
      audit(db, { actor, action: 'signature.route', entity: 'document', entityId: docId, documentId: docId, detail: { signers: signers.map((s) => s.id), provider_ref: result.ref, attempts, simulated: !!result.simulated } });
      notify(db, { recipientId: first.signer.id, sender: actor, documentId: docId, subject: `Please sign: ${doc.title}`, body: 'A document is waiting for your electronic signature.', dedupeKey: `sign:${first.id}:sent` });
      return { document_status: 'awaiting_signature', requests: requests.map((r, i) => ({ id: r.id, signer: r.signer.name, order: i + 1, status: i === 0 ? 'sent' : 'queued' })), provider_ref: result.ref, simulated: !!result.simulated };
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    tx(db, () => {
      run(db, `UPDATE signature_request SET status = 'failed', error = ? WHERE id = ?`, err.message, first.id);
      audit(db, { actor, action: 'signature.route', entity: 'document', entityId: docId, documentId: docId, outcome: 'failed', detail: { reason: err.message, attempts: err.attemptsMade || null } });
      notify(db, { recipientId: doc.owner_id, sender: actor, documentId: docId, kind: 'alert', subject: `Signature routing failed: ${doc.title}`, body: err.message, dedupeKey: `sign:${first.id}:failed` });
    });
    throw new AppError(502, 'provider_failed', `The signature service failed: ${err.message}. The document stays approved; try again.`);
  }
}

export function mySignatures(db, actor) {
  if (!actor) throw new AppError(401, 'signed_out', 'Sign in first');
  return all(db, `SELECT r.id, r.document_id, r.status, r.sign_order, r.sent_at, r.signed_at, d.title, d.document_type, d.status document_status
    FROM signature_request r JOIN document d ON d.id = r.document_id WHERE r.signer_id = ? AND r.status IN ('sent','signed','declined') ORDER BY r.status = 'sent' DESC, r.sent_at DESC`, actor.id)
    .map((r) => (actor.is_external ? { ...r, document_status: externalStatus(db, r.document_type, r.document_status).label } : r));
}

export async function signOrDecline(db, gw, actor, requestId, body) {
  const r = one(db, 'SELECT * FROM signature_request WHERE id = ?', requestId);
  if (!r) throw notFound('Signature request');
  if (r.signer_id !== actor.id) {
    audit(db, { actor, action: 'signature.sign', entity: 'signature_request', entityId: requestId, documentId: r.document_id, outcome: 'denied', detail: { reason: 'not the signer' } });
    throw new AppError(403, 'forbidden', 'This signature request is for someone else');
  }
  if (r.status !== 'sent') throw conflict(`This request is ${r.status}, not waiting for a signature`);
  const decision = str(body, 'decision', { max: 10 });
  if (!['sign', 'decline'].includes(decision)) throw bad('decision must be sign or decline', { field: 'decision' });
  const doc = getDocumentRaw(db, r.document_id);
  if (decision === 'decline') {
    const reason = str(body, 'reason', { max: 1000 });
    return tx(db, () => {
      run(db, `UPDATE signature_request SET status = 'declined', declined_reason = ? WHERE id = ?`, reason, requestId);
      run(db, `UPDATE signature_request SET status = 'expired' WHERE document_id = ? AND status = 'queued'`, r.document_id);
      run(db, `UPDATE document SET status = 'approved' WHERE id = ?`, r.document_id);
      audit(db, { actor, action: 'signature.decline', entity: 'signature_request', entityId: requestId, documentId: r.document_id, detail: { reason } });
      notify(db, { recipientId: doc.owner_id, sender: actor, documentId: r.document_id, kind: 'alert', subject: `Signature declined: ${doc.title}`, body: reason, dedupeKey: `sign:${requestId}:declined` });
      return { status: 'declined', document_status: 'approved' };
    });
  }
  // Signing is an attestation: the signer types their own name.
  const typed = str(body, 'signature_name', { max: 120 });
  if (typed.toLowerCase().replace(/\s+/g, ' ') !== actor.name.toLowerCase()) throw bad('Type your full name exactly as it appears to sign', { field: 'signature_name' });
  const next = one(db, `SELECT * FROM signature_request WHERE document_id = ? AND status = 'queued' ORDER BY sign_order LIMIT 1`, r.document_id);
  let sent = null;
  if (next) {
    const s = userById(db, next.signer_id);
    try { sent = { ...(await gw.esign.send({ document_id: r.document_id, title: doc.title, signer: { name: s.name, email: s.email }, order: next.sign_order }, next.id, { attempts: 3, timeoutMs: 10000 })).result, signer: s }; }
    catch (err) { sent = { error: err.message, signer: s }; }
  }
  return tx(db, () => {
    run(db, `UPDATE signature_request SET status = 'signed', signature_name = ?, signed_at = ? WHERE id = ?`, typed, nowIso(), requestId);
    audit(db, { actor, action: 'signature.sign', entity: 'signature_request', entityId: requestId, documentId: r.document_id, detail: { order: r.sign_order } });
    if (next) {
      if (sent.error) {
        run(db, `UPDATE signature_request SET status = 'failed', error = ? WHERE id = ?`, sent.error, next.id);
        audit(db, { actor, action: 'signature.route', entity: 'document', entityId: r.document_id, documentId: r.document_id, outcome: 'failed', detail: { reason: sent.error, signer: next.signer_id } });
        notify(db, { recipientId: doc.owner_id, documentId: r.document_id, kind: 'alert', subject: `Could not send to the next signer: ${doc.title}`, body: sent.error, dedupeKey: `sign:${next.id}:failed` });
        return { status: 'signed', document_status: 'awaiting_signature', next_signer_error: sent.error };
      }
      run(db, `UPDATE signature_request SET status = 'sent', provider_ref = ?, sent_at = ? WHERE id = ?`, sent.ref, nowIso(), next.id);
      notify(db, { recipientId: next.signer_id, documentId: r.document_id, subject: `Please sign: ${doc.title}`, body: 'A document is waiting for your electronic signature.', dedupeKey: `sign:${next.id}:sent` });
      return { status: 'signed', document_status: 'awaiting_signature', next_signer: sent.signer.name };
    }
    run(db, `UPDATE document SET status = 'executed' WHERE id = ?`, r.document_id);
    if (one(db, 'SELECT status FROM document WHERE id = ?', r.document_id).status !== 'executed') throw new AppError(500, 'status', 'Document status did not update; the signature was not recorded');
    audit(db, { actor, action: 'document.executed', entity: 'document', entityId: r.document_id, documentId: r.document_id, detail: { last_signer: actor.id } });
    notify(db, { recipientId: doc.owner_id, documentId: r.document_id, subject: `Fully signed: ${doc.title}`, body: 'Every signer has signed. The document is executed.', dedupeKey: `doc:${r.document_id}:executed` });
    return { status: 'signed', document_status: 'executed' };
  });
}

export function documentSignatures(db, docId) {
  return all(db, `SELECT r.id, r.signer_id, u.name signer, r.sign_order, r.status, r.sent_at, r.signed_at, r.error, r.declined_reason
    FROM signature_request r JOIN app_user u ON u.id = r.signer_id WHERE r.document_id = ? ORDER BY r.created_at, r.sign_order`, docId);
}
