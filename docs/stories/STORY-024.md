# STORY-024 — Track Payments, Reimbursements, and Refunds

As a finance officer, I want to track payments, reimbursements, and refunds, so that duplicates and over-payments are avoided.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** Finance Officer
**Blocked by:** STORY-018

## The requirement this satisfies

- **REQ-064** (Functional, must) — The system must track payments, reimbursements, and refunds to avoid duplicates and over-payments.

## How to build it

Implement the functionality to track and log payments, reimbursements, and refunds. Ensure that duplicates are detected and prevented.

## Failure paths you must handle

- Duplicate payment
- Database error
- Unauthorized access
- Network failure during tracking
- Data mismatch

## Where this fits

**Workspace:** Payment Tracking · track

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a payment is processed, when it is tracked, then it should be recorded without duplication.
- [ ] Given a duplicate payment attempt, when it is detected, then an error message should be displayed.
- [ ] Trust: The system must log each payment, reimbursement, and refund with a timestamp and user details.

When every box above is ticked, stop and show the demo.
