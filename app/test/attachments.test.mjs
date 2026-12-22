// STORY-016: supporting documents are uploaded and attached to an application form; files of an
// unsupported type, too large, renamed or damaged in transit are refused with a clear message;
// every upload is logged with the person and a timestamp.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { startApp, auditRows } from './helpers.mjs';

let app, imani, appId;
const b64 = (s) => Buffer.from(s).toString('base64');
const PDF = '%PDF-1.4\n% traffic study\n';
const PNG = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n'), Buffer.alloc(16)]);

before(async () => {
  app = await startApp();
  imani = await app.as('au_imani');
  appId = (await imani.post('/api/applications', { form: { project_title: 'Oak Road culverts', applicant_org: 'Pine Hollow County' } })).body.id;
});
after(() => app.close());

const count = () => app.db.prepare('SELECT COUNT(*) n FROM attachment WHERE application_id = ?').get(appId).n;

test('an uploaded supporting document is attached to the form and stored intact', async () => {
  const sha = createHash('sha256').update(PDF).digest('hex');
  const r = await imani.post(`/api/applications/${appId}/attachments`, { file_name: 'traffic-study.pdf', kind: 'Traffic study', content_base64: b64(PDF), sha256: sha });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual([r.body.file_name, r.body.file_type, r.body.size, r.body.sha256], ['traffic-study.pdf', 'pdf', PDF.length, sha]);
  const png = await imani.post(`/api/applications/${appId}/attachments`, { file_name: 'site.png', content_base64: PNG.toString('base64') });
  assert.equal(png.status, 201, JSON.stringify(png.body));
  const opened = await imani.get(`/api/applications/${appId}`);
  assert.deepEqual(opened.body.attachments.map((a) => [a.file_name, a.kind, a.uploaded_by]), [['traffic-study.pdf', 'Traffic study', 'Imani Flores'], ['site.png', 'supporting', 'Imani Flores']]);
  const stored = app.db.prepare('SELECT bytes FROM file_blob WHERE sha256 = ?').get(sha).bytes;
  assert.equal(Buffer.from(stored).toString(), PDF, 'the bytes stored are the bytes sent');
});

test('uploading the same file again does not attach it twice', async () => {
  const r = await imani.post(`/api/applications/${appId}/attachments`, { file_name: 'traffic-study.pdf', kind: 'Traffic study', content_base64: b64(PDF) });
  assert.equal(r.status, 201);
  assert.equal(r.body.duplicate, true);
  assert.equal(count(), 2);
});

test('an unsupported file type is refused with a message saying what is accepted', async () => {
  const r = await imani.post(`/api/applications/${appId}/attachments`, { file_name: 'setup.exe', content_base64: b64('MZ...') });
  assert.equal(r.status, 415);
  assert.match(r.body.message, /\.exe are not accepted\. Upload PDF, Word, Excel, CSV, PNG or JPEG/);
  const renamed = await imani.post(`/api/applications/${appId}/attachments`, { file_name: 'photo.pdf', content_base64: PNG.toString('base64') });
  assert.equal(renamed.status, 415, 'a file whose contents do not match its extension is refused');
  assert.match(renamed.body.message, /not a valid \.pdf file/);
  assert.equal(count(), 2);
});

test('a file over the size limit is refused with its size and the limit', async () => {
  const big = Buffer.alloc(10 * 1024 * 1024 + 1, 0x20); big.write('%PDF-1.4');
  const r = await imani.post(`/api/applications/${appId}/attachments`, { file_name: 'huge.pdf', content_base64: big.toString('base64') });
  assert.equal(r.status, 413, JSON.stringify(r.body));
  assert.match(r.body.message, /the limit is 10 MB/);
  assert.equal(count(), 2);
});

test('the larger body limit is only for uploads: other endpoints still refuse big requests', async () => {
  const r = await imani.put(`/api/applications/${appId}`, { revision: 1, form: { project_description: 'x'.repeat(300 * 1024) } });
  assert.equal(r.status, 413);
});

test('a file damaged in transit is refused and nothing is attached', async () => {
  const r = await imani.post(`/api/applications/${appId}/attachments`, { file_name: 'budget.csv', content_base64: b64('a,b\n1,2\n'), sha256: 'f'.repeat(64) });
  assert.equal(r.status, 422);
  assert.match(r.body.message, /arrived damaged/);
  assert.equal(count(), 2);
});

test('only the applicant can attach files, and only before submission', async () => {
  const sam = await app.as('au_sam');
  assert.equal((await sam.post(`/api/applications/${appId}/attachments`, { file_name: 'x.pdf', content_base64: b64(PDF + 'x') })).status, 404);
  const grace = await app.as('au_grace'); // auditor: no application permission at all
  assert.equal((await grace.post(`/api/applications/${appId}/attachments`, { file_name: 'x.pdf', content_base64: b64(PDF + 'y') })).status, 403);
  app.db.prepare("UPDATE application SET status = 'submitted' WHERE id = ?").run(appId);
  assert.equal((await imani.post(`/api/applications/${appId}/attachments`, { file_name: 'late.pdf', content_base64: b64(PDF + 'z') })).status, 409);
  assert.equal(count(), 2);
});

test('every upload is logged with the person and a timestamp, refused ones included', () => {
  const ok = auditRows(app.db, "action = 'attachment.upload' AND outcome = 'ok' AND entity_id = ?", appId);
  assert.equal(ok.length, 2, 'one entry per file attached (the duplicate adds none)');
  for (const r of ok) {
    assert.equal(r.actor_id, 'au_imani');
    assert.ok(!Number.isNaN(Date.parse(r.at)));
    const d = JSON.parse(r.detail);
    assert.ok(d.file_name && d.size && d.sha256 && d.uploaded_at);
  }
  const failed = auditRows(app.db, "action = 'attachment.upload' AND outcome = 'failed' AND entity_id = ?", appId);
  assert.deepEqual(failed.map((r) => r.actor_id), ['au_imani', 'au_imani', 'au_imani', 'au_imani', 'au_imani'], 'exe, renamed, too large, damaged, after submission');
  assert.equal(auditRows(app.db, "action = 'access.application.submit' AND outcome = 'denied' AND actor_id = 'au_grace'").length, 1);
});
