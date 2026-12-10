# STORY-002 — Implement Document Workflows

As a TxDOT user, I want unique workflows for each document type so that approvals are streamlined.

**Release:** r0 · Foundation (weeks 1–4)
**Owner:** TxDOT User
**Blocked by:** nothing — you can start this now

## The requirement this satisfies

- **REQ-011** (Functional, must) — The system must allow for unique workflow and approval processes for each document type.

## How to build it

Define workflows for each document type.

## Failure paths you must handle

- Workflow does not trigger
- Approval routing fails
- User lacks workflow permissions

## Where this fits

**Workspace:** Workflow Management · manage workflows

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a document type, when a workflow is initiated, then the system follows the unique workflow.
- [ ] Given a document, when approval is required, then the system routes it correctly.
- [ ] Trust: The system logs all workflow actions with timestamps.

When every box above is ticked, stop and show the demo.
