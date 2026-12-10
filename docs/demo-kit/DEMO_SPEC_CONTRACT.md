# demo-spec.json: the contract

`demo/index.html` is an engine. It contains nothing about any project and draws whatever
`demo/demo-spec.json` describes. To change the demo, change the spec. Never edit the engine.

The scaffold (`scaffold-demo-spec.mjs`, with `scaffold-demo-events.mjs` and
`scaffold-shape-to-screens.mjs` beside it) writes a first
spec from the plan and the data model. The builder's agent refines it. This file says what each
part means, and *What the pictures need* at the end says what the engine requires before it will
draw one.

## Top level

| Key | What it is |
|---|---|
| `schema_version` | **`2`.** Not 1. The renderer validates against this contract and REFUSES any other value, so a spec at version 1 renders nothing and cannot be published. |
| `environment` | One of `demo`, `sandbox`, `simulation`. **`production` is not a permitted value**, which is the point: a simulated screen can never claim to be the real system. |
| `events` | **Required.** The trust-and-work timeline, one entry per action. See *Events* below. An empty array is valid and means "this build performs no actions yet"; omitting the key is not. |
| `source` | Where the demo came from: `project`, `plan_version`, `plan_sha256`, `generated_at` (all copied from `.colaberry/manifest.json`), `seed`, `inputs`, and `refined` (false from the scaffold; set true once a person or agent has shaped the scenario). The banner shows the plan version and hash, so a demo built from an old plan is visible as one.  `kit_version` is the content hash of the kit that drew the spec: it answers which engine a demo came from, which otherwise has to be reconstructed from timestamps. |
| `app` | `name`, `descriptor`, `accent` (one hex color, a shorthand for the accent token), `persona` `{name, role}` (who the home screen is for), `clock` (the one moment the sample is set in), `command_center_href`, `log` (which entity records activity, see Actions), `operating_model`, `attention_model`, `register` and `design` (all below). |
| `nav` | Groups of `{screen, label, icon, badge?}`. `badge` is `{entity, where, tone?, suffix?}` and is a live count, never a typed number. Icons: `home calendar check grid people list doc shield flow`. |
| `screens` | The screens, by id. Ids are lower-case letters, digits and hyphens: they are the address after `#`. |
| `entities` | The sample data, by key. One per data-model table the demo shows. |
| `agents` | From `plan.agents`: `name`, `purpose`, `trigger`, `autonomy`, `stops_when`, `screen`. |
| `people` | `{role, decides[], screen?}`: the decisions the plan keeps for a person. |
| `guardrails` | From the plan's SAFE requirements: `id`, `statement`, and `shown_as`, one sentence naming where in the sample the guardrail visibly holds. |
| `systems` | From `plan.derived.systems`. Always drawn as simulated. |
| `coverage` | One row per story: `{story, title, screen, label}` or `{story, title, screen: null, note}`. |

## Events

The timeline is what makes this a TRUST demo rather than a product tour. Each entry is one
action, and every field exists because a viewer would otherwise have to take something on faith.

| Key | What it is |
|---|---|
| `event_id` | Unique within the spec. |
| `occurred_at` | ISO-8601. Derived from the plan's sync time, never from a clock read, so the same plan gives the same timeline. |
| `work_id` | The piece of work this action belongs to, so several actions on one item group together. **It names a ROW: the `id` of a row in `entities`, written exactly as the row writes it.** Never `"<table>-<id>"`, never a story id. The timeline groups by this and looks the id up among the rows to label a lane, so an id that matches nothing leaves every lane headed by a code. Trace an action back to the plan through `event_id` and `evidence_refs` instead. |
| `trace_id` | The thread through a whole chain of actions. |
| `parent_event_id` | The action that caused this one, or `null` for the first. This is the CAUSAL field: a timeline that cannot say what caused what is a list, not a trace. |
| `actor` | `{type, id, label, verified}`. `type` is `agent`, `human` or `system`: a structured identity, not a flat "who". `id` is stable, so two actions by the same agent are provably the same agent. **`verified` is `false` in every demo**, because a demo can verify no identity and must say so rather than implying a guarantee it does not have. |
| `human_owner_id` | The accountable person. Required **even when the actor is a human**, so accountability is never ambiguous. |
| `action` | What was done, in the product's words. |
| `status` | The full lifecycle: `proposed`, `queued`, `executing`, `succeeded`, `failed`, `canceled`, `reverted`. A timeline where everything succeeded teaches a viewer that the system always works, which is the one thing no system does, so the scaffold fails every third action and reverts every fifth. |
| `risk_level` | `low`, `medium`, `high`. |
| `autonomy_tier` | `A0` to `A4`, and it is attached to the ACTION, never to an agent as a personality trait. The same agent may act at different tiers. |
| `reason_summary` | Why, in one line. Narrative, and explicitly **not** audit truth on its own: that is what the two reference lists below are for. |
| `evidence_refs` | What the action was based on. |
| `policy_refs` | The stated rules it is answerable to. The scaffold uses the requirements the story fulfills, which come from the plan rather than from the tool. |
| `approval` | `{required, status, assigned_to}`, where status is `pending`, `granted`, `denied` or `not_required`. |
| `side_effects` | What changed outside the system. A failed action usually has none, and saying so is the claim. |
| `reversible` | Whether it can be undone. |
| `recovery_ref` | Where to undo it, or `null`. A `reverted` action without one is a dead end. |
| `environment` | Same permitted set as the top level. |

## Entities

```json
"gap": {
  "label": "Gap", "plural": "Gaps", "table": "gap",
  "title": "{office} · {shift}",
  "status": "status",
  "columns": ["hours", "status", "progress"],
  "fields": [ ... ],
  "actions": [ ... ],
  "rows": [ { "id": "b1120", "office": "b", "status": "open" } ]
}
```

- `window` is OPTIONAL: `{"from": "<field key>", "to": "<field key>", "label": "replies due"}`. A
  waiting period INSIDE the work, drawn under the bar on the timeline: solid while it ran,
  dashed once it is past. Both ends must name time fields this entity declares, and the window
  is drawn only on rows where both resolve. It is declared and never inferred, because a window
  guessed from the shape of the data is a deadline nobody agreed to. A spec without one renders
  exactly as it always did.
- `title` is a field key, or a template with `{field}` slots. Ref fields resolve to the title of the row they point at.
- `rows[].id` is lower-case letters and digits. The record's address is `#<entity>-<id>`.
- Every entity gets a detail page automatically: its facts, plus every row elsewhere that points at it.

### Field types

| `type` | Draws as | Extra keys |
|---|---|---|
| `text`, `date`, `time`, `datetime` | The value as written. Dates and times are display strings. | `empty` |
| `number` | Number with `unit`. Carrying a `max` or `target` makes it a measured number: the engine draws it as a meter and prints the limit beside the value. | `unit`, `max`, `target`, `warn` |
| `enum` | A pill. | `labels` (value → words), `tones` (value → `ok`, `attention`, `strong`) |
| `ref` | A link to that row's detail page. | `ref` (entity key), `empty` |
| `meter` | A bar against `max`. Turns to the attention colour above `max`, or at `warn`. | `max`, `warn`, `unit` |
| `money` | An amount with its `currency`, grouped with thousands separators, so a figure can be checked at a glance. A `max` makes it a measured amount, drawn against its limit like a meter. In your data model write `money` and name the currency in the note (`USD, no more than 5000 per job`). | `currency` (three letters), `max`, `warn` |
| `geo` | A place, as text. **Not a map.** Nothing here draws coordinates, and a map built from a place name would be geography the engine invented. The kind exists so a dispatch business can state WHERE its work is and have the claim believed. | `empty` |
| `bool` | Yes or No. | |
| `who` | An Agent or Person chip. Value `agent` or `human`. | |
| `private` | A lock and `shown_as`. **The row holds no value for this field.** Use it for anything the data model marks RESTRICTED. | `shown_as` |

## Screens

| `type` | What it is | Keys |
|---|---|---|
| `home` | The landing screen. | `title`, `subtitle`, `blocks[]`: `counts` (`items[]` of `{label, hint, entity, where, to, tone}`), `queue` (`queue`: a queue screen id, `limit`), `list` (`title, entity, where, columns, limit, more`), `feed` (`title, feed`: a feed screen id, `limit`, `note`). |
| `list` | A table of one entity; each row opens its detail. | `entity`, `columns`, `filter` (a field key: one chip per value), `where`, `note` |
| `queue` | Work an agent prepared that a person must release. | `entity`, `pending` (a `where`), `card_title`, `summary` (templates), `facts[]`, `actions[]`, `rule` (the guardrail text), `columns` (for the Decided table) |
| `feed` | The activity log. | `entity`, `time`, `actor`, `kind` (a `who` field), `text`, `link` (a ref field) |
| `roster` | Who does what: agents on one side, people on the other. Reads `agents` and `people`. | |
| `rules` | Coverage, guardrails, connections and the provenance of the demo. | |
| `board` | Work in the stages it moves through: one column per stage, one card per record. For a business whose question is "where is everything stuck" rather than "what are the records". | `entity`, `stages` (an **enum** field key; its `values` are the columns, in their declared order, with that field's own `labels` and `tones`), `facts[]` (up to three shown under each card title), `card_title` (a template), `where` |
| `monitor` | One measure against the limit the business stated: what is over or approaching it, worst first, then everything within it. For a business whose question is "what is about to go wrong and how much room is left". | `entity`, `measure` (a **meter** field key, which means the data model stated a ceiling for it; a `number` has no line to cross and falls back to a list), `columns[]`, `where` |
| `ledger` | Two records of the same truth, with the rows that do not line up first. For a business whose question is "which of these has nobody matched". The match is the ref itself: anything cleverer would be the engine deciding what agreement means for a business it knows nothing about. | `entity` (this side), `against` (the other entity), `via` (the **ref** field ON `against` that points back at `entity`), `columns[]`, `where` |
| `casefile` | One subject, opened: its facts, everything that points at it, and the log as what happened, with a way across to the other cases. For a business whose question is "where has this one got to" rather than "what are the cases". It is the record page the engine already draws, routed to rather than redrawn. | `entity`, `subject` (an id; the first row otherwise), `where` |

Every screen may carry `from` (story ids) and `release`; they are printed under the title so a
reviewer can trace a screen back to the plan.

`where` is an object of `field: value` or `field: [values]`. All must match.

## How the demo gets its LOOK: `attention_model`, `register`, `design`, `accent`

Until 4 Dec 2026 this document said accent was "the only brand lever", and that was true when it
was written. It is no longer. Four fields now decide how a demo looks, and they are listed here
in the order they beat each other.

| Field | What it decides | Who states it |
|---|---|---|
| `app.design` | Any of the engine's design tokens, directly. Beats everything below it and drops BOTH inferred layers whole, because a half-dressed room is one nobody designed. | The business |
| `app.accent` | Shorthand for the accent token alone. Survives an inferred room, so a brand mark is never overruled by an inference. | The business |
| `app.register` | WHAT TRADE this is: `clinical`, `civic`, `industrial`, `financial`, `legal`, `logistics`, `hospitality`, `field`. Sets both typefaces, the accent family and the chart series. | Stated, or DERIVED from the spec's own nouns |
| `app.attention_model` | HOW THE WORK IS WATCHED: `wallboard`, `gate`, `ledger`, `companion`, `sentinel`, `chronicle`. Sets the surfaces, text weights, status tones and chart grid. | Stated, or DERIVED from the event stream |

**Neither inferred field is a guess.** An attention model is reachable only when every signal its
rule requires is recomputed TRUE from the events. A register is reachable only at two distinct
markers across two distinct evidence sources. A spec that earns neither renders the engine's own
look, which is a real answer rather than a gap.

### Stating an attention model

```json
"attention_model": {
  "kind": "gate",
  "why": "Dispatchers release every shift before it goes out.",
  "evidence": ["approvals_present", "agents_stop", "approvals_dominant"]
}
```

`why` is one sentence in the language of the business. `evidence` cites signals, and **every
signal the rule requires is recomputed and must be true whether or not the claim thought to cite
it.** Citing a signal that is false, or omitting one the rule requires, refuses the spec.

### Tempo and stakes: what the design can say besides color

Until 5 Dec 2026 a design could only say what a demo was COLORED and SET in. Thirty-three tokens
now, and the last five are the ones a recolor cannot reach:

| Token | Kind | Default | What it governs |
|---|---|---|---|
| `row-pad` | length, `0px` to `59px` | `13px` | the vertical rhythm of a repeated row |
| `card-pad` | length, `0px` to `59px` | `20px` | the inset of a card, a column head and the page |
| `stack-gap` | length, `0px` to `59px` | `22px` | the air between stacked blocks |
| `measure` | measure, `30ch` to `119ch` | `68ch` | how wide prose is allowed to run |
| `motion` | duration, `0s` to `2s` | `.12s` | the engine's one transition |

**Why these exist.** A dispatch wallboard and an audit ledger are not two palettes. One is read
across a room while things move; the other is read closely while nothing does. Spacing and
duration carry that distinction and no amount of recoloring does.

**Why lengths and not a scale.** A `--density: 1.4` multiplier would be one token instead of four
and a worse contract: it means nothing a reader can check, it cannot be validated beyond "is a
number", and it would make every spacing in the engine depend on arithmetic a spec influences.
Four named lengths each say what they govern and each can be measured off a rendered page with a
ruler, which is what makes a design claim arguable instead of decorative.

**What the grammar refuses, and why it is this narrow.** Each value is substituted into the
stylesheet wherever `var()` names it, so each is an injection surface before it is a feature. No
function call, because `url()` inside a custom property is how a property stops being inert. No
whitespace, because a value with a space can carry a second value. No semicolon and no brace,
because those end a declaration and open a rule. The bounds are not decoration either: 400px of
padding or a 9ch measure is a broken page rather than a design decision, and refusing it here
means a spec that got its units wrong cannot make the engine unreadable.

**A reader's preference still wins.** The transition stays inside
`@media (prefers-reduced-motion: no-preference)`, which is in the stylesheet where no token value
can reach past it. A spec chooses how slowly this engine moves; it cannot force motion on somebody
who asked for none.

**Defaults are today's values, exactly.** Every one of the fourteen declarations now reading a
token had that token's default as its literal value beforehand, so a demo that states nothing
renders byte for byte as it did. Declarations sitting at other values were left alone rather than
rounded to fit, because a rewire whose default differed would be a redesign smuggled in as
plumbing.

### MIGRATION NOTE, 5 Dec 2026: three rules gained a requirement

Measured on the five published demos: every event in all five carried an approval object, so
`approvals_present` was true 5 times out of 5 and carried no information. `gate` required only
that signal and `agents_stop`, so every demo in production chose `gate` and the look never
varied. Three rules were tightened against proportion rather than mere presence:

| Rule | Gained | Meaning |
|---|---|---|
| `gate` | `approvals_dominant` | at least a third of events REQUIRE approval |
| `companion` | `human_shares_the_work` | at least a third of actions are taken by a human |
| `ledger` | `irreversible_and_recoverable` | something cannot be undone AND a recovery is documented |

**If your spec STATES one of those three kinds, re-check it.** A claim that was valid before this
change is refused now if the business does not meet the new requirement, because requirements are
enforced regardless of what the claim cites. No spec in production stated a claim when this
shipped, so nothing broke; a spec written against the older contract may still need updating.

**The rule going forward: no rule gains a requirement without a note in this table.**

## `app.operating_model`: how this business runs, and the proof

Optional and additive. A spec without it renders exactly as it always did.

Its purpose is to stop every demo coming out as the same app with different nouns. Before it,
the generator emitted a fixed skeleton, Today plus a table per entity plus Approvals plus
Activity plus Who does what plus Rules, whatever the business was, so a dispatch operation, a
clinic and a loan book all looked alike.

```json
"operating_model": {
  "kind": "coverage",
  "why": "Every open shift has a start time and must be filled by a hygienist before it.",
  "evidence": [
    { "entity": "gap", "field": "starts_at" },
    { "entity": "gap", "field": "office" },
    { "entity": "hygienist" }
  ]
}
```

| `kind` | How the business runs | Evidence it has to show |
|---|---|---|
| `queue` | Work arrives prepared and waits for a person to release or refuse it. | an enum field |
| `pipeline` | Each item moves through named stages; the question is where things are stuck. | an enum field |
| `coverage` | Demand lands on a calendar and has to be met by people before it is too late. | a date or datetime, a ref or text pointing at who or where, across 2 entities |
| `dispatch` | Jobs have a place and a time, and resources move between them. | a date or datetime, a ref or text, across 2 entities |
| `casefile` | One subject gathers documents, events and decisions over its life. | a ref, a date or datetime, across 2 entities |
| `reconciliation` | Two records of the same truth must agree; the exceptions are the work. | a ref, across 2 entities |
| `monitor` | Signals run continuously against thresholds, and breaches raise the alarm. | a number or meter, and a date or datetime |
| `catalog` | Records are browsed and maintained; there is no flow through them. | any resolving citation |

**The rule that makes this honest: a claim is paid for with evidence the spec already carries.**
`validateOperatingModel` in `demoShape/operatingModel.ts` resolves every citation against the
spec's own entities and fields and refuses the claim if any of them does not exist, if the
evidence spans too few records, or if the field kinds the model requires are missing. So a
proposer may choose the shape but may not invent it: claiming `dispatch` for records that carry
no time is rejected with the reason, rather than rendering a map of nothing.

The vocabulary is closed. An unknown `kind` is a contract violation, not a shrug, because the
engine has no archetype for it and would otherwise fall back to tables, which is the defect this
field exists to end. Adding a kind means adding its evidence rule and its archetype together.

### Where the scaffold gets it, and what it does with it

Two places, checked in this order:

1. `operating_model` at the top level of `.colaberry/plan.json`, or under `derived`, when the
   platform has already named the shape.
2. `command-center/operating-model.json`, a file of its own holding the same three fields. **This
   is the one to write if you are the agent building this demo.** Do not state the shape by
   editing `.colaberry/plan.json`: that file belongs to the platform, and the moment your copy
   stops matching what was last written there, the plan sync treats it as yours and never updates
   it again. One shaped demo is not worth every future plan change.

Both are held to the same proof. `scaffold-demo-spec.mjs` reads whichever it finds, checks it, and
then builds the screens around it: the lead screen becomes the one a person in that business would actually open, and
the navigation groups get named after the work rather than Work, Records and System.

| Stated `kind` | What the demo opens on |
|---|---|
| `coverage`, `dispatch` | the schedule, grouped by where the work is |
| `pipeline` | the board, one column per stage |
| `queue` | Approvals, the work waiting on a person |
| `monitor` | the monitor: what is past the line, worst first, each measured against its limit |
| `casefile` | the case file: one case opened, with a way across to the others |
| `reconciliation` | the ledger: what has not been matched, then what has |
| `catalog` | the records, because browsing them IS the shape, not a fallback |

Three things worth knowing before you rely on it:

- **State nothing and nothing changes.** The old skeleton still runs, Today still leads, and the
  tool prints `shape: NOT applied` with the reason. That line is deliberate: a demo that fell
  back to tables must be tellable from one that was meant to be tables.
- **The scaffold checks the claim against your own data model** and refuses it if the kind is
  unknown, the reason is missing, or the evidence names a table or field you do not have. It
  does not re-check which field kinds each model needs; `validateOperatingModel` owns that and
  runs when the demo is published.
- **A refused claim is not emitted.** `app.operating_model` appears in the spec only when the
  screens were actually built from it, so a demo can never claim a shape it is not in.
- **Where the DATA is the limit, it says so** on stdout as a `shape note`. Only `dispatch` has
  one left: a map needs coordinates, and no data model here can state them, so it leads with the
  schedule grouped by where the work is. That is a statement about what this data knows, not a
  promise of work to come.

## The cover story: there is NO field for it, and that is deliberate

Every demo now opens with a short paragraph telling what happened in it: what arrived, what a
person decided, and what went wrong and what happened next. You do not write it and there is no
field to put it in. The engine derives it from `events`, and a spec that states a story is a spec
with an undeclared key, which the contract refuses like any other.

Three reasons, in order of how much they matter.

1. **A stated story is an unproven claim, and it is the most persuasive claim on the page.**
   `attention_model` and `register` both arrived as prose and both now have to be re-derived from
   the spec's own content before the engine will act on them. A paragraph a reader believes
   outright gets the strictest treatment, not an exemption for being prose.
2. **Derived reaches the demos that already exist.** Five are published with frozen specs. A
   field would have reached none of them without regeneration and a fresh approval of a link
   somebody already shared. The engine is composed at build time and reads the spec at load, so a
   derived cover arrives on all five the moment the engine ships.
3. **A number in prose has to be recountable.** Every figure the paragraph states is recorded
   with a locator, the finished text is re-read and any numeral no figure accounts for makes the
   engine print no cover at all. You cannot get that property from a sentence somebody typed.

**What you control is the EVENTS.** A stream with four or more events, carrying at least two of
the three beats, gets a cover. One with less gets none, and that is the correct outcome rather
than a bug to work around: there is no story in two events, and the engine will not pretend
otherwise. So if a demo's cover is thinner than the business deserves, the fix is a fuller event
stream, which is the same fix that makes every other visual on the page better.

Figures the cover can state, and nothing else: distinct `work_id` count, agent actions (actor
type `agent` with status `succeeded`, `executing` or `queued`), the span in whole days from
`occurred_at`, actions where `approval.required` is true, and the `granted`, `denied` and
`pending` counts, plus actions with status `failed` or `reverted` and how many of those carry a
`recovery_ref`.

## Actions

The only thing that changes state. On a queue screen or on an entity (shown on its detail page).

```json
{ "label": "Approve overtime", "tone": "primary",
  "when": { "decision": "pending" },
  "set": { "decision": "approved", "decided_by": "{persona}" },
  "also": [ { "entity": "shift_offer", "where": { "gap": "{gap}", "hygienist": "{hygienist}" }, "set": { "response": "waiting" } } ],
  "log": "Approved overtime for {hygienist}.",
  "toast": "Overtime approved. {hygienist} is texted in the next wave." }
```

- `set` changes the row. `also` changes rows elsewhere; a `where` value written `{field}` means "the same value as this row's field".
- `log` adds a line to `app.log.entity`, signed by the persona as a person. This is how the demo shows a human decision next to the agents' work.
- Nothing is saved. **Reset demo** restores the starting sample.

## Rules the sample must keep

1. One moment in time. Every row agrees with it.
2. Counts are `where` clauses, never typed totals.
3. Every guardrail in the plan holds in the rows, and `shown_as` says where.
4. `private` fields have no value anywhere in the file.
5. People are fictional: invented names, `555-01xx` numbers, `@example.com` addresses.
6. `coverage` has a row for every story in the plan.
7. Two time fields of the same type, in declaration order, are a span: the second is never
   earlier than the first. A shift from 9:00 AM to 8:00 AM draws a bar that ends to the left of
   where it starts.

## What the pictures need

The engine knows nothing about your domain, so it cannot be told to chart something. It reads the
SHAPE of this file and draws what the shape supports; where the shape supports nothing, it keeps
the table, which is correct and reads like a database. Each picture and its one precondition:

| Picture | Appears when |
|---|---|
| Timeline of the work | The work's rows carry two time fields OF THE SAME TYPE (`starts_at`/`ends_at`), on at least two rows. Failing that, four or more events across two or more `work_id`s. |
| A waiting period inside it | The work's entity declares `window` and both of its ends resolve on at least one row. |
| Meter against a target | A `number` or `meter` field states a `max` or `target`. Add a `unit` so the value and the limit read as the same thing. |
| Path of steps | Two or more events share one `work_id` and are linked by `parent_event_id`. |
| Funnel | A table with a `ref` to the work table and a status enum whose stage counts are not all equal. |
| Status tiles | An enum field, with `tones` so the states that matter are visible in a grey column. |
| Who did what | Events whose `actor` varies. A timeline of agents alone cannot show a person in the loop. |
| Comparison bars | A plain `number` (no stated ceiling) filled on three or more rows. |
| Quoted text | A text value longer than about 120 characters, which is quoted rather than squeezed into a cell. |

**Dates and times are read against the demo's own day.** The display strings this contract asks
for ("8:30 AM", "Nov 25") carry no year, so the engine anchors them to the day of the spec's
latest event, falling back to `source.generated_at`. That is sound because the sample is one
moment by rule 1. A spec with neither cannot place a bare clock at all, and refuses the timeline
rather than inventing a day for it.
