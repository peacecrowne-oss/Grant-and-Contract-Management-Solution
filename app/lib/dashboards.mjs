// Role-based dashboards (STORY-011). Each widget belongs to a permission, so a person sees the
// widgets for the work their role does, filled only with data they may see. A person can hide,
// reorder and pin saved reports; the layout is their own preference, saved with a revision so a
// stale save is refused. Viewing and customizing are audited with the person.
import { nowIso, one, all, run, tx } from './db.mjs';
import { AppError, audit, bad, conflict, permissionsOf, scopeSql } from './core.mjs';

const LIMIT = 10;
const today = () => nowIso().slice(0, 10);
const plusDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

// perm: who gets the widget (null: everyone signed in). load returns { count, items }.
export const WIDGETS = {
  unread_messages: { title: 'Unread messages', perm: null, load: (db, u) => listOf(db,
    `SELECT m.id, m.subject, m.kind, m.sent_at FROM message m WHERE m.recipient_id = ? AND m.read_at IS NULL ORDER BY m.sent_at DESC`, u.id) },
  my_tasks: { title: 'My open tasks', perm: 'task.update', load: (db, u) => listOf(db,
    `SELECT t.id, t.summary, t.status, t.due_on, d.title document FROM task t JOIN document d ON d.id = t.document_id
     WHERE t.assigned_to = ? AND t.status <> 'done' ORDER BY t.due_on IS NULL, t.due_on`, u.id) },
  my_reviews: { title: 'Reviews waiting for me', perm: 'review.decide', load: (db, u) => listOf(db,
    `SELECT r.id, d.title document, r.requested_at FROM review r JOIN document d ON d.id = r.document_id
     WHERE r.reviewer_id = ? AND r.decision = 'pending' ORDER BY r.requested_at`, u.id) },
  my_signatures: { title: 'Waiting for my signature', perm: null, load: (db, u) => listOf(db,
    `SELECT s.id, d.title document, s.sent_at FROM signature_request s JOIN document d ON d.id = s.document_id
     WHERE s.signer_id = ? AND s.status = 'sent' ORDER BY s.sent_at`, u.id) },
  my_applications: { title: 'My applications', perm: 'application.submit', load: (db, u) => listOf(db,
    `SELECT a.id, a.project_title, a.status, a.saved_at FROM application a WHERE a.applicant_id = ? ORDER BY a.saved_at DESC`, u.id) },
  applications_to_review: { title: 'Submitted applications', perm: 'application.review', load: (db, u) => scoped(db, u, 'a.org_segment_id',
    `SELECT a.id, a.project_title, a.applicant_org, a.submitted_at FROM application a WHERE a.status = 'submitted' AND {scope} ORDER BY a.submitted_at`) },
  documents_due_soon: { title: 'Documents due in the next 14 days', perm: 'document.search', load: (db, u) => scoped(db, u, 'd.org_segment_id',
    `SELECT d.id, d.title, d.status, d.due_at FROM document d WHERE d.due_at IS NOT NULL AND d.due_at BETWEEN ? AND ? AND d.status NOT IN ('executed','closed','rejected') AND {scope} ORDER BY d.due_at`, today(), plusDays(14)) },
  amendments_in_review: { title: 'Amendments in review', perm: 'agreement.approve', load: (db, u) => scoped(db, u, 'g.org_segment_id',
    `SELECT m.id, g.name agreement, m.reason, m.created_at FROM amendment m JOIN agreement g ON g.id = m.agreement_id WHERE m.status = 'in_review' AND m.created_by <> ? AND {scope} ORDER BY m.created_at`, u.id) },
  payments_to_approve: { title: 'Payments to approve', perm: 'payment.submit', load: (db, u) => scoped(db, u, 'g.org_segment_id',
    `SELECT p.id, g.name agreement, p.kind, p.amount, p.requested_at FROM payment_transaction p JOIN agreement g ON g.id = p.agreement_id WHERE p.status = 'pending' AND {scope} ORDER BY p.requested_at`) },
  access_denials: { title: 'Access denied in the last 7 days', perm: 'audit.read', load: (db) => listOf(db,
    `SELECT a.id, a.at, a.action, u.name actor FROM audit_event a LEFT JOIN app_user u ON u.id = a.actor_id WHERE a.outcome = 'denied' AND a.at >= ? ORDER BY a.at DESC`, plusDays(-7)) },
  saved_reports: { title: 'My reports', perm: 'report.run', load: (db, u, layout) => {
    const pinned = layout.pinned_reports;
    const rows = all(db, 'SELECT id, name, chart, updated_at FROM saved_report WHERE owner_id = ? ORDER BY updated_at DESC', u.id);
    const items = pinned.length ? pinned.map((id) => rows.find((r) => r.id === id)).filter(Boolean) : rows.slice(0, LIMIT);
    return { count: rows.length, items };
  } },
};

function listOf(db, sql, ...p) {
  const rows = all(db, sql, ...p);
  return { count: rows.length, items: rows.slice(0, LIMIT) };
}
function scoped(db, u, column, sql, ...p) {
  const s = scopeSql(db, u, column);
  // Positional parameters: the scope's sit where {scope} is, after any earlier ones and before later ones.
  const at = sql.indexOf('{scope}');
  const before = (sql.slice(0, at).match(/\?/g) || []).length;
  return listOf(db, sql.replace('{scope}', s.sql), ...p.slice(0, before), ...s.params, ...p.slice(before));
}

// The widgets this person's role gives them, in the default order above.
export function widgetsFor(db, actor) {
  const perms = permissionsOf(db, actor);
  return Object.keys(WIDGETS).filter((k) => !WIDGETS[k].perm || perms.has(WIDGETS[k].perm));
}

const KEY = 'dashboard';
function layoutOf(db, actor) {
  const p = one(db, 'SELECT value FROM user_preference WHERE user_id = ? AND key = ?', actor.id, KEY);
  const saved = p ? JSON.parse(p.value) : {};
  return { order: saved.order || [], hidden: saved.hidden || [], pinned_reports: saved.pinned_reports || [], revision: saved.revision || 0 };
}

export function getDashboard(db, actor) {
  if (!actor) throw new AppError(401, 'signed_out', 'Sign in first');
  const available = widgetsFor(db, actor);
  const layout = layoutOf(db, actor);
  // A widget the role no longer grants drops out, even if an old layout names it.
  const order = [...layout.order.filter((k) => available.includes(k)), ...available.filter((k) => !layout.order.includes(k))];
  const shown = order.filter((k) => !layout.hidden.includes(k));
  const role = one(db, 'SELECT name FROM role WHERE id = ?', actor.role_id);
  const widgets = shown.map((k) => ({ id: k, title: WIDGETS[k].title, ...WIDGETS[k].load(db, actor, layout) }));
  audit(db, { actor, action: 'dashboard.view', detail: { role: role && role.name, widgets: shown } });
  return { role: role && role.name, available, layout: { order, hidden: layout.hidden.filter((k) => available.includes(k)), pinned_reports: layout.pinned_reports, revision: layout.revision }, widgets, generated_at: nowIso() };
}

// Customize the dashboard: order, hidden widgets and pinned reports. Sends the revision it was based on.
export function customizeDashboard(db, actor, body) {
  if (!actor) throw new AppError(401, 'signed_out', 'Sign in first');
  try {
    const available = widgetsFor(db, actor);
    const list = (name, max) => {
      const v = body[name];
      if (v === undefined) return undefined;
      if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== 'string')) throw bad(`${name} must be a list of at most ${max} names`, { field: name });
      if (new Set(v).size !== v.length) throw bad(`${name} names something twice`, { field: name });
      return v;
    };
    const order = list('order', 50); const hidden = list('hidden', 50); const pinned = list('pinned_reports', 20);
    for (const [name, v] of [['order', order], ['hidden', hidden]]) {
      const wrong = (v || []).filter((k) => !available.includes(k));
      if (wrong.length) throw bad(`${name}: not a widget your role has: ${wrong.join(', ')}. Yours: ${available.join(', ')}`, { field: name });
    }
    if (pinned) {
      if (!available.includes('saved_reports')) throw bad('Your role has no reports to pin', { field: 'pinned_reports' });
      const mine = new Set(all(db, 'SELECT id FROM saved_report WHERE owner_id = ?', actor.id).map((r) => r.id));
      const wrong = pinned.filter((id) => !mine.has(id));
      if (wrong.length) throw bad(`pinned_reports: not one of your saved reports: ${wrong.join(', ')}`, { field: 'pinned_reports' });
    }
    if (body.revision === undefined || !Number.isInteger(Number(body.revision))) throw bad('revision is required: send the one you loaded', { field: 'revision' });
    return tx(db, () => {
      const cur = layoutOf(db, actor);
      if (Number(body.revision) !== cur.revision) throw conflict(`Your dashboard was changed elsewhere (revision ${cur.revision}). Reload it; your changes were not saved.`, { current_revision: cur.revision });
      const next = { order: order ?? cur.order, hidden: hidden ?? cur.hidden, pinned_reports: pinned ?? cur.pinned_reports, revision: cur.revision + 1 };
      if (available.length && next.hidden.length >= available.length) throw bad('At least one widget must stay visible', { field: 'hidden' });
      run(db, `INSERT INTO user_preference (user_id, key, value, updated_at) VALUES (?,?,?,?)
        ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, actor.id, KEY, JSON.stringify(next), nowIso());
      const changes = {};
      for (const k of ['order', 'hidden', 'pinned_reports']) if (JSON.stringify(cur[k]) !== JSON.stringify(next[k])) changes[k] = { from: cur[k], to: next[k] };
      audit(db, { actor, action: 'dashboard.customize', detail: { revision: next.revision, changes } });
      return getDashboard(db, actor);
    });
  } catch (err) {
    if (err instanceof AppError && err.status !== 401) audit(db, { actor, action: 'dashboard.customize', outcome: 'failed', detail: { reason: err.message } });
    throw err;
  }
}
