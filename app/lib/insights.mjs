// Real-time insights and visual reports (STORY-025). Every figure is computed from the database at
// the moment it is asked for, in one read snapshot, limited to the person's part of TxDOT; nothing
// is cached, so a report reflects what is true now. Figures that come from outside (payment
// settlement from PeopleSoft) are only as fresh as the last sync: when that is older than the
// allowed age the report says so instead of presenting old numbers as current. Figures that do not
// agree with each other are flagged, not hidden. Every generation is audited with the person.
import { nowIso, one, all, tx } from './db.mjs';
import { AppError, audit, requirePerm, permissionsOf, scopeSql, fieldAccess } from './core.mjs';
import { syncPayments } from './payments.mjs';

const FINAL = "('executed','closed','rejected')";
const today = () => nowIso().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
const plusDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;

// How old PeopleSoft settlement data may be before a report warns about it (minutes).
export const staleAfterMinutes = () => {
  const v = Number(process.env.INSIGHTS_STALE_MINUTES);
  return Number.isFinite(v) && v > 0 ? v : 60;
};

// Each query gets the person's segment scope; `{scope}` marks where it goes.
function scoped(db, actor, column, sql, ...params) {
  const s = scopeSql(db, actor, column);
  const at = sql.indexOf('{scope}');
  const before = (sql.slice(0, at).match(/\?/g) || []).length;
  return all(db, sql.replace('{scope}', s.sql), ...params.slice(0, before), ...s.params, ...params.slice(before));
}
const series = (rows) => rows.map((r) => ({ label: r.label, value: typeof r.value === 'number' ? money(r.value) : r.value }));
const total = (s) => money(s.reduce((n, x) => n + x.value, 0));

function compute(db, actor) {
  const kpis = []; const charts = []; const warnings = [];
  const appAccess = fieldAccess(db, actor, 'application'); // a field hidden from the role stays hidden here too

  // Documents
  const docsByStatus = series(scoped(db, actor, 'org_segment_id', 'SELECT status label, COUNT(*) value FROM document WHERE {scope} GROUP BY status ORDER BY value DESC, status'));
  const docsByType = series(scoped(db, actor, 'org_segment_id', 'SELECT document_type label, COUNT(*) value FROM document WHERE {scope} GROUP BY document_type ORDER BY value DESC, document_type'));
  const docCount = scoped(db, actor, 'org_segment_id', 'SELECT COUNT(*) n FROM document WHERE {scope}')[0].n;
  const overdue = scoped(db, actor, 'org_segment_id', `SELECT COUNT(*) n FROM document WHERE due_at IS NOT NULL AND due_at < ? AND status NOT IN ${FINAL} AND {scope}`, today())[0].n;
  const dueSoon = scoped(db, actor, 'org_segment_id', `SELECT COUNT(*) n FROM document WHERE due_at IS NOT NULL AND due_at BETWEEN ? AND ? AND status NOT IN ${FINAL} AND {scope}`, today(), plusDays(14))[0].n;
  kpis.push({ id: 'documents', label: 'Documents', value: docCount }, { id: 'documents_overdue', label: 'Overdue documents', value: overdue }, { id: 'documents_due_14', label: 'Due in the next 14 days', value: dueSoon });
  charts.push({ id: 'documents_by_status', title: 'Documents by status', type: 'bar', series: docsByStatus }, { id: 'documents_by_type', title: 'Documents by type', type: 'pie', series: docsByType });

  // Applications (drafts are the applicant's own and are not counted)
  const appsByStatus = series(scoped(db, actor, 'org_segment_id', "SELECT status label, COUNT(*) value FROM application WHERE status <> 'saved' AND {scope} GROUP BY status ORDER BY value DESC, status"));
  const recent = scoped(db, actor, 'org_segment_id', "SELECT COUNT(*) n FROM application WHERE status <> 'saved' AND submitted_at >= ? AND {scope}", daysAgo(30))[0].n;
  kpis.push({ id: 'applications_30d', label: 'Applications submitted in the last 30 days', value: recent });
  if (appAccess.budget_total !== 'hidden') {
    const asked = scoped(db, actor, 'org_segment_id', "SELECT COALESCE(SUM(budget_total), 0) v FROM application WHERE status <> 'saved' AND {scope}")[0].v;
    kpis.push({ id: 'applications_requested', label: 'Funding requested in applications', value: money(asked), unit: 'USD' });
  }
  charts.push({ id: 'applications_by_status', title: 'Applications by status', type: 'bar', series: appsByStatus });

  // Agreements
  const agByType = series(scoped(db, actor, 'org_segment_id', "SELECT agreement_type label, SUM(value) value FROM agreement WHERE status <> 'closed' AND {scope} GROUP BY agreement_type ORDER BY value DESC, agreement_type"));
  const agCount = scoped(db, actor, 'org_segment_id', "SELECT COUNT(*) n FROM agreement WHERE status <> 'closed' AND {scope}")[0].n;
  kpis.push({ id: 'agreements_open', label: 'Open agreements', value: agCount }, { id: 'agreements_value', label: 'Value of open agreements', value: total(agByType), unit: 'USD' });
  charts.push({ id: 'agreement_value_by_type', title: 'Open agreement value by type', type: 'pie', series: agByType, unit: 'USD' });

  // Payments: amounts by status; settlement comes from PeopleSoft.
  const payByStatus = series(scoped(db, actor, 'g.org_segment_id', `SELECT p.status label, SUM(CASE WHEN p.kind = 'refund' THEN -p.amount ELSE p.amount END) value
    FROM payment_transaction p JOIN agreement g ON g.id = p.agreement_id WHERE {scope} GROUP BY p.status ORDER BY p.status`));
  const amount = (s) => (payByStatus.find((x) => x.label === s) || { value: 0 }).value;
  const awaiting = scoped(db, actor, 'g.org_segment_id', "SELECT COUNT(*) n FROM payment_transaction p JOIN agreement g ON g.id = p.agreement_id WHERE p.status = 'sent' AND {scope}")[0].n;
  kpis.push({ id: 'payments_paid', label: 'Paid (net of refunds)', value: amount('paid'), unit: 'USD', source: 'peoplesoft' },
    { id: 'payments_awaiting_settlement', label: 'Sent to PeopleSoft, awaiting settlement', value: amount('sent'), unit: 'USD', source: 'peoplesoft' },
    { id: 'payments_pending_approval', label: 'Waiting for approval', value: money(amount('pending') + amount('approved')), unit: 'USD' });
  charts.push({ id: 'payments_by_status', title: 'Payment amounts by status', type: 'bar', series: payByStatus, unit: 'USD', source: 'peoplesoft' });

  // Freshness: settlement figures are only as current as the last successful PeopleSoft sync.
  const synced = one(db, "SELECT value FROM system_state WHERE key = 'peoplesoft.synced_at'");
  const syncedAt = synced ? synced.value : null;
  const ageMin = syncedAt ? Math.floor((Date.now() - Date.parse(syncedAt)) / 60000) : null;
  const limit = staleAfterMinutes();
  const stale = awaiting > 0 && (syncedAt === null || ageMin > limit);
  if (stale) {
    const age = ageMin < 120 ? `${ageMin} minutes` : ageMin < 2880 ? `${Math.floor(ageMin / 60)} hours` : `${Math.floor(ageMin / 1440)} days`;
    const pay = awaiting === 1 ? '1 payment sent to PeopleSoft' : `${awaiting} payments sent to PeopleSoft`;
    // The sync time itself is in sources.peoplesoft.last_synced_at; the message says what it means.
    warnings.push({ code: 'stale_data', source: 'peoplesoft', message: syncedAt
      ? `Payment settlement was last synced from PeopleSoft ${age} ago, longer than the ${limit} minutes allowed. ${pay} may have been paid since, so the paid and awaiting figures may be out of date.`
      : `Payment settlement has never been synced from PeopleSoft. ${pay} may have been paid, so the paid and awaiting figures may be out of date.` });
    for (const x of [...kpis, ...charts]) if (x.source === 'peoplesoft') x.stale = true;
  }

  // Consistency: records that contradict each other are flagged so a decision is not made on them.
  const paidNoDate = scoped(db, actor, 'g.org_segment_id', "SELECT COUNT(*) n FROM payment_transaction p JOIN agreement g ON g.id = p.agreement_id WHERE p.status = 'paid' AND p.paid_at IS NULL AND {scope}")[0].n;
  const sentNoRef = scoped(db, actor, 'g.org_segment_id', "SELECT COUNT(*) n FROM payment_transaction p JOIN agreement g ON g.id = p.agreement_id WHERE p.status IN ('sent','paid') AND p.peoplesoft_ref IS NULL AND {scope}")[0].n;
  const over = scoped(db, actor, 'g.org_segment_id', `SELECT g.name, g.value, SUM(CASE WHEN p.kind = 'refund' THEN -p.amount ELSE p.amount END) paid
    FROM agreement g JOIN payment_transaction p ON p.agreement_id = g.id AND p.status = 'paid' WHERE {scope} GROUP BY g.id HAVING paid > g.value ORDER BY g.name`);
  if (paidNoDate) warnings.push({ code: 'data_mismatch', source: 'payments', message: `${paidNoDate} payment(s) are marked paid without a payment date; paid figures may not match PeopleSoft.` });
  if (sentNoRef) warnings.push({ code: 'data_mismatch', source: 'payments', message: `${sentNoRef} payment(s) are marked sent or paid without a PeopleSoft reference; they cannot be matched to PeopleSoft.` });
  for (const a of over) warnings.push({ code: 'data_mismatch', source: 'agreements', message: `${a.name}: payments marked paid (${money(a.paid)}) exceed the agreement value (${money(a.value)}).` });
  // The parts must add up to the whole; within one snapshot they do unless the data is damaged.
  if (total(docsByStatus) !== docCount) warnings.push({ code: 'data_mismatch', source: 'documents', message: `Documents by status add up to ${total(docsByStatus)}, not ${docCount}.` });

  return { kpis, charts, warnings, sources: {
    database: { as_of: nowIso(), live: true },
    peoplesoft: { last_synced_at: syncedAt, age_minutes: ageMin, stale_after_minutes: limit, stale, awaiting_settlement: awaiting },
  } };
}

// Generate the insights now. With refresh, first pull settlement from PeopleSoft (finance only);
// if PeopleSoft cannot be reached the report is still produced, from what is known, with a warning.
export async function generateInsights(db, gw, actor, { refresh = false } = {}) {
  requirePerm(db, actor, 'report.run');
  const role = one(db, 'SELECT name FROM role WHERE id = ?', actor.role_id);
  const refreshed = { requested: !!refresh, ok: null };
  const extra = [];
  if (refresh) {
    if (!permissionsOf(db, actor).has('payment.submit')) {
      refreshed.ok = false;
      extra.push({ code: 'refresh_not_allowed', source: 'peoplesoft', message: 'Your role cannot refresh payment data from PeopleSoft; showing the last synced figures.' });
    } else {
      try {
        const s = await syncPayments(db, gw, actor);
        refreshed.ok = s.failed === 0; refreshed.checked = s.checked; refreshed.failed = s.failed;
        if (s.failed) extra.push({ code: 'refresh_failed', source: 'peoplesoft', message: `PeopleSoft could not be reached for ${s.failed} of ${s.checked} payment(s); showing the last synced figures for them.` });
      } catch (err) {
        // Recorded (here and by the sync itself); the report still goes ahead on local data.
        refreshed.ok = false; refreshed.error = err.message;
        audit(db, { actor, action: 'insights.refresh', outcome: 'failed', detail: { reason: err.message } });
        extra.push({ code: 'refresh_failed', source: 'peoplesoft', message: `Could not refresh from PeopleSoft (${err.message}); showing the last synced figures.` });
      }
    }
  }
  let out;
  try {
    out = tx(db, () => compute(db, actor)); // one snapshot: every figure is from the same moment
  } catch (err) {
    audit(db, { actor, action: 'insights.generate', outcome: 'failed', detail: { reason: err.message, role: role && role.name } });
    throw new AppError(503, 'insights_unavailable', 'Insights could not be generated: the database did not answer. Nothing was changed; try again shortly.');
  }
  out.warnings = [...extra, ...out.warnings];
  const generatedAt = out.sources.database.as_of;
  audit(db, { actor, action: 'insights.generate', detail: {
    generated_at: generatedAt, user: { id: actor.id, name: actor.name, role: role && role.name }, segment: actor.org_segment_id || null,
    refreshed, warnings: out.warnings.map((w) => w.code), kpis: out.kpis.length, charts: out.charts.length } });
  return { generated_at: generatedAt, generated_by: { id: actor.id, name: actor.name, role: role && role.name }, refreshed, ...out };
}
