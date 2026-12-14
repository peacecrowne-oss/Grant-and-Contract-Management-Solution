// Tasks for building a document, assigned to someone else, who is notified (STORY-004).
// A task and its assignment notice are written in one transaction: nobody is assigned
// work they were not told about.
import { newId, nowIso, one, all, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, bad, notFound, str, isoDate, userById } from './core.mjs';
import { visibleDocument } from './documents.mjs';
import { notify } from './notify.mjs';

function assigneeOf(db, id) {
  const u = id && userById(db, id);
  if (!u) throw bad('Choose someone to assign the task to', { field: 'assigned_to' });
  return u;
}

function failed(db, actor, action, err, detail) {
  if (err instanceof AppError && err.status === 422) audit(db, { actor, action, outcome: 'failed', documentId: detail.documentId || null, detail: { ...detail, reason: err.message } });
}

export function createTask(db, actor, docId, body) {
  requirePerm(db, actor, 'task.create', { entity: 'document', entityId: docId, documentId: docId });
  try {
    const doc = visibleDocument(db, actor, docId);
    const summary = str(body, 'summary', { max: 300 });
    const due_on = isoDate(body, 'due_on');
    const who = assigneeOf(db, body.assigned_to);
    return tx(db, () => {
      const id = newId('tk'); const at = nowIso();
      run(db, `INSERT INTO task (id, document_id, summary, assigned_to, assigned_by, status, due_on, created_at) VALUES (?,?,?,?,?,'open',?,?)`,
        id, docId, summary, who.id, actor.id, due_on, at);
      audit(db, { actor, action: 'task.assign', entity: 'task', entityId: id, documentId: docId, detail: { summary, assigned_to: who.id, due_on } });
      const n = notify(db, { recipientId: who.id, sender: actor, documentId: docId, subject: `New task on ${doc.title}`, body: summary + (due_on ? ` (due ${due_on})` : ''), dedupeKey: `task:${id}:assigned:${who.id}` });
      return { id, document_id: docId, summary, assigned_to: who.id, assignee: who.name, assigned_by: actor.id, status: 'open', due_on, created_at: at, notified: n.sent };
    });
  } catch (err) { failed(db, actor, 'task.assign', err, { documentId: docId }); throw err; }
}

export function reassignTask(db, actor, taskId, body) {
  const t = one(db, 'SELECT * FROM task WHERE id = ?', taskId);
  if (!t) throw notFound('Task');
  requirePerm(db, actor, 'task.create', { entity: 'task', entityId: taskId, documentId: t.document_id });
  try {
    const who = assigneeOf(db, body.assigned_to);
    if (who.id === t.assigned_to) return { ...t, notified: false };
    return tx(db, () => {
      run(db, 'UPDATE task SET assigned_to = ? WHERE id = ?', who.id, taskId);
      audit(db, { actor, action: 'task.assign', entity: 'task', entityId: taskId, documentId: t.document_id, detail: { from: t.assigned_to, assigned_to: who.id } });
      const n = notify(db, { recipientId: who.id, sender: actor, documentId: t.document_id, subject: 'A task was assigned to you', body: t.summary, dedupeKey: `task:${taskId}:assigned:${who.id}` });
      return { ...t, assigned_to: who.id, assignee: who.name, notified: n.sent };
    });
  } catch (err) { failed(db, actor, 'task.assign', err, { documentId: t.document_id }); throw err; }
}

export function updateTask(db, actor, taskId, body) {
  const t = one(db, 'SELECT * FROM task WHERE id = ?', taskId);
  if (!t) throw notFound('Task');
  requirePerm(db, actor, 'task.update', { entity: 'task', entityId: taskId, documentId: t.document_id });
  if (actor.id !== t.assigned_to && actor.id !== t.assigned_by) {
    audit(db, { actor, action: 'task.update', entity: 'task', entityId: taskId, documentId: t.document_id, outcome: 'denied', detail: { reason: 'not assignee or assigner' } });
    throw new AppError(403, 'forbidden', 'Only the assignee or the person who assigned it can update this task');
  }
  const status = str(body, 'status', { max: 20 });
  if (!['open', 'in_progress', 'done'].includes(status)) throw bad('status must be open, in_progress or done', { field: 'status' });
  return tx(db, () => {
    run(db, 'UPDATE task SET status = ? WHERE id = ?', status, taskId);
    audit(db, { actor, action: 'task.update', entity: 'task', entityId: taskId, documentId: t.document_id, detail: { from: t.status, to: status } });
    if (status === 'done' && actor.id !== t.assigned_by) notify(db, { recipientId: t.assigned_by, sender: actor, documentId: t.document_id, subject: 'Task done', body: t.summary, dedupeKey: `task:${taskId}:done` });
    return { ...t, status };
  });
}

export function myTasks(db, actor) {
  if (!actor) throw new AppError(401, 'signed_out', 'Sign in first');
  return all(db, `SELECT t.*, d.title document, b.name assigner FROM task t JOIN document d ON d.id = t.document_id
    JOIN app_user b ON b.id = t.assigned_by WHERE t.assigned_to = ? ORDER BY t.status = 'done', t.due_on IS NULL, t.due_on, t.created_at`, actor.id);
}
