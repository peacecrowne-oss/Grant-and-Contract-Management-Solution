// STORY-017: an amendment to an agreement is saved and, once approved by someone other than its
// proposer, reflected in the agreement; invalid amendments are refused with a message; every
// amendment action is logged with the person and a timestamp.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa, alicia, amendId;
const AG = 'ag_loop12';
before(async () => { app = await startApp(); [rosa, alicia] = await Promise.all([app.as('au_rosa'), app.as('au_alicia')]); });
after(() => app.close());

const agreement = () => app.db.prepare('SELECT * FROM agreement WHERE id = ?').get(AG);

test('an amendment is saved as in review, and the agreement is unchanged until it is approved', async () => {
  const r = await rosa.post(`/api/agreements/${AG}/amendments`, { reason: 'Added drainage repairs found during milling', changes: { value: '$5,150,000', ends_on: '2028-05-31' }, effective_on: '2027-06-01', base_revision: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.status, 'in_review');
  assert.deepEqual(r.body.before, { value: 4800000, ends_on: '2028-02-29' });
  assert.deepEqual(r.body.changes, { value: 5150000, ends_on: '2028-05-31' });
  amendId = r.body.id;
  assert.deepEqual([agreement().value, agreement().ends_on, agreement().revision], [4800000, '2028-02-29', 1]);
  const view = await rosa.get(`/api/agreements/${AG}`);
  assert.equal(view.body.amendments.length, 1);
  assert.equal(view.body.amendments[0].created_by_name, 'Rosa Vega');
});

test('the proposer cannot approve their own amendment', async () => {
  // The administrator holds both agreement.manage and agreement.approve, so is the one person who could try.
  const admin = await app.as('au_jordan');
  const p =await admin.post(`/api/agreements/${AG}/amendments`, { reason: 'Rename contractor after merger', changes: { prime_contractor: 'Redmesa Paving & Bridge Co.' }, effective_on: '2027-04-01' });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const self = await admin.post(`/api/amendments/${p.body.id}/decision`, { decision: 'approved' });
  assert.equal(self.status, 403);
  assert.match(self.body.message, /Someone other than the proposer/);
  const reject = await alicia.post(`/api/amendments/${p.body.id}/decision`, { decision: 'rejected', note: 'The merger is not final yet.' });
  assert.equal(reject.status, 200, JSON.stringify(reject.body));
  assert.equal(agreement().prime_contractor, 'Redmesa Paving Co.', 'a rejected amendment changes nothing');
});

test('when approved, the amendment is reflected in the agreement', async () => {
  const r = await alicia.post(`/api/amendments/${amendId}/decision`, { decision: 'approved', note: 'Scope change verified in the field.' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.value, r.body.ends_on, r.body.status, r.body.revision], [5150000, '2028-05-31', 'amended', 2]);
  assert.deepEqual([agreement().value, agreement().ends_on], [5150000, '2028-05-31']);
  const am = r.body.amendments.find((m) => m.id === amendId);
  assert.deepEqual([am.status, am.decided_by_name], ['approved', 'Alicia Moreno']);
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM message WHERE recipient_id = 'au_rosa' AND subject LIKE 'Amendment approved:%'").get().n, 1, 'the proposer is told');
  const again = await alicia.post(`/api/amendments/${amendId}/decision`, { decision: 'approved' });
  assert.equal(again.status, 409, 'an amendment is decided once');
  assert.equal(agreement().revision, 2, 'and applied once');
});

test('an amendment written against old terms is not applied over newer ones', async () => {
  const stale = await rosa.post(`/api/agreements/${AG}/amendments`, { reason: 'Old tab', changes: { value: 4900000 }, effective_on: '2027-06-01', base_revision: 1 });
  assert.equal(stale.status, 409);
  app.db.prepare("INSERT INTO amendment (id, agreement_id, reason, changes, before, base_revision, status, effective_on, created_by, created_at) VALUES ('am_old', ?, 'Written before the last approval', '{\"value\":4900000}', '{\"value\":4800000}', 1, 'in_review', '2027-06-01', 'au_rosa', '2027-01-01T00:00:00Z')").run(AG);
  const r = await alicia.post('/api/amendments/am_old/decision', { decision: 'approved' });
  assert.equal(r.status, 409);
  assert.match(r.body.message, /must be re-proposed/);
  assert.deepEqual([agreement().value, agreement().revision], [5150000, 2]);
  assert.equal(app.db.prepare("SELECT status FROM amendment WHERE id = 'am_old'").get().status, 'in_review', 'the refused decision left nothing half-done');
});

test('an invalid amendment is refused with a message, and nothing is saved', async () => {
  const count = () => app.db.prepare('SELECT COUNT(*) n FROM amendment WHERE agreement_id = ?').get(AG).n;
  const n = count();
  const base = { reason: 'Test', effective_on: '2027-06-01' };
  const cases = [
    [{ ...base, changes: { value: -10 } }, /value must be a positive amount/],
    [{ ...base, changes: { value: 'lots' } }, /value must be a positive amount/],
    [{ ...base, changes: { agreement_type: 'grant' } }, /cannot be amended: agreement_type/],
    [{ ...base, changes: { ends_on: '2026-01-01' } }, /end date must be after the start date/],
    [{ ...base, changes: { value: 5150000 } }, /changes nothing/],
    [{ ...base, changes: { ends_on: 'next spring' } }, /ends_on must be a date/],
    [{ changes: { value: 6000000 }, effective_on: '2027-06-01' }, /reason is required/],
    [{ reason: 'No date', changes: { value: 6000000 } }, /effective_on is required/],
  ];
  for (const [body, msg] of cases) {
    const r = await rosa.post(`/api/agreements/${AG}/amendments`, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.match(r.body.message, msg);
  }
  const daniel = await app.as('au_daniel');
  assert.equal((await daniel.post(`/api/agreements/${AG}/amendments`, { ...base, changes: { value: 6000000 } })).status, 403, 'a reviewer cannot propose');
  const lena = await app.as('au_lena'); // another district
  assert.equal((await lena.get(`/api/agreements/${AG}`)).status, 404, 'outside your district it does not exist for you');
  assert.equal(count(), n);
});

test('every amendment action is logged with the person and a timestamp', () => {
  const rows = auditRows(app.db, "entity = 'agreement' AND entity_id = ? AND action LIKE 'amendment.%'", AG);
  const ok = rows.filter((r) => r.outcome === 'ok').map((r) => [r.action, r.actor_id]);
  assert.deepEqual(ok, [['amendment.propose', 'au_rosa'], ['amendment.propose', 'au_jordan'], ['amendment.rejected', 'au_alicia'], ['amendment.approved', 'au_alicia']]);
  const approved = JSON.parse(rows.find((r) => r.action === 'amendment.approved').detail);
  assert.deepEqual([approved.before, approved.after], [{ value: 4800000, ends_on: '2028-02-29' }, { value: 5150000, ends_on: '2028-05-31' }], 'before and after are on record');
  assert.ok(rows.filter((r) => r.outcome === 'failed').length >= 10, 'refused amendments are logged too');
  for (const r of rows) { assert.ok(r.actor_id); assert.ok(!Number.isNaN(Date.parse(r.at))); }
  assert.equal(auditRows(app.db, "action = 'access.agreement.manage' AND outcome = 'denied' AND actor_id = 'au_daniel'").length, 1);
});
