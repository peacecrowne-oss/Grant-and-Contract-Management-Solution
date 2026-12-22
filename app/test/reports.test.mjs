// STORY-010: a report query built from named parts is executed and the report generated (only
// over data the person may see), a saved report can be customized and the changes are saved,
// and every reporting action is logged with the person.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, auditRows } from './helpers.mjs';

let app, rosa, priya, reportId;
before(async () => { app = await startApp(); [rosa, priya] = await Promise.all([app.as('au_rosa'), app.as('au_priya')]); });
after(() => app.close());

const BY_TYPE = { source: 'documents', group_by: ['document_type'], sort: [{ field: 'document_type' }] };

test('the query builder lists what can be reported on', async () => {
  const r = await rosa.get('/api/reports/meta');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body.sources), ['documents', 'applications', 'agreements', 'tasks']);
  assert.equal(r.body.sources.agreements.fields.value, 'number');
});

test('a grouped report is generated, over only the data the person may see', async () => {
  const r = await rosa.post('/api/reports/run', { query: BY_TYPE });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.columns, ['document_type', 'count']);
  assert.deepEqual(r.body.rows, [{ document_type: 'contract', count: 1 }, { document_type: 'grant', count: 1 }, { document_type: 'project_programming', count: 1 }], 'Rosa sees the central district only');
  assert.ok(!Number.isNaN(Date.parse(r.body.generated_at)));
  const all = await priya.post('/api/reports/run', { query: BY_TYPE });
  assert.equal(all.body.rows.reduce((s, x) => s + x.count, 0), 5, 'finance sees every district');
});

test('filters, columns, measures, sorting and limits shape the report', async () => {
  const big = await rosa.post('/api/reports/run', { query: { source: 'documents', columns: ['title', 'budget_total'], filters: [{ field: 'budget_total', op: 'gte', value: 1000000 }] } });
  assert.deepEqual(big.body.rows, [{ title: 'Pine Hollow County safety improvement grant', budget_total: 1250000 }]);
  const sums = await priya.post('/api/reports/run', { query: { source: 'agreements', group_by: ['district'], measures: [{ fn: 'count' }, { fn: 'sum', field: 'value' }] } });
  assert.deepEqual(sums.body.rows, [{ district: sums.body.rows[0].district, count: 1, sum_value: 4800000 }]);
  const some = await priya.post('/api/reports/run', { query: { source: 'documents', columns: ['title', 'due_at'], filters: [{ field: 'document_type', op: 'in', value: ['rfp', 'contract', 'grant'] }], sort: [{ field: 'due_at', dir: 'desc' }], limit: 2 } });
  assert.deepEqual(some.body.rows.map((x) => x.title), ['Coastal drainage improvements RFP', 'Redmesa Loop 12 resurfacing contract']);
  assert.equal(some.body.truncated, true, 'the report says when there was more');
  const wild = await rosa.post('/api/reports/run', { query: { source: 'documents', columns: ['title'], filters: [{ field: 'title', op: 'contains', value: '%' }] } });
  assert.deepEqual(wild.body.rows, [], 'a % in a search is a character, not a wildcard');
});

test('a report query that cannot run is refused with a message saying why', async () => {
  const cases = [
    [{ source: 'payroll' }, /source must be one of: documents, applications, agreements, tasks/],
    [{ source: 'documents', columns: ['salary'] }, /documents have no field "salary"/],
    [{ source: 'documents', columns: ['title"; DROP TABLE document; --'] }, /have no field/],
    [{ source: 'documents', filters: [{ field: 'status', op: 'like', value: 'x' }] }, /op must be one of/],
    [{ source: 'documents', filters: [{ field: 'budget_total', op: 'gt', value: 'lots' }] }, /budget_total is a number/],
    [{ source: 'documents', group_by: ['status'], measures: [{ fn: 'sum', field: 'title' }] }, /sum needs a number field/],
    [{ source: 'documents', columns: ['title'], sort: [{ field: 'status' }] }, /sort by one of the report's columns: title/],
    [{ source: 'documents', limit: 5000 }, /limit must be a whole number from 1 to 1000/],
    [{ source: 'documents', filters: [{ field: 'status', op: 'in', value: [] }] }, /"in" needs a list/],
  ];
  for (const [query, msg] of cases) {
    const r = await rosa.post('/api/reports/run', { query });
    assert.equal(r.status, 422, JSON.stringify(query));
    assert.match(r.body.message, msg);
  }
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM document').get().n, 5, 'nothing reached the database as SQL');
  const imani = await app.as('au_imani');
  assert.equal((await imani.post('/api/reports/run', { query: BY_TYPE })).status, 403, 'an external partner cannot run reports');
});

test('a report is saved and can be run again later', async () => {
  const r = await rosa.post('/api/reports', { name: 'Documents by type', query: BY_TYPE, chart: 'bar' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  reportId = r.body.id;
  assert.deepEqual([r.body.chart, r.body.revision], ['bar', 1]);
  const list = await rosa.get('/api/reports');
  assert.deepEqual(list.body.map((x) => x.name), ['Documents by type']);
  const ran = await rosa.post(`/api/reports/${reportId}/run`, {});
  assert.equal(ran.status, 200);
  assert.equal(ran.body.rows.length, 3);
  assert.equal((await rosa.post('/api/reports', { name: 'Documents by type', query: BY_TYPE })).status, 409, 'names are unique per person');
});

test('when a saved report is customized, the changes are saved', async () => {
  const r = await rosa.put(`/api/reports/${reportId}`, { revision: 1, name: 'Open grants', chart: 'pie', query: { source: 'documents', columns: ['title', 'status'], filters: [{ field: 'document_type', op: 'eq', value: 'grant' }] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.name, r.body.chart, r.body.revision], ['Open grants', 'pie', 2]);
  const ran = await (await app.as('au_rosa')).post(`/api/reports/${reportId}/run`, {});
  assert.deepEqual(ran.body.rows, [{ title: 'Pine Hollow County safety improvement grant', status: 'draft' }], 'the next run uses the customized query');
  assert.equal(ran.body.report.name, 'Open grants');
});

test('a stale or invalid customization is refused and the saved report is kept', async () => {
  const stale = await rosa.put(`/api/reports/${reportId}`, { revision: 1, chart: 'line' });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.current_revision, 2);
  assert.equal((await rosa.put(`/api/reports/${reportId}`, { revision: 2, chart: 'radar' })).status, 422);
  assert.equal((await rosa.put(`/api/reports/${reportId}`, { revision: 2, query: { source: 'documents', columns: ['nope'] } })).status, 422);
  const saved = app.db.prepare('SELECT chart, revision FROM saved_report WHERE id = ?').get(reportId);
  assert.deepEqual([saved.chart, saved.revision], ['pie', 2]);
  assert.equal((await priya.put(`/api/reports/${reportId}`, { revision: 2, chart: 'line' })).status, 404, 'a report is its owner\'s own');
  assert.equal((await priya.post(`/api/reports/${reportId}/run`, {})).status, 404);
});

test('every reporting action is logged with the person and a timestamp', () => {
  const rows = auditRows(app.db, "action LIKE 'report.%'");
  const ok = rows.filter((r) => r.outcome === 'ok');
  assert.ok(ok.filter((r) => r.action === 'report.run').length >= 8);
  assert.deepEqual(ok.filter((r) => r.action !== 'report.run').map((r) => [r.action, r.actor_id]), [['report.save', 'au_rosa'], ['report.update', 'au_rosa']]);
  const upd = JSON.parse(ok.find((r) => r.action === 'report.update').detail);
  assert.deepEqual(upd.changes.name, { from: 'Documents by type', to: 'Open grants' }, 'the customization records what changed');
  assert.equal(JSON.parse(ok.find((r) => r.action === 'report.run').detail).row_count, 3, 'a run records its size');
  assert.ok(rows.filter((r) => r.outcome === 'failed').length >= 13, 'refused queries and changes are logged too');
  for (const r of rows) { assert.ok(r.actor_id, 'each entry names the person'); assert.ok(!Number.isNaN(Date.parse(r.at))); }
  assert.equal(auditRows(app.db, "action = 'access.report.run' AND outcome = 'denied' AND actor_id = 'au_imani'").length, 1);
});
