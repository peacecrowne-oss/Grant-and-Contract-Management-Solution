# STORY-020 — Limit Available Statuses for External Users

As a system admin, I want to limit available statuses for external users, so that workflow integrity is maintained.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** System Admin
**Blocked by:** STORY-019

## The requirement this satisfies

- **REQ-038** (Functional, must) — The system must limit available statuses for external users based on workflows.

## How to build it

Modify the status configuration module to allow restrictions based on user roles.

## Failure paths you must handle

- Status not restricted for external users
- Configuration changes not saved
- Audit log not capturing changes

## Where this fits

**Workspace:** Admin dashboard · configure statuses

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given an external user, when accessing a document, then only limited statuses should be available.
- [ ] Given an admin, when configuring statuses, then they should be able to restrict statuses for external users.
- [ ] Trust: Changes to status configurations must be logged with admin ID and timestamp.

When every box above is ticked, stop and show the demo.
