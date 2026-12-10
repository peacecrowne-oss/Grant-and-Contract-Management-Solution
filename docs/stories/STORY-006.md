# STORY-006 — Automated Document Generation

As a TxDOT user, I want automated document generation so that I can reduce manual effort.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** TxDOT User
**Blocked by:** STORY-004

## The requirement this satisfies

- **REQ-017** (Functional, must) — The system must allow automated document generation with editable content areas for user adjustments.

## How to build it

Implement automated document generation with editable areas.

## Failure paths you must handle

- Document generation fails
- Changes not saved
- Generation logs are incomplete

## Where this fits

**Workspace:** Document Generation · generate documents

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a document template, when generation is initiated, then the system creates the document.
- [ ] Given a generated document, when edited, then changes are saved.
- [ ] Trust: The system logs all generation actions with timestamps.

When every box above is ticked, stop and show the demo.
