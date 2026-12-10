# STORY-011 — Role-Based Dashboards

As a TxDOT user, I want dashboards tailored to my role so that I access relevant information quickly.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** TxDOT User
**Blocked by:** STORY-010

## The requirement this satisfies

- **REQ-119** (Functional, must) — The system must have dashboards tailored to user roles for quick access to relevant information.

## How to build it

Implement role-based dashboard features.

## Failure paths you must handle

- Dashboard access fails
- Customization not saved
- Dashboard logs are incomplete

## Where this fits

**Workspace:** Dashboard Management · view dashboard

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a user role, when accessing the dashboard, then relevant information is displayed.
- [ ] Given a dashboard, when customized, then changes are saved.
- [ ] Trust: The system logs all dashboard actions with user details.

When every box above is ticked, stop and show the demo.
