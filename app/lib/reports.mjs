// Dynamic reporting (STORY-010). A report is a query built from named parts (a source, filters,
// grouping, measures, sort, limit), never SQL from the client: every field is looked up in an
// allow-list and every value is a bound parameter. Results are limited to the user's part of
// TxDOT. Reports can be saved and customized; each save carries a revision so a stale edit is
// refused. Every run, save and change is audited with the person.
// STORY-026: a custom report can be exported as CSV, Excel, JSON or PDF; each export is audited.
import { createHash } from 'node:crypto';
import { newId, nowIso, one, all, run, tx } from './db.mjs';
import { AppError, audit, requirePerm, bad, notFound, conflict, str, scopeSql, fieldAccess } from './core.mjs';
import { toCsv, toPdf } from './payments.mjs';
import { toXlsx, readZipStored } from './exporters.mjs';

export const EXPORT_FORMATS = ['csv', 'xlsx', 'json', 'pdf'];
// Who generated it, for the audit trail: id is the row's actor; name and role are recorded as they were.
const who = (db, actor) => {
  const role = one(db, 'SELECT name FROM role WHERE id = ?', actor.role_id);
  return { id: actor.id, name: actor.name, role: role ? role.name : null, segment: actor.org_segment_id || null };
};

// What can be reported on. `segment` is the column data segregation applies to.
export const SOURCES = {
  documents: {
    label: 'Documents', from: 'document t', segment: 't.org_segment_id', entity: 'document',
    fields: {
      title: ['t.title', 'text'], document_type: ['t.document_type', 'text'], status: ['t.status', 'text'],
      district: ['(SELECT name FROM org_segment WHERE id = t.org_segment_id)', 'text'], owner: ['(SELECT name FROM app_user WHERE id = t.owner_id)', 'text'],
      opened_at: ['t.opened_at', 'date'], due_at: ['t.due_at', 'date'], budget_total: ["CAST(json_extract(t.data, '$.budget_total') AS REAL)", 'number'],
    },
  },
  applications: {
    label: 'Submitted applications', from: 'application t', segment: 't.org_segment_id', entity: 'application', where: "t.status <> 'saved'", // a draft is the applicant's own
    fields: {
      project_title: ['t.project_title', 'text'], applicant_org: ['t.applicant_org', 'text'], status: ['t.status', 'text'],
      district: ['(SELECT name FROM org_segment WHERE id = t.org_segment_id)', 'text'], submitted_at: ['t.submitted_at', 'date'], budget_total: ['t.budget_total', 'number'],
    },
  },
  agreements: {
    label: 'Agreements', from: 'agreement t', segment: 't.org_segment_id',
    fields: {
      name: ['t.name', 'text'], agreement_type: ['t.agreement_type', 'text'], status: ['t.status', 'text'], prime_contractor: ['t.prime_contractor', 'text'],
      district: ['(SELECT name FROM org_segment WHERE id = t.org_segment_id)', 'text'], value: ['t.value', 'number'], starts_on: ['t.starts_on', 'date'], ends_on: ['t.ends_on', 'date'],
    },
  },
  tasks: {
    label: 'Tasks', from: 'task t JOIN document d ON d.id = t.document_id', segment: 'd.org_segment_id',
    fields: {
      summary: ['t.summary', 'text'], status: ['t.status', 'text'], assigned_to: ['(SELECT name FROM app_user WHERE id = t.assigned_to)', 'text'],
      document_type: ['d.document_type', 'text'], due_on: ['t.due_on', 'date'], created_at: ['t.created_at', 'date'],
    },
  },
};
const OPS = { eq: '=', ne: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', in: 'IN', contains: 'LIKE' };
const FNS = ['count', 'sum', 'avg', 'min', 'max'];
const CHARTS = ['table', 'bar', 'line', 'pie'];
const MAX_ROWS = 1000;

// Check a query and turn it into SQL. Throws a 422 naming the first problem it finds.
export function compile(db, actor, q) {
  if (!q || typeof q !== 'object' || Array.isArray(q)) throw bad('query must be an object', { field: 'query' });
  const src = SOURCES[q.source];
  if (!src) throw bad(`source must be one of: ${Object.keys(SOURCES).join(', ')}`, { field: 'source' });
  // Field-level permissions (STORY-019) apply to reports too: a field hidden from the role cannot
  // be shown, filtered, grouped or summed, or a report would read what the record view hides.
  const access = src.entity ? fieldAccess(db, actor, src.entity) : {};
  const field = (name, where) => {
    if (typeof name !== 'string' || !src.fields[name]) throw bad(`${where}: ${src.label.toLowerCase()} have no field "${name}". Fields: ${Object.keys(src.fields).join(', ')}`, { field: where });
    if (access[name] === 'hidden') {
      audit(db, { actor, action: 'field.blocked', entity: src.entity, outcome: 'denied', detail: { fields: [name], via: 'report' } });
      const err = new AppError(403, 'forbidden', `Your role cannot see: ${name}`, { fields: [name] });
      err.logged = true;
      throw err;
    }
    return src.fields[name];
  };
  // Default columns leave out what the role cannot see.
  const visibleFields = Object.keys(src.fields).filter((k) => access[k] !== 'hidden');
  const params = []; const where = [];
  if (src.where) where.push(src.where);
  const scope = scopeSql(db, actor, src.segment); where.push(scope.sql); params.push(...scope.params);

  const filters = q.filters ?? [];
  if (!Array.isArray(filters) || filters.length > 20) throw bad('filters must be a list of at most 20', { field: 'filters' });
  filters.forEach((f, i) => {
    const at = `filter ${i + 1}`;
    if (!f || typeof f !== 'object') throw bad(`${at} must be an object`, { field: 'filters' });
    const [expr, type] = field(f.field, at);
    if (!OPS[f.op]) throw bad(`${at}: op must be one of ${Object.keys(OPS).join(', ')}`, { field: 'filters' });
    const val = (v) => {
      if (v === null || v === undefined || typeof v === 'object') throw bad(`${at}: value is required`, { field: 'filters' });
      if (type === 'number' && !Number.isFinite(Number(v))) throw bad(`${at}: ${f.field} is a number`, { field: 'filters' });
      if (type === 'date' && Number.isNaN(Date.parse(v))) throw bad(`${at}: ${f.field} is a date`, { field: 'filters' });
      return type === 'number' ? Number(v) : String(v);
    };
    if (f.op === 'in') {
      if (!Array.isArray(f.value) || !f.value.length || f.value.length > 50) throw bad(`${at}: "in" needs a list of 1 to 50 values`, { field: 'filters' });
      where.push(`${expr} IN (${f.value.map(() => '?').join(',')})`); params.push(...f.value.map(val));
    } else if (f.op === 'contains') {
      if (type !== 'text') throw bad(`${at}: "contains" works on text fields`, { field: 'filters' });
      where.push(`${expr} LIKE ? ESCAPE '\\'`); params.push(`%${val(f.value).replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    } else { where.push(`${expr} ${OPS[f.op]} ?`); params.push(val(f.value)); }
  });

  const groups = q.group_by ?? [];
  if (!Array.isArray(groups) || groups.length > 2) throw bad('group_by is a list of at most 2 fields', { field: 'group_by' });
  let select; let columns; let groupSql = '';
  if (groups.length) {
    const measures = q.measures ?? [{ fn: 'count' }];
    if (!Array.isArray(measures) || !measures.length || measures.length > 5) throw bad('measures is a list of 1 to 5', { field: 'measures' });
    const ms = measures.map((m, i) => {
      if (!m || !FNS.includes(m.fn)) throw bad(`measure ${i + 1}: fn must be one of ${FNS.join(', ')}`, { field: 'measures' });
      if (m.fn === 'count') return { sql: 'COUNT(*)', as: 'count' };
      const [expr, type] = field(m.field, `measure ${i + 1}`);
      if (type !== 'number') throw bad(`measure ${i + 1}: ${m.fn} needs a number field`, { field: 'measures' });
      return { sql: `ROUND(${m.fn.toUpperCase()}(${expr}), 2)`, as: `${m.fn}_${m.field}` };
    });
    const gs = groups.map((g) => ({ sql: field(g, 'group_by')[0], as: g }));
    select = [...gs, ...ms]; groupSql = ` GROUP BY ${gs.map((g) => g.sql).join(', ')}`;
  } else {
    const cols = q.columns ?? visibleFields;
    if (!Array.isArray(cols) || !cols.length) throw bad('columns must be a non-empty list', { field: 'columns' });
    select = cols.map((c) => ({ sql: field(c, 'columns')[0], as: c }));
  }
  columns = select.map((s) => s.as);
  if (new Set(columns).size !== columns.length) throw bad('A column appears twice', { field: 'columns' });

  const sort = q.sort ?? [];
  if (!Array.isArray(sort) || sort.length > 3) throw bad('sort is a list of at most 3', { field: 'sort' });
  const order = sort.map((s, i) => {
    if (!s || !columns.includes(s.field)) throw bad(`sort ${i + 1}: sort by one of the report's columns: ${columns.join(', ')}`, { field: 'sort' });
    if (s.dir !== undefined && !['asc', 'desc'].includes(s.dir)) throw bad(`sort ${i + 1}: dir must be asc or desc`, { field: 'sort' });
    return `"${s.field}" ${s.dir === 'desc' ? 'DESC' : 'ASC'}`;
  });
  const limit = q.limit ?? 200;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ROWS) throw bad(`limit must be a whole number from 1 to ${MAX_ROWS}`, { field: 'limit' });

  // Aliases are allow-listed field or measure names, quoted; nothing from the client reaches the SQL text.
  const sql = `SELECT ${select.map((s) => `${s.sql} AS "${s.as}"`).join(', ')} FROM ${src.from} WHERE ${where.join(' AND ')}${groupSql}${order.length ? ` ORDER BY ${order.join(', ')}` : ''} LIMIT ?`;
  return { sql, params: [...params, limit + 1], columns, limit, clean: { source: q.source, columns: groups.length ? undefined : columns, filters, group_by: groups, measures: groups.length ? (q.measures ?? [{ fn: 'count' }]) : undefined, sort, limit } };
}

function execute(db, c) {
  const rows = all(db, c.sql, ...c.params);
  const truncated = rows.length > c.limit;
  return { columns: c.columns, rows: truncated ? rows.slice(0, c.limit) : rows, row_count: Math.min(rows.length, c.limit), truncated, generated_at: nowIso() };
}

const fail = (db, actor, action, err, id) => { if (err instanceof AppError && ![401, 403, 404].includes(err.status)) audit(db, { actor, action, entity: 'saved_report', entityId: id || null, outcome: 'failed', detail: { reason: err.message } }); };

export function reportMeta(db, actor) {
  requirePerm(db, actor, 'report.run');
  return { sources: Object.fromEntries(Object.entries(SOURCES).map(([k, s]) => [k, { label: s.label, fields: Object.fromEntries(Object.entries(s.fields).map(([f, [, t]]) => [f, t])) }])), ops: Object.keys(OPS), measures: FNS, charts: CHARTS, max_rows: MAX_ROWS };
}

export function runReport(db, actor, body) {
  requirePerm(db, actor, 'report.run');
  try {
    const c = compile(db, actor, body.query);
    const out = execute(db, c);
    audit(db, { actor, action: 'report.run', detail: { query: c.clean, row_count: out.row_count, truncated: out.truncated, generated_at: out.generated_at, user: who(db, actor) } });
    return out;
  } catch (err) { fail(db, actor, 'report.run', err); throw err; }
}

function loadOwn(db, actor, id) {
  const r = one(db, 'SELECT * FROM saved_report WHERE id = ?', id);
  if (!r || r.owner_id !== actor.id) throw notFound('Report'); // reports are their owner's own
  return r;
}
const shape = (r) => ({ id: r.id, name: r.name, query: JSON.parse(r.query), chart: r.chart, export_format: r.export_format || 'csv', created_at: r.created_at, updated_at: r.updated_at, revision: r.revision });
const chartOf = (body) => {
  if (body.chart === undefined || body.chart === null) return 'table';
  if (!CHARTS.includes(body.chart)) throw bad(`chart must be one of ${CHARTS.join(', ')}`, { field: 'chart' });
  return body.chart;
};

export function listReports(db, actor) {
  requirePerm(db, actor, 'report.run');
  return all(db, 'SELECT * FROM saved_report WHERE owner_id = ? ORDER BY updated_at DESC', actor.id).map(shape);
}

export function saveReport(db, actor, body) {
  requirePerm(db, actor, 'report.run');
  try {
    const name = str(body, 'name', { max: 120 });
    const c = compile(db, actor, body.query);
    const chart = chartOf(body);
    const fmt = formatOf(body.export_format);
    return tx(db, () => {
      if (one(db, 'SELECT 1 FROM saved_report WHERE owner_id = ? AND name = ?', actor.id, name)) throw conflict(`You already have a report called "${name}"`);
      const id = newId('rp'); const at = nowIso();
      run(db, 'INSERT INTO saved_report (id, name, owner_id, query, chart, export_format, created_at, updated_at, revision) VALUES (?,?,?,?,?,?,?,?,1)', id, name, actor.id, JSON.stringify(c.clean), chart, fmt, at, at);
      audit(db, { actor, action: 'report.save', entity: 'saved_report', entityId: id, detail: { name, query: c.clean, chart, export_format: fmt } });
      return shape(one(db, 'SELECT * FROM saved_report WHERE id = ?', id));
    });
  } catch (err) { fail(db, actor, 'report.save', err); throw err; }
}

// Customize a saved report: rename it, change its query or chart. Sends the revision it was based on.
export function updateReport(db, actor, id, body) {
  requirePerm(db, actor, 'report.run');
  try {
    const r = loadOwn(db, actor, id);
    const name = body.name !== undefined ? str(body, 'name', { max: 120 }) : r.name;
    const query = body.query !== undefined ? compile(db, actor, body.query).clean : JSON.parse(r.query);
    const chart = body.chart !== undefined ? chartOf(body) : r.chart;
    const fmt = body.export_format !== undefined ? formatOf(body.export_format) : (r.export_format || 'csv');
    return tx(db, () => {
      if (name !== r.name && one(db, 'SELECT 1 FROM saved_report WHERE owner_id = ? AND name = ? AND id <> ?', actor.id, name, id)) throw conflict(`You already have a report called "${name}"`);
      const u = run(db, 'UPDATE saved_report SET name = ?, query = ?, chart = ?, export_format = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ?', name, JSON.stringify(query), chart, fmt, nowIso(), id, Number(body.revision));
      if (Number(u.changes) !== 1) {
        const cur = one(db, 'SELECT revision FROM saved_report WHERE id = ?', id).revision;
        throw conflict(`This report was changed elsewhere (revision ${cur}). Reload it; your changes were not saved.`, { current_revision: cur });
      }
      const changes = {};
      if (name !== r.name) changes.name = { from: r.name, to: name };
      if (JSON.stringify(query) !== r.query) changes.query = { from: JSON.parse(r.query), to: query };
      if (chart !== r.chart) changes.chart = { from: r.chart, to: chart };
      if (fmt !== (r.export_format || 'csv')) changes.export_format = { from: r.export_format || 'csv', to: fmt };
      audit(db, { actor, action: 'report.update', entity: 'saved_report', entityId: id, detail: { revision: r.revision + 1, changes } });
      return shape(one(db, 'SELECT * FROM saved_report WHERE id = ?', id));
    });
  } catch (err) { fail(db, actor, 'report.update', err, id); throw err; }
}

export function runSavedReport(db, actor, id) {
  requirePerm(db, actor, 'report.run');
  const r = loadOwn(db, actor, id);
  try {
    // Re-checked on every run: a saved query still only sees what the person may see today.
    const c = compile(db, actor, JSON.parse(r.query));
    const out = execute(db, c);
    audit(db, { actor, action: 'report.run', entity: 'saved_report', entityId: id, detail: { name: r.name, row_count: out.row_count, truncated: out.truncated, generated_at: out.generated_at, user: who(db, actor) } });
    return { report: shape(r), ...out };
  } catch (err) { fail(db, actor, 'report.run', err, id); throw err; }
}

// ---------- export (STORY-026) ----------
function unsupportedFormat(format) {
  return new AppError(422, 'unsupported_format', `Cannot export as "${format}". Choose one of: ${EXPORT_FORMATS.join(', ')}`, { field: 'format', formats: EXPORT_FORMATS });
}
function formatOf(v) {
  if (v === undefined || v === null) return 'csv';
  if (typeof v !== 'string' || !EXPORT_FORMATS.includes(v)) throw unsupportedFormat(v);
  return v;
}

// Count records in what was written, to prove the file holds exactly the rows generated.
export function exportedRowCount(format, body) {
  if (format === 'json') return JSON.parse(body.toString('utf8')).rows.length;
  if (format === 'csv') { // records end with CRLF outside quotes; minus the header
    let n = 0; let q = false; const s = body.toString('utf8');
    for (let i = 0; i < s.length; i++) { if (s[i] === '"') q = !q; else if (!q && s[i] === '\n') n++; }
    return n - 1;
  }
  if (format === 'xlsx') return (readZipStored(body)['xl/worksheets/sheet1.xml'].toString('utf8').match(/<row /g) || []).length - 1;
  return null; // a PDF is a printed page, not data to read back
}
export function verifyExport(format, body, expected) {
  const got = exportedRowCount(format, body);
  if (got !== null && got !== expected) throw new AppError(500, 'data_mismatch', `The ${format} file holds ${got} row(s) but the report produced ${expected}; nothing was exported. Try again.`);
}

function render(format, name, out, by) {
  const header = out.columns; const cells = out.rows.map((r) => header.map((c) => r[c]));
  const base = name.replace(/[^\w.\- ]/g, '').trim().replace(/\s+/g, '_').slice(0, 80) || 'report';
  if (format === 'csv') return { type: 'text/csv; charset=utf-8', name: `${base}.csv`, body: Buffer.from(toCsv([header, ...cells])) };
  if (format === 'xlsx') return { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: `${base}.xlsx`, body: toXlsx([header, ...cells], name) };
  if (format === 'json') return { type: 'application/json', name: `${base}.json`, body: Buffer.from(JSON.stringify({ report: name, generated_at: out.generated_at, generated_by: { name: by.name, role: by.role }, columns: header, row_count: out.row_count, truncated: out.truncated, rows: out.rows }, null, 2)) };
  const lines = [`Generated ${out.generated_at} by ${by.name} (${by.role})`, `${out.row_count} row(s)${out.truncated ? ' - more rows matched than the limit; raise the limit or narrow the filters' : ''}`, '', header.join(' | '), ...cells.map((r) => r.map((v) => (v == null ? '' : v)).join(' | '))];
  return { type: 'application/pdf', name: `${base}.pdf`, body: toPdf(name, lines) };
}

function doExport(db, actor, { name, query, format, savedId = null }) {
  const by = who(db, actor);
  const entity = savedId ? 'saved_report' : null;
  try {
    if (typeof format !== 'string' || !EXPORT_FORMATS.includes(format)) throw unsupportedFormat(format);
    const c = compile(db, actor, query);
    let out;
    try { out = execute(db, c); } catch (err) {
      audit(db, { actor, action: 'report.export', entity, entityId: savedId, outcome: 'failed', detail: { reason: err.message, format, user: by } });
      const e = new AppError(503, 'report_unavailable', 'The report could not be generated: the database did not answer. Nothing was exported; try again shortly.');
      e.logged = true; throw e;
    }
    // Every row must carry exactly the report's columns, and the file must hold exactly those rows.
    const off = out.rows.findIndex((r) => { const k = Object.keys(r); return k.length !== out.columns.length || k.some((x, i) => x !== out.columns[i]); });
    if (off >= 0) throw new AppError(500, 'data_mismatch', `Row ${off + 1} does not match the report's columns; nothing was exported.`);
    const file = render(format, name, out, by);
    verifyExport(format, file.body, out.row_count);
    file.sha256 = createHash('sha256').update(file.body).digest('hex');
    file.headers = { 'X-Row-Count': String(out.row_count), 'X-Report-Truncated': String(out.truncated), 'X-Generated-At': out.generated_at };
    audit(db, { actor, action: 'report.export', entity, entityId: savedId, detail: { name, format, query: c.clean, row_count: out.row_count, truncated: out.truncated, bytes: file.body.length, sha256: file.sha256, generated_at: out.generated_at, user: by } });
    // If the connection drops before the file is fully sent, the trail says so: it was not received.
    file.onAborted = () => audit(db, { actor, action: 'report.export.delivery', entity, entityId: savedId, outcome: 'failed', detail: { reason: 'connection closed before the file was fully sent', name, format, sha256: file.sha256, user: by } });
    return file;
  } catch (err) {
    if (err instanceof AppError && !err.logged && ![401, 403, 404].includes(err.status)) audit(db, { actor, action: 'report.export', entity, entityId: savedId, outcome: 'failed', detail: { reason: err.message, format: typeof format === 'string' ? format.slice(0, 40) : format ?? null, user: by } });
    throw err;
  }
}

// Export a report built on the spot. body: { query, format, name? }
export function exportReport(db, actor, body = {}) {
  requirePerm(db, actor, 'report.run');
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : 'Custom report';
  return doExport(db, actor, { name, query: body.query, format: body.format ?? 'csv' });
}
// Export a saved report, in the format asked for or its own default.
export function exportSavedReport(db, actor, id, format) {
  requirePerm(db, actor, 'report.run');
  const r = loadOwn(db, actor, id);
  return doExport(db, actor, { name: r.name, query: JSON.parse(r.query), format: format || r.export_format || 'csv', savedId: id });
}
