# STORY-026 — Generate Custom Reports and Export Data

As a business analyst, I want to generate custom reports and export data in multiple formats, so that I can analyze data effectively.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** Business Analyst
**Blocked by:** STORY-025

## The requirement this satisfies

- **REQ-113** (Functional, must) — The system must enable users to generate custom reports and export data in multiple formats.

## How to build it

Implement the functionality to generate and export custom reports in multiple formats. Ensure logging for each generation and export event.

## Failure paths you must handle

- Unsupported export format
- Database error
- Unauthorized access
- Network failure during export
- Data mismatch

## Where this fits

**Workspace:** Custom Reports · generate_export

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given data is available, when a custom report is generated, then it should be exportable in multiple formats.
- [ ] Given an unsupported export format, when it is selected, then an error message should be displayed.
- [ ] Trust: The system must log each custom report generation and export with a timestamp and user details.

When every box above is ticked, stop and show the demo.
