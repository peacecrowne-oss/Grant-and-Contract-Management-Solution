// STORY-009: a message is created and sent as an alert or notification, the people it is for
// are informed (in-app, and by email through a retried outbox), and every communication action
// is logged with a timestamp.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa, daniel;
before(async () => { app = await startApp(); [rosa, daniel] = await Promise.all([app.as('au_rosa'), app.as('au_daniel')]); });
after(() => app.close());

const messages = (subject) => app.db.prepare('SELECT * FROM message WHERE subject = ? ORDER BY recipient_id').all(subject);
const outbox = (subject) => app.db.prepare('SELECT e.* FROM email_outbox e JOIN message m ON m.id = e.message_id WHERE m.subject = ? ORDER BY e.to_address').all(subject);

test('a message is created and sent as an alert to the people named', async () => {
  const r = await rosa.post('/api/messages', { kind: 'alert', subject: 'Pine Hollow budget due Friday', body: 'Please send the revised budget by Friday.', to: { user_ids: ['au_daniel', 'au_imani'] }, document_id: 'doc_pinehollow' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body, { recipients: 2, in_app: 2, email: { sent: 2, failed: 0 } });
  assert.deepEqual(messages('Pine Hollow budget due Friday').map((m) => [m.recipient_id, m.kind, m.sender_id]), [['au_daniel', 'alert', 'au_rosa'], ['au_imani', 'alert', 'au_rosa']]);
  assert.deepEqual(outbox('Pine Hollow budget due Friday').map((e) => [e.to_address, e.status]), [['daniel.okafor@example.com', 'sent'], ['imani.flores@example.com', 'sent']]);
});

test('when a notification is received, the person is informed and can mark it read', async () => {
  const box = await daniel.get('/api/messages');
  const m = box.body.find((x) => x.subject === 'Pine Hollow budget due Friday');
  assert.ok(m, 'it is in the inbox');
  assert.deepEqual([m.sender, m.kind, m.email_status, m.read_at], ['Rosa Vega', 'alert', 'sent', null]);
  const read = await daniel.post(`/api/messages/${m.id}/read`, {});
  assert.equal(read.status, 200);
  assert.ok(app.db.prepare('SELECT read_at FROM message WHERE id = ?').get(m.id).read_at);
  const report = await rosa.get('/api/messages/report');
  const line = report.body.find((x) => x.subject === 'Pine Hollow budget due Friday');
  assert.deepEqual([line.recipients, line.read, line.emailed], [2, 1, 2], 'the sender sees who was reached and who read it');
});

test('a notification to a role reaches only people in the sender\'s part of TxDOT', async () => {
  const r = await rosa.post('/api/messages', { kind: 'notification', subject: 'New compliance checklist', body: 'The FY27 checklist is posted.', to: { role_id: 'ro_compliance' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(messages('New compliance checklist').map((m) => m.recipient_id), ['au_daniel'], 'Lena, in the coastal district, is outside Rosa\'s reach');
});

test('sending the same message again with the same reference does not send twice', async () => {
  const body = { kind: 'notification', subject: 'Holiday schedule', body: 'Offices close Dec 24.', to: { user_ids: ['au_daniel'] }, client_ref: 'holiday-2026' };
  await rosa.post('/api/messages', body);
  const again = await rosa.post('/api/messages', body);
  assert.equal(again.status, 201);
  assert.equal(again.body.recipients, 0);
  assert.equal(messages('Holiday schedule').length, 1);
  assert.equal(outbox('Holiday schedule').length, 1, 'one email, not two');
});

test('when email is down the person is still informed in-app, and the email goes out on retry, once', async () => {
  app.gw.email.sim.failNext = 2; // both attempts of the one email fail
  const r = await rosa.post('/api/messages', { kind: 'alert', subject: 'Signature needed today', body: 'Loop 12 needs your signature.', to: { user_ids: ['au_alicia'] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.email, { sent: 0, failed: 1 });
  assert.equal(messages('Signature needed today').length, 1, 'the in-app message was delivered regardless');
  assert.deepEqual(outbox('Signature needed today').map((e) => [e.status, e.attempts]), [['failed', 1]]);
  assert.match(outbox('Signature needed today')[0].last_error, /Email unavailable/);

  const retry = await rosa.post('/api/messages/deliver', {});
  assert.equal(retry.status, 200);
  assert.deepEqual(retry.body, { sent: 1, failed: 0 });
  assert.deepEqual(outbox('Signature needed today').map((e) => [e.status, e.attempts]), [['sent', 2]]);
  const again = await rosa.post('/api/messages/deliver', {});
  assert.deepEqual(again.body, { sent: 0, failed: 0 }, 'a sent email is not sent again');
});

test('a message that cannot be created is refused and nothing is sent', async () => {
  const before = app.db.prepare('SELECT COUNT(*) n FROM message').get().n;
  const cases = [
    [{ kind: 'carrier_pigeon', subject: 'x', body: 'x', to: { user_ids: ['au_daniel'] } }, /kind must be alert, notification or mass_email/],
    [{ kind: 'alert', body: 'x', to: { user_ids: ['au_daniel'] } }, /subject is required/],
    [{ kind: 'alert', subject: 'x', body: 'x', to: { user_ids: ['au_nobody'] } }, /Unknown recipient/],
    [{ kind: 'alert', subject: 'x', body: 'x' }, /Say who the message is for/],
    [{ kind: 'alert', subject: 'x', body: 'x', to: { user_ids: ['au_lena'] } }, /Nobody you can reach/],
  ];
  for (const [body, msg] of cases) {
    const r = await rosa.post('/api/messages', body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.match(r.body.message, msg);
  }
  const noPerm = await daniel.post('/api/messages', { kind: 'alert', subject: 'x', body: 'x', to: { user_ids: ['au_rosa'] } });
  assert.equal(noPerm.status, 403, 'a compliance reviewer cannot send custom messages');
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM message').get().n, before);
});

test('every communication action is logged with a timestamp', () => {
  const custom = auditRows(app.db, "action = 'message.custom'");
  assert.deepEqual(custom.map((r) => r.outcome), ['ok', 'ok', 'ok', 'ok', 'ok', 'failed', 'failed', 'failed', 'failed', 'failed']);
  assert.ok(custom.every((r) => r.actor_id === 'au_rosa'));
  const sent = auditRows(app.db, "action = 'message.send' AND actor_id = 'au_rosa'");
  assert.ok(sent.length >= 6, 'one entry per recipient, duplicates marked');
  assert.ok(sent.some((r) => JSON.parse(r.detail).duplicate === true), 'the skipped duplicate is on record');
  assert.equal(auditRows(app.db, "action = 'message.read' AND actor_id = 'au_daniel'").length, 1);
  const email = auditRows(app.db, "action = 'email.deliver'");
  assert.equal(email.filter((r) => r.outcome === 'ok').length, 5, 'each email sent is logged');
  assert.equal(email.filter((r) => r.outcome === 'failed').length, 1, 'and the failed attempt');
  assert.equal(auditRows(app.db, "action = 'email.retry' AND actor_id = 'au_rosa'").length, 2);
  assert.equal(auditRows(app.db, "action = 'access.message.send' AND outcome = 'denied' AND actor_id = 'au_daniel'").length, 1);
  for (const r of [...custom, ...sent, ...email]) assert.ok(!Number.isNaN(Date.parse(r.at)), 'each entry has a timestamp');
});
