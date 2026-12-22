// Notifications and the communication tool (STORY-004, STORY-009).
// Every notice lands in the recipient's in-app inbox and carries a dedupe key, so a retried
// action never notifies twice. Custom messages also go out by email through an outbox that is
// retried until delivered, so "sent" and "received" are both on record.
import { newId, nowIso, run, all, one, tx } from './db.mjs';
import { audit, notFound, AppError, requirePerm, bad, str, scopeSql } from './core.mjs';

export function notify(db, { recipientId, sender = null, documentId = null, kind = 'notification', subject, body = '', dedupeKey }) {
  if (!dedupeKey) throw new Error('notify needs a dedupe key');
  const id = newId('msg');
  const r = run(db, `INSERT OR IGNORE INTO message (id, sender_id, recipient_id, document_id, kind, subject, body, sent_at, dedupe_key)
                     VALUES (?,?,?,?,?,?,?,?,?)`, id, sender ? sender.id : null, recipientId, documentId, kind, subject, body, nowIso(), dedupeKey);
  const sent = Number(r.changes) === 1;
  audit(db, { actor: sender, action: 'message.send', entity: 'message', entityId: sent ? id : null, documentId, outcome: 'ok', detail: { recipient_id: recipientId, kind, subject, dedupe_key: dedupeKey, duplicate: !sent } });
  return { sent, duplicate: !sent, id: sent ? id : null };
}

export function inbox(db, actor) {
  if (!actor) throw new AppError(401, 'signed_out', 'Sign in first');
  return all(db, `SELECT m.*, u.name sender, e.status email_status FROM message m LEFT JOIN app_user u ON u.id = m.sender_id
                  LEFT JOIN email_outbox e ON e.message_id = m.id WHERE m.recipient_id = ? ORDER BY m.sent_at DESC LIMIT 200`, actor.id);
}

export function markRead(db, actor, id) {
  const m = one(db, 'SELECT * FROM message WHERE id = ? AND recipient_id = ?', id, actor.id);
  if (!m) throw notFound('Message');
  if (!m.read_at) {
    run(db, 'UPDATE message SET read_at = ? WHERE id = ?', nowIso(), id);
    audit(db, { actor, action: 'message.read', entity: 'message', entityId: id, detail: {} });
  }
  return { id, read: true };
}

const KINDS = ['alert', 'notification', 'mass_email'];

// Resolve an audience: named people, everyone in a role, or everyone in a district or division
// (and below it). Senders reach only people inside their own part of the structure.
function audience(db, actor, to) {
  if (!to || typeof to !== 'object') throw bad('Say who the message is for: user_ids, role_id or org_segment_id', { field: 'to' });
  const scope = scopeSql(db, actor, 'u.org_segment_id');
  let rows = [];
  if (Array.isArray(to.user_ids) && to.user_ids.length) rows = all(db, `SELECT u.id, u.email, u.org_segment_id, u.is_external FROM app_user u WHERE u.id IN (${to.user_ids.map(() => '?').join(',')})`, ...to.user_ids);
  else if (to.role_id) rows = all(db, 'SELECT u.id, u.email, u.org_segment_id, u.is_external FROM app_user u WHERE u.role_id = ?', to.role_id);
  else if (to.org_segment_id) rows = all(db, `WITH RECURSIVE sub(id) AS (SELECT ? UNION ALL SELECT s.id FROM org_segment s JOIN sub ON s.parent_id = sub.id)
    SELECT u.id, u.email, u.org_segment_id, u.is_external FROM app_user u WHERE u.org_segment_id IN (SELECT id FROM sub)`, to.org_segment_id);
  else throw bad('Say who the message is for: user_ids, role_id or org_segment_id', { field: 'to' });
  if (Array.isArray(to.user_ids) && rows.length !== new Set(to.user_ids).size) throw bad('Unknown recipient', { field: 'to' });
  const allowed = scope.sql === '1=1' ? rows : rows.filter((r) => !r.org_segment_id || scope.params.includes(r.org_segment_id));
  return allowed.filter((r) => r.id !== actor.id);
}

export async function sendCustomMessage(db, gw, actor, body) {
  requirePerm(db, actor, 'message.send');
  let created;
  try {
    const kind = str(body, 'kind', { max: 20 });
    if (!KINDS.includes(kind)) throw bad('kind must be alert, notification or mass_email', { field: 'kind' });
    const subject = str(body, 'subject', { max: 200 });
    const text = str(body, 'body', { max: 10000 });
    const people = audience(db, actor, body.to);
    if (!people.length) throw bad('Nobody you can reach matches that audience', { field: 'to' });
    if (people.length > 2000) throw bad('That audience is larger than 2,000 people; narrow it', { field: 'to' });
    const batch = body.client_ref ? `custom:${actor.id}:${String(body.client_ref).slice(0, 80)}` : `custom:${newId('cm')}`;
    created = tx(db, () => {
      const out = [];
      for (const p of people) {
        const n = notify(db, { recipientId: p.id, sender: actor, documentId: body.document_id || null, kind, subject, body: text, dedupeKey: `${batch}:${p.id}` });
        if (n.sent) {
          run(db, `INSERT INTO email_outbox (id, message_id, to_address, status) VALUES (?,?,?,'queued')`, newId('eo'), n.id, p.email);
          out.push(n.id);
        }
      }
      audit(db, { actor, action: 'message.custom', detail: { kind, subject, recipients: people.length, new_messages: out.length, to: body.to } });
      return out;
    });
  } catch (err) {
    if (err instanceof AppError && err.status === 422) audit(db, { actor, action: 'message.custom', outcome: 'failed', detail: { reason: err.message } });
    throw err;
  }
  const delivery = await deliverEmails(db, gw, created);
  return { recipients: created.length, in_app: created.length, email: delivery };
}

// Send queued emails. Each has an idempotency key (its message id), so a retry never mails twice.
export async function deliverEmails(db, gw, messageIds = null) {
  const rows = messageIds ? (messageIds.length ? all(db, `SELECT e.*, m.subject, m.body FROM email_outbox e JOIN message m ON m.id = e.message_id WHERE e.status <> 'sent' AND e.message_id IN (${messageIds.map(() => '?').join(',')})`, ...messageIds) : [])
    : all(db, `SELECT e.*, m.subject, m.body FROM email_outbox e JOIN message m ON m.id = e.message_id WHERE e.status <> 'sent' AND e.attempts < 10 LIMIT 500`);
  const out = { sent: 0, failed: 0 };
  for (const e of rows) {
    try {
      await gw.email.send({ to: e.to_address, subject: e.subject, body: e.body }, e.message_id, { attempts: 2, timeoutMs: 8000 });
      run(db, `UPDATE email_outbox SET status = 'sent', attempts = attempts + 1, sent_at = ?, last_error = NULL WHERE id = ?`, nowIso(), e.id);
      audit(db, { action: 'email.deliver', entity: 'message', entityId: e.message_id, outcome: 'ok', detail: { to: e.to_address, attempt: e.attempts + 1 } });
      out.sent++;
    } catch (err) {
      run(db, `UPDATE email_outbox SET status = 'failed', attempts = attempts + 1, last_error = ? WHERE id = ?`, err.message, e.id);
      audit(db, { action: 'email.deliver', entity: 'message', entityId: e.message_id, outcome: 'failed', detail: { reason: err.message } });
      out.failed++;
    }
  }
  return out;
}

// Retry emails that have not gone out yet (at most 10 attempts each). Safe to run repeatedly:
// a sent email is never picked up again, and the provider sees the same idempotency key.
export async function retryDelivery(db, gw, actor) {
  requirePerm(db, actor, 'message.send');
  const out = await deliverEmails(db, gw);
  audit(db, { actor, action: 'email.retry', detail: out });
  return out;
}

export function deliveryReport(db, actor) {
  requirePerm(db, actor, 'message.send');
  return all(db, `SELECT m.subject, m.kind, m.sent_at, COUNT(*) recipients, SUM(m.read_at IS NOT NULL) read, SUM(e.status = 'sent') emailed, SUM(e.status = 'failed') email_failed
    FROM message m LEFT JOIN email_outbox e ON e.message_id = m.id WHERE m.sender_id = ? AND m.dedupe_key LIKE 'custom:%' GROUP BY m.subject, m.kind, substr(m.dedupe_key, 1, length(m.dedupe_key) - length(m.recipient_id) - 1) ORDER BY m.sent_at DESC LIMIT 100`, actor.id);
}
