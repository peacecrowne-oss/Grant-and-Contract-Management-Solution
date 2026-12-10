# STORY-025 — Provide Real-Time Insights and Visual Reports

As a data analyst, I want to access real-time insights and visual reports, so that I can make informed decisions.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** Data Analyst
**Blocked by:** STORY-010

## The requirement this satisfies

- **REQ-108** (Functional, must) — The system must provide options for real-time insights and visual reports.

## How to build it

Implement the functionality to generate real-time insights and visual reports. Ensure logging for each report generation.

## Failure paths you must handle

- Outdated data
- Database error
- Unauthorized access
- Network failure during report generation
- Data mismatch

## Where this fits

**Workspace:** Reporting Dashboard · generate_insights

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given data is available, when a report is generated, then it should reflect real-time insights.
- [ ] Given outdated data, when a report is generated, then a warning should be displayed.
- [ ] Trust: The system must log each report generation with a timestamp and user details.

When every box above is ticked, stop and show the demo.
