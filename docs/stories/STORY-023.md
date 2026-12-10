# STORY-023 — Send Alerts for Missing Documents

As a system user, I want to receive alerts for missing documents, so that I can ensure all required documents are submitted.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** System User
**Blocked by:** STORY-022

## The requirement this satisfies

- **REQ-046** (Functional, must) — The system must send alerts to appropriate users for missing documents.

## How to build it

Implement the functionality to send alerts for missing documents based on predefined criteria. Ensure logging for each alert sent.

## Failure paths you must handle

- Alert not sent
- Database error
- Unauthorized access
- Network failure during alert sending
- Data mismatch

## Where this fits

**Workspace:** Alerts Management · send_alerts

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a required document is missing, when the deadline approaches, then an alert should be sent to the user.
- [ ] Given all required documents are submitted, when the deadline approaches, then no alert should be sent.
- [ ] Trust: The system must log each alert sent with a timestamp and user details.

When every box above is ticked, stop and show the demo.
