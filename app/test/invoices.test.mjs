// STORY-018: an invoice is generated from billing information and exported in the format asked
// for (PDF, CSV, JSON); incomplete billing information is refused with a message; every
// generation and export is logged with the person and a timestamp.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { startApp, client, auditRows } from './helpers.mjs';

let app, rosa, priya, paymentId, invoiceId;
const BILLING = { payee_name: 'Redmesa Paving Co.', payee_address: '400 Mill Rd, Redmesa TX 78000', billing_period: '2027-03', description: '=HYPERLINK("http://evil")' };

before(async () => {
  app = await startApp();
  [rosa, priya] = await Promise.all([app.as('au_rosa'), app.as('au_priya')]);
  paymentId = (await rosa.post('/api/payments', { agreement_id: 'ag_loop12', kind: 'payment', amount: 250000, invoice_ref: 'RP-2027-101' })).body.id;
  await priya.post(`/api/payments/${paymentId}/submit`, {});
});
after(() => app.close());

// Downloads are bytes, not JSON: read them raw.
async function download(who, path) {
  const res = await fetch(app.base + path, { headers: { Cookie: who }, signal: AbortSignal.timeout(5000) });
  return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
}
async function cookieFor(userId) {
  const res = await fetch(app.base + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: userId }), signal: AbortSignal.timeout(5000) });
  return res.headers.get('set-cookie').split(';')[0];
}

test('an invoice is generated from the billing information', async () => {
  const r = await rosa.post(`/api/payments/${paymentId}/invoice`, { billing: { ...BILLING, amount: 250000 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  invoiceId = r.body.id;
  assert.match(r.body.invoice_no, /^INV-\d{4}-00001$/);
  assert.equal(r.body.amount, 250000);
  assert.equal(r.body.billing.payee_name, 'Redmesa Paving Co.');
  assert.match(r.body.billing.peoplesoft_ref, /^MU-/, 'it carries the PeopleSoft reference');
  const again = await rosa.post(`/api/payments/${paymentId}/invoice`, { billing: BILLING });
  assert.equal(again.body.id, invoiceId, 'generating again returns the same invoice, never a second one');
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM invoice').get().n, 1);
});

test('the invoice is exported in each supported format', async () => {
  const c = await cookieFor('au_rosa');
  const pdf = await download(c, `/api/invoices/${invoiceId}/export?format=pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /attachment; filename="INV-\d{4}-00001\.pdf"/);
  assert.equal(pdf.bytes.subarray(0, 8).toString(), '%PDF-1.4');
  assert.match(pdf.bytes.toString('latin1'), /Amount: 250000\.00/);
  assert.equal(pdf.headers.get('x-content-sha256'), createHash('sha256').update(pdf.bytes).digest('hex'), 'the checksum matches what arrived');

  const csv = await download(c, `/api/invoices/${invoiceId}/export?format=csv`);
  assert.equal(csv.status, 200);
  const text = csv.bytes.toString();
  assert.match(text, /^field,value\r\n/);
  assert.match(text, /Amount,250000\.00/);
  assert.match(text, /Description,"'=HYPERLINK\(""http:\/\/evil""\)"/, 'a cell that would run as a spreadsheet formula is neutralized');

  const json = await download(c, `/api/invoices/${invoiceId}/export?format=json`);
  const inv = JSON.parse(json.bytes.toString());
  assert.match(inv.invoice_no, /^INV-\d{4}-00001$/);
  assert.deepEqual([inv.amount, inv.billing.payee_name], [250000, 'Redmesa Paving Co.']);
});

test('incomplete or mismatched billing information is refused with a message', async () => {
  const other = (await rosa.post('/api/payments', { agreement_id: 'ag_loop12', kind: 'payment', amount: 1200, invoice_ref: 'RP-2027-102' })).body.id;
  const missing = await rosa.post(`/api/payments/${other}/invoice`, { billing: { payee_name: 'Redmesa Paving Co.', description: '' } });
  assert.equal(missing.status, 422);
  assert.match(missing.body.message, /Billing information is incomplete: payee address, billing period, description/);
  const none = await rosa.post(`/api/payments/${other}/invoice`, {});
  assert.equal(none.status, 422);
  const wrong = await rosa.post(`/api/payments/${other}/invoice`, { billing: { ...BILLING, amount: 1300 } });
  assert.equal(wrong.status, 409);
  assert.match(wrong.body.message, /billed amount 1300 does not match the payment of 1200\.00/);
  await priya.post(`/api/payments/${other}/submit`, { decision: 'reject', reason: 'Duplicate of a paper invoice' });
  assert.equal((await rosa.post(`/api/payments/${other}/invoice`, { billing: BILLING })).status, 409, 'a rejected request is not invoiced');
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM invoice').get().n, 1);
});

test('an unsupported export format is refused with the formats that are available', async () => {
  const r = await rosa.get(`/api/invoices/${invoiceId}/export?format=docx`);
  assert.equal(r.status, 422);
  assert.match(r.body.message, /Cannot export as "docx"\. Choose one of: pdf, csv, json/);
});

test('people without invoice rights, or outside the district, cannot generate or export', async () => {
  const daniel = await app.as('au_daniel');
  assert.equal((await daniel.get(`/api/invoices/${invoiceId}/export?format=pdf`)).status, 403);
  const marcus = await app.as('au_marcus'); // coordinator in the coastal district
  assert.equal((await marcus.get(`/api/invoices/${invoiceId}/export?format=pdf`)).status, 404);
  assert.equal((await marcus.post(`/api/payments/${paymentId}/invoice`, { billing: BILLING })).status, 404);
  const anon = await client(app.base);
  assert.equal((await anon.get(`/api/invoices/${invoiceId}/export?format=pdf`)).status, 401);
});

test('every invoice generation and export is logged with the person and a timestamp', () => {
  const gen = auditRows(app.db, "action = 'invoice.generate'");
  assert.deepEqual(gen.filter((r) => r.outcome === 'ok').map((r) => r.actor_id), ['au_rosa']);
  assert.equal(gen.filter((r) => r.outcome === 'failed').length, 4, 'incomplete, empty, mismatched and rejected');
  const exp = auditRows(app.db, "action = 'invoice.export' AND entity_id = ?", invoiceId);
  assert.deepEqual(exp.map((r) => [r.actor_id, r.outcome, JSON.parse(r.detail).format]), [['au_rosa', 'ok', 'pdf'], ['au_rosa', 'ok', 'csv'], ['au_rosa', 'ok', 'json'], ['au_rosa', 'failed', 'docx']]);
  assert.ok(JSON.parse(exp[0].detail).sha256, 'the export records the checksum of what was sent');
  for (const r of [...gen, ...exp]) assert.ok(!Number.isNaN(Date.parse(r.at)));
  assert.equal(auditRows(app.db, "action = 'access.invoice.manage' AND outcome = 'denied' AND actor_id = 'au_daniel'").length, 1);
});
