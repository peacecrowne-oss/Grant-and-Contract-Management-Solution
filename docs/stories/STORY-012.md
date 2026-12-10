# STORY-012 — Process Payment Requests via PeopleSoft

As a finance officer, I want to process payment requests via PeopleSoft, so that payments are handled efficiently and accurately.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** Finance Officer
**Blocked by:** STORY-011

## The requirement this satisfies

- **REQ-028** (Functional, must) — The system must allow users to initiate payment requests for projects, work authorizations, contracts, and RAMP agreements.
- **REQ-096** (Constraint, must) — The system must integrate with PeopleSoft through MuleSoft for payment processing.

## How to build it

Implement the integration with PeopleSoft to handle payment requests. Ensure that the system logs each transaction with a timestamp for auditing purposes.

## Failure paths you must handle

- Invalid payment request format
- PeopleSoft service unavailable
- Duplicate payment request
- Unauthorized access attempt
- Data mismatch between systems

## Where this fits

**Workspace:** Payment Processing · process

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a valid payment request, when the finance officer submits it, then it should be processed via PeopleSoft.
- [ ] Given an invalid payment request, when the finance officer submits it, then an error message should be displayed.
- [ ] Trust: The system must log the submission and processing of each payment request with a timestamp.

When every box above is ticked, stop and show the demo.
