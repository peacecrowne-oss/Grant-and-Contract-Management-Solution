# STORY-017 — Amend Agreements and Contracts

As a legal officer, I want to amend agreements and contracts, so that updates can be made as necessary.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** Legal Officer
**Blocked by:** STORY-006

## The requirement this satisfies

- **REQ-026** (Functional, must) — The system must allow for amendment processes of agreements/contracts wherever applicable.

## How to build it

Implement the functionality to amend agreements and contracts. Ensure that each amendment is logged with details.

## Failure paths you must handle

- Invalid amendment format
- Database save error
- Unauthorized access
- Network failure during amendment
- Data mismatch

## Where this fits

**Workspace:** Agreement Management · amend

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given an agreement, when an amendment is made, then it should be saved and reflected in the system.
- [ ] Given an invalid amendment, when it is submitted, then an error message should be displayed.
- [ ] Trust: The system must log each amendment with a timestamp and user details.

When every box above is ticked, stop and show the demo.
