# STORY-015 — Add Budget Summaries to Project Application Forms

As a project manager, I want to add budget summaries to project application forms, so that financial details are included in submissions.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** Project Manager
**Blocked by:** STORY-006

## The requirement this satisfies

- **REQ-021** (Functional, must) — The system must allow users to add budget summaries to project application forms.

## How to build it

Implement the functionality to add and save budget summaries within project application forms. Ensure logging for each addition.

## Failure paths you must handle

- Invalid budget summary format
- Database save error
- Unauthorized access
- Network failure during submission
- Data mismatch

## Where this fits

**Workspace:** Project Application · add_budget_summary

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given a project application form, when a budget summary is added, then it should be saved with the form.
- [ ] Given an invalid budget summary, when it is added, then an error message should be displayed.
- [ ] Trust: The system must log each addition of a budget summary with a timestamp and user details.

When every box above is ticked, stop and show the demo.
