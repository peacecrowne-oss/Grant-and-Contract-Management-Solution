// STORY-015: a budget summary is saved with the project application form, an invalid one is
// refused with a message saying what is wrong, and each addition is logged with the person and time.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, imani, appId;
before(async () => {
  app = await startApp();
  imani = await app.as('au_imani');
  appId = (await imani.post('/api/applications', { form: { project_title: 'Bluebonnet bridge rail', applicant_org: 'Pine Hollow County' } })).body.id;
});
after(() => app.close());

const stored = () => app.db.prepare('SELECT budget, budget_total, revision FROM application WHERE id = ?').get(appId);
const LINES = [
  { category: 'construction', source: 'federal', amount: 640000 },
  { category: 'design', source: 'state', amount: '$85,500.50', note: 'PS&E' },
  { category: 'contingency', source: 'local', amount: 24499.5 },
];

test('a budget summary is saved with the application form', async () => {
  const r = await imani.put(`/api/applications/${appId}/budget`, { lines: LINES, budget_total: 750000, revision: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.budget_sum, 750000);
  assert.equal(r.body.revision, 2);
  const resumed = await (await app.as('au_imani')).get(`/api/applications/${appId}`);
  assert.deepEqual(resumed.body.budget.map((l) => [l.category, l.source, l.amount, l.note]), [
    ['construction', 'federal', 640000, ''], ['design', 'state', 85500.5, 'PS&E'], ['contingency', 'local', 24499.5, ''],
  ]);
  assert.equal(resumed.body.form.project_title, 'Bluebonnet bridge rail', 'the form itself is untouched');
  assert.equal(stored().budget_total, 750000);
});

test('an invalid budget summary is refused with a message saying what is wrong, and the saved one is kept', async () => {
  const before = stored();
  const cases = [
    [{ lines: [] }, /at least one line/],
    [{ lines: [{ category: 'snacks', source: 'state', amount: 10 }] }, /line 1: category must be one of/],
    [{ lines: [{ category: 'design', source: 'lottery', amount: 10 }] }, /line 1: source must be federal, state, local or other/],
    [{ lines: [LINES[0], { category: 'design', source: 'state', amount: -5 }] }, /line 2: amount must be a non-negative amount/],
    [{ lines: [{ category: 'design', source: 'state', amount: 10.005 }] }, /dollars and cents/],
    [{ lines: [{ category: 'design', source: 'state', amount: 'ten' }] }, /amount must be/],
    [{ lines: LINES, budget_total: 800000 }, /The lines add up to 750000\.00, not the stated total of 800000\.00/],
  ];
  for (const [body, msg] of cases) {
    const r = await imani.put(`/api/applications/${appId}/budget`, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.match(r.body.message, msg);
  }
  const stale = await imani.put(`/api/applications/${appId}/budget`, { lines: LINES, revision: 1 });
  assert.equal(stale.status, 409, 'a budget saved from an old copy of the form is refused');
  assert.deepEqual(stored(), before, 'nothing changed');
});

test('nobody but the applicant can add a budget, and not after submission', async () => {
  const sam = await app.as('au_sam');
  assert.equal((await sam.put(`/api/applications/${appId}/budget`, { lines: LINES })).status, 404);
  const grace = await app.as('au_grace');
  assert.equal((await grace.put(`/api/applications/${appId}/budget`, { lines: LINES })).status, 403);
  app.db.prepare("UPDATE application SET status = 'submitted' WHERE id = ?").run(appId);
  assert.equal((await imani.put(`/api/applications/${appId}/budget`, { lines: LINES })).status, 409);
  app.db.prepare("UPDATE application SET status = 'saved' WHERE id = ?").run(appId);
});

test('each budget addition is logged with a timestamp and the person, refusals included', () => {
  const rows = auditRows(app.db, "action = 'application.budget' AND entity_id = ?", appId);
  const ok = rows.filter((r) => r.outcome === 'ok');
  assert.equal(ok.length, 1);
  assert.equal(ok[0].actor_id, 'au_imani');
  assert.ok(!Number.isNaN(Date.parse(ok[0].at)));
  assert.deepEqual(JSON.parse(ok[0].detail), { lines: 3, total: 750000 });
  const failed = rows.filter((r) => r.outcome === 'failed');
  assert.equal(failed.length, 9, 'seven invalid summaries, one stale save, one after submission');
  for (const r of failed) { assert.equal(r.actor_id, 'au_imani'); assert.ok(JSON.parse(r.detail).reason); }
  assert.equal(auditRows(app.db, "action = 'access.application.submit' AND outcome = 'denied' AND actor_id = 'au_grace'").length, 1, 'the unauthorized attempt is logged');
});
