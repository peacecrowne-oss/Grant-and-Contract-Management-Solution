// STORY-026: a custom report can be exported in several formats, an unsupported format is refused
// with a message, and every generation and export is logged with a timestamp and the person.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { startApp, auditRows } from './helpers.mjs';
import { readZipStored } from '../lib/exporters.mjs';
import { verifyExport, exportedRowCount } from '../lib/reports.mjs';
import { router, handler } from '../lib/http.mjs';

let app, daniel, priya, imani, saved, run;
const sha = (b) => createHash('sha256').update(b).digest('hex');
async function fetchFile(path, init = {}, who) {
  const res = await fetch(app.base + path, { ...init, headers: { ...(init.headers || {}), Cookie: who.cookie }, signal: AbortSignal.timeout(5000) });
  return { res, body: Buffer.from(await res.arrayBuffer()) };
}
async function cookieFor(id) {
  const r = await fetch(app.base + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: id }) });
  return { cookie: r.headers.get('set-cookie').split(';')[0] };
}

before(async () => {
  app = await startApp();
  [daniel, priya, imani] = await Promise.all([app.as('au_daniel'), app.as('au_priya'), app.as('au_imani')]);
  // A title with a comma, a quote and a line break: the formats must keep it as one value.
  app.db.prepare("UPDATE document SET title = ? WHERE id = 'doc_fy28'").run('FY28 "district", programming\nphase 2');
  const s = await daniel.post('/api/reports', { name: 'Central documents', query: { source: 'documents', columns: ['title', 'document_type', 'status'], sort: [{ field: 'title' }] }, export_format: 'xlsx' });
  assert.equal(s.status, 201, JSON.stringify(s.body));
  saved = s.body;
  run = (await daniel.post(`/api/reports/${saved.id}/run`, {})).body;
});
after(() => app.close());

test('a generated custom report exports as CSV, Excel, JSON and PDF, each holding the same rows', async () => {
  const d = await cookieFor('au_daniel');
  const central = app.db.prepare("SELECT COUNT(*) n FROM document WHERE org_segment_id = 'os_central'").get().n;
  assert.equal(run.row_count, central, 'only the person\'s district');
  const titles = run.rows.map((r) => r.title);

  for (const [format, type] of [['csv', 'text/csv'], ['xlsx', 'spreadsheetml'], ['json', 'application/json'], ['pdf', 'application/pdf']]) {
    const { res, body } = await fetchFile(`/api/reports/${saved.id}/export?format=${format}`, {}, d);
    assert.equal(res.status, 200, `${format}: ${body}`);
    assert.match(res.headers.get('content-type'), new RegExp(type));
    assert.match(res.headers.get('content-disposition'), new RegExp(`attachment; filename="Central_documents\\.${format}"`));
    assert.equal(res.headers.get('x-content-sha256'), sha(body), `${format}: the checksum matches the bytes`);
    assert.equal(res.headers.get('x-row-count'), String(run.row_count));
    if (format !== 'pdf') assert.equal(exportedRowCount(format, body), run.row_count, `${format}: same number of rows as the report`);
    if (format === 'csv') {
      const text = body.toString('utf8');
      assert.ok(text.startsWith('title,document_type,status\r\n'));
      assert.ok(text.includes('"FY28 ""district"", programming\nphase 2"'), 'quotes, commas and line breaks are kept inside one value');
    }
    if (format === 'xlsx') {
      const parts = readZipStored(body); // throws if any part is damaged
      assert.ok(parts['[Content_Types].xml'] && parts['xl/workbook.xml']);
      const sheet = parts['xl/worksheets/sheet1.xml'].toString('utf8');
      assert.ok(sheet.includes('<t xml:space="preserve">FY28 &quot;district&quot;, programming\nphase 2</t>'));
      assert.ok(!sheet.includes('<f>'), 'no formulas');
    }
    if (format === 'json') {
      const j = JSON.parse(body);
      assert.deepEqual(j.rows.map((r) => r.title), titles);
      assert.deepEqual(j.columns, ['title', 'document_type', 'status']);
      assert.equal(j.generated_by.role, 'Compliance reviewer');
    }
    if (format === 'pdf') { assert.equal(body.subarray(0, 8).toString(), '%PDF-1.4'); assert.ok(body.toString('latin1').includes('(Central documents) Tj')); }
  }

  // Without a format, the report's own default (Excel here) is used.
  const def = await fetchFile(`/api/reports/${saved.id}/export`, {}, d);
  assert.match(def.res.headers.get('content-disposition'), /\.xlsx"/);

  // A report built on the spot, grouped, exports too.
  const adhoc = await fetchFile('/api/reports/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'By status', format: 'json', query: { source: 'documents', group_by: ['status'] } }) }, d);
  assert.equal(adhoc.res.status, 200, adhoc.body.toString());
  const j = JSON.parse(adhoc.body);
  assert.equal(j.rows.reduce((n, r) => n + r.count, 0), central, 'the groups add up to the district\'s documents');
});

test('exporting the same report again gives the same file, so a cut-off download can safely be retried', async () => {
  const d = await cookieFor('au_daniel');
  const a = await fetchFile(`/api/reports/${saved.id}/export?format=csv`, {}, d);
  const b = await fetchFile(`/api/reports/${saved.id}/export?format=csv`, {}, d);
  assert.equal(a.res.headers.get('x-content-sha256'), b.res.headers.get('x-content-sha256'));
});

test('an unsupported export format is refused with a message naming the formats, and logged', async () => {
  const r = await daniel.get(`/api/reports/${saved.id}/export?format=docx`);
  assert.equal(r.status, 422);
  assert.equal(r.body.error, 'unsupported_format');
  assert.equal(r.body.message, 'Cannot export as "docx". Choose one of: csv, xlsx, json, pdf');
  const f = auditRows(app.db, "action = 'report.export' AND outcome = 'failed'").at(-1);
  assert.equal(f.actor_id, 'au_daniel');
  assert.equal(JSON.parse(f.detail).format, 'docx');

  const adhoc = await daniel.post('/api/reports/export', { query: { source: 'documents' }, format: 'xml' });
  assert.equal(adhoc.status, 422);
  const s = await daniel.post('/api/reports', { name: 'Bad default', query: { source: 'documents' }, export_format: 'docx' });
  assert.equal(s.status, 422, 'a saved report cannot default to an unsupported format');
});

test('a person without reporting rights cannot export, and cannot reach someone else\'s report', async () => {
  const r = await imani.post('/api/reports/export', { query: { source: 'documents' }, format: 'csv' });
  assert.equal(r.status, 403);
  assert.equal(auditRows(app.db, "action = 'access.report.run' AND actor_id = 'au_imani' AND outcome = 'denied'").length, 1);
  const other = await priya.get(`/api/reports/${saved.id}/export?format=csv`);
  assert.equal(other.status, 404, 'saved reports are their owner\'s own');
  assert.equal(auditRows(app.db, "action = 'report.export' AND outcome = 'ok' AND actor_id IN ('au_imani','au_priya')").length, 0);
});

test('a database error during export returns a clear error, is logged, and exports nothing', async () => {
  app.db.exec('ALTER TABLE document RENAME TO document_away');
  let r;
  try { r = await daniel.get(`/api/reports/${saved.id}/export?format=csv`); } finally { app.db.exec('ALTER TABLE document_away RENAME TO document'); }
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'report_unavailable');
  const f = auditRows(app.db, "action = 'report.export' AND outcome = 'failed'").at(-1);
  assert.match(JSON.parse(f.detail).reason, /no such table/);
  assert.equal((await daniel.get(`/api/reports/${saved.id}/export?format=csv`)).status, 200, 'works again once the database answers');
});

test('a file that does not hold the rows the report produced is refused as a data mismatch', () => {
  const csv = Buffer.from('title,status\r\n"a\r\nb",draft\r\nc,draft\r\n');
  assert.equal(exportedRowCount('csv', csv), 2, 'a line break inside quotes is not a new row');
  assert.doesNotThrow(() => verifyExport('csv', csv, 2));
  assert.throws(() => verifyExport('csv', csv, 3), (e) => e.status === 500 && e.code === 'data_mismatch' && /holds 2 row\(s\) but the report produced 3/.test(e.message));
  assert.throws(() => verifyExport('json', Buffer.from('{"rows":[1]}'), 2), (e) => e.code === 'data_mismatch');
});

test('a download cut off by the network is recorded as not received', async () => {
  const r = router(); let aborted = 0;
  r.add('GET', '/api/big', () => ({ __file: { type: 'text/csv', name: 'big.csv', body: Buffer.alloc(32 * 1024 * 1024, 97), onAborted: () => { aborted++; } } }), { public: true });
  const server = http.createServer(handler(app.db, r, { log: { error: () => {} } }));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  try {
    await new Promise((ok, no) => {
      const req = http.get({ host: '127.0.0.1', port: server.address().port, path: '/api/big', timeout: 5000 }, (res) => { res.once('data', () => { req.destroy(); ok(); }); });
      req.on('error', (e) => { if (e.code !== 'ECONNRESET') no(e); });
    });
    for (let i = 0; i < 50 && !aborted; i++) await new Promise((ok) => setTimeout(ok, 20));
    assert.equal(aborted, 1);
  } finally { server.closeAllConnections(); await new Promise((ok) => server.close(ok)); }
});

test('each custom report generation and export is logged with a timestamp and the person\'s details', async () => {
  const d = await cookieFor('au_daniel');
  const g = await daniel.post(`/api/reports/${saved.id}/run`, {});
  const runRow = auditRows(app.db, "action = 'report.run' AND outcome = 'ok'").at(-1);
  assert.equal(runRow.actor_id, 'au_daniel');
  assert.ok(Math.abs(Date.parse(runRow.at) - Date.now()) < 5000);
  const rd = JSON.parse(runRow.detail);
  assert.equal(rd.generated_at, g.body.generated_at);
  assert.equal(rd.user.role, 'Compliance reviewer');

  const { res } = await fetchFile(`/api/reports/${saved.id}/export?format=pdf`, {}, d);
  const ex = auditRows(app.db, "action = 'report.export' AND outcome = 'ok'").at(-1);
  assert.equal(ex.actor_id, 'au_daniel');
  assert.equal(ex.entity_id, saved.id);
  assert.ok(Math.abs(Date.parse(ex.at) - Date.now()) < 5000, 'timestamped now');
  const xd = JSON.parse(ex.detail);
  assert.equal(xd.format, 'pdf');
  assert.equal(xd.sha256, res.headers.get('x-content-sha256'), 'the log names the exact file sent');
  assert.equal(xd.user.id, 'au_daniel');
  assert.equal(xd.user.role, 'Compliance reviewer');
  assert.ok(xd.user.name);
  assert.equal(xd.row_count, run.row_count);
});
