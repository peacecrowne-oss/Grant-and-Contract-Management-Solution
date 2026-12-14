// Database: SQLite through node:sqlite (built into Node 22.5+), so the app installs nothing.
// The schema follows command-center/data-model.json; columns that model does not name yet are
// marked "added" and the model is updated to match.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export const newId = (prefix) => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
export const nowIso = () => new Date().toISOString();

const SCHEMA = `
CREATE TABLE IF NOT EXISTS org_segment (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('agency','district','division','office')),
  parent_id TEXT REFERENCES org_segment(id));          -- added: TxDOT's structure as a tree (STORY-013)
CREATE TABLE IF NOT EXISTS role (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS role_permission (            -- added: the permissions a role grants
  role_id TEXT NOT NULL REFERENCES role(id), permission TEXT NOT NULL, PRIMARY KEY (role_id, permission));
CREATE TABLE IF NOT EXISTS app_user (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, is_external INTEGER NOT NULL DEFAULT 0,
  role_id TEXT NOT NULL REFERENCES role(id), org_segment_id TEXT REFERENCES org_segment(id));
CREATE TABLE IF NOT EXISTS session (                    -- added: development sign-in sessions
  token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES app_user(id), created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS workflow_definition (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, document_type TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_workflow ON workflow_definition(document_type) WHERE is_active = 1;
CREATE TABLE IF NOT EXISTS workflow_step (
  id TEXT PRIMARY KEY, workflow_definition_id TEXT NOT NULL REFERENCES workflow_definition(id),
  step_order INTEGER NOT NULL, tier INTEGER NOT NULL, name TEXT NOT NULL,
  approver_role_id TEXT NOT NULL REFERENCES role(id), visible_to_external INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS document (
  id TEXT PRIMARY KEY, title TEXT NOT NULL,
  document_type TEXT NOT NULL CHECK (document_type IN ('project_programming','grant','rfq','rfp','contract','work_authorization','compliance')),
  status TEXT NOT NULL CHECK (status IN ('draft','in_review','approved','awaiting_signature','executed','closed','rejected')),
  workflow_definition_id TEXT REFERENCES workflow_definition(id), org_segment_id TEXT NOT NULL REFERENCES org_segment(id),
  owner_id TEXT NOT NULL REFERENCES app_user(id), opened_at TEXT NOT NULL, due_at TEXT,
  data TEXT NOT NULL DEFAULT '{}',                      -- added: the document's fields, carried forward on generation
  review_round INTEGER NOT NULL DEFAULT 0);             -- added: bumped each time the document is sent for review
CREATE TABLE IF NOT EXISTS document_version (
  id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES document(id), version_no INTEGER NOT NULL,
  change_summary TEXT NOT NULL, content TEXT NOT NULL, checksum TEXT NOT NULL, warnings TEXT NOT NULL DEFAULT '[]',
  created_by TEXT NOT NULL REFERENCES app_user(id), created_at TEXT NOT NULL, UNIQUE (document_id, version_no));
CREATE TABLE IF NOT EXISTS review (
  id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES document(id), workflow_step_id TEXT NOT NULL REFERENCES workflow_step(id),
  reviewer_id TEXT NOT NULL REFERENCES app_user(id),
  decision TEXT NOT NULL CHECK (decision IN ('pending','approved','returned','rejected','withdrawn')),
  comment TEXT, requested_at TEXT NOT NULL, decided_at TEXT,
  round INTEGER NOT NULL DEFAULT 1, UNIQUE (document_id, workflow_step_id, round));  -- one review per step per round
CREATE TABLE IF NOT EXISTS task (
  id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES document(id), summary TEXT NOT NULL,
  assigned_to TEXT NOT NULL REFERENCES app_user(id), assigned_by TEXT NOT NULL REFERENCES app_user(id),
  status TEXT NOT NULL CHECK (status IN ('open','in_progress','done')), due_on TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS message (
  id TEXT PRIMARY KEY, sender_id TEXT REFERENCES app_user(id), recipient_id TEXT NOT NULL REFERENCES app_user(id),
  document_id TEXT REFERENCES document(id),
  kind TEXT NOT NULL CHECK (kind IN ('alert','notification','mass_email','missing_document')),
  subject TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', sent_at TEXT NOT NULL, read_at TEXT,
  dedupe_key TEXT NOT NULL UNIQUE);                     -- added: the same notice is never sent twice
CREATE TABLE IF NOT EXISTS audit_event (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, actor_id TEXT, action TEXT NOT NULL, entity TEXT, entity_id TEXT,
  document_id TEXT, outcome TEXT NOT NULL CHECK (outcome IN ('ok','allowed','denied','failed')),
  field TEXT, justification TEXT, detail TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS idempotency (                -- added: replayed POSTs return the first answer
  key TEXT NOT NULL, user_id TEXT NOT NULL, route TEXT NOT NULL, status INTEGER NOT NULL, body TEXT NOT NULL,
  created_at TEXT NOT NULL, PRIMARY KEY (key, user_id));
CREATE TABLE IF NOT EXISTS signature_request (         -- STORY-005
  id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES document(id), signer_id TEXT NOT NULL REFERENCES app_user(id),
  sign_order INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('queued','sent','signed','declined','expired','failed')),
  provider_ref TEXT, error TEXT, signature_name TEXT, declined_reason TEXT,
  created_by TEXT NOT NULL REFERENCES app_user(id), created_at TEXT NOT NULL, sent_at TEXT, signed_at TEXT);
CREATE TABLE IF NOT EXISTS application (               -- STORY-007, 015
  id TEXT PRIMARY KEY, applicant_id TEXT NOT NULL REFERENCES app_user(id), document_id TEXT REFERENCES document(id),
  org_segment_id TEXT NOT NULL REFERENCES org_segment(id), applicant_org TEXT NOT NULL DEFAULT '', project_title TEXT NOT NULL DEFAULT '',
  form TEXT NOT NULL DEFAULT '{}', budget TEXT NOT NULL DEFAULT '[]', budget_total REAL,
  status TEXT NOT NULL CHECK (status IN ('saved','submitted','under_review','approved','declined')),
  revision INTEGER NOT NULL DEFAULT 1, saved_at TEXT NOT NULL, submitted_at TEXT);
CREATE TABLE IF NOT EXISTS note (                      -- STORY-008
  id TEXT PRIMARY KEY, application_id TEXT REFERENCES application(id), document_id TEXT REFERENCES document(id),
  author_id TEXT NOT NULL REFERENCES app_user(id), body TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT, revision INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS file_blob (                 -- STORY-016: file bytes, stored once per content hash
  sha256 TEXT PRIMARY KEY, bytes BLOB NOT NULL, size INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS attachment (                -- STORY-016
  id TEXT PRIMARY KEY, application_id TEXT REFERENCES application(id), document_id TEXT REFERENCES document(id),
  kind TEXT NOT NULL DEFAULT 'supporting', file_name TEXT NOT NULL,
  file_type TEXT NOT NULL CHECK (file_type IN ('pdf','docx','xlsx','image','csv')), size INTEGER NOT NULL,
  sha256 TEXT NOT NULL REFERENCES file_blob(sha256), uploaded_by TEXT NOT NULL REFERENCES app_user(id), uploaded_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS agreement (                 -- STORY-017
  id TEXT PRIMARY KEY, name TEXT NOT NULL, document_id TEXT REFERENCES document(id), org_segment_id TEXT NOT NULL REFERENCES org_segment(id),
  agreement_type TEXT NOT NULL CHECK (agreement_type IN ('project','grant','contract','work_authorization','ramp')),
  prime_contractor TEXT NOT NULL, value REAL NOT NULL CHECK (value > 0),
  status TEXT NOT NULL CHECK (status IN ('active','amended','closed')), starts_on TEXT NOT NULL, ends_on TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL REFERENCES app_user(id), created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS amendment (                 -- STORY-017
  id TEXT PRIMARY KEY, agreement_id TEXT NOT NULL REFERENCES agreement(id), reason TEXT NOT NULL, changes TEXT NOT NULL, before TEXT NOT NULL,
  base_revision INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('in_review','approved','rejected')), effective_on TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES app_user(id), created_at TEXT NOT NULL, decided_by TEXT REFERENCES app_user(id), decided_at TEXT, decision_note TEXT);
CREATE TABLE IF NOT EXISTS submission_deadline (       -- STORY-022
  id TEXT PRIMARY KEY, document_type TEXT NOT NULL, required_document TEXT NOT NULL, days_after_open INTEGER NOT NULL CHECK (days_after_open BETWEEN 1 AND 365),
  alert_days_before INTEGER NOT NULL DEFAULT 3 CHECK (alert_days_before BETWEEN 0 AND 60), active INTEGER NOT NULL DEFAULT 1,
  set_by TEXT NOT NULL REFERENCES app_user(id), set_at TEXT NOT NULL, UNIQUE (document_type, required_document));
CREATE TABLE IF NOT EXISTS payment_transaction (       -- STORY-012, 024
  id TEXT PRIMARY KEY, agreement_id TEXT NOT NULL REFERENCES agreement(id), kind TEXT NOT NULL CHECK (kind IN ('payment','reimbursement','refund')),
  amount REAL NOT NULL CHECK (amount > 0), invoice_ref TEXT NOT NULL, related_payment_id TEXT REFERENCES payment_transaction(id),
  status TEXT NOT NULL CHECK (status IN ('pending','approved','sent','paid','rejected','failed')),
  idempotency_key TEXT NOT NULL UNIQUE, peoplesoft_ref TEXT, error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  requested_by TEXT NOT NULL REFERENCES app_user(id), requested_at TEXT NOT NULL, approved_by TEXT REFERENCES app_user(id), sent_at TEXT, paid_at TEXT,
  UNIQUE (agreement_id, kind, invoice_ref));
CREATE TABLE IF NOT EXISTS invoice (                   -- STORY-018
  id TEXT PRIMARY KEY, payment_transaction_id TEXT NOT NULL UNIQUE REFERENCES payment_transaction(id), invoice_no TEXT NOT NULL UNIQUE,
  amount REAL NOT NULL, billing TEXT NOT NULL, issued_on TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES app_user(id), created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS email_outbox (              -- STORY-009: email copies of messages, retried until sent
  id TEXT PRIMARY KEY, message_id TEXT NOT NULL UNIQUE REFERENCES message(id), to_address TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','sent','failed')), attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, sent_at TEXT);
CREATE TABLE IF NOT EXISTS field_permission (          -- STORY-019
  role_id TEXT NOT NULL REFERENCES role(id), entity TEXT NOT NULL, field TEXT NOT NULL,
  access TEXT NOT NULL CHECK (access IN ('hidden','read','edit')), PRIMARY KEY (role_id, entity, field));
CREATE TABLE IF NOT EXISTS external_status (           -- STORY-020: what external users see for each status
  document_type TEXT NOT NULL, status TEXT NOT NULL, label TEXT, visible INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (document_type, status));
CREATE TABLE IF NOT EXISTS saved_report (              -- STORY-010, 026
  id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES app_user(id), query TEXT NOT NULL,
  chart TEXT, export_format TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS user_preference (           -- STORY-011
  user_id TEXT NOT NULL REFERENCES app_user(id), key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, key));
CREATE TABLE IF NOT EXISTS system_state (              -- STORY-025: when outside data was last refreshed
  key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS field_definition (          -- STORY-027: fields added without code changes
  id TEXT PRIMARY KEY, entity TEXT NOT NULL CHECK (entity IN ('document','application')), document_type TEXT,
  name TEXT NOT NULL, label TEXT NOT NULL, type TEXT NOT NULL CHECK (type IN ('text','number','money','percent','date','email')),
  required INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL REFERENCES app_user(id), created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS enhancement_proposal (      -- STORY-027
  id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('field','form','feature')),
  spec TEXT NOT NULL DEFAULT '{}', compatibility TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK (status IN ('proposed','accepted','rejected','applied')),
  proposed_by TEXT NOT NULL REFERENCES app_user(id), created_at TEXT NOT NULL, decided_by TEXT REFERENCES app_user(id), decided_at TEXT);
CREATE TRIGGER IF NOT EXISTS audit_is_append_only_u BEFORE UPDATE ON audit_event BEGIN SELECT RAISE(ABORT, 'audit_event is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_is_append_only_d BEFORE DELETE ON audit_event BEGIN SELECT RAISE(ABORT, 'audit_event is append-only'); END;
`;

export function openDb(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}

// Run fn inside one transaction: everything it writes lands together or not at all.
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const one = (db, sql, ...p) => db.prepare(sql).get(...p);
export const all = (db, sql, ...p) => db.prepare(sql).all(...p);
export const run = (db, sql, ...p) => db.prepare(sql).run(...p);
