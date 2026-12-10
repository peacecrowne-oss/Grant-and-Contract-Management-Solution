# STORY-016 — Upload and Attach Supporting Documents to Application Forms

As a user, I want to upload and attach supporting documents to application forms, so that all necessary information is included.

**Release:** r2 · Full build-out (weeks 6–20)
**Owner:** User
**Blocked by:** STORY-007

## The requirement this satisfies

- **REQ-022** (Functional, must) — The system must allow users to upload and attach supporting documents to application forms.
- **REQ-023** (Functional, must) — The system must capture the date and time stamp of when documents are uploaded.

## How to build it

Implement the upload functionality for supporting documents and ensure they are attached to the correct application forms. Log each upload event.

## Failure paths you must handle

- Unsupported file type
- File size exceeds limit
- Network failure during upload
- Unauthorized access
- File corruption

## Where this fits

**Workspace:** Application Form · upload_document

## Acceptance — your stop condition

Tick each box as it genuinely passes. This file is yours — the platform reads
the same criteria out of `.colaberry/progress.json`, which Claude Code keeps in
step (see the managed block in CLAUDE.md). Ticking something you have not
actually met only misleads you.

- [ ] Given an application form, when a supporting document is uploaded, then it should be attached to the form.
- [ ] Given an unsupported file type, when a document is uploaded, then an error message should be displayed.
- [ ] Trust: The system must log each document upload with a timestamp and user details.

When every box above is ticked, stop and show the demo.
