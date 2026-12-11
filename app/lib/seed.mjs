// Starting data for a fresh database: districts, roles, people and approval routes.
// Every name is fictional and every address is @example.com.
import { one, run, tx, nowIso } from './db.mjs';
import { PERMISSIONS } from './core.mjs';
import { checksum } from './documents.mjs';

const ALL = Object.keys(PERMISSIONS);
const ROLES = [
  ['ro_admin', 'Administrator', 'Manages roles, permissions and approval routes.', ALL],
  ['ro_coord', 'Grants coordinator', 'Initiates documents, sends them for review and assigns the work.', ['document.search', 'document.create', 'document.generate', 'workflow.start', 'review.decide', 'task.create', 'task.update']],
  ['ro_compliance', 'Compliance reviewer', 'Reviews documents for program compliance.', ['document.search', 'review.decide', 'task.update']],
  ['ro_finance', 'Finance officer', 'Reviews budgets and payments.', ['document.search', 'review.decide', 'task.update']],
  ['ro_legal', 'Legal reviewer', 'Reviews contract and solicitation terms.', ['document.search', 'review.decide', 'task.update']],
  ['ro_director', 'District director', 'Gives final approval for the district.', ['document.search', 'review.decide', 'task.create', 'task.update']],
  ['ro_auditor', 'Auditor', 'Reads documents and the audit trail; changes nothing.', ['document.search', 'audit.read']],
  ['ro_external', 'External partner', 'An applicant or contractor outside TxDOT.', ['task.update']],
];
const SEGMENTS = [['os_central', 'Central District', 'district'], ['os_coastal', 'Coastal District', 'district'], ['os_north', 'North District', 'district'], ['os_finance', 'Finance Division', 'division']];
const PEOPLE = [
  ['au_rosa', 'Rosa Vega', 'rosa.vega@example.com', 0, 'ro_coord', 'os_central'],
  ['au_marcus', 'Marcus Bell', 'marcus.bell@example.com', 0, 'ro_coord', 'os_coastal'],
  ['au_daniel', 'Daniel Okafor', 'daniel.okafor@example.com', 0, 'ro_compliance', 'os_central'],
  ['au_priya', 'Priya Nair', 'priya.nair@example.com', 0, 'ro_finance', 'os_finance'],
  ['au_tomas', 'Tomas Brandt', 'tomas.brandt@example.com', 0, 'ro_legal', 'os_central'],
  ['au_alicia', 'Alicia Moreno', 'alicia.moreno@example.com', 0, 'ro_director', 'os_central'],
  ['au_jordan', 'Jordan Lee', 'jordan.lee@example.com', 0, 'ro_admin', 'os_central'],
  ['au_grace', 'Grace Kim', 'grace.kim@example.com', 0, 'ro_auditor', 'os_central'],
  ['au_imani', 'Imani Flores', 'imani.flores@example.com', 1, 'ro_external', null],
  ['au_sam', 'Sam Quinn', 'sam.quinn@example.com', 1, 'ro_external', null],
];
// [id, name, type, steps: [name, tier, role]]. Project programming has no route yet, on purpose:
// sending one for review shows what happens when no route exists.
const ROUTES = [
  ['wd_grant', 'Grant approval route', 'grant', [['Compliance review', 1, 'ro_compliance'], ['Finance review', 1, 'ro_finance'], ['Director approval', 2, 'ro_director']]],
  ['wd_contract', 'Contract approval route', 'contract', [['Legal review', 1, 'ro_legal'], ['Finance review', 1, 'ro_finance'], ['Director approval', 2, 'ro_director']]],
  ['wd_wa', 'Work authorization route', 'work_authorization', [['Finance review', 1, 'ro_finance'], ['Director approval', 2, 'ro_director']]],
  ['wd_rfp', 'RFP route', 'rfp', [['Legal review', 1, 'ro_legal']]],
  ['wd_rfq', 'RFQ route', 'rfq', [['Legal review', 1, 'ro_legal']]],
  ['wd_compliance', 'Compliance filing route', 'compliance', [['Compliance review', 1, 'ro_compliance']]],
];
const DOCS = [
  ['doc_pinehollow', 'Pine Hollow County safety improvement grant', 'grant', 'os_central', 'au_rosa', '2026-12-18', { applicant_org: 'Pine Hollow County', project_name: 'Rural intersection safety', budget_total: 1250000, local_match_pct: 20, start_date: '2027-02-01', end_date: '2028-01-31' }],
  ['doc_loop12', 'Redmesa Loop 12 resurfacing contract', 'contract', 'os_central', 'au_rosa', '2026-12-22', { prime_contractor: 'Redmesa Paving Co.', contract_value: 4800000, scope: 'Mill and overlay, 6.2 lane miles', start_date: '2027-03-01' }],
  ['doc_wa07', 'WA-07 bridge inspection work authorization', 'work_authorization', 'os_coastal', 'au_marcus', '2026-12-30', { contract_ref: 'Ridgeline inspection services', scope: 'Inspection of 14 bridges' }],
  ['doc_drainage', 'Coastal drainage improvements RFP', 'rfp', 'os_coastal', 'au_marcus', '2027-01-15', { scope: 'Drainage design for SH 35 corridor', contact_email: 'procurement@example.com' }],
  ['doc_fy28', 'FY28 district project programming', 'project_programming', 'os_central', 'au_rosa', '2027-01-30', { project_name: 'FY28 Central District program', fiscal_year: 2028 }],
];

export function seedIfEmpty(db) {
  if (one(db, 'SELECT COUNT(*) n FROM role').n > 0) return false;
  tx(db, () => {
    for (const [id, name, kind] of SEGMENTS) run(db, 'INSERT INTO org_segment (id, name, kind) VALUES (?,?,?)', id, name, kind);
    for (const [id, name, desc, perms] of ROLES) {
      run(db, 'INSERT INTO role (id, name, description) VALUES (?,?,?)', id, name, desc);
      for (const p of perms) run(db, 'INSERT INTO role_permission (role_id, permission) VALUES (?,?)', id, p);
    }
    for (const p of PEOPLE) run(db, 'INSERT INTO app_user (id, name, email, is_external, role_id, org_segment_id) VALUES (?,?,?,?,?,?)', ...p);
    for (const [id, name, type, steps] of ROUTES) {
      run(db, 'INSERT INTO workflow_definition (id, name, document_type, is_active) VALUES (?,?,?,1)', id, name, type);
      steps.forEach(([sname, tier, role], i) => run(db, 'INSERT INTO workflow_step (id, workflow_definition_id, step_order, tier, name, approver_role_id) VALUES (?,?,?,?,?,?)', `${id}_s${i + 1}`, id, i + 1, tier, sname, role));
    }
    const at = nowIso();
    for (const [id, title, type, seg, owner, due, data] of DOCS) {
      const wf = one(db, 'SELECT id FROM workflow_definition WHERE document_type = ? AND is_active = 1', type);
      run(db, `INSERT INTO document (id, title, document_type, status, workflow_definition_id, org_segment_id, owner_id, opened_at, due_at, data) VALUES (?,?,?,'draft',?,?,?,?,?,?)`,
        id, title, type, wf ? wf.id : null, seg, owner, at, due, JSON.stringify(data));
      const content = JSON.stringify({ title, document_type: type, ...data });
      run(db, `INSERT INTO document_version (id, document_id, version_no, change_summary, content, checksum, created_by, created_at) VALUES (?,?,1,'Initiated',?,?,?,?)`, `${id}_v1`, id, content, checksum(content), owner, at);
    }
    run(db, `INSERT INTO audit_event (id, at, actor_id, action, outcome, detail) VALUES ('ae_seed', ?, NULL, 'system.seed', 'ok', '{}')`, at);
  });
  return true;
}
