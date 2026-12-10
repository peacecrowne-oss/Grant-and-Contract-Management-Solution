# TxDOT Grant and Contract Management Solution — Requirements

A system to streamline the management of grants, contracts, and related documents for TxDOT.

This is the source of truth for what you are building. Your Claude Code prompts
point here. If you sharpen a requirement, edit it — your version is the real one.

| Kind | Meaning |
|---|---|
| Functional | something the system does |
| Safety | a guardrail, with a check that enforces it |
| Reliability | how it behaves when something fails |
| Constraint | a technology or vendor you must use — context, not a task |

## Collaboration and Communication

### REQ-024 — Functional · must

The system must allow users to add notes to application forms for collaboration.

Fulfilled by: STORY-008

### REQ-032 — Functional · must

The system must include a communication tool for alerts and notifications, allowing users to create and send custom messages.

Fulfilled by: STORY-009

## Document Submission and Tracking

### REQ-019 — Functional · must

The system must allow users to submit application forms for projects.

Fulfilled by: STORY-007

### REQ-020 — Functional · should

The system should allow users to resume saved application forms.

_Not yet fulfilled by any story._

### REQ-021 — Functional · must

The system must allow users to add budget summaries to project application forms.

Fulfilled by: STORY-015

### REQ-022 — Functional · must

The system must allow users to upload and attach supporting documents to application forms.

Fulfilled by: STORY-016

### REQ-023 — Functional · must

The system must capture the date and time stamp of when documents are uploaded.

Fulfilled by: STORY-016

### REQ-045 — Functional · must

The system must allow internal users to manually set up time frames to submit certain required documents.

Fulfilled by: STORY-022

### REQ-046 — Functional · must

The system must send alerts to appropriate users for missing documents.

Fulfilled by: STORY-023

## Future Enhancements

### REQ-083 — Non-functional · must

The system must be designed to accommodate future enhancements, including the addition of electronic data entry forms and modifications of fields and attributes.

Fulfilled by: STORY-027

### REQ-103 — Functional · must

The system must support data segregation based on TxDOT-defined structures.

Fulfilled by: STORY-013

## Payment Management

### REQ-028 — Functional · must

The system must allow users to initiate payment requests for projects, work authorizations, contracts, and RAMP agreements.

Fulfilled by: STORY-012

### REQ-029 — Functional · must

The system must allow users to generate and export invoice forms.

Fulfilled by: STORY-018

### REQ-064 — Functional · must

The system must track payments, reimbursements, and refunds to avoid duplicates and over-payments.

Fulfilled by: STORY-024

### REQ-096 — Constraint

The system must integrate with PeopleSoft through MuleSoft for payment processing.

Fulfilled by: STORY-012

## Reporting and Analytics

### REQ-105 — Functional · must

The system must provide dynamic reporting capabilities with query-building options.

Fulfilled by: STORY-010

### REQ-108 — Functional · must

The system must provide options for real-time insights and visual reports.

Fulfilled by: STORY-025

### REQ-113 — Functional · must

The system must enable users to generate custom reports and export data in multiple formats.

Fulfilled by: STORY-026

### REQ-119 — Functional · must

The system must have dashboards tailored to user roles for quick access to relevant information.

Fulfilled by: STORY-011

## Role-Based Access and Security

### REQ-036 — Functional · must

The system must define security roles with field-level permissions.

Fulfilled by: STORY-019

### REQ-038 — Functional · must

The system must limit available statuses for external users based on workflows.

Fulfilled by: STORY-020

### REQ-051 — Functional · must

The system must support role-based access control for sensitive actions.

Fulfilled by: STORY-028

## Search and Document Management

### REQ-009 — Functional · must

The system must allow users to search for various documents such as applications, grants, payments, and reports using appropriate filters.

Fulfilled by: STORY-001

### REQ-010 — Functional · must

The system must allow users to initiate and manage different types of documents including project programming, grants, RFQs, RFPs, contracts, and compliance documents.

Fulfilled by: STORY-001

### REQ-012 — Functional · must

The system must allow for concurrent and multi-tier reviews of documents.

Fulfilled by: STORY-003

### REQ-013 — Functional · must

The system must allow users to create tasks for document building and assign them to others.

Fulfilled by: STORY-004

## Workflow and Approval Processes

### REQ-011 — Functional · must

The system must allow for unique workflow and approval processes for each document type.

Fulfilled by: STORY-002

### REQ-014 — Functional · must

The system must route documents for electronic signatures.

Fulfilled by: STORY-005

### REQ-015 — Functional · must

The system must ensure all existing information is carried forward into generated documents.

Fulfilled by: STORY-014

### REQ-017 — Functional · must

The system must allow automated document generation with editable content areas for user adjustments.

Fulfilled by: STORY-006

### REQ-026 — Functional · must

The system must allow for amendment processes of agreements/contracts wherever applicable.

Fulfilled by: STORY-017

### REQ-042 — Functional · must

The system must record the history of document modifications with date, time, and user details.

Fulfilled by: STORY-021

### REQ-043 — Functional · must

The system must record the history of document versions with updates, date, time, and user details.

Fulfilled by: STORY-021
