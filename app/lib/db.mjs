// Database: SQLite through node:sqlite (built into Node 22.5+), so the app installs nothing.
// The schema follows command-center/data-model.json; columns that model does not name yet are
// marked "added" and the model is updated to match.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export const newId = (prefix) => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
export const nowIso = () => new Date().toISOString();

const SCHEMA = `
CREATE TABLE IF NOT EXISTS org_segment (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('district','division','office')));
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
