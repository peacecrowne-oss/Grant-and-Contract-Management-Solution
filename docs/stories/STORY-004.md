# STORY-004 — Task Assignment for Document Building

As a TxDOT user, I want to assign tasks for document building so that responsibilities are clear.

**Release:** r0 · Foundation (weeks 1–4)
**Owner:** TxDOT User
**Blocked by:** nothing — you can start this now

## The requirement this satisfies

- **REQ-013** (Functional, must) — The system must allow users to create tasks for document building and assign them to others.

## How to build it

Implement task creation and assignment features.

## Failure paths you must handle

- Task creation fails
- Assignment notification not sent
- Task logs are incomplete

## Where this fits

**Workspace:** Task Management · assign tasks

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a document, when a task is created, then it can be assigned to another user.
- [ ] Given a task, when it is assigned, then the assignee is notified.
- [ ] Trust: The system logs all task assignments with timestamps.

When every box above is ticked, stop and show the demo.
