// STORY-014: generated documents carry forward all existing information, warn about what is
// missing, and every generation is logged with a timestamp and the person.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa;
before(async () => { app = await startApp(); rosa = await app.as('au_rosa'); });
after(() => app.close());

test('everything already known is carried into the generated document', async () => {
  const r = await rosa.post('/api/documents/doc_pinehollow/generate', {});
  assert.equal(r.status, 201);
  assert.equal(r.body.version_no, 2);
  const c = r.body.content;
  assert.equal(c.applicant_org, 'Pine Hollow County');
  assert.equal(c.budget_total, 1250000);
  assert.equal(c.local_match_pct, 20);
  assert.equal(c.title, 'Pine Hollow County safety improvement grant');
  assert.equal(c._meta.owner, 'Rosa Vega');
  assert.equal(c._meta.org_segment, 'Central District');
  assert.deepEqual(r.body.warnings, []);
  // A later generation keeps the fields from the version before, plus what was added.
  const r2 = await rosa.post('/api/documents/doc_pinehollow/generate', { data: { county_resolution_no: '2026-114' }, change_summary: 'Added resolution number' });
  for (const k of Object.keys(c).filter((k) => k !== '_meta')) assert.deepEqual(r2.body.content[k], c[k], k);
  assert.equal(r2.body.content.county_resolution_no, '2026-114');
  assert.equal(r2.body.content._meta.from_version, 2);
  const v = await rosa.get('/api/documents/doc_pinehollow/versions/3');
  assert.equal(v.body.intact, true);
  assert.equal(v.body.content.county_resolution_no, '2026-114');
});

test('missing information is generated with a warning', async () => {
  const marcus = await app.as('au_marcus');
  const r = await marcus.post('/api/documents/doc_wa07/generate', {});
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.warnings, ['Missing amount', 'Missing start date']);
  const doc = await marcus.get('/api/documents/doc_wa07');
  assert.deepEqual(doc.body.versions.at(-1).warnings, ['Missing amount', 'Missing start date']);
});

test('information in the wrong format stops generation and writes nothing', async () => {
  const r = await rosa.post('/api/documents/doc_loop12/generate', { data: { contract_value: 'four million', start_date: 'March' } });
  assert.equal(r.status, 422);
  assert.match(r.body.message, /contract_value should be money/);
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM document_version WHERE document_id = 'doc_loop12'").get().n, 1);
});

test('a damaged earlier version is not carried forward', async () => {
  app.db.prepare("UPDATE document_version SET content = replace(content, 'Redmesa', 'Redmesq') WHERE document_id = 'doc_loop12'").run();
  const r = await rosa.post('/api/documents/doc_loop12/generate', {});
  assert.equal(r.status, 500);
  assert.match(r.body.message, /checksum/);
  assert.equal((await rosa.get('/api/documents/doc_loop12/versions/1')).body.intact, false);
});

test('a user without permission cannot generate', async () => {
  const priya = await app.as('au_priya');
  assert.equal((await priya.post('/api/documents/doc_pinehollow/generate', {})).status, 403);
});

test('a retried generation with the same key makes one version', async () => {
  const h = { 'Idempotency-Key': 'gen-drainage-1' };
  const marcus = await app.as('au_marcus');
  const a = await marcus.post('/api/documents/doc_drainage/generate', {}, h);
  const b = await marcus.post('/api/documents/doc_drainage/generate', {}, h);
  assert.equal(a.body.version_no, b.body.version_no);
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM document_version WHERE document_id = 'doc_drainage'").get().n, 2);
});

test('every generation is logged with a timestamp and the person', () => {
  const ok = auditRows(app.db, "action = 'document.generate' AND outcome = 'ok'");
  assert.equal(ok.length, 4);
  assert.ok(ok.every((a) => ['au_rosa', 'au_marcus'].includes(a.actor_id) && !Number.isNaN(Date.parse(a.at)) && JSON.parse(a.detail).version_no));
  assert.equal(auditRows(app.db, "action = 'document.generate' AND outcome = 'failed'").length, 2);
});
