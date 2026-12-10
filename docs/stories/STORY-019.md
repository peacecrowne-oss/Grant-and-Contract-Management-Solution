# STORY-019 — Define Security Roles with Field-Level Permissions

As an admin, I want to define security roles with field-level permissions, so that user access is appropriately restricted.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** Admin
**Blocked by:** STORY-009

## The requirement this satisfies

- **REQ-036** (Functional, must) — The system must define security roles with field-level permissions.

## How to build it

Implement role definitions in the security module, ensuring field-level permissions are configurable.

## Failure paths you must handle

- Role not saved due to validation error
- Field-level permissions not applied correctly
- Audit log not recording changes

## Where this fits

**Workspace:** Admin dashboard · define security roles

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given an admin user, when defining a new security role, then the role should have field-level permissions.
- [ ] Given a user with a specific role, when accessing a restricted field, then access should be denied.
- [ ] Trust: Every change to security roles must be logged with timestamp and admin ID.

When every box above is ticked, stop and show the demo.
