# STORY-005 — Electronic Signature Routing

As a TxDOT user, I want documents routed for electronic signatures so that approvals are efficient.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** TxDOT User
**Blocked by:** STORY-004

## The requirement this satisfies

- **REQ-014** (Functional, must) — The system must route documents for electronic signatures.

## How to build it

Integrate electronic signature routing.

## Failure paths you must handle

- Signature routing fails
- Document status not updated
- Signature logs are incomplete

## Where this fits

**Workspace:** Signature Management · route for signature

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a document, when signature is required, then it is routed for electronic signature.
- [ ] Given a document, when signed, then the system updates the status.
- [ ] Trust: The system logs all signature actions with user details.

When every box above is ticked, stop and show the demo.
