#!/usr/bin/env node
/*
 * scaffold-demo-spec: read a project's Command Center data and write a first-pass
 * demo-spec.json at schema_version 2: screens, navigation, the Human / Agent split, seeded
 * sample rows, AND the trust-and-work timeline the spec contract requires.
 *
 *   node tools/scaffold-demo-spec.mjs --repo <repo root> [--out demo/demo-spec.json]
 *
 * `scaffold-demo-events.mjs` must sit BESIDE this file: it builds the timeline and is imported
 * by relative path, so moving one without the other stops the tool at its first line.
 *
 * READS (all written by the spine or by STORY-000, never by this tool):
 *   .colaberry/plan.json            requirements, stories, agents, derived roles/systems/guardrails
 *   .colaberry/manifest.json        plan version + hash (stamped on the demo so staleness shows)
 *   command-center/data-model.json  the proposed tables: the shape of the sample data
 *
 * PURE apart from the file reads and the one write: no clock, no network, no Math.random.
 * The sample is seeded from the plan hash, so the same plan always gives the same demo
 * and a reviewer can tell "the plan changed" from "the dice changed".
 *
 * This is the FLOOR, not the finished demo. It is correct and connected but generic.
 * The story prompt has the builder's agent refine it into one believable scenario.
 */
import fs from 'node:fs';
import path from 'node:path';
// Ships beside this file, in the same kit. The timeline is its own job; see its header.
import { buildEvents } from './scaffold-demo-events.mjs';
import { shapeToScreens, SHAPE_KINDS } from './scaffold-shape-to-screens.mjs';
import { KIT_VERSION } from './scaffold-kit-version.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const repo = args.repo || '.';
const out = args.out || path.join(repo, 'demo', 'demo-spec.json');
const read = (p) => JSON.parse(fs.readFileSync(path.join(repo, p), 'utf8'));
const tryRead = (p) => { try { return read(p); } catch { return null; } };

const plan = read('.colaberry/plan.json');
const manifest = tryRead('.colaberry/manifest.json') || {};
const model = tryRead('command-center/data-model.json') || { tables: [] };
const tables = model.tables || [];
const derived = plan.derived || {};
const project = plan.project || {};
const sha = manifest.plan_sha256 || project.plan_sha256 || '';

// ---- seeded randomness -------------------------------------------------------
const seed = parseInt(sha.slice(0, 8), 16) || 1;
let state = seed >>> 0;
const rnd = () => { state = (state + 0x6D2B79F5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const one = (xs) => xs[Math.floor(rnd() * xs.length)];

const FIRST = ['Ana', 'Ben', 'Elena', 'Jo', 'Leah', 'Marcus', 'Priya', 'Sam', 'Tomas', 'Noor', 'Wei', 'Imani', 'Luca', 'Dara'];
const LAST = ['Flores', 'Carter', 'Ruiz', 'Tanaka', 'Brandt', 'Bell', 'Nair', 'Okafor', 'Vega', 'Haddad', 'Chen', 'Mbeki', 'Rossi', 'Quinn'];
const AREAS = ['North side', 'Riverside', 'Old Town', 'East End', 'Hillcrest', 'Lakeview'];
/*
 * A STUDENT build is Colaberry TRAINING, not Colaberry Enterprise. Ali, 2026-11-29.
 *
 * This scaffold runs inside a student's own repository for their capstone, so the demo it
 * writes wears the training brand. The platform's own build runner overrides it: a client on a
 * first sales call is an enterprise reader, and the platform brief tells the agent which accent
 * to set. Two audiences, two defaults, one engine.
 *
 * The value is the training cherry's DEEP step rather than #FB2832, and not by preference:
 * #FB2832 is 3.85:1 on white and fails AA for normal text, which is the whole reason the design
 * system ships `--cherry-deep` at all. `--accent` here colours links and small text as well as
 * buttons, so it has to be the one that reads. #C20E1E is 6.22:1.
 *
 * It used to pick one of six colours off the plan's hash, so a project's palette was decided by
 * a checksum: two builds of the same system came out purple and olive for no reason anyone
 * could name. A student with a real brand to match still sets `app.accent` themselves.
 */
const TRAINING_ACCENT = '#C20E1E';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// The demo's "today" is the day the plan was synced: a fact, not a clock read.
const base = new Date(manifest.generated_at || '2026-01-05T12:00:00Z');
const dayStr = (offset) => { const d = new Date(base.getTime() + offset * 86400000); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`; };
const timeStr = (mins) => { const h = Math.floor(mins / 60), m = mins % 60; return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

const human = (s) => { const t = String(s).replace(/_id$/, '').replace(/_/g, ' ').trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const plural = (s) => (/[^aeiou]y$/.test(s) ? s.slice(0, -1) + 'ies' : /(s|x|ch|sh)$/.test(s) ? s + 'es' : s + 's');
const tableNames = tables.map((t) => t.name);

// ---- tables -> entities ------------------------------------------------------
/*
 * The tone vocabulary.
 *
 * Status is the one thing a reader scans a table for, and a value with no tone is grey. These
 * lists are deliberately wide: the first version knew eleven good words and eight bad ones, so a
 * project whose states were `succeeded` / `failed` got a status column with no colour in it at
 * all, and the engine's pills, tiles and funnels had nothing to emphasise.
 *
 * A value in neither list keeps NO tone, which is the right answer for a neutral middle state
 * ("offered", "in review"): the contract has no neutral token, so neutral is the absence of one.
 */
const OK = /^(filled|approved|yes|connected|closed|done|complete|completed|active|resolved|paid|sent|succeeded|success|verified|accepted|delivered|passed|ready|signed|won|fixed|published|live)$/i;
const ATT = /^(open|pending|waiting|escalated|error|overdue|new|draft|failed|failure|rejected|declined|denied|blocked|expired|canceled|cancelled|stalled|late|unassigned|held|queued|at_risk|breached|lost|missing)$/i;

/**
 * The values an enum declares, from its note.
 *
 * `|` is the documented separator, and a comma-separated list of single words is the form data
 * models are actually written in ("open, offered, filled"). Splitting on a comma only when EVERY
 * part is one word is what keeps prose out of it: "the office this belongs to, nullable" is a
 * sentence with a comma, not two states.
 */
function enumValues(note) {
  const bars = note.split('|').map((v) => v.trim()).filter(Boolean);
  if (bars.length > 1) return bars;
  const commas = note.split(',').map((v) => v.trim()).filter(Boolean);
  if (commas.length > 1 && commas.every((v) => /^[a-z0-9_]+$/i.test(v))) return commas;
  return bars;
}

/*
 * A number is only drawn as a meter when something STATES what it is measured against.
 *
 * "85 min" and "29 min" look alike until the target is beside them, and that was the first real
 * demo's home screen: four tiles of bare numbers. The ceiling is read out of the field's own
 * note, so it comes from the data model the student wrote and reviewed. There is no fallback
 * that guesses one: inventing a target to get a nicer picture is inventing data.
 */
const CEILING = /\b(?:max|maximum|target|limit|cap|budget|no more than|at most|under|<=?)\s*([0-9]+(?:\.[0-9]+)?)\s*([a-z%]{1,9})?/i;
const UNITS = /^(%|pct|percent|min|mins|minute|minutes|hr|hrs|hour|hours|day|days|week|weeks|month|months|sec|secs|second|seconds|mi|km|kg|lb|lbs)$/i;

function fieldOf(table, f) {
  const note = f.note || '';
  const baseDef = { key: f.name, label: human(f.name) };
  if (/RESTRICTED/i.test(note)) return { ...baseDef, type: 'private', shown_as: 'Private. Never shared.' };
  if (f.type === 'ref') {
    const named = tableNames.find((n) => note.split(/[\s,]/)[0] === n) || tableNames.filter((n) => f.name.includes(n)).sort((a, b) => b.length - a.length)[0];
    if (!named) return { ...baseDef, type: 'text' };
    return { ...baseDef, type: 'ref', ref: named, nullable: /null/i.test(note) };
  }
  if (f.type === 'enum') {
    const values = enumValues(note);
    const tones = Object.fromEntries(values.map((v) => [v, OK.test(v) ? 'ok' : ATT.test(v) ? 'attention' : '']).filter(([, t]) => t));
    return { ...baseDef, type: 'enum', values, tones };
  }
  if (f.type === 'boolean') return { ...baseDef, type: 'bool' };
  /*
   * A PLACE and an AMOUNT, the two things the field kinds could not say.
   *
   * `geo` is why dispatch could never have a map: no kind could state a location, so drawing one
   * would have meant inventing geography. This states it. The MAP itself is still not built, and
   * the shape note says so rather than implying otherwise.
   *
   * `money` is an amount with a currency, read from the note when it names one, because 1200 and
   * 1200 are different facts in two currencies. Three capitals only, so a rambling note cannot
   * smuggle prose into a label, and a ceiling if the note states one, which is what lets a budget
   * be drawn against its limit instead of printed as a number.
   */
  if (f.type === 'geo') return { ...baseDef, type: 'geo' };
  if (f.type === 'money') {
    const cur = /\b([A-Z]{3})\b/.exec(note);
    const cap = CEILING.exec(note);
    return {
      ...baseDef,
      type: 'money',
      ...(cur ? { currency: cur[1] } : {}),
      ...(cap ? { max: Number(cap[1]) } : {}),
    };
  }
  if (f.type === 'timestamp') return { ...baseDef, type: 'datetime' };
  if (f.type === 'number') {
    const m = CEILING.exec(note);
    if (!m) return { ...baseDef, type: 'number' };
    const unit = m[2] && UNITS.test(m[2]) ? m[2] : undefined;
    return { ...baseDef, type: 'meter', max: Number(m[1]), ...(unit ? { unit } : {}) };
  }
  if (['date', 'time', 'text'].includes(f.type)) return { ...baseDef, type: f.type };
  return null; // json and anything unknown is not shown
}

const entities = {};
for (const t of tables) {
  const fields = (t.fields || []).filter((f) => f.type !== 'id').map((f) => fieldOf(t, f)).filter(Boolean);
  const isPeople = fields.some((f) => f.key === 'name') && fields.some((f) => /email|mobile|phone/.test(f.key));
  const isLog = /audit|event|log|activity|history/.test(t.name) && fields.some((f) => f.type === 'datetime');
  const refs = fields.filter((f) => f.type === 'ref');
  // A record with no name is titled by what it belongs to and when: "Office B · Nov 20".
  // Prefer a ref to a named place or thing, then a named person, then anything.
  const named = (f) => (tables.find((x) => x.name === f.ref).fields || []).some((x) => x.name === 'name');
  const person = (f) => (tables.find((x) => x.name === f.ref).fields || []).some((x) => /email|mobile|phone/.test(x.name));
  const bestRef = [...refs].sort((a, b) => (named(a) ? (person(a) ? 1 : 0) : 2) - (named(b) ? (person(b) ? 1 : 0) : 2))[0];
  let title = fields.some((f) => f.key === 'name') ? 'name' : null;
  if (!title) {
    /*
     * A record titled `id` is a lane on the timeline labelled "g101".
     *
     * The first version looked for a ref and then a `date` or `datetime`, so a table whose only
     * times were `time` fields, and which pointed at nothing, fell through to the id. That is
     * exactly the shape of a shift: an office and two clock times. A text field is accepted as
     * the subject when there is no ref, and `time` counts as a moment, so the lane reads
     * "North side · 8:00 AM" instead of a code.
     */
    const subject = bestRef || fields.find((f) => f.type === 'text');
    const moment = fields.find((f) => ['date', 'datetime', 'time'].includes(f.type));
    const parts = [subject, moment].filter(Boolean).map((f) => `{${f.key}}`);
    title = parts.length ? parts.join(' · ') : 'id';
  }
  const inTitle = (title.match(/\{(\w+)\}/g) || [title]).map((k) => k.replace(/[{}]/g, ''));
  const status = fields.find((f) => f.type === 'enum' && /status|decision|response|state/.test(f.key)) || fields.find((f) => f.type === 'enum');
  entities[t.name] = {
    label: human(t.name), plural: plural(human(t.name)), table: t.name, purpose: t.purpose, derived_from: t.derived_from || [],
    title, status: status ? status.key : undefined, isPeople, isLog,
    columns: fields.filter((f) => f.type !== 'private' && !inTitle.includes(f.key)).slice(0, 5).map((f) => f.key),
    fields, rows: [],
  };
}

/*
 * A WAITING PERIOD, declared only where the table's own field names state one.
 *
 * The timeline can draw the stretch inside a piece of work when something was awaited: solid
 * while it ran, dashed once it is past. It needs two of the row's own time fields, so the
 * scaffold declares one only when a table carries a deadline-shaped field AND something to
 * measure it from. Both names come from the student's data model, which is the same standard
 * the meter ceilings are held to: nothing invented to earn a picture.
 */
const DUE_FIELD = /(^|_)(due|deadline|expires|expiry|closes|cutoff|cut_off)(_at|_by)?$/i;
const FROM_FIELD = /(^|_)(sent|started|opened|created|received|requested)(_at)?$/i;
function windowFor(e) {
  const timed = e.fields.filter((f) => ['time', 'datetime'].includes(f.type));
  const to = timed.find((f) => DUE_FIELD.test(f.key));
  if (!to) return undefined;
  const from = timed.find((f) => f !== to && FROM_FIELD.test(f.key)) || timed.find((f) => f !== to);
  if (!from) return undefined;
  return { from: from.key, to: to.key, label: human(to.key).toLowerCase() };
}

// ---- sample rows: ids first, so every ref can point at a real row -------------
const agents = plan.agents || [];
const personaName = (() => {
  for (const r of plan.requirements || []) {
    const m = /\b(?:page|notify|alert|ask)\s+([A-Z][a-z]+)\b/.exec(r.statement) || /\b([A-Z][a-z]+)\s+approv/.exec(r.statement);
    if (m && !['The', 'System'].includes(m[1])) return m[1];
  }
  return 'You';
})();
const roles = derived.roles || [];
// "As Dana, …" and "As a hygienist, …" both narrate a story; the article is optional.
const reEsc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const narratedBy = (role) => new RegExp(`^\\s*As\\s+(?:an?\\s+)?${reEsc(role)}\\s*,`, 'i');
// The demo is the screen of whoever narrates the most stories. ShiftFill v12 took the LAST
// role instead, and showed Dana as "Hygienist" though 16 of 17 stories were hers.
const ownRole = [...roles]
  .map((role, i) => ({ role, i, n: (plan.stories || []).filter((s) => narratedBy(role).test(s.narrative || '')).length }))
  .sort((a, b) => b.n - a.n || a.i - b.i)[0]?.role;
// A role that is the person's own name ("Dana") is not a job title to print under it.
const personaRole = !ownRole || ownRole.toLowerCase() === personaName.toLowerCase() ? 'Operator' : human(ownRole);

// Lower-case letters and digits, as DEMO_SPEC_CONTRACT.md requires ("g101", not "G-101").
const prefix = (name) => name.split('_').map((w) => w[0]).join('').toLowerCase();
const countFor = (e) => (e.isLog ? 10 : e.isPeople ? 8 : e.fields.some((f) => f.type === 'ref') ? 6 : 3);
for (const [key, e] of Object.entries(entities)) e.rows = Array.from({ length: countFor(e) }, (_, i) => ({ id: `${prefix(key)}${101 + i}` }));

const usedNames = new Set();
function value(key, e, f, i) {
  if (f.type === 'private') return undefined;
  if (f.type === 'ref') return f.nullable && rnd() < 0.4 ? null : one(entities[f.ref].rows).id;
  if (f.type === 'enum') return f.values[i < f.values.length ? i : int(0, f.values.length - 1)];
  if (f.type === 'bool') return rnd() < 0.85;
  if (f.type === 'date') return dayStr(int(-2, 2));
  if (f.type === 'time') return timeStr(one([420, 480, 540, 720, 780, 900]));
  if (f.type === 'datetime') return e.isLog ? `${dayStr(0)}, ${timeStr(420 - i * 6)}` : `${dayStr(int(-1, 0))}, ${timeStr(int(36, 90) * 10)}`;
  if (f.type === 'meter') {
    /*
     * Spread around the stated ceiling, from about a third of it to just over.
     *
     * A meter whose rows all sit at a tenth of their limit is a row of empty bars: true, and it
     * teaches a reviewer nothing. The sample is a simulation of a system doing its job, and part
     * of that job is catching the one item that went past its limit, so the spread puts at least
     * one row over. The limit itself is the plan's; only the sample readings are fiction.
     */
    const lo = Math.max(1, Math.round(f.max * 0.35));
    const hi = Math.max(lo + 1, Math.round(f.max * 1.15));
    return i === 0 ? hi : int(lo, hi);
  }
  if (f.type === 'number') {
    if (/weekly|projected/.test(f.key)) return int(6, 11) * 4;
    if (/hour/.test(f.key)) return one([4, 6, 8]);
    if (/minute/.test(f.key)) return int(5, 30);
    if (/rank|wave|number/.test(f.key)) return (i % 3) + 1;
    if (/adjust/.test(f.key)) return int(-2, 2);
    return int(1, 20);
  }
  // text
  if (f.key === 'name' && e.isPeople) { let n; do { n = `${one(FIRST)} ${one(LAST)}`; } while (usedNames.has(n)); usedNames.add(n); return n; }
  if (f.key === 'name') return `${e.label} ${String.fromCharCode(65 + i)}`;
  if (/email/.test(f.key)) return null; // filled from the name below
  if (/mobile|phone/.test(f.key)) return `555-01${String(10 + i).padStart(2, '0')}`;
  if (/location|address|office|site|branch|region|area|zone|room/.test(f.key)) return AREAS[i % AREAS.length];
  if (/_ref$/.test(f.key)) return `ref-${(seed + i * 7919).toString(16).slice(-5)}`;
  if (/actor/.test(f.key) && agents.length) return agents[i % agents.length].name;
  if (/action|text|what|message|statement/.test(f.key) && agents.length) return `Produced: ${(agents[i % agents.length].outputs || [])[0] || 'a result'}`; // v13: an agent with outputs: [] printed "Produced: undefined"
  if (/(_to|_by)$/.test(f.key)) return personaName;
  if (/channel/.test(f.key)) return one((derived.systems || ['Email']));
  /*
   * Distinct per row, and that matters more than it looks.
   *
   * This used to return `Sample ${label}` for every row, so an entity titled by one of these
   * fields had six records all called "Sample office" and a timeline whose every lane carried
   * the same label. A letter is enough to tell them apart and is still plainly sample data.
   */
  return `${f.label} ${String.fromCharCode(65 + (i % 26))}`;
}
/*
 * A row must never claim something happened that its own state says has not.
 *
 * ShiftFill v13 (2026-11-24): three agency messages read `review: pending` with a `sent_at`,
 * which is a sample row breaking the plan's own guardrail ("Dana approves any message to a temp
 * agency before it is sent"), and the demo story's Trust line forbids exactly that. The check
 * above only read ONE status field per entity, and never blanked a sent time.
 *
 * Every enum on the row is read, and its state decides what cannot have happened yet:
 *   - a GATE state (held, pending review, awaiting approval, draft, queued) on any field that is
 *     not about a reply: nothing past the gate happened, so no sent / delivered / approved /
 *     decided / accepted / filled / replied value;
 *   - a waiting state on a REPLY field (reply, response, answer): the message went out, but no
 *     reply came, so only the reply's own values are blanked. A sent offer keeps its sent time.
 */
const GATE_STATE = /^(held|on[ _]hold|pending|awaiting(?:[ _]\w+)?|draft|queued|in[ _]review|not[ _]sent|unsent)$/i;
// "held" on a reply field is still a gate (v13: an offer held for overtime approval read
// `response: held` with a sent time); "pending" there only means no reply yet.
const HELD = /^(held|on[ _]hold|draft|queued|not[ _]sent|unsent)$/i;
const WAITING_REPLY = /^(pending|waiting|awaiting(?:[ _]\w+)?|none|no[ _]reply)$/i;
// A person refused it, so it never went out (v13: a `rejected` agency message with a sent time).
// Not on reply fields: a hygienist answering "no" does not unsend the offer.
const REFUSED = /^(rejected|declined|denied|cancell?ed|not[ _]approved)$/i;
const REPLY_FIELD = /reply|response|answer/;
const PAST_GATE = /(^|_)(sent|delivered|released|approved|decided|accepted|filled|replied|responded|answered|closed|resolved|completed)(_|$)/;
const REPLIED = /(^|_)(replied|responded|answered|accepted)(_|$)/;
const SENT = /(^|_)(sent|delivered|released)(_|$)/;
function blankFor(key, state) {
  if (REPLY_FIELD.test(key)) return HELD.test(state) ? PAST_GATE : WAITING_REPLY.test(state) ? REPLIED : null;
  return GATE_STATE.test(state) ? PAST_GATE : REFUSED.test(state) ? SENT : null;
}
// "Nov 22, 1:20 PM" as minutes, for ordering only. Null for anything else.
const MON = 'JanFebMarAprMayJunJulAugSepOctNovDec';
function stamp(v) {
  const m = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{1,2}):(\d{2}) (AM|PM)$/.exec(String(v ?? ''));
  if (!m || MON.indexOf(m[1]) < 0) return null;
  return (((MON.indexOf(m[1]) / 3) * 31 + Number(m[2])) * 24 + (Number(m[3]) % 12) + (m[5] === 'PM' ? 12 : 0)) * 60 + Number(m[4]);
}
/** "9:00 AM" as minutes past midnight, for ordering only. Null for anything else. */
function clock(v) {
  const m = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(String(v ?? ''));
  if (!m) return null;
  return ((Number(m[1]) % 12) + (m[3] === 'PM' ? 12 : 0)) * 60 + Number(m[2]);
}
/** Either kind of time the sample writes, as a comparable number. */
const when = (v) => (stamp(v) !== null ? stamp(v) : clock(v));

/**
 * Two times of the SAME type, in declaration order, are a span.
 *
 * The first scaffolded demo to be looked at closely had a shift running from 9:00 AM to 8:00 AM,
 * because each time field drew its own value independently. The engine then drew exactly that:
 * a bar whose end is to the left of its start. Swapping them is the smallest fix that keeps the
 * lane honest, and it leaves a pair that is already in order alone.
 */
function orderTimeSpans(e, row) {
  for (const type of ['datetime', 'date', 'time']) {
    const pair = e.fields.filter((f) => f.type === type).slice(0, 2);
    if (pair.length < 2) continue;
    const a = when(row[pair[0].key]);
    const b = when(row[pair[1].key]);
    if (a !== null && b !== null && b < a) {
      [row[pair[0].key], row[pair[1].key]] = [row[pair[1].key], row[pair[0].key]];
    }
  }
}

function keepRowCoherent(e, row) {
  // A reply never comes before what it answers (v13: an offer answered a day before it was sent).
  const sentKey = e.fields.find((g) => SENT.test(g.key) && stamp(row[g.key]) !== null)?.key;
  const replyKey = e.fields.find((g) => REPLIED.test(g.key) && stamp(row[g.key]) !== null)?.key;
  if (sentKey && replyKey && stamp(row[replyKey]) < stamp(row[sentKey])) [row[sentKey], row[replyKey]] = [row[replyKey], row[sentKey]];
  for (const f of e.fields) {
    if (f.type !== 'enum' || row[f.key] == null) continue;
    const blank = blankFor(f.key, String(row[f.key]));
    if (!blank) continue;
    for (const g of e.fields) if (g !== f && g.type !== 'enum' && blank.test(g.key)) row[g.key] = null;
  }
}

for (const [key, e] of Object.entries(entities)) {
  e.rows.forEach((row, i) => {
    for (const f of e.fields) { const v = value(key, e, f, i); if (v !== undefined) row[f.key] = v; }
    for (const f of e.fields) if (/email/.test(f.key) && row.name) row[f.key] = `${row.name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`;
    // Something still open or pending has not been filled, decided or answered yet.
    if (e.status && ATT.test(String(row[e.status]))) {
      for (const f of e.fields) if (/filled|decided|responded|closed|resolved|completed/.test(f.key)) row[f.key] = null;
    }
    orderTimeSpans(e, row);
    keepRowCoherent(e, row);
  });
}

// ---- which entity is which kind of screen ------------------------------------
const logKey = Object.keys(entities).find((k) => entities[k].isLog) || null;
const gated = agents.filter((a) => a.autonomy_level !== 'acts_autonomously');
// The approval queue is the table that records the decision a gated agent waits for:
// it carries pending/approved, and it was derived from the requirement that agent stops at.
const gateIds = gated.flatMap((a) => (a.approval_gates || []).map((t) => t.split(/\s/)[0]));
const queueScore = (k) => entities[k].derived_from.filter((r) => gateIds.includes(r)).length * 2 + (/approv|decision|review|sign/.test(k) ? 3 : 0);
const queueKey = gated.length ? Object.keys(entities)
  .filter((k) => entities[k].fields.some((f) => f.type === 'enum' && f.values.includes('pending') && f.values.some((v) => /approved|declined|rejected/.test(v))))
  .sort((a, b) => queueScore(b) - queueScore(a))[0] || null : null;

if (logKey) {
  const L = entities[logKey];
  L.fields.push({ key: 'actor_kind', label: 'Done by', type: 'who' });
  L.rows.forEach((r) => { r.actor_kind = 'agent'; });
}

// Stories that give a person something to open decide what is in "Work".
const workStories = (plan.stories || []).filter((s) => s.workspace && s.workspace.kind === 'workspace');
const score = (key) => workStories.reduce((n, s) => n + (s.fulfills || []).filter((r) => entities[key].derived_from.includes(r)).length, 0);
const storiesFor = (key) => workStories.filter((s) => (s.fulfills || []).some((r) => entities[key].derived_from.includes(r)));
const listable = Object.keys(entities).filter((k) => k !== logKey && k !== queueKey);
const work = listable.filter((k) => entities[k].status && score(k) > 0).sort((a, b) => score(b) - score(a)).slice(0, 4);
const records = listable.filter((k) => !work.includes(k));

/*
 * WHICH ROWS THE WORK IS ABOUT.
 *
 * TWO READERS, ONE ANSWER. The timeline groups its lanes by this AND the lead screen is built
 * from it, so a demo whose calendar is about gaps cannot carry a timeline about offices.
 *
 * `work_id` has to name a row, not a story: the timeline groups events by it and looks the id up
 * among the rows to label the lane. `work[0]` is the table the plan's workspace stories point at
 * most often, and it is the best answer when the data model records which requirements each table
 * came from.
 *
 * It often does not. A data model written without `derived_from` scores every table at zero, so
 * `work` came out empty and every event fell back to a story id, which is the defect this was
 * meant to fix. The fallback is the structural one: the table the MOST other tables point at
 * through a ref. That is the same rule the engine's own `primaryWorkEntity` reaches from the
 * other side, so the generator and the renderer agree on what the work is rather than each
 * guessing. Ties break on the key, so the answer is stable.
 */
const inboundRefs = (key) => Object.values(entities)
  .filter((e) => e.table !== key)
  .reduce((n, e) => n + e.fields.filter((f) => f.type === 'ref' && f.ref === key).length, 0);
const byInbound = listable
  .filter((k) => inboundRefs(k) > 0)
  .sort((a, b) => inboundRefs(b) - inboundRefs(a) || a.localeCompare(b));
const workEntityKey = work[0] || byInbound[0] || null;
const workIds = workEntityKey ? entities[workEntityKey].rows.map((r) => r.id) : [];

const screens = {};
const ICON = (e) => (e.isPeople ? 'people' : e.fields.some((f) => f.type === 'date') ? 'calendar' : 'grid');
const listScreen = (key) => {
  const e = entities[key], st = storiesFor(key);
  const filter = e.status || (e.fields.find((f) => f.type === 'ref') || {}).key;
  screens[plural(key).replace(/_/g, '-')] = {
    type: 'list', title: e.plural, subtitle: e.purpose, entity: key, filter,
    from: st.map((s) => s.id), release: st.length ? st.map((s) => s.release).sort()[0] : undefined,
  };
  return { screen: plural(key).replace(/_/g, '-'), label: e.plural, icon: ICON(e) };
};
const workItems = work.map(listScreen);
// Every table gets a screen, so every record can be opened. Only the ones a person would
// go looking for get a place in the navigation; the rest are reached from the records they belong to.
const recordItems = records.map((k) => [k, listScreen(k)]).filter(([k]) => entities[k].isPeople || entities[k].title === 'name' || entities[k].status).map(([, item]) => item);

/*
 * The same list screens, keyed by entity, for `shapeToScreens`.
 *
 * It is handed the ones already built rather than building its own, because these carry `from`
 * and `release`, which is how `coverage` traces each story to the screen that shows it. A second
 * set of lists beside them would mean two screens per table and a story trail that points at
 * the wrong one.
 */

if (queueKey) {
  const e = entities[queueKey], f = e.fields.find((x) => x.type === 'enum' && x.values.includes('pending'));
  const yes = f.values.find((v) => /approved/.test(v)), no = f.values.find((v) => /declined|rejected/.test(v));
  const who = (e.fields.find((x) => x.type === 'ref' && entities[x.ref].isPeople) || e.fields.find((x) => x.type === 'ref') || { key: 'id' }).key;
  const gate = (derived.guardrails || []).find((g) => gated.some((a) => (a.approval_gates || []).some((t) => t.startsWith(g.id))));
  screens.approvals = {
    type: 'queue', title: 'Approvals', subtitle: `Work an agent has prepared and may not release without ${personaName}.`,
    entity: queueKey, pending: { [f.key]: 'pending' }, card_title: `${e.label}: {${who}}`,
    facts: e.columns.filter((c) => c !== f.key),
    actions: [
      { label: 'Approve', tone: 'primary', set: { [f.key]: yes }, log: `{persona} approved: {${who}}`, toast: 'Approved. The agent carries on from here.' },
      ...(no ? [{ label: 'Decline', set: { [f.key]: no }, log: `{persona} declined: {${who}}`, toast: 'Declined. The agent skips this one.' }] : []),
    ],
    rule: gate ? gate.statement : undefined,
    from: gated.flatMap((a) => a.owns || []),
  };
}
if (logKey) {
  const L = entities[logKey], t = (k) => (L.fields.find((f) => k.test(f.key)) || {}).key;
  screens.activity = { type: 'feed', title: 'Activity log', subtitle: 'Every step each agent and person took, newest first.', entity: logKey, time: (L.fields.find((f) => f.type === 'datetime') || {}).key, actor: t(/actor/) || 'id', kind: 'actor_kind', text: t(/action|text|what|message/) || 'id' };
}
screens['who-does-what'] = { type: 'roster', title: 'Who does what', subtitle: 'The split the plan made between agents and people.' };
screens.rules = { type: 'rules', title: 'Rules and connections', subtitle: 'What the finished system must never do, and what it plugs into.' };

// A tile counts the state that needs watching (open, pending, ...). A table with no such state gets no tile.
const firstOf = (key) => { const e = entities[key], f = e.fields.find((x) => x.key === e.status); const v = f.values.find((x) => ATT.test(x)); return v ? { field: f.key, value: v } : null; };
screens.today = {
  type: 'home', title: personaName === 'You' ? project.name || 'Home' : `Good morning, ${personaName}`, subtitle: project.descriptor || plan.descriptor || '',
  blocks: [
    { type: 'counts', items: [
      ...(queueKey ? [{ label: 'Waiting on you', entity: queueKey, where: screens.approvals.pending, to: 'approvals', tone: 'attention' }] : []),
      ...work.filter((k) => firstOf(k)).map((k) => { const s = firstOf(k); return { label: `${human(s.value)} ${entities[k].plural.toLowerCase()}`, entity: k, where: { [s.field]: s.value }, to: plural(k).replace(/_/g, '-') }; }),
    ] },
    ...(queueKey ? [{ type: 'queue', queue: 'approvals', limit: 1 }] : []),
    ...(work[0] ? [{ type: 'list', title: entities[work[0]].plural, entity: work[0], limit: 5, more: plural(work[0]).replace(/_/g, '-') }] : []),
    ...(logKey ? [{ type: 'feed', title: 'What the agents did', feed: 'activity', limit: 6 }] : []),
  ],
};

/*
 * ---- THE SHAPE OF THE APP COMES FROM HOW THE BUSINESS RUNS --------------------
 *
 * THE DEFECT THIS CLOSES. Everything below used to be the only answer: Today first, a table per
 * work table, then Records, then System. A dispatch operation, a dental practice and a loan book
 * all came out as the same app with different nouns, and the shape was never a decision anyone
 * made, it was the order this file happened to be written in.
 *
 * So the plan states how the business runs, as `operating_model`: a KIND from a closed list, a
 * sentence of WHY, and EVIDENCE that points at the fields it is claimed from. When it is there,
 * `shapeToScreens` decides what leads and what the groups are called. When it is not, the old
 * skeleton still runs, and the tool SAYS SO on stdout, because a silent fallback to tables is
 * exactly the thing being fixed.
 *
 * WHAT IS CHECKED HERE, AND WHAT IS NOT. This resolves the claim against the data model it was
 * made about: a known kind, a stated reason, and evidence naming fields that exist. It does NOT
 * re-implement which field kinds each model requires. That lives once, in
 * `demoShape/operatingModel.ts`, and runs when the demo is published. Two copies of a rule is
 * the drift this kit is vendored in one place to avoid; a local resolution check is worth having
 * anyway, because a problem found where the file is written beats one found on publish.
 */
/*
 * EVERY entity, not just the listable ones. The activity log and the approval queue have screens
 * of their own, a feed and a queue, and they are named here so the shape map does not build a
 * SECOND screen for a table that already has one.
 *
 * Caught by a test: the log got an `offer-event-list` beside its own activity feed, which is two
 * screens for one table and one of them linked from nowhere.
 */
const shapeScreenFor = (k) => (k === logKey ? 'activity' : k === queueKey ? 'approvals' : plural(k).replace(/_/g, '-'));
const listsForShape = Object.fromEntries(Object.keys(entities)
  .filter((k) => screens[shapeScreenFor(k)])
  .map((k) => [k, {
    screen: shapeScreenFor(k),
    label: entities[k].plural,
    icon: ICON(entities[k]),
    // The log and the queue are passed in by their own role, so they are not listed again here.
    nav: listable.includes(k) && (work.includes(k) || entities[k].isPeople || entities[k].title === 'name' || !!entities[k].status),
    work: work.includes(k),
  }]));

/*
 * WHERE THE CLAIM COMES FROM, in order.
 *
 * 1. The plan, when the platform has already named the shape.
 * 2. `command-center/operating-model.json`, written by the agent that builds this demo.
 *
 * The second exists because `.colaberry/plan.json` is the PLATFORM's file: the moment a repo's
 * copy stops matching what the platform last wrote, the plan sync treats it as edited and leaves
 * it alone forever. An agent that stated the shape by editing the plan would buy one shaped demo
 * at the cost of every future plan update. So the claim gets its own file, beside the data model
 * it is made of, in the Command Center's own territory.
 */
const stated = tryRead('command-center/operating-model.json');
const claim = plan.operating_model || derived.operating_model || stated || null;

function shapeProblem(c) {
  if (!c || typeof c !== 'object') return 'operating_model is not an object';
  if (!SHAPE_KINDS.includes(c.kind)) return `"${c.kind}" is not one of ${SHAPE_KINDS.join(', ')}`;
  if (typeof c.why !== 'string' || !c.why.trim()) return 'it does not say why the business runs this way';
  if (!Array.isArray(c.evidence) || !c.evidence.length) return 'it cites no evidence in the data model';
  for (const ev of c.evidence) {
    const e = ev && entities[ev.entity];
    if (!e) return `its evidence names "${ev && ev.entity}", which is not a table in this data model`;
    if (ev.field && !e.fields.some((f) => f.key === ev.field)) return `its evidence names ${ev.entity}.${ev.field}, which that table does not have`;
  }
  return null;
}

const skeletonNav = [
  { group: 'Work', items: [{ screen: 'today', label: 'Today', icon: 'home' }, ...workItems, ...(queueKey ? [{ screen: 'approvals', label: 'Approvals', icon: 'check', badge: { entity: queueKey, where: screens.approvals.pending, tone: 'attention' } }] : [])] },
  ...(recordItems.length || logKey ? [{ group: 'Records', items: [...recordItems, ...(logKey ? [{ screen: 'activity', label: 'Activity log', icon: 'list' }] : [])] }] : []),
  { group: 'System', items: [{ screen: 'who-does-what', label: 'Who does what', icon: 'flow' }, { screen: 'rules', label: 'Rules', icon: 'shield' }] },
];

const shapeFault = claim ? shapeProblem(claim) : 'the plan does not state one';
let nav = skeletonNav;
let shaped = null;
if (claim && !shapeFault && workEntityKey) {
  shaped = shapeToScreens({
    kind: claim.kind,
    primary: workEntityKey,
    entities,
    lists: listsForShape,
    queueScreen: queueKey ? 'approvals' : undefined,
    feedScreen: logKey ? 'activity' : undefined,
    homeScreen: 'today',
    homeLabel: 'Today',
  });
  Object.assign(screens, shaped.screens);
  nav = shaped.nav;
  /*
   * The badge is re-attached rather than passed in: it counts rows against the queue's own
   * pending filter, which is this file's knowledge, not the shape's. Without this the approvals
   * item kept its place and lost its count, which is the kind of quiet downgrade a reviewer
   * notices before a test does.
   */
  if (queueKey) {
    for (const g of nav) {
      for (const item of g.items) {
        if (item.screen === 'approvals') item.badge = { entity: queueKey, where: screens.approvals.pending, tone: 'attention' };
      }
    }
  }
}

/* Said out loud either way, because which shape a demo got is the first thing to check. */
if (shaped) {
  console.log(`shape: ${claim.kind} as stated by the plan, leading with "${shaped.lead}"`);
  for (const note of shaped.notes) console.log(`shape note: ${note}`);
} else {
  console.log(`shape: NOT applied (${!workEntityKey && claim && !shapeFault ? 'no work table could be identified' : shapeFault}). The demo leads with Today, which is a default and not a decision.`);
}

// ---- the Human / Agent split, straight from the plan --------------------------
const people = roles.map((role) => {
  const re = narratedBy(role);
  const mine = role === ownRole;
  const decides = workStories.filter((s) => re.test(s.narrative || '')).map((s) => `${human(s.workspace.action || 'review')} in ${s.workspace.ref}`);
  if (mine) agents.forEach((a) => (a.escalation_rules || []).forEach((r) => decides.push(r)));
  return { role: human(role), decides, screen: queueKey && mine ? 'approvals' : undefined };
}).filter((p) => p.decides.length);

// One row per story: where a reviewer can see it, or an honest "not shown".
const coverage = (plan.stories || []).map((s) => {
  const hit = Object.keys(screens).find((k) => (screens[k].from || []).includes(s.id));
  const headless = !s.workspace || s.workspace.kind !== 'workspace';
  return { story: s.id, title: s.title, screen: hit || (headless ? 'who-does-what' : null), label: hit ? screens[hit].title : headless ? 'Runs in the background: Who does what' : undefined, note: hit || headless ? undefined : 'No screen yet. Add one when you refine the demo.' };
});

// ---- the trust-and-work timeline (demo-spec v2) -------------------------------
/*
 * WHY THIS BLOCK EXISTS, and why it was missing.
 *
 * The spec contract moved to v2 when the trust standard landed: `schema_version: 2`, an
 * `environment`, and an `events` array where every action carries a structured actor, an
 * accountable human, a causal reason, evidence and policy references, an approval state, its
 * side effects, whether it is reversible, and where to recover. `demoRender.ts` validates
 * against that contract and REFUSES anything else.
 *
 * This tool kept emitting v1 with no events at all. The engine shipped beside it reads
 * `SPEC.events` and renders the timeline, so a hand-scaffolded spec rendered a demo with no
 * timeline, and the platform's public route rejected it outright. A student following this
 * kit's own instructions produced a file that could not be published.
 *
 * THE SHAPE MIRRORS `connectedDemoSpec.ts`, deliberately, because two derivations of the same
 * contract is the duplicate-truth failure the kit is vendored in one place to prevent. One
 * difference, and it is an improvement rather than a divergence: the generator picks actors and
 * owners from a fixed list because it has only a plan, while this tool is run inside the
 * student's repo and can name the agents and the persona THEIR plan declares.
 *
 * The timeline itself lives in `scaffold-demo-events.mjs`, which says why each field is shaped
 * the way it is and what the first shape of it cost a reviewer.
 */
const specStories = (plan.stories || []).filter((s) => s && s.id && s.title);

/*
 * The work entity and its row ids are derived ABOVE, beside the screens, because the shape of
 * the app and the lanes of the timeline have to be about the same thing. They used to be derived
 * right here, when the timeline was the only reader.
 */

const events = buildEvents({
  stories: specStories,
  agents,
  workIds,
  projectLabel: project.name || plan.project_name || 'The build',
  persona: { name: personaName, role: personaRole },
  base,
});

const privateTables = Object.values(entities).filter((e) => e.fields.some((f) => f.type === 'private'));
const spec = {
  schema_version: 2,
  environment: 'demo',
  events,
  // Every key here is a STRING or omitted, never null. The contract types them as optional
  // strings, and Zod treats null as a type error rather than as absence, so a repo without a
  // manifest used to emit `plan_version: null` and the whole spec was refused. `seed` was a
  // number for the same reason: nobody had ever validated this block, because the version
  // check failed first, so the first validation of it found both at once.
  source: Object.fromEntries(Object.entries({
    project: project.name || plan.project_name,
    plan_version: manifest.plan_version ?? project.plan_version,
    plan_sha256: sha,
    generated_at: manifest.generated_at,
    seed: String(seed),
    // WHICH ENGINE DREW THIS. Without it, "does this demo predate the shape work" is answered by
    // comparing upload times against merge times by hand, which is archaeology, not a query.
    kit_version: KIT_VERSION,
  }).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])),
  app: {
    name: project.name || plan.project_name || 'Project', descriptor: project.descriptor || plan.descriptor || '', accent: TRAINING_ACCENT,
    persona: { name: personaName, role: personaRole }, clock: `${DAYS[base.getUTCDay()]}, ${LONG_MONTHS[base.getUTCMonth()]} ${base.getUTCDate()}`,
    command_center_href: '../index.html',
    /*
     * The claim the screens were built from, carried into the spec so a reviewer can see WHY the
     * app is shaped the way it is, and so `validateOperatingModel` can check it on publish.
     * Omitted entirely when no shape was applied: an unshaped demo must not claim one.
     */
    ...(shaped ? { operating_model: { kind: claim.kind, why: String(claim.why).trim(), evidence: claim.evidence.map((ev) => (ev.field ? { entity: ev.entity, field: ev.field } : { entity: ev.entity })) } } : {}),
    ...(logKey ? { log: { entity: logKey, time: screens.activity.time, actor: screens.activity.actor, kind: 'actor_kind', text: screens.activity.text } } : {}),
  },
  nav, screens,
  entities: Object.fromEntries(Object.entries(entities).map(([k, e]) => {
    const { isPeople, isLog, purpose, derived_from, ...keep } = e;
    const win = windowFor(e);
    return [k, { ...keep, derived_from, ...(win ? { window: win } : {}) }];
  })),
  agents: agents.map((a) => ({ id: a.id, name: a.name, purpose: a.purpose, trigger: a.trigger, autonomy: a.autonomy_level, stops_when: (a.escalation_rules || []).join('; ') || undefined, screen: a.autonomy_level !== 'acts_autonomously' && queueKey ? 'approvals' : undefined })),
  people,
  guardrails: (derived.guardrails || []).map((g) => ({
    id: g.id, statement: g.statement,
    shown_as: queueKey && entities[queueKey].derived_from.includes(g.id) ? 'The work is held in Approvals until a person decides.'
      : privateTables.some((e) => e.derived_from.includes(g.id)) && /share|reason|private|disclos/i.test(g.statement) ? 'The field shows as private on every screen and holds no sample value.' : undefined,
  })),
  systems: derived.systems || [],
  coverage,
};

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify(spec, null, 2)}\n`);
console.log(`wrote ${out}: ${Object.keys(screens).length} screens, ${Object.keys(entities).length} entities, ${Object.values(entities).reduce((n, e) => n + e.rows.length, 0)} sample rows, ${events.length} timeline events, seed ${seed}`);
