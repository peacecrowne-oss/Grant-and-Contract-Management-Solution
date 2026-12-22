// STORY-022: a time frame set up for a document type is enforced (a document cannot go to review
// with a required document past its time frame); an invalid time frame is refused with a message;
// each setup is logged with the person and a timestamp.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa, frameId;
const DOC = 'doc_loop12'; // a contract
const pdf = (s) => Buffer.from(`%PDF-1.4\n% ${s}\n`).toString('base64');
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
before(async () => { app = await startApp(); rosa = await app.as('au_rosa'); });
after(() => app.close());

const status = () => app.db.prepare('SELECT status FROM document WHERE id = ?').get(DOC).status;

test('a coordinator sets up a time frame for a document type', async () => {
  const r = await rosa.post('/api/deadlines', { document_type: 'contract', required_document: 'Insurance certificate', days_after_open: 7, alert_days_before: 2 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  frameId = r.body.id;
  assert.deepEqual([r.body.days_after_open, r.body.alert_days_before, r.body.active, r.body.set_by], [7, 2, true, 'au_rosa']);
  const list = await rosa.get('/api/deadlines');
  assert.deepEqual(list.body.filter((d) => d.document_type === 'contract').map((d) => d.required_document).sort(), ['Insurance certificate', 'Performance bond']);
});

test('the time frame is enforced: a document past it cannot go to review', async () => {
  app.db.prepare('UPDATE document SET opened_at = ? WHERE id = ?').run(daysAgo(30), DOC);
  const req = await rosa.get(`/api/documents/${DOC}/requirements`);
  assert.deepEqual(req.body.requirements.map((x) => [x.required_document, x.met, x.overdue]).sort(), [['Insurance certificate', false, true], ['Performance bond', false, true]]);
  const r = await rosa.post(`/api/documents/${DOC}/start`, {});
  assert.equal(r.status, 409);
  assert.match(r.body.message, /Required documents are past their time frame: .*Insurance certificate.*Performance bond|Performance bond.*Insurance certificate/);
  assert.equal(status(), 'draft', 'it stays a draft');
});

test('once the required documents are attached, the document goes to review', async () => {
  const a = await rosa.post(`/api/documents/${DOC}/attachments`, { file_name: 'bond.pdf', kind: 'Performance bond', content_base64: pdf('bond') });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const stillBlocked = await rosa.post(`/api/documents/${DOC}/start`, {});
  assert.equal(stillBlocked.status, 409);
  assert.match(stillBlocked.body.message, /Insurance certificate/);
  assert.doesNotMatch(stillBlocked.body.message, /Performance bond/, 'the attached one no longer blocks');
  await rosa.post(`/api/documents/${DOC}/attachments`, { file_name: 'insurance.pdf', kind: 'Insurance certificate', content_base64: pdf('insurance') });
  const req = await rosa.get(`/api/documents/${DOC}/requirements`);
  assert.ok(req.body.requirements.every((x) => x.met));
  const r = await rosa.post(`/api/documents/${DOC}/start`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(status(), 'in_review');
});

test('a time frame can be changed or switched off, and enforcement follows', async () => {
  const r = await rosa.put(`/api/deadlines/${frameId}`, { document_type: 'contract', required_document: 'Insurance certificate', days_after_open: 10, alert_days_before: 2, active: false });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.active, false);
  const req = await rosa.get('/api/documents/doc_loop12/requirements');
  assert.ok(!req.body.requirements.some((x) => x.required_document === 'Insurance certificate'), 'a switched-off time frame is not enforced');
});

test('an invalid time frame is refused with a message, and nothing is saved', async () => {
  const n = app.db.prepare('SELECT COUNT(*) n FROM submission_deadline').get().n;
  const base = { document_type: 'contract', required_document: 'Wage rates', days_after_open: 10 };
  const cases = [
    [{ ...base, days_after_open: 0 }, 422, /days after open must be a whole number from 1 to 365/],
    [{ ...base, days_after_open: 400 }, 422, /from 1 to 365/],
    [{ ...base, days_after_open: 'ten' }, 422, /whole number/],
    [{ ...base, days_after_open: 2.5 }, 422, /whole number/],
    [{ ...base, alert_days_before: 10 }, 422, /The alert must come before the deadline/],
    [{ ...base, document_type: 'memo' }, 422, /Unknown document type/],
    [{ document_type: 'contract', days_after_open: 10 }, 422, /required_document is required/],
    [{ ...base, required_document: 'Performance bond' }, 409, /already exists/],
  ];
  for (const [body, code, msg] of cases) {
    const r = await rosa.post('/api/deadlines', body);
    assert.equal(r.status, code, JSON.stringify(body));
    assert.match(r.body.message, msg);
  }
  assert.equal((await rosa.put('/api/deadlines/sd_nothing', base)).status, 404);
  const daniel = await app.as('au_daniel');
  assert.equal((await daniel.post('/api/deadlines', base)).status, 403, 'a reviewer cannot set up time frames');
  const imani = await app.as('au_imani');
  assert.equal((await imani.post('/api/deadlines', base)).status, 403);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM submission_deadline').get().n, n);
});

test('each time frame setup is logged with the person and a timestamp', () => {
  const rows = auditRows(app.db, "action = 'deadline.setup'");
  const ok = rows.filter((r) => r.outcome === 'ok');
  assert.deepEqual(ok.map((r) => r.actor_id), ['au_rosa', 'au_rosa']);
  const change = JSON.parse(ok[1].detail);
  assert.deepEqual([change.before.days_after_open, change.after.days_after_open, change.after.active], [7, 10, false], 'a change records before and after');
  assert.equal(rows.filter((r) => r.outcome === 'failed').length, 8, 'each refused setup is logged (a 404 for an unknown id is not a setup)');
  for (const r of rows) { assert.ok(r.actor_id); assert.ok(!Number.isNaN(Date.parse(r.at))); }
  assert.equal(auditRows(app.db, "action = 'deadline.enforced' AND outcome = 'denied' AND document_id = ?", DOC).length, 2, 'each blocked send to review is logged');
  assert.equal(auditRows(app.db, "action = 'attachment.upload' AND entity = 'document' AND entity_id = ?", DOC).length, 2);
});
