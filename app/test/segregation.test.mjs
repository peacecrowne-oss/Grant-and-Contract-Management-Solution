// STORY-013: an administrator defines TxDOT's structure and the system organizes data by it;
// every query respects it (a person sees their own part and everything below, nothing beside);
// every segregation action, and every blocked look across the line, is logged with the person.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, jordan, rosa, officeId, officeDoc;
before(async () => { app = await startApp(); [jordan, rosa] = await Promise.all([app.as('au_jordan'), app.as('au_rosa')]); });
after(() => app.close());

const searchIds = async (who) => (await who.get('/api/documents?limit=200')).body.results.map((d) => d.id).sort();

test('an administrator defines a new part of the structure, and data is organized under it', async () => {
  const r = await jordan.post('/api/segments', { name: 'Central District traffic office', kind: 'office', parent_id: 'os_central' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  officeId = r.body.id;
  assert.deepEqual([r.body.kind, r.body.parent_id], ['office', 'os_central']);
  const list = await rosa.get('/api/segments');
  assert.ok(list.body.some((s) => s.id === officeId));
  const d = await rosa.post('/api/documents', { title: 'Signal retiming study', document_type: 'compliance', org_segment_id: officeId, data: { program: 'Signals', reporting_period: 'FY27' } });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  officeDoc = d.body.id;
  assert.equal(app.db.prepare('SELECT org_segment_id FROM document WHERE id = ?').get(officeDoc).org_segment_id, officeId);
});

test('a structure that does not fit is refused with a message', async () => {
  const cases = [
    [{ name: 'Inner district', kind: 'district', parent_id: 'os_central' }, /A district must sit under agency/],
    [{ name: 'Loose office', kind: 'office' }, /An? office must sit under district or division/],
    [{ name: 'Squad', kind: 'squad', parent_id: 'os_central' }, /kind must be agency, district, division or office/],
    [{ name: 'Central District traffic office', kind: 'office', parent_id: 'os_central' }, /already exists there/],
    [{ name: 'Ghost office', kind: 'office', parent_id: 'os_nowhere' }, /Unknown parent/],
  ];
  for (const [body, msg] of cases) {
    const r = await jordan.post('/api/segments', body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.match(r.body.message, msg);
  }
  assert.equal((await rosa.post('/api/segments', { name: 'Rosa office', kind: 'office', parent_id: 'os_central' })).status, 403, 'only administrators define the structure');
});

test('queries respect the structure: your part and below, never beside', async () => {
  const rosaSees = await searchIds(rosa);
  assert.ok(rosaSees.includes(officeDoc), 'the district coordinator sees the office under her district');
  assert.ok(!rosaSees.includes('doc_wa07') && !rosaSees.includes('doc_drainage'), 'but not the coastal district');
  const marcus = await app.as('au_marcus');
  assert.ok(!(await searchIds(marcus)).includes(officeDoc), 'the coastal coordinator does not see it');
  assert.equal((await marcus.get(`/api/documents/${officeDoc}`)).status, 404, 'opening it directly says it does not exist');
  const priya = await app.as('au_priya');
  assert.equal((await searchIds(priya)).length, 6, 'finance sees across the agency');
  const report = await marcus.post('/api/reports/run', { query: { source: 'documents', columns: ['title'] } });
  assert.ok(!report.body.rows.some((r) => r.title === 'Signal retiming study'), 'reports respect it too');
});

test('moving a person moves what they can see', async () => {
  const r = await jordan.put('/api/users/au_daniel/segment', { org_segment_id: officeId });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.org_segment_id, officeId);
  const daniel = await app.as('au_daniel');
  assert.deepEqual(await searchIds(daniel), [officeDoc], 'now only the office');
  assert.equal((await daniel.get('/api/documents/doc_pinehollow')).status, 404, 'the district above is no longer his');
  assert.equal((await jordan.put('/api/users/au_daniel/segment', { org_segment_id: 'os_nowhere' })).status, 422);
  assert.equal((await jordan.put('/api/users/au_ghost/segment', { org_segment_id: officeId })).status, 404);
  assert.equal((await rosa.put('/api/users/au_daniel/segment', { org_segment_id: 'os_central' })).status, 403);
});

test('every segregation action is logged with the person and a timestamp', () => {
  const create = auditRows(app.db, "action = 'segment.create'");
  assert.deepEqual(create.filter((r) => r.outcome === 'ok').map((r) => r.actor_id), ['au_jordan']);
  assert.equal(create.filter((r) => r.outcome === 'failed').length, 5);
  const assign = auditRows(app.db, "action = 'segment.assign' AND outcome = 'ok'");
  assert.deepEqual(assign.map((r) => [r.actor_id, r.entity_id, JSON.parse(r.detail).from, JSON.parse(r.detail).to]), [['au_jordan', 'au_daniel', 'os_central', officeId]]);
  const blocked = auditRows(app.db, "action = 'segregation.blocked'");
  assert.ok(blocked.some((r) => r.actor_id === 'au_marcus' && r.entity_id === officeDoc), 'the blocked look across the line is logged');
  assert.ok(blocked.some((r) => r.actor_id === 'au_daniel' && r.entity_id === 'doc_pinehollow'));
  for (const r of [...create, ...assign, ...blocked]) { assert.ok(r.actor_id); assert.ok(!Number.isNaN(Date.parse(r.at))); }
});
