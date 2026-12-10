# STORY-009 — Communication Tool for Alerts and Notifications

As a TxDOT user, I want a communication tool for alerts and notifications so that I stay informed.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** TxDOT User
**Blocked by:** STORY-008

## The requirement this satisfies

- **REQ-032** (Functional, must) — The system must include a communication tool for alerts and notifications, allowing users to create and send custom messages.

## How to build it

Implement communication tool for alerts and notifications.

## Failure paths you must handle

- Message creation fails
- Notification not received
- Communication logs are incomplete

## Where this fits

**Workspace:** Communication Management · send alerts

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a message, when created, then it can be sent as an alert or notification.
- [ ] Given a notification, when received, then the user is informed.
- [ ] Trust: The system logs all communication actions with timestamps.

When every box above is ticked, stop and show the demo.
