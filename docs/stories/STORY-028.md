# STORY-028 — Implement Role-Based Access Control

As a system administrator, I want to define and manage role-based access control, so that sensitive actions are restricted to authorized users.

**Release:** r0 · Foundation (weeks 1–4)
**Owner:** System Administrator
**Blocked by:** nothing — you can start this now

## The requirement this satisfies

- **REQ-051** (Functional, must) — The system must support role-based access control for sensitive actions.

## How to build it

Implement RBAC using the existing user management module. Ensure that role assignments and access attempts are logged in the audit trail.

## Failure paths you must handle

- Unauthorized access attempt
- Role assignment failure
- Audit log failure

## Where this fits

**Workspace:** Admin Dashboard · Manage Roles

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a system administrator, when they define roles and permissions, then the system should restrict access to sensitive actions based on these roles.
- [ ] Given a user without the necessary role, when they attempt to perform a sensitive action, then the system should deny access.
- [ ] Trust: All role assignments and access attempts must be logged for audit purposes.

When every box above is ticked, stop and show the demo.
