# STORY-018 — Generate and Export Invoice Forms

As a finance officer, I want to generate and export invoice forms, so that billing can be processed efficiently.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** Finance Officer
**Blocked by:** STORY-012

## The requirement this satisfies

- **REQ-029** (Functional, must) — The system must allow users to generate and export invoice forms.

## How to build it

Implement the functionality to generate and export invoice forms based on billing information. Ensure logging for each generation and export event.

## Failure paths you must handle

- Incomplete billing information
- Unsupported export format
- Unauthorized access
- Network failure during export
- Data mismatch

## Where this fits

**Workspace:** Invoice Management · generate_export

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given billing information, when an invoice is generated, then it should be exportable in the desired format.
- [ ] Given incomplete billing information, when an invoice is generated, then an error message should be displayed.
- [ ] Trust: The system must log each invoice generation and export with a timestamp and user details.

When every box above is ticked, stop and show the demo.
