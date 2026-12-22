// Payments, reimbursements and refunds (STORY-012, STORY-024) and invoices (STORY-018).
// A request is checked for duplicates and over-payment, approved by a finance officer, and sent
// to PeopleSoft through MuleSoft with an idempotency key, so a retry can never pay twice.
import { createHash } from 'node:crypto';
import { newId, nowIso, one, all, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, requireAny, bad, notFound, conflict, str, scopeSql, assertSegment } from './core.mjs';
import { getAgreement, paidAgainst } from './agreements.mjs';
import { notify } from './notify.mjs';

const KINDS = ['payment', 'reimbursement', 'refund'];
const failed = (db, actor, action, err, detail = {}) => { if (err instanceof AppError && ![401, 403, 404].includes(err.status)) audit(db, { actor, action, entity: 'payment_transaction', entityId: detail.id || null, outcome: 'failed', detail: { ...detail, reason: err.message } }); };

function amountOf(v) {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[$,]/g, ''));
  if (!Number.isFinite(n) || n <= 0 || Math.round(n * 100) / 100 !== n) throw bad('amount must be a positive amount in dollars and cents', { field: 'amount' });
  if (n > 100000000) throw bad('amount is larger than any single payment the system accepts', { field: 'amount' });
  return n;
}

// Balances that decide whether a new request would over-pay.
function balances(db, agreementId, excludeId = null) {
  const rows = all(db, `SELECT kind, amount, status, id FROM payment_transaction WHERE agreement_id = ? AND status IN ('pending','approved','sent','paid') AND id <> IFNULL(?, '')`, agreementId, excludeId);
  const outgoing = rows.filter((r) => r.kind !== 'refund').reduce((s, r) => s + r.amount, 0);
  const refunds = rows.filter((r) => r.kind === 'refund').reduce((s, r) => s + r.amount, 0);
  return { committed: Math.round((outgoing - refunds) * 100) / 100, outgoing, refunds };
}

export function requestPayment(db, actor, body) {
  requirePerm(db, actor, 'payment.request');
  try {
    const a = getAgreement(db, actor, str(body, 'agreement_id', { max: 40 }));
    if (a.status === 'closed') throw conflict('Payments cannot be requested on a closed agreement');
    const kind = str(body, 'kind', { max: 20 });
    if (!KINDS.includes(kind)) throw bad('kind must be payment, reimbursement or refund', { field: 'kind' });
    const amount = amountOf(body.amount);
    const invoice_ref = str(body, 'invoice_ref', { max: 60 });
    if (!/^[A-Za-z0-9][A-Za-z0-9\-/.]{1,59}$/.test(invoice_ref)) throw bad('invoice_ref may contain only letters, digits, - / and .', { field: 'invoice_ref' });
    return tx(db, () => {
      // Duplicate: the same agreement, kind and invoice reference already exists.
      // A rejected request keeps its reference too: a corrected invoice comes with a new reference,
      // so the rejected one stays on record as it was (and the table's unique key is never hit).
      const dup = one(db, `SELECT id, status, amount FROM payment_transaction WHERE agreement_id = ? AND kind = ? AND invoice_ref = ?`, a.id, kind, invoice_ref);
      if (dup && dup.status === 'rejected') throw conflict(`${kind} ${invoice_ref} was rejected. Submit the corrected invoice under a new reference.`, { duplicate_of: dup.id });
      if (dup) throw conflict(`Duplicate: ${kind} ${invoice_ref} was already requested (${dup.status}, ${dup.amount.toFixed(2)})`, { duplicate_of: dup.id });
      const b = balances(db, a.id);
      let related = null;
      if (kind === 'refund') {
        related = body.related_payment_id ? one(db, `SELECT * FROM payment_transaction WHERE id = ? AND agreement_id = ? AND kind <> 'refund' AND status IN ('sent','paid')`, body.related_payment_id, a.id) : null;
        if (!related) throw bad('A refund must name a sent or paid payment on this agreement', { field: 'related_payment_id' });
        const refunded = one(db, `SELECT IFNULL(SUM(amount),0) n FROM payment_transaction WHERE related_payment_id = ? AND status <> 'rejected'`, related.id).n;
        if (amount + refunded > related.amount) throw conflict(`Over-refund: ${(amount + refunded).toFixed(2)} would exceed the ${related.amount.toFixed(2)} paid`);
      } else if (b.committed + amount > a.value) {
        throw conflict(`Over-payment: ${(b.committed + amount).toFixed(2)} would exceed the agreement value of ${a.value.toFixed(2)}`, { committed: b.committed, value: a.value });
      }
      const id = newId('pt');
      const key = `gcm-${id}`;
      run(db, `INSERT INTO payment_transaction (id, agreement_id, kind, amount, invoice_ref, related_payment_id, status, idempotency_key, requested_by, requested_at)
        VALUES (?,?,?,?,?,?, 'pending', ?, ?, ?)`, id, a.id, kind, amount, invoice_ref, related ? related.id : null, key, actor.id, nowIso());
      audit(db, { actor, action: `payment.request`, entity: 'payment_transaction', entityId: id, documentId: a.document_id, detail: { kind, amount, invoice_ref, agreement_id: a.id } });
      for (const f of all(db, `SELECT u.id FROM app_user u JOIN role_permission p ON p.role_id = u.role_id AND p.permission = 'payment.submit'`))
        notify(db, { recipientId: f.id, sender: actor, documentId: a.document_id, subject: `${kind[0].toUpperCase() + kind.slice(1)} waiting for approval: ${a.name}`, body: `${amount.toFixed(2)} on ${invoice_ref}`, dedupeKey: `payment:${id}:requested:${f.id}` });
      return getPayment(db, actor, id);
    });
  } catch (err) { failed(db, actor, 'payment.request', err, { body: { agreement_id: body.agreement_id, kind: body.kind, amount: body.amount, invoice_ref: body.invoice_ref } }); throw err; }
}

export function getPayment(db, actor, id) {
  const p = one(db, `SELECT p.*, a.name agreement, a.org_segment_id, u.name requested_by_name, v.name approved_by_name FROM payment_transaction p JOIN agreement a ON a.id = p.agreement_id
    JOIN app_user u ON u.id = p.requested_by LEFT JOIN app_user v ON v.id = p.approved_by WHERE p.id = ?`, id);
  if (!p) throw notFound('Payment');
  assertSegment(db, actor, p.org_segment_id, { what: 'Payment', entity: 'payment_transaction', entityId: id });
  p.invoice = one(db, 'SELECT id, invoice_no, issued_on FROM invoice WHERE payment_transaction_id = ?', id) || null;
  return p;
}

// One payment, for people whose role deals with payments, inside their part of TxDOT.
export function viewPayment(db, actor, id) {
  requireAny(db, actor, ['payment.request', 'payment.submit', 'audit.read'], { entity: 'payment_transaction', entityId: id });
  return getPayment(db, actor, id);
}

export function listPayments(db, actor, q = {}) {
  requireAny(db, actor, ['payment.request', 'payment.submit', 'audit.read']);
  const s = scopeSql(db, actor, 'a.org_segment_id'); const where = [s.sql]; const p = [...s.params];
  if (q.status) { where.push('p.status = ?'); p.push(q.status); }
  if (q.agreement_id) { where.push('p.agreement_id = ?'); p.push(q.agreement_id); }
  return all(db, `SELECT p.*, a.name agreement, u.name requested_by_name FROM payment_transaction p JOIN agreement a ON a.id = p.agreement_id JOIN app_user u ON u.id = p.requested_by
    WHERE ${where.join(' AND ')} ORDER BY p.requested_at DESC LIMIT 500`, ...p);
}

// The finance officer's approval sends the request to PeopleSoft. Safe to call again after a
// failure: the same idempotency key goes with every attempt, so PeopleSoft records it once.
export async function submitPayment(db, gw, actor, id, body = {}) {
  requirePerm(db, actor, 'payment.submit', { entity: 'payment_transaction', entityId: id });
  const p = getPayment(db, actor, id);
  if (p.requested_by === actor.id) {
    audit(db, { actor, action: 'payment.submit', entity: 'payment_transaction', entityId: id, outcome: 'denied', detail: { reason: 'requester cannot approve' } });
    throw new AppError(403, 'forbidden', 'The person who requested a payment cannot also approve it');
  }
  if (body.decision === 'reject') {
    const reason = str(body, 'reason', { max: 1000 });
    if (p.status !== 'pending') throw conflict(`This request is ${p.status}`);
    return tx(db, () => {
      const u = run(db, `UPDATE payment_transaction SET status = 'rejected', error = ?, approved_by = ? WHERE id = ? AND status = 'pending'`, reason, actor.id, id);
      if (Number(u.changes) !== 1) throw conflict('This request was decided by someone else just now');
      audit(db, { actor, action: 'payment.reject', entity: 'payment_transaction', entityId: id, detail: { reason } });
      notify(db, { recipientId: p.requested_by, sender: actor, subject: `Payment request rejected: ${p.invoice_ref}`, body: reason, dedupeKey: `payment:${id}:rejected` });
      return getPayment(db, actor, id);
    });
  }
  const a = getAgreement(db, actor, p.agreement_id);
  try {
    if (!['pending', 'failed'].includes(p.status)) throw conflict(`This request is already ${p.status}`);
    tx(db, () => {
      // Re-check over-payment at the moment of sending (other requests may have been approved
      // since), and claim the request in the same transaction: of two officers approving at
      // once, only one moves it on and sends it.
      if (p.kind !== 'refund' && balances(db, a.id, id).committed + p.amount > a.value) throw conflict('Over-payment: approving this would exceed the agreement value');
      const u = run(db, `UPDATE payment_transaction SET status = 'approved', approved_by = ?, attempts = attempts + 1, error = NULL WHERE id = ? AND status IN ('pending','failed')`, actor.id, id);
      if (Number(u.changes) !== 1) throw conflict('This request was approved by someone else just now');
      audit(db, { actor, action: 'payment.submit', entity: 'payment_transaction', entityId: id, detail: { amount: p.amount, kind: p.kind, idempotency_key: p.idempotency_key } });
    });
  } catch (err) { failed(db, actor, 'payment.submit', err, { id }); throw err; }
  const message = { transaction_id: id, idempotency_key: p.idempotency_key, kind: p.kind, amount: p.amount, invoice_ref: p.invoice_ref, agreement_id: p.agreement_id, payee: a.prime_contractor };
  try {
    const { result, attempts } = await gw.mulesoft.send(message, p.idempotency_key, { attempts: 3, timeoutMs: 10000 });
    // PeopleSoft must echo back what it recorded; anything else is a mismatch, not a payment.
    const echo = result.echo || {};
    const mismatch = ['transaction_id', 'amount', 'kind', 'idempotency_key'].filter((k) => echo[k] !== message[k]);
    if (mismatch.length || !result.ref) {
      tx(db, () => {
        run(db, `UPDATE payment_transaction SET status = 'failed', error = ? WHERE id = ?`, `PeopleSoft reply did not match the request: ${mismatch.join(', ') || 'no reference'}`, id);
        audit(db, { actor, action: 'payment.mismatch', entity: 'payment_transaction', entityId: id, outcome: 'failed', detail: { mismatch, sent: message, received: echo } });
        notify(db, { recipientId: actor.id, subject: `PeopleSoft mismatch on ${p.invoice_ref}`, body: `Fields that differ: ${mismatch.join(', ') || 'no reference returned'}`, kind: 'alert', dedupeKey: `payment:${id}:mismatch:${p.attempts}` });
      });
      throw new AppError(502, 'mismatch', `PeopleSoft's reply did not match the request (${mismatch.join(', ') || 'no reference'}). Nothing is marked paid; the mismatch is recorded.`);
    }
    return tx(db, () => {
      run(db, `UPDATE payment_transaction SET status = 'sent', peoplesoft_ref = ?, sent_at = ? WHERE id = ?`, result.ref, nowIso(), id);
      audit(db, { actor, action: 'payment.sent', entity: 'payment_transaction', entityId: id, detail: { peoplesoft_ref: result.ref, attempts, simulated: !!result.simulated, replay: !!result.replay } });
      notify(db, { recipientId: p.requested_by, sender: actor, subject: `Sent to PeopleSoft: ${p.invoice_ref}`, body: `Reference ${result.ref}`, dedupeKey: `payment:${id}:sent` });
      return { ...getPayment(db, actor, id), simulated: !!result.simulated };
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    tx(db, () => {
      run(db, `UPDATE payment_transaction SET status = 'failed', error = ? WHERE id = ?`, err.message, id);
      audit(db, { actor, action: 'payment.sent', entity: 'payment_transaction', entityId: id, outcome: 'failed', detail: { reason: err.message, attempts: err.attemptsMade || null } });
    });
    throw new AppError(502, 'peoplesoft_unavailable', `PeopleSoft could not be reached: ${err.message}. The request is saved and can be sent again; it will not be paid twice.`);
  }
}

// Pull settlement status back from PeopleSoft (sent -> paid) and record when that last worked.
export async function syncPayments(db, gw, actor) {
  requirePerm(db, actor, 'payment.submit');
  const sent = all(db, `SELECT * FROM payment_transaction WHERE status = 'sent'`);
  let paid = 0; let failedCount = 0;
  for (const p of sent) {
    let result;
    try {
      ({ result } = await gw.mulesoft.send({ query: 'status', peoplesoft_ref: p.peoplesoft_ref }, `status-${p.id}-${p.peoplesoft_ref}`, { attempts: 2, timeoutMs: 5000 }));
    } catch (err) {
      // One unreachable status check does not stop the others; it is recorded and retried next sync.
      audit(db, { actor, action: 'payment.status_check', entity: 'payment_transaction', entityId: p.id, outcome: 'failed', detail: { reason: err.message } });
      failedCount++;
      continue;
    }
    if (result.status === 'accepted' || result.status === 'paid') {
      tx(db, () => {
        run(db, `UPDATE payment_transaction SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'sent'`, nowIso(), p.id);
        audit(db, { actor, action: 'payment.paid', entity: 'payment_transaction', entityId: p.id, detail: { peoplesoft_ref: p.peoplesoft_ref } });
      });
      paid++;
    }
  }
  // "Last synced" moves only when every check got an answer, so it never claims a freshness it lacks.
  const prev = one(db, "SELECT value FROM system_state WHERE key = 'peoplesoft.synced_at'");
  const at = failedCount ? (prev ? prev.value : null) : nowIso();
  if (!failedCount) run(db, `INSERT INTO system_state (key, value, updated_at) VALUES ('peoplesoft.synced_at', ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, at, at);
  audit(db, { actor, action: 'payment.sync', outcome: failedCount ? 'failed' : 'ok', detail: { checked: sent.length, paid, failed: failedCount } });
  return { checked: sent.length, paid, failed: failedCount, synced_at: at };
}

export function ledger(db, actor, agreementId) {
  const a = getAgreement(db, actor, agreementId);
  const rows = listPayments(db, actor, { agreement_id: agreementId });
  const b = balances(db, agreementId);
  // Money that has actually moved (approved, sent or paid), by kind. Pending, rejected and failed requests are listed but not counted.
  // Summed in the database, not from the listed rows, so the totals stay right however long the list is.
  const moved = (kind) => Math.round(one(db, `SELECT IFNULL(SUM(amount), 0) n FROM payment_transaction WHERE agreement_id = ? AND kind = ? AND status IN ('approved','sent','paid')`, agreementId, kind).n * 100) / 100;
  const totals = { payments: moved('payment'), reimbursements: moved('reimbursement'), refunds: moved('refund') };
  totals.net_paid = paidAgainst(db, agreementId);
  return { agreement: { id: a.id, name: a.name, value: a.value }, totals, committed: b.committed, remaining: Math.round((a.value - b.committed) * 100) / 100, transactions: rows };
}

// ---------- invoices (STORY-018) ----------
const BILLING_REQUIRED = ['payee_name', 'payee_address', 'billing_period', 'description'];
export const EXPORT_FORMATS = ['pdf', 'csv', 'json'];

export function generateInvoice(db, actor, paymentId, body) {
  requirePerm(db, actor, 'invoice.manage', { entity: 'payment_transaction', entityId: paymentId });
  try {
    const p = getPayment(db, actor, paymentId);
    if (p.kind === 'refund') throw bad('Refunds do not get invoices');
    if (p.status === 'rejected') throw conflict('A rejected payment request is not invoiced');
    const billing = body.billing && typeof body.billing === 'object' ? body.billing : {};
    const missing = BILLING_REQUIRED.filter((k) => typeof billing[k] !== 'string' || !billing[k].trim());
    if (missing.length) throw bad(`Billing information is incomplete: ${missing.map((k) => k.replace(/_/g, ' ')).join(', ')}`, { missing });
    if (billing.amount !== undefined && Number(billing.amount) !== p.amount) throw conflict(`The billed amount ${billing.amount} does not match the payment of ${p.amount.toFixed(2)}`);
    const clean = Object.fromEntries(BILLING_REQUIRED.map((k) => [k, billing[k].trim().slice(0, 500)]));
    return tx(db, () => {
      const existing = one(db, 'SELECT * FROM invoice WHERE payment_transaction_id = ?', paymentId);
      if (existing) return invoiceView(db, existing);
      const seq = one(db, 'SELECT COUNT(*) n FROM invoice').n + 1;
      const invoice_no = `INV-${new Date().getUTCFullYear()}-${String(seq).padStart(5, '0')}`;
      const id = newId('in');
      run(db, 'INSERT INTO invoice (id, payment_transaction_id, invoice_no, amount, billing, issued_on, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
        id, paymentId, invoice_no, p.amount, JSON.stringify({ ...clean, agreement: p.agreement, invoice_ref: p.invoice_ref, peoplesoft_ref: p.peoplesoft_ref }), nowIso().slice(0, 10), actor.id, nowIso());
      audit(db, { actor, action: 'invoice.generate', entity: 'invoice', entityId: id, detail: { invoice_no, payment_id: paymentId, amount: p.amount } });
      return invoiceView(db, one(db, 'SELECT * FROM invoice WHERE id = ?', id));
    });
  } catch (err) { failed(db, actor, 'invoice.generate', err, { id: paymentId }); throw err; }
}
const invoiceView = (db, i) => ({ ...i, billing: JSON.parse(i.billing) });

export function exportInvoice(db, actor, invoiceId, format) {
  requirePerm(db, actor, 'invoice.manage', { entity: 'invoice', entityId: invoiceId });
  const i = one(db, 'SELECT * FROM invoice WHERE id = ?', invoiceId);
  if (!i) throw notFound('Invoice');
  getPayment(db, actor, i.payment_transaction_id); // segregation check
  if (!EXPORT_FORMATS.includes(format)) {
    audit(db, { actor, action: 'invoice.export', entity: 'invoice', entityId: invoiceId, outcome: 'failed', detail: { reason: 'unsupported format', format } });
    throw new AppError(422, 'unsupported_format', `Cannot export as "${format}". Choose one of: ${EXPORT_FORMATS.join(', ')}`);
  }
  const inv = invoiceView(db, i);
  const lines = [['Invoice', inv.invoice_no], ['Issued', inv.issued_on], ['Payee', inv.billing.payee_name], ['Address', inv.billing.payee_address], ['Agreement', inv.billing.agreement],
    ['Billing period', inv.billing.billing_period], ['Description', inv.billing.description], ['Reference', inv.billing.invoice_ref], ['PeopleSoft', inv.billing.peoplesoft_ref || 'not yet sent'], ['Amount', inv.amount.toFixed(2)]];
  let file;
  if (format === 'json') file = { type: 'application/json', name: `${inv.invoice_no}.json`, body: Buffer.from(JSON.stringify(inv, null, 2)) };
  if (format === 'csv') file = { type: 'text/csv; charset=utf-8', name: `${inv.invoice_no}.csv`, body: Buffer.from(toCsv([['field', 'value'], ...lines])) };
  if (format === 'pdf') file = { type: 'application/pdf', name: `${inv.invoice_no}.pdf`, body: toPdf(`TxDOT invoice ${inv.invoice_no}`, lines.map(([k, v]) => `${k}: ${v}`)) };
  file.sha256 = createHash('sha256').update(file.body).digest('hex');
  audit(db, { actor, action: 'invoice.export', entity: 'invoice', entityId: invoiceId, detail: { format, bytes: file.body.length, sha256: file.sha256 } });
  return file;
}

// ---------- file formats, written without libraries ----------
export function toCsv(rows) {
  const cell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
// A minimal single-font PDF: one or more pages of text lines.
export function toPdf(title, lines) {
  const safe = (s) => String(s).replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');
  const wrap = [];
  for (const l of [title, '', ...lines]) { let s = String(l); do { wrap.push(s.slice(0, 95)); s = s.slice(95); } while (s.length); }
  const pages = []; for (let i = 0; i < wrap.length; i += 50) pages.push(wrap.slice(i, i + 50));
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = [];
  for (const pg of pages) {
    const stream = `BT /F1 10 Tf 50 790 Td 14 TL ${pg.map((l, i) => `${i ? 'T* ' : ''}(${safe(l)}) Tj`).join(' ')} ET`;
    objs.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objs.length} 0 R >>`);
    kids.push(`${objs.length} 0 R`);
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
