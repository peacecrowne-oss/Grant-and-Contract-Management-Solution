# STORY-014 — Ensure Information Carry Forward in Document Generation

As a user, I want all existing information to be carried forward into generated documents, so that I do not have to re-enter data.

**Release:** r0 · Foundation (weeks 1–4)
**Owner:** User
**Blocked by:** nothing — you can start this now

## The requirement this satisfies

- **REQ-015** (Functional, must) — The system must ensure all existing information is carried forward into generated documents.

## How to build it

Ensure that the document generation process includes all existing information from the database. Implement logging for each generation event.

## Failure paths you must handle

- Missing information
- Data corruption during generation
- Unauthorized access
- System crash during generation
- Incorrect data format

## Where this fits

**Workspace:** Document Generation · generate

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given existing information, when a document is generated, then all information should be carried forward.
- [ ] Given missing information, when a document is generated, then a warning should be displayed.
- [ ] Trust: The system must log each document generation event with a timestamp and user details.

When every box above is ticked, stop and show the demo.
