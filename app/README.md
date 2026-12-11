# The application

The Grant and Contract Management system itself. The Command Center (`/index.html`) and the
demo (`/demo/`) describe it; this folder is it.

## Run it

Needs Node 22.13 or later and nothing else: the server, the database (SQLite) and the test
runner are all built into Node, so there is no `npm install`.

```sh
cd app
npm start        # http://127.0.0.1:3000, data in app/data/gcm.db (git-ignored)
npm test         # every story's acceptance tests, against a fresh in-memory database
```

`PORT` and `DB_FILE` override the defaults. A fresh database is seeded with fictional people,
districts, roles and approval routes.

**Sign-in is a development stand-in.** You choose a seeded person to act as. Set
`DEV_SIGNIN=off` to remove it; TxDOT single sign-on replaces it before any real use.

## How it holds together

- `lib/core.mjs`: the trust spine. Every sensitive action checks a permission (`requirePerm`),
  and every check, allowed or denied, is written to `audit_event`. The audit table is
  append-only: triggers refuse updates and deletes.
- An action and its audit record are written in one transaction. If the audit write fails, the
  action does not happen.
- Every write accepts an `Idempotency-Key` header; a retried request returns the first answer
  instead of acting twice. Notifications carry a unique dedupe key for the same reason.
- `lib/workflow.mjs`: approval routes per document type. Steps in one tier are reviewed at the
  same time; the next tier opens only when all are approved. Routing never assigns a review to
  the document's owner.
- `lib/generate.mjs`: generating a version carries every known field forward, warns about
  template fields nobody has filled in, refuses badly formatted fields, and refuses to build on
  a version that fails its checksum.

## Stories built here

| Story | What | Tests |
|---|---|---|
| STORY-028 | Role-based access control | `test/rbac.test.mjs` |
| STORY-001 | Search and initiate documents | `test/documents.test.mjs` |
| STORY-002 | Approval routes per document type | `test/workflow.test.mjs` |
| STORY-003 | Concurrent and multi-tier reviews | `test/workflow.test.mjs` |
| STORY-004 | Tasks, assignment and notification | `test/tasks.test.mjs` |
| STORY-014 | Carry information forward into generated documents | `test/generate.test.mjs` |
