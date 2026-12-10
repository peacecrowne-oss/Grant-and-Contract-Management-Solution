# STORY-013 — Support Data Segregation

As a TxDOT user, I want the system to support data segregation so that information is organized by TxDOT-defined structures.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** TxDOT User
**Blocked by:** STORY-012

## The requirement this satisfies

- **REQ-103** (Functional, must) — The system must support data segregation based on TxDOT-defined structures.

## How to build it

Implement data segregation features based on TxDOT structures.

## Failure paths you must handle

- Data segregation fails
- Query results incorrect
- Segregation logs are incomplete

## Where this fits

**Runs headless:** Data Management — no page shows this; it is background work.

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a data structure, when defined, then the system organizes data accordingly.
- [ ] Given a data query, when executed, then results respect the segregation rules.
- [ ] Trust: The system logs all data segregation actions with user details.

When every box above is ticked, stop and show the demo.
