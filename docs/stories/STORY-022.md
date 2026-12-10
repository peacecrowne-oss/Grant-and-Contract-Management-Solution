# STORY-022 — Manually Set Up Time Frames for Document Submission

As an internal user, I want to manually set up time frames for document submission, so that deadlines are managed effectively.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** Internal User
**Blocked by:** STORY-006

## The requirement this satisfies

- **REQ-045** (Functional, must) — The system must allow internal users to manually set up time frames to submit certain required documents.

## How to build it

Implement the functionality to manually set up and enforce time frames for document submissions. Ensure logging for each setup.

## Failure paths you must handle

- Invalid time frame
- Database save error
- Unauthorized access
- Network failure during setup
- Data mismatch

## Where this fits

**Workspace:** Document Submission · set_time_frame

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a document type, when a time frame is set up, then it should be enforced in the system.
- [ ] Given an invalid time frame, when it is set up, then an error message should be displayed.
- [ ] Trust: The system must log each time frame setup with a timestamp and user details.

When every box above is ticked, stop and show the demo.
