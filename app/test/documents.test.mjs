// STORY-001: search and initiate documents, with every search and initiation logged.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa;
before(async () => { app = await startApp(); rosa = await app.as('au_rosa'); });
after(() => app.close());

test('search returns the documents that match the filters', async () => {
  const byType = await rosa.get('/api/documents?document_type=grant');
  assert.equal(byType.status, 200);
  assert.deepEqual(byType.body.results.map((d) => d.id), ['doc_pinehollow']);
  const marcus = await app.as('au_marcus'); // Coastal District
  const byText = await marcus.get('/api/documents?q=coastal');
  assert.deepEqual(byText.body.results.map((d) => d.id), ['doc_drainage']);
  const bySegment = await marcus.get('/api/documents?org_segment_id=os_coastal&status=draft');
  assert.equal(bySegment.body.total, 2);
  const byField = await rosa.get('/api/documents?q=Redmesa%20Paving');
  assert.deepEqual(byField.body.results.map((d) => d.id), ['doc_loop12'], 'searches inside the document fields too');
});

test('a search with no results says so instead of failing', async () => {
  const r = await rosa.get('/api/documents?q=nothing-matches-this');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.results, []);
  assert.equal(r.body.message, 'No documents match these filters.');
  assert.equal((await rosa.get('/api/documents?document_type=spaceship')).status, 422);
});

test('a user initiates a document of each type the requirement names', async () => {
  for (const type of ['project_programming', 'grant', 'rfq', 'rfp', 'contract', 'compliance']) {
    const r = await rosa.post('/api/documents', { title: `New ${type}`, document_type: type, org_segment_id: 'os_central', due_at: '2027-02-01', data: { note: 'x' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.status, 'draft');
    assert.equal(r.body.owner_id, 'au_rosa');
    assert.equal(r.body.data.note, 'x');
  }
  const got = await rosa.get('/api/documents?q=New%20grant');
  assert.equal(got.body.total, 1);
  const doc = await rosa.get('/api/documents/' + got.body.results[0].id);
  assert.equal(doc.body.versions.length, 1);
  assert.equal(doc.body.workflow, 'Grant approval route', 'it picks up its type\'s approval route');
});

test('initiation that fails is refused with the reason, writes nothing, and is logged', async () => {
  const before = app.db.prepare('SELECT COUNT(*) n FROM document').get().n;
  const noTitle = await rosa.post('/api/documents', { document_type: 'grant', org_segment_id: 'os_central' });
  assert.equal(noTitle.status, 422); assert.equal(noTitle.body.field, 'title');
  const badSeg = await rosa.post('/api/documents', { title: 'T', document_type: 'grant', org_segment_id: 'os_mars' });
  assert.equal(badSeg.status, 422); assert.equal(badSeg.body.field, 'org_segment_id');
  const badDate = await rosa.post('/api/documents', { title: 'T', document_type: 'grant', org_segment_id: 'os_central', due_at: 'soon' });
  assert.equal(badDate.status, 422);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM document').get().n, before);
  assert.equal(auditRows(app.db, "action = 'document.create' AND outcome = 'failed'").length, 3);
});

test('a user without permission cannot initiate a document', async () => {
  const priya = await app.as('au_priya');
  const r = await priya.post('/api/documents', { title: 'T', document_type: 'grant', org_segment_id: 'os_central' });
  assert.equal(r.status, 403);
  const sam = await app.as('au_sam'); // external partner: cannot search either
  assert.equal((await sam.get('/api/documents')).status, 403);
});

test('every search and initiation is logged with who did it', async () => {
  const searches = auditRows(app.db, "action = 'document.search'");
  assert.ok(searches.length >= 6);
  assert.ok(searches.every((a) => ['au_rosa', 'au_marcus'].includes(a.actor_id) && a.at));
  assert.deepEqual(JSON.parse(searches[0].detail), { filters: { document_type: 'grant' }, total: 1 });
  const creates = auditRows(app.db, "action = 'document.create' AND outcome = 'ok'");
  assert.equal(creates.length, 6);
  assert.ok(creates.every((a) => a.actor_id === 'au_rosa' && a.document_id));
});

test('a retried initiation with the same Idempotency-Key creates one document', async () => {
  const body = { title: 'Retried grant', document_type: 'grant', org_segment_id: 'os_central' };
  const h = { 'Idempotency-Key': 'init-retried-grant-1' };
  const a = await rosa.post('/api/documents', body, h);
  const b = await rosa.post('/api/documents', body, h);
  assert.equal(a.body.id, b.body.id);
  assert.equal(b.headers.get('idempotent-replay'), 'true');
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM document WHERE title = 'Retried grant'").get().n, 1);
});
