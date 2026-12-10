# STORY-007 — Submit Application Forms

As a TxDOT user, I want to submit application forms so that project applications are processed.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** TxDOT User
**Blocked by:** STORY-004

## The requirement this satisfies

- **REQ-019** (Functional, must) — The system must allow users to submit application forms for projects.

## How to build it

Implement form submission and resumption features.

## Failure paths you must handle

- Form submission fails
- Saved form not restored
- Submission logs are incomplete

## Where this fits

**Workspace:** Application Management · submit forms

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given an application form, when submitted, then the system processes it.
- [ ] Given a saved application, when resumed, then the system restores it.
- [ ] Trust: The system logs all submission actions with user details.

When every box above is ticked, stop and show the demo.
