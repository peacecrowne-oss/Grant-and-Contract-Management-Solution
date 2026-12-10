# STORY-008 — Add Notes for Collaboration

As a TxDOT user, I want to add notes to application forms for collaboration so that communication is enhanced.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** TxDOT User
**Blocked by:** STORY-007

## The requirement this satisfies

- **REQ-024** (Functional, must) — The system must allow users to add notes to application forms for collaboration.

## How to build it

Implement note addition and editing features.

## Failure paths you must handle

- Note addition fails
- Changes not saved
- Note logs are incomplete

## Where this fits

**Workspace:** Collaboration Management · add notes

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given an application form, when a note is added, then it is visible to collaborators.
- [ ] Given a note, when edited, then changes are saved.
- [ ] Trust: The system logs all note actions with user details.

When every box above is ticked, stop and show the demo.
