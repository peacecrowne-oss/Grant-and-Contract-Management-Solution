# STORY-900 — Build your connected demo

As a builder, I want a clickable preview of the finished application filled with sample data, so that anyone can see what I am building before it is built.

**Release:** ahead of the plan — right after the Command Center, before your own stories
**Owner:** you, with Claude Code
**Blocked by:** STORY-000 — the demo takes its data shape from the Command Center's data model

## The requirement this satisfies

None of yours, and that is deliberate. Like the Command Center, the demo is not part of your
system. The Command Center is the window onto what exists; the demo is the picture of what
will. It has no row in `docs/TRACEABILITY.md`.

## Read this first
Your Command Center shows what is TRUE about this project today. This story builds the other half: a clickable preview of what the FINISHED application will look like, filled with sample data, so you can show someone the destination before you have built the road.
It lives in `demo/`, apart from the Command Center, and every screen says it is sample data. Keep it that way. The Command Center must never show a made-up number as its own; the demo is made of nothing else. They link to each other and share nothing.
If some of the demo is already built, this brief repairs it rather than replacing it. Step 1 finds out how much is there, and you only build what is missing.

## Step 1 — take stock before you change a single line
- Read `.colaberry/plan.json`, `.colaberry/manifest.json` and `command-center/data-model.json`. Read `docs/demo-kit/DEMO_SPEC_CONTRACT.md`, which says what every field of the demo spec means.
- **If `command-center/data-model.json` does not exist, STOP.** The sample data takes its shape from the data model, and the data model is the last tab of the Command Center. Tell me STORY-000 is not finished; do not invent tables.
- If `demo/demo-spec.json` already exists, read it and compare its `source.plan_sha256` with the manifest. Tell me whether the demo was built from the current plan or an older one, which screens exist, and what you propose to do. Then wait for me.

## Step 1b — name how this business runs
This is the one judgement the floor cannot make for you, and it decides what the demo looks like. Every demo used to open on a Today page of tiles with a table per table, whatever the business was, so a dispatch operation, a dental practice and a loan book all came out as the same app with different nouns. What stops that is you saying what SHAPE the work has.
- Read the `app.operating_model` section of `docs/demo-kit/DEMO_SPEC_CONTRACT.md`. It lists the eight kinds you may choose from and what each one has to be able to show.
- Choose the ONE kind this business runs on. Not the one that sounds closest to the words in the plan: the one that answers the question a person here opens the app to ask. A coverage business asks what is still uncovered and how long is left. A pipeline business asks where everything is stuck. A queue business asks what is waiting on me.
- Write it to `command-center/operating-model.json`: the `kind`, one sentence of `why` in the language of the business, and `evidence` citing the fields that make it true, spelled exactly as the data model spells them.
- **You may choose the shape. You may not invent it.** The scaffold resolves every citation against the data model and refuses a claim that names a field you do not have, or a kind those fields cannot support. If it refuses, it tells you why and leads with Today instead. A refused claim is a wrong answer, not bad luck: read the reason and either cite the right fields or choose the kind the data actually supports.
- Never cite a field the data model marks RESTRICTED. It shows no value in a demo, so it cannot be the proof of anything.
- If no kind honestly fits, write no file and say so. A demo that leads with the records and says why is better than one shaped like a calendar with nothing on a clock.

## Step 2 — lay the floor (two commands, no judgement)
The platform ships the parts that must be right. Use them; do not rewrite them.
```
mkdir -p demo
cp docs/demo-kit/index.html demo/index.html
node docs/demo-kit/scaffold-demo-spec.mjs --repo . --out demo/demo-spec.json
```
`demo/index.html` is the engine. It draws whatever `demo/demo-spec.json` describes and contains nothing about this project, so **you never edit it**. The scaffold reads the plan and the data model and writes a first spec, SHAPED BY THE KIND YOU NAMED: the lead screen a person in this business would actually open, then a screen per table, navigation, an approval queue for every agent that may not act alone, the agent and person roster, the guardrails, and seeded sample rows. It is correct and connected, and it reads like a database. Step 3 is where it becomes a product.
- Skip the scaffold if `demo/demo-spec.json` exists and `source.refined` is true: running it again would overwrite refined work. Repair that file in place instead.

## Step 3 — turn the floor into one believable day
Edit `demo/demo-spec.json` only. When you are done set `source.refined` to true.
- **Pick one moment.** One person, one day, one time of day, with something in flight: a thing just finished, a thing in progress, and a decision waiting on a person. Every row on every screen must be consistent with that moment. If a row says a gap is open, nobody has filled it.
- **Pick the person the home screen is for** from the roles below, and write the home screen for the first thing they need to know when they open it.
- **Name things the way that person would.** Screen titles, column labels and status words come from the stories and requirements, not from table names. "Gaps", not "gap". "Waiting on Dana", not "pending".
- **Never type a total.** A count on a tile is a `where` over the rows, so it is always right and it changes when someone clicks. If you want a tile to say 3, there must be three rows.
- **Keep the navigation short.** A table a person would go looking for gets a place in it. A join table does not; it is reached from the record it belongs to.
- **Make one decision ripple.** The approval a person gives must change something somewhere else (the `also` field): the held row is released, the badge clears, the log gains a line signed by a person.
- **Sample people are fictional.** Invented names, `555-01xx` phone numbers, `@example.com` addresses. No real customer, employee or company of yours or anyone else's.
- **Fill in `coverage`:** one row per story in the plan, pointing at the screen that shows it, or saying in a sentence why nothing does. An honest "not shown" passes; a missing row does not.

## Step 3b: give the engine something to draw
The engine chooses what each screen draws from the shape of your spec, with no idea what your project is about. It draws a timeline of the work, meters against their targets, a funnel, the path a piece of work took, a breakdown by status, and who did what. It never invents a value to make a picture, so each one appears only if the spec carries what it needs, and otherwise the table stays. These rules are the difference between a demo that looks like an application and one that looks like a database.
- **`work_id` names a ROW, not a story.** Every event belongs to one piece of work in the sample: a gap, an order, a document. Write the row's own id, exactly as it appears in `entities.<table>.rows[].id`. Never `"<table>-<id>"`, never a story id. This is what lets the timeline label a lane with the work it is about instead of a code.
- **Give a piece of work its own start and end**, as two fields of the SAME type: `starts_at` and `ends_at` both `time`, or `opened_on` and `closed_on` both `date`. Those two become the bar on the timeline. A date paired with a start time draws a bar from midnight, which is a true picture of nothing. Display strings are fine ("8:30 AM", "Nov 25"): the demo has one day, and the engine reads them against it.
- **Declare the waiting period, if your work has one.** An entity may carry `window: {from, to, label}` naming two of its own time fields: the stretch inside the work when something was awaited, like a reply window or a cut-off. The timeline draws it under the bar, solid while it ran and dashed once it is past, which is how a reader sees a promise that is still open against one already missed. Declare it only where your plan states one; a deadline nobody agreed to is worse than no line at all.
- **Say what a number is measured against.** A number field with a `max` (or `target`) and a `unit` is drawn as a meter with its limit marked, so "85 min against 30 min" reads as over at a glance. Put the limit in only when the plan or the data model states one. Inventing a target to get a nicer picture is inventing data.
- **Make the sample reach the lines your spec draws.** Wherever a field states a `max` or `target`, the sample rows must include at least one that is OVER it and one close to it. A set of rows where everything sits comfortably inside every limit is the one sample that teaches a reader nothing: the summary band drops its "how many are late" figure, the funnel loses nothing at any stage, and the page reads as a screenshot of a quiet morning. This is NOT permission to invent a limit, and the rule above still holds: the ceiling comes from the plan or the data model or it is left out. It is the SAMPLE that is simulated, and a simulation in which nothing ever goes wrong is not a demonstration of a system whose whole purpose is to catch what does.
- **Give each enum value that means good or bad a tone** in `tones`: `ok`, `attention`, or `strong` for the state that matters most. A neutral middle state ("offered", "in review") keeps none, because there is no neutral tone and the absence is what grey means. Status is the one thing a reader scans for, so order `values` the way the work actually moves, earliest state first: that order is what the funnel and the pills read.
- **Several actions per piece of work, linked by cause.** Each event's `parent_event_id` is the action that caused it, inside the same `work_id`. Three or four linked actions on one item is what draws the path of steps and what puts more than one mark on a lane. One event per story, all with different `work_id`s, draws neither.
- **Set `app.command_center_href`.** It is the one link out of the demo, and without it a reader who wants to know what is actually true about this project has nowhere to go from here. The demo is the fiction and the Command Center is the record; they are only worth anything side by side. A visual audit of the first real demo found this missing on all ten of its screens.
- **Let a person act in the timeline, not only agents.** Where your plan keeps a decision for a human, the release is its own event with `actor.type: "human"`, `autonomy_tier: "A0"`, and the agent's action as its child. The demo's whole claim is that a person is in the loop; a timeline in which only agents appear says the opposite.

## Your project
**TxDOT Grant and Contract Management Solution.** A system to streamline the management of grants, contracts, and related documents for TxDOT.

### Screens the plan promises
Each of these stories gives a person something to open. Each needs a screen, or a row in `coverage` saying why it has none.
- **STORY-001** Search and Initiate Documents — Document Management (action: search and initiate), release r0
- **STORY-002** Implement Document Workflows — Workflow Management (action: manage workflows), release r0
- **STORY-003** Concurrent and Multi-Tier Reviews — Review Management (action: conduct reviews), release r0
- **STORY-004** Task Assignment for Document Building — Task Management (action: assign tasks), release r0
- **STORY-005** Electronic Signature Routing — Signature Management (action: route for signature), release r2
- **STORY-006** Automated Document Generation — Document Generation (action: generate documents), release r2
- **STORY-007** Submit Application Forms — Application Management (action: submit forms), release r2
- **STORY-008** Add Notes for Collaboration — Collaboration Management (action: add notes), release r2
- **STORY-009** Communication Tool for Alerts and Notifications — Communication Management (action: send alerts), release r2
- **STORY-010** Dynamic Reporting Capabilities — Reporting Management (action: generate reports), release r2
- **STORY-011** Role-Based Dashboards — Dashboard Management (action: view dashboard), release r2
- **STORY-012** Process Payment Requests via PeopleSoft — Payment Processing (action: process), release r2
- **STORY-014** Ensure Information Carry Forward in Document Generation — Document Generation (action: generate), release r0
- **STORY-015** Add Budget Summaries to Project Application Forms — Project Application (action: add_budget_summary), release r2
- **STORY-016** Upload and Attach Supporting Documents to Application Forms — Application Form (action: upload_document), release r2
- **STORY-017** Amend Agreements and Contracts — Agreement Management (action: amend), release r2
- **STORY-018** Generate and Export Invoice Forms — Invoice Management (action: generate_export), release r2
- **STORY-019** Define Security Roles with Field-Level Permissions — Admin dashboard (action: define security roles), release r2
- **STORY-020** Limit Available Statuses for External Users — Admin dashboard (action: configure statuses), release r2
- **STORY-021** Record History of Document Modifications and Versions — Document History (action: record_history), release r2
- **STORY-022** Manually Set Up Time Frames for Document Submission — Document Submission (action: set_time_frame), release r2
- **STORY-023** Send Alerts for Missing Documents — Alerts Management (action: send_alerts), release r2
- **STORY-024** Track Payments, Reimbursements, and Refunds — Payment Tracking (action: track), release r2
- **STORY-025** Provide Real-Time Insights and Visual Reports — Reporting Dashboard (action: generate_insights), release r2
- **STORY-026** Generate Custom Reports and Export Data — Custom Reports (action: generate_export), release r2
- **STORY-028** Implement Role-Based Access Control — Admin Dashboard (action: Manage Roles), release r0

### Work that happens in the background
These have no screen of their own. They show up as lines in the activity log and as agents on the "Who does what" screen.
- **STORY-013** Support Data Segregation — Data Management
- **STORY-027** Design System for Future Enhancements — System Architecture

### Who does what
Your plan has no scoped agents yet. Show who owns each story instead, and say on the roster screen that the agent team is not scoped.

### What the sample data must never show
Your plan has no SAFE requirement, so there is nothing to show here. Say so on the rules screen.

## Step 4 — connect it to the Command Center, one way
- On the Command Center's Overview tab add one card, "Preview the finished app", linking to `demo/index.html`. A link only. Do not read `demo/demo-spec.json` from any Command Center tab.
- Run `node docs/demo-kit/build-standalone.mjs demo`. It writes `demo/standalone.html`: the whole demo in one file that opens with a double-click and attaches to an email.
- On your project page in the portal, find "Your demo link" and pick your `command-center/data-model.json`. That builds the demo on the platform and gives you one link anybody can open with no login. Unpublishing later takes the link away and keeps the demo, so you can publish the same one again.

## Step 5 — check it the way a stranger would, then tell me
- Open the demo. Click every navigation item, then one row on every list. Nothing may be a dead end.
- Make the decision that is waiting. Confirm something else on screen changed because of it, then press Reset demo.
- Read every guardrail above against the rows. If one is broken, fix the rows, not the guardrail.
- Commit and push. Then tell me in plain language which person and which moment you chose, and which stories are not shown and why.

## Done means
- Given the demo, when demo/index.html is opened, then every screen in its navigation is reachable and every record opens one level down.
- Given any demo screen, when it is shown, then a permanent banner says the data is sample data and names the plan version the demo was built from.
- Given the demo, when any screen renders, then demo/demo-spec.json is committed in this repo and every screen, row and count comes from that file rather than from values typed into the page.
- Given .colaberry/plan.json, when the demo is built, then every story with a workspace has a screen or a stated reason for having none, and every agent and every guardrail in the plan appears in the demo.
- Given the Command Center, when it is opened, then it links to the demo and shows none of the demo's sample values as its own.
- Trust — no sample row breaks a guardrail in the plan, and no restricted field holds a value.
