// In-app notifications. Each notice carries a dedupe key, so a retried action never notifies twice.
import { newId, nowIso, run, all, one } from './db.mjs';
import { audit, notFound, AppError } from './core.mjs';

export function notify(db, { recipientId, sender = null, documentId = null, kind = 'notification', subject, body = '', dedupeKey }) {
  if (!dedupeKey) throw new Error('notify needs a dedupe key');
  const r = run(db, `INSERT OR IGNORE INTO message (id, sender_id, recipient_id, document_id, kind, subject, body, sent_at, dedupe_key)
                     VALUES (?,?,?,?,?,?,?,?,?)`, newId('msg'), sender ? sender.id : null, recipientId, documentId, kind, subject, body, nowIso(), dedupeKey);
  const sent = Number(r.changes) === 1;
  audit(db, { actor: sender, action: 'message.send', entity: 'message', documentId, outcome: 'ok', detail: { recipient_id: recipientId, kind, subject, dedupe_key: dedupeKey, duplicate: !sent } });
  return { sent, duplicate: !sent };
}

export function inbox(db, actor) {
  if (!actor) throw new AppError(401, 'signed_out', 'Sign in first');
  return all(db, `SELECT m.*, u.name sender FROM message m LEFT JOIN app_user u ON u.id = m.sender_id
                  WHERE m.recipient_id = ? ORDER BY m.sent_at DESC LIMIT 200`, actor.id);
}

export function markRead(db, actor, id) {
  const m = one(db, 'SELECT * FROM message WHERE id = ? AND recipient_id = ?', id, actor.id);
  if (!m) throw notFound('Message');
  if (!m.read_at) run(db, 'UPDATE message SET read_at = ? WHERE id = ?', nowIso(), id);
  return { id, read: true };
}
