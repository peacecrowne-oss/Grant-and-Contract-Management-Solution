/* Command Center: a static page that reads the project's own files at runtime.
 *
 * Nothing about the project is typed into this file. Every name, date, count
 * and story comes from .colaberry/*.json, fetched when the page loads. To
 * point the page at a different source later, change DATA_SOURCE below and
 * nothing else.
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------
  // 1. Data source: the one place data comes from
  // ------------------------------------------------------------------
  const DATA_SOURCE = {
    plan: './.colaberry/plan.json',
    progress: './.colaberry/progress.json',
    manifest: './.colaberry/manifest.json',
    // Stories that progress.json tracks but plan.json does not list
    // (STORY-000 and similar) take their title from their own doc.
    storyDoc: (id) => './docs/stories/' + encodeURIComponent(id) + '.md',
    enrichment: (id) => './.colaberry/enrichment/' + encodeURIComponent(id) + '.json',
    notes: './command-center/notes.json',
    dataModel: './command-center/data-model.json',
  };
  const FETCH_TIMEOUT_MS = 10000;
  const WEEK_MS = 7 * 24 * 3600 * 1000;
  const DAY_MS = 24 * 3600 * 1000;

  async function fetchWithTimeout(url, asText) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
      if (!res.ok) throw new Error(url + ' answered HTTP ' + res.status);
      return asText ? await res.text() : await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function loadReal() {
    const [plan, progress, manifest] = await Promise.all([
      fetchWithTimeout(DATA_SOURCE.plan),
      fetchWithTimeout(DATA_SOURCE.progress),
      fetchWithTimeout(DATA_SOURCE.manifest),
    ]);
    // Titles for stories outside the plan (e.g. STORY-000), from their doc heading.
    const planIds = new Set((plan.stories || []).map((s) => s.id));
    const extras = (progress.stories || []).filter((s) => !planIds.has(s.id));
    const extraTitles = {};
    await Promise.all(extras.map(async (s) => {
      try {
        const md = await fetchWithTimeout(DATA_SOURCE.storyDoc(s.id), true);
        const m = md.match(/^#\s+(.+)$/m);
        extraTitles[s.id] = m ? m[1].replace(new RegExp('^' + s.id + '\\s*[—-]\\s*'), '').trim() : null;
      } catch (err) {
        console.warn('No title for ' + s.id + ':', err.message);
        extraTitles[s.id] = null;
      }
    }));
    // The student's own notes (theirs, not plan content) and the per-story
    // enrichment files. A missing file means nothing recorded yet, not an error.
    let notes = [];
    try {
      const n = await fetchWithTimeout(DATA_SOURCE.notes);
      notes = Array.isArray(n) ? n : (n.notes || []);
    } catch (err) {
      console.info('No notes file yet:', err.message);
    }
    const enrichment = {};
    await Promise.all([...planIds, ...extras.map((s) => s.id)].map(async (id) => {
      try {
        enrichment[id] = await fetchWithTimeout(DATA_SOURCE.enrichment(id));
      } catch (err) {
        if (!/HTTP 404/.test(err.message)) console.warn('Enrichment for ' + id + ':', err.message);
      }
    }));
    // Nothing in this repo can check a live connection, so the real
    // status of every system is unknown until the running system reports it.
    return { plan, progress, manifest, extraTitles, isSample: false, notes, enrichment, systemStatus: {} };
  }

  // ------------------------------------------------------------------
  // 2. Sample mode: made-up states laid over the real plan's shape.
  //    Everything it produces is labelled SAMPLE on screen.
  // ------------------------------------------------------------------
  function makeSample(real) {
    const plan = structuredClone(real.plan);
    const progress = structuredClone(real.progress);
    const order = orderedPlanStories(plan);
    const states = {};
    order.forEach((s, i) => {
      states[s.id] = i < 4 ? 'verified' : i === 4 ? 'submitted' : i < 7 ? 'in_progress' : 'not_started';
    });
    for (const s of progress.stories) {
      const state = states[s.id] || (s.id === 'STORY-000' ? 'in_progress' : 'not_started');
      const total = (s.criteria || []).length;
      const passed = state === 'verified' ? total : state === 'not_started' ? 0 : Math.max(1, total - 1);
      s.criteria = (s.criteria || []).map((c, i) => ({ ...c, passed: i < passed }));
      s.verification = {
        state, criteria_passed: passed, criteria_total: total,
        verified_at: state === 'verified' ? new Date(Date.now() - 2 * DAY_MS).toISOString() : null,
        commit_sha: state === 'verified' ? 'sample0' : null, commit_url: null, commit_at: null,
        points_awarded: state === 'verified' ? 10 : null, outstanding: [],
      };
    }
    const vs = progress.stories.map((s) => s.verification);
    progress.totals = {
      stories_total: progress.stories.length,
      stories_verified: vs.filter((v) => v.state === 'verified').length,
      stories_submitted: vs.filter((v) => v.state === 'submitted').length,
      stories_in_progress: vs.filter((v) => v.state === 'in_progress').length,
      stories_not_started: vs.filter((v) => v.state === 'not_started').length,
      criteria_total: vs.reduce((a, v) => a + v.criteria_total, 0),
      criteria_passed: vs.reduce((a, v) => a + v.criteria_passed, 0),
      points_awarded: vs.reduce((a, v) => a + (v.points_awarded || 0), 0),
    };
    plan.derived = plan.derived || {};
    plan.derived.understanding = {
      entries: [
        { dimension: 'problem', heading: 'What is the problem', standing: 'confirmed',
          statement: 'Grant applications and contract paperwork arrive by email and are re-keyed into several spreadsheets, so nobody can see where a document is in its approval.' },
        { dimension: 'success_definition', heading: 'What good looks like', standing: 'stated_not_confirmed',
          statement: 'Every grant and contract has one record, its approvals are routed automatically, and an auditor can see who changed what and when.' },
        { dimension: 'pain_points', heading: 'How long it takes today, or how often it goes wrong', standing: 'confirmed',
          statement: 'Routing one contract for review and signature takes about 45 minutes of chasing email per item.' },
        { dimension: 'current_workflow', heading: 'How many, in a normal week and on the busiest', standing: 'confirmed',
          statement: 'Around 60 documents a week, closer to 120 at the end of a fiscal quarter.' },
        { dimension: 'actors', heading: 'Who uses it and how comfortable they are with tools', standing: 'stated_not_confirmed',
          statement: 'Finance officers live in PeopleSoft and spreadsheets; district staff are comfortable with web forms but not with new tools.' },
        { dimension: 'approval_points', heading: 'Where a person must approve', standing: 'confirmed',
          statement: 'A finance officer approves every payment request before it goes to PeopleSoft.' },
      ],
      unanswered: ['Sample question: who signs off a payment over the delegated limit?'],
    };
    const firstReq = (plan.requirements || [])[0];
    const payReq = (plan.requirements || []).find((r) => r.kind === 'CONSTRAINT') || firstReq;
    plan.derived.measures = firstReq ? [{ id: 'SAMPLE-M1', statement: 'Cut the time to route a contract for signature from 45 minutes to under 10.', cluster: firstReq.cluster }] : [];
    plan.derived.guardrails = [
      { id: 'SAMPLE-G1', statement: 'Never send a payment to PeopleSoft twice for the same request.', kind: 'hard_rule', approver: null, fulfilled_by: payReq ? payReq.fulfilled_by : [] },
      { id: 'SAMPLE-G2', statement: 'A payment over the delegated limit needs a named approver.', kind: 'approval', approver: null, fulfilled_by: [] },
    ];
    const ids = order.map((s) => s.id);
    plan.agents = [
      { id: 'SAMPLE-A1', name: 'Intake Agent', purpose: 'Reads new submissions and files them against the right grant.', trigger_type: 'event', trigger: 'A document is uploaded',
        inputs: ['Uploaded document'], outputs: ['Filed document'], autonomy_level: 'autonomous', approval_gates: [], escalation_rules: ['Unknown document type goes to a person'], skills: ['document classification'], owns: ids.slice(0, 3) },
      { id: 'SAMPLE-A2', name: 'Routing Agent', purpose: 'Sends filed documents through review and signature.', trigger_type: 'event', trigger: 'A document is filed',
        inputs: ['Filed document'], outputs: ['Signature request'], autonomy_level: 'supervised', approval_gates: ['Release a document for signature'], escalation_rules: [], skills: ['workflow routing'], owns: ids.slice(3, 6) },
      { id: 'SAMPLE-A3', name: 'Payment Agent', purpose: 'Prepares payment requests for PeopleSoft.', trigger_type: 'schedule', trigger: 'Every weekday at 9:00',
        inputs: ['Signature request'], outputs: ['Payment request'], autonomy_level: 'human_approves', approval_gates: ['Approve a payment request'], escalation_rules: ['Duplicate payment suspected'], skills: ['payment reconciliation'], owns: ids.slice(6, 9) },
    ];
    plan.derived.handoffs = [
      { from_agent: 'Intake Agent', to_agent: 'Routing Agent', via: 'Filed document' },
      { from_agent: 'Routing Agent', to_agent: 'Payment Agent', via: 'Signature request' },
    ];
    plan.derived.artifacts = [
      { name: 'Uploaded document', produced_by: [], read_by: ['Intake Agent'] },
      { name: 'Filed document', produced_by: ['Intake Agent'], read_by: ['Routing Agent'] },
      { name: 'Signature request', produced_by: ['Routing Agent'], read_by: ['Payment Agent'] },
      { name: 'Payment request', produced_by: ['Payment Agent'], read_by: [] },
    ];
    plan.derived.counts = { ...(plan.derived.counts || {}), agents_total: 3, agents_by_autonomy: { autonomous: 1, supervised: 1, human_approves: 1 } };
    const systemStatus = {};
    (plan.derived.systems || []).forEach((name, i) => {
      systemStatus[name] = { state: i === 0 ? 'connected' : 'error', checked_at: new Date(Date.now() - (i + 1) * 3600000).toISOString() };
    });
    return { plan, progress, manifest: real.manifest, extraTitles: real.extraTitles, isSample: true, systemStatus,
      notes: [{ at: new Date().toISOString(), text: 'Sample note: ask the finance team which PeopleSoft environment we test against.' }],
      enrichment: { 'STORY-001': { decisions: [{ statement: 'Sample decision: search runs on the server, not in the browser.', rationale: 'documents are access-controlled', evidence: 'sample' }], limitations: [] } } };
  }

  // ------------------------------------------------------------------
  // 3. Model: joins plan and progress on story id
  // ------------------------------------------------------------------
  function parseDay(s) {
    if (!s) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  function orderedPlanStories(plan) {
    const relIndex = new Map((plan.releases || []).map((r, i) => [r.key, i]));
    return (plan.stories || []).slice().sort((a, b) =>
      (relIndex.get(a.release) ?? 99) - (relIndex.get(b.release) ?? 99) ||
      String(a.due_on || '9999').localeCompare(String(b.due_on || '9999')) ||
      a.id.localeCompare(b.id));
  }

  function buildModel(d) {
    const plan = d.plan, progress = d.progress;
    const progressById = new Map((progress.stories || []).map((s) => [s.id, s]));
    const stateOf = (id) => progressById.get(id)?.verification?.state ?? null;
    const reqById = new Map((plan.requirements || []).map((r) => [r.id, r]));
    const ordered = orderedPlanStories(plan);
    const unverified = ordered.filter((s) => stateOf(s.id) !== 'verified');
    const unblocked = unverified.filter((s) => (s.blocked_by || []).every((b) => stateOf(b) === 'verified'));
    const nextStory = unblocked[0] || unverified[0] || null;

    const releases = (plan.releases || []).map((r) => {
      const ids = r.story_ids || [];
      const count = (st) => ids.filter((id) => stateOf(id) === st).length;
      return { ...r, total: ids.length, verified: count('verified'),
        active: count('in_progress') + count('submitted'), unchecked: ids.filter((id) => stateOf(id) === null).length };
    });

    const planIds = new Set((plan.stories || []).map((s) => s.id));
    const extras = (progress.stories || []).filter((s) => !planIds.has(s.id))
      .map((s) => ({ id: s.id, title: d.extraTitles[s.id] || null }));

    const titleOf = (id) => plan.stories?.find((s) => s.id === id)?.title ?? d.extraTitles[id] ?? null;
    return { ...d, progressById, stateOf, reqById, ordered, nextStory, releases, extras, titleOf };
  }

  // ------------------------------------------------------------------
  // 4. Small helpers
  // ------------------------------------------------------------------
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDay = (s) => { const d = parseDay(s); return d ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).replace(/ /g, '\u00a0') : 'undated'; };
  const STATE_WORDS = { verified: 'Verified', submitted: 'Submitted', in_progress: 'In progress', not_started: 'Not started' };
  function statusHtml(state) {
    const cls = state || 'unknown';
    const word = state ? (STATE_WORDS[state] || state) : 'Not checked yet';
    return '<span class="status"><span class="dot ' + esc(cls) + '"></span>' + esc(word) + '</span>';
  }
  const sampleTag = (m) => (m.isSample ? ' <span class="sample-tag">SAMPLE</span>' : '');
  const storyLink = (id, base) => '<a href="#/' + base + '/story/' + encodeURIComponent(id) + '">' + esc(id) + '</a>';

  function relativeAge(ms) {
    const abs = Math.abs(ms);
    const mins = Math.round(abs / 60000), hrs = Math.round(abs / 3600000), days = Math.round(abs / DAY_MS);
    const word = mins < 1 ? 'just now' : mins < 60 ? mins + ' minute' + (mins === 1 ? '' : 's')
      : hrs < 36 ? hrs + ' hour' + (hrs === 1 ? '' : 's') : days + ' day' + (days === 1 ? '' : 's');
    if (word === 'just now') return word;
    return ms >= 0 ? word + ' ago' : 'in ' + word;
  }

  function renderFreshness(manifest) {
    const el = document.getElementById('freshness');
    const at = manifest?.generated_at ? new Date(manifest.generated_at) : null;
    if (!at || isNaN(at)) {
      el.className = 'freshness warn';
      el.textContent = 'Data age unknown: manifest.json has no generated_at. Sync from the portal to refresh.';
      return;
    }
    const age = Date.now() - at.getTime();
    const abs = at.toLocaleString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const stale = age > WEEK_MS;
    el.className = 'freshness' + (stale ? ' warn' : '');
    el.textContent = 'Data as of ' + abs + ' (' + relativeAge(age) + ')' + (stale ? ' — over a week old, sync from the portal to refresh' : '');
    el.title = 'This is when the data last changed, not a live feed. Nothing on this page updates between syncs.';
  }

  // ------------------------------------------------------------------
  // 5. Tabs and routing (hash routes: every tab and detail has a URL)
  // ------------------------------------------------------------------
  const TABS = [
    { key: 'overview', label: 'Overview', render: renderOverview },
    { key: 'outcomes', label: 'Outcomes' },
    { key: 'users', label: 'Users and use case' },
    { key: 'guardrails', label: 'Guardrails' },
    { key: 'systems', label: 'Systems' },
    { key: 'project', label: 'Project management' },
    { key: 'agents', label: 'AI agents' },
    { key: 'knowledge', label: 'Knowledge base' },
    { key: 'data-model', label: 'Data model' },
    { key: 'roi', label: 'Potential ROI' },
  ];
  const PAUSED_AT_OVERVIEW = false;

  function renderTabs(active) {
    document.getElementById('tabs').innerHTML = TABS.map((t) =>
      '<a href="#/' + t.key + '"' + (t.key === active ? ' class="active" aria-current="page"' : '') + '>' + esc(t.label) + '</a>').join('');
  }

  function renderNotBuilt(m, tab) {
    return '<div class="placeholder"><h1>' + esc(tab.label) + '</h1>' +
      '<p>Not built yet — say <strong>build the rest</strong> when Overview looks right.</p>' +
      '<p class="muted">This page is reachable now and will be built next. Nothing here is locked.</p></div>';
  }

  // ------------------------------------------------------------------
  // 6. Overview
  // ------------------------------------------------------------------
  function renderOverview(m, parts) {
    if (parts[0] === 'story' && parts[1]) return renderStoryDetail(m, parts[1], 'overview');
    if (parts[0] === 'release' && parts[1]) return renderReleaseDetail(m, parts[1]);
    if (parts[0] === 'counts' && parts[1]) return renderCountDetail(m, parts[1]);
    if (parts[0] === 'quote' && parts[1]) return renderQuoteDetail(m, parts[1]);
    if (parts[0] === 'schedule') return renderScheduleDetail(m);

    const p = m.plan.project || {};
    const name = p.name || m.plan.project_name || 'Untitled project';
    const descriptor = p.descriptor || m.plan.descriptor || '';
    let h = '';
    if (PAUSED_AT_OVERVIEW) {
      h += '<div class="banner pause"><strong>Build paused for your review.</strong> Only the Overview is built so far. ' +
        'Check it, then say <strong>build the rest</strong> to build the other tabs.</div>';
    }

    // Hero: the student's own words
    const entries = m.plan.derived?.understanding?.entries || [];
    const quoteCard = (dim, label) => {
      const hits = entries.filter((e) => e.dimension === dim);
      if (!hits.length) {
        return '<a class="quote empty" href="#/overview/quote/' + dim + '" style="text-decoration:none;color:inherit">' +
          '<div class="label">' + esc(label) + '</div>' +
          '<p class="muted">Not recorded yet. Your plan holds no intake statement for <code>' + esc(dim) + '</code>, ' +
          'so there is nothing to quote. It will appear here, in your own words, once it is.</p></a>';
      }
      return '<a class="quote" href="#/overview/quote/' + dim + '" style="text-decoration:none;color:inherit">' +
        '<div class="label">' + esc(label) + sampleTag(m) + '</div>' +
        hits.map((e) => '<blockquote>“' + esc(e.statement) + '”</blockquote><div class="standing">' +
          esc(e.standing === 'confirmed' ? 'Confirmed by you' : 'Stated, not yet confirmed') + '</div>').join('') + '</a>';
    };
    h += '<section class="hero"><h1>' + esc(name) + '</h1><p class="descriptor">' + esc(descriptor) + '</p>' +
      '<div class="quotes">' + quoteCard('problem', 'The problem, as you put it') +
      quoteCard('success_definition', 'What good looks like, as you put it') + '</div></section>';

    // Release track
    h += '<h2>Where you are</h2><div class="track-wrap"><div class="track">';
    const hereKey = m.nextStory?.release ?? null;
    for (const r of m.releases) {
      const pct = (n) => (r.total ? (100 * n / r.total) : 0).toFixed(1) + '%';
      const dates = r.starts_on ? fmtDay(r.starts_on) + ' → ' + fmtDay(r.ends_on) : 'undated';
      h += '<a class="seg' + (r.is_demo_target ? ' demo' : '') + (r.is_roadmap ? ' roadmap' : '') + '" href="#/overview/release/' + encodeURIComponent(r.key) + '">' +
        '<div class="here">' + (r.key === hereKey ? '▼ you are here' : '') + '</div>' +
        '<div class="bar" title="' + r.verified + ' of ' + r.total + ' verified"><div class="v" style="width:' + pct(r.verified) + '"></div><div class="p" style="width:' + pct(r.active) + '"></div></div>' +
        '<div class="name">' + esc(r.key) + ' · ' + esc(r.name) + ' ' + (r.is_demo_target ? '<span class="pill demo">demo target</span>' : '') + (r.is_roadmap ? ' <span class="pill">roadmap</span>' : '') + '</div>' +
        '<div class="meta">' + (r.total ? r.verified + ' of ' + r.total + ' stories verified' : 'no stories in this release') + sampleTag(m) + '</div>' +
        '<div class="meta">' + esc(dates) + '</div></a>';
    }
    h += '</div>' + scheduleStrip(m) + '</div>';

    // Next story
    h += '<h2>Next story to build</h2>';
    if (m.nextStory) {
      const s = m.nextStory;
      const rel = m.releases.find((r) => r.key === s.release);
      h += '<a class="card" href="#/overview/story/' + encodeURIComponent(s.id) + '">' +
        '<div class="muted">' + esc(s.id) + ' · ' + esc(rel ? rel.key + ' ' + rel.name : s.release) + ' · due ' + esc(fmtDay(s.due_on)) + '</div>' +
        '<h3 style="margin:.2rem 0 .4rem">' + esc(s.title) + '</h3><p style="margin:0">' + esc(s.narrative) + '</p>' +
        '<p style="margin:.5rem 0 0">' + statusHtml(m.stateOf(s.id)) + sampleTag(m) + '</p>' +
        '<div class="more">Open the story →</div></a>';
    } else {
      h += '<div class="panel">Every story in the plan is verified.' + sampleTag(m) + '</div>';
    }

    // Headline counts: straight from progress.totals, never re-summed
    const t = m.progress.totals || {};
    const extrasNote = m.extras.length
      ? (t.stories_total ?? '?') + ' stories: ' + (m.plan.stories || []).length + ' in the plan, plus ' +
        m.extras.map((e) => esc(e.id) + (e.id === 'STORY-000' ? ' (this Command Center)' : e.title ? ' (' + esc(e.title) + ')' : '')).join(' and ')
      : '';
    const num = (v) => (v === null || v === undefined ? '—' : esc(v));
    h += '<h2>Headline counts' + sampleTag(m) + '</h2><div class="grid">' +
      '<a class="card" href="#/overview/counts/stories"><div class="muted">Stories verified</div>' +
        '<div class="big">' + num(t.stories_verified) + ' <small>of ' + num(t.stories_total) + '</small></div>' +
        '<div class="muted" style="font-size:.8rem">' + extrasNote + '</div><div class="more">Breakdown →</div></a>' +
      '<a class="card" href="#/overview/counts/criteria"><div class="muted">Acceptance criteria passed</div>' +
        '<div class="big">' + num(t.criteria_passed) + ' <small>of ' + num(t.criteria_total) + '</small></div><div class="more">Breakdown →</div></a>' +
      '<a class="card" href="#/overview/counts/points"><div class="muted">Points awarded</div>' +
        '<div class="big">' + num(t.points_awarded) + '</div><div class="muted" style="font-size:.8rem">awarded by the platform on verification</div><div class="more">Breakdown →</div></a>' +
      '</div>';

    // What is live
    const systems = m.plan.derived?.systems || [];
    h += '<h2>What is live</h2><a class="card" href="#/systems"><p style="margin-top:0">Nothing on this page is a live feed: it shows the data as of the stamp in the header.</p>' +
      (systems.length
        ? '<p style="margin-bottom:0">' + systems.map((s) => '<span class="status" style="margin-right:1rem"><span class="dot"></span>' + esc(s) + ': not checked from here</span>').join('') + '</p>'
        : '<p class="muted" style="margin-bottom:0">Your plan names no external systems.</p>') + '<div class="more">Systems →</div></a>';

    // Preview the finished app: a link only. The demo runs on its own sample data, which this page never reads.
    h += '<h2>Preview the finished app</h2><a class="card" href="./demo/index.html"><p style="margin-top:0">A clickable preview of the finished system, built from this plan. ' +
      'Everything in it is sample data, and none of it is counted here.</p><div class="more">Open the demo →</div></a>';
    return h;
  }

  function scheduleStrip(m) {
    const s = m.plan.schedule;
    if (!s || !s.build_start) return '<p class="muted">Undated: plan.json carries no schedule.</p>';
    const start = parseDay(s.build_start);
    const endCandidates = [s.build_end, s.demo_day, ...m.releases.map((r) => r.ends_on)].map(parseDay).filter(Boolean);
    const end = new Date(Math.max(...endCandidates.map(Number)));
    const span = Math.max(1, (end - start) / DAY_MS + 1);
    const W = 1000, L = 10, R = 10, x = (d) => L + ((d - start) / DAY_MS) / span * (W - L - R);
    const buildEnd = parseDay(s.build_end), demo = parseDay(s.demo_day);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let svg = '<svg viewBox="0 0 ' + W + ' 60" role="img" aria-label="Build window from ' + esc(s.build_start) + ' to ' + esc(s.build_end) + '">';
    svg += '<rect x="' + x(start) + '" y="18" width="' + (x(new Date(+buildEnd + DAY_MS)) - x(start)) + '" height="10" rx="5" style="fill:var(--todo)"/>';
    if (today >= start && today <= new Date(+end + DAY_MS)) {
      svg += '<rect x="' + x(start) + '" y="18" width="' + (x(today) - x(start)) + '" height="10" rx="5" style="fill:var(--brand);opacity:.35"/>' +
        '<line x1="' + x(today) + '" x2="' + x(today) + '" y1="10" y2="36" style="stroke:var(--brand);stroke-width:2"/>' +
        '<text x="' + x(today) + '" y="9" text-anchor="middle">today</text>';
    }
    const sameDay = demo && buildEnd && +demo === +buildEnd;
    if (demo) {
      svg += '<line x1="' + x(demo) + '" x2="' + x(demo) + '" y1="14" y2="34" style="stroke:var(--ink);stroke-dasharray:3 2"/>';
      if (!sameDay) svg += '<text x="' + x(demo) + '" y="48" text-anchor="middle">demo day ' + esc(fmtDay(s.demo_day)) + '</text>';
    }
    svg += '<text x="' + L + '" y="48">build starts ' + esc(fmtDay(s.build_start)) + '</text>';
    svg += '<text x="' + (W - R) + '" y="' + (sameDay ? 48 : 58) + '" text-anchor="end">build ends ' + (sameDay ? '· demo day ' : '') + esc(fmtDay(s.build_end)) + '</text></svg>';
    const dayN = Math.floor((today - start) / DAY_MS) + 1, total = Math.round((buildEnd - start) / DAY_MS) + 1;
    const where = today < start ? 'The build starts ' + fmtDay(s.build_start) + '.'
      : today > buildEnd ? 'The build window ended ' + fmtDay(s.build_end) + '.'
      : 'Day ' + dayN + ' of ' + total + ' in the build window. Demo day: ' + fmtDay(s.demo_day) + '.';
    return '<a class="schedule" href="#/overview/schedule" style="display:block;margin-top:1rem;text-decoration:none;color:inherit">' + svg +
      '<div class="muted" style="font-size:.85rem">' + esc(where) + ' <span style="color:var(--brand)">Schedule →</span></div></a>';
  }

  // ---------- Overview drill-downs ----------
  function crumbs(items) {
    return '<div class="crumbs">' + items.map(([href, label]) => href ? '<a href="' + href + '">' + esc(label) + '</a>' : esc(label)).join(' / ') + '</div>';
  }

  function renderStoryDetail(m, id, base) {
    const s = (m.plan.stories || []).find((x) => x.id === id);
    const p = m.progressById.get(id);
    const tab = TABS.find((t) => t.key === base);
    let h = crumbs([['#/' + base, tab ? tab.label : base], [null, id]]);
    if (!s && !p) return h + '<h1>' + esc(id) + '</h1><p>This story is not in plan.json or progress.json.</p>';
    const v = p?.verification ?? null;
    h += '<h1>' + esc(id) + ' — ' + esc(s?.title || m.titleOf(id) || 'not in the plan') + '</h1>';
    h += '<p>' + statusHtml(v?.state ?? null) + sampleTag(m) +
      (v ? ' · ' + esc(v.criteria_passed) + ' of ' + esc(v.criteria_total) + ' criteria passed' : '') +
      (v?.commit_url ? ' · <a href="' + esc(v.commit_url) + '">verified commit</a>' : '') + '</p>';
    if (s) {
      const slip = s.due_on && s.due_baseline_on ? Math.round((parseDay(s.due_on) - parseDay(s.due_baseline_on)) / DAY_MS) : null;
      h += '<p>' + esc(s.narrative) + '</p>';
      h += '<p class="muted">Release ' + esc(s.release) + ' · owner ' + esc(s.owner_agent) + ' · due ' + esc(fmtDay(s.due_on)) +
        ' · first given ' + esc(fmtDay(s.due_baseline_on)) + (slip ? ' · <strong>slipped ' + slip + ' day' + (Math.abs(slip) === 1 ? '' : 's') + '</strong>' : '') + '</p>';
    } else {
      h += '<p class="muted">Tracked in progress.json but not part of plan.json.</p>';
    }
    const criteria = p?.criteria?.length ? p.criteria : (s?.acceptance || []).map((text) => ({ text, passed: null }));
    h += '<h2>Acceptance criteria</h2><ul class="plain criteria">' + criteria.map((c) =>
      '<li><span class="tick">' + (c.passed === true ? '<span style="color:var(--ok)">✔</span>' : c.passed === false ? '○' : '·') + '</span>' + esc(c.text) + '</li>').join('') + '</ul>';
    if (s) {
      h += '<h2>Failure paths</h2><ul class="plain">' + (s.failure_paths || []).map((f) => '<li>' + esc(f) + '</li>').join('') + '</ul>';
      h += '<h2>Requirements it fulfils</h2><ul class="plain">' + (s.fulfills || []).map((rid) => {
        const r = m.reqById.get(rid);
        return '<li><strong>' + esc(rid) + '</strong>' + (r ? ' (' + esc(r.kind) + ', ' + esc(r.priority) + ') ' + esc(r.statement) : ' (not found in plan)') + '</li>';
      }).join('') + '</ul>';
      if ((s.blocked_by || []).length) {
        h += '<h2>Waiting on</h2><ul class="plain">' + s.blocked_by.map((b) => '<li>' + storyLink(b, base) + ' ' + esc(m.titleOf(b) || '') + ' — ' + statusHtml(m.stateOf(b)) + '</li>').join('') + '</ul>';
      }
      if (s.task_guidance) h += '<h2>Guidance</h2><p>' + esc(s.task_guidance) + '</p>';
    }
    return h;
  }

  function renderReleaseDetail(m, key) {
    const r = m.releases.find((x) => x.key === key);
    let h = crumbs([['#/overview', 'Overview'], [null, 'Release ' + key]]);
    if (!r) return h + '<p>No release ' + esc(key) + ' in plan.json.</p>';
    h += '<h1>' + esc(r.key) + ' · ' + esc(r.name) + (r.is_demo_target ? ' <span class="pill demo">demo target</span>' : '') + '</h1>';
    h += '<p class="muted">' + (r.starts_on ? esc(fmtDay(r.starts_on)) + ' → ' + esc(fmtDay(r.ends_on)) : 'Undated') + '</p>';
    if (r.goal) h += '<p><strong>Goal:</strong> ' + esc(r.goal) + '</p>';
    if (r.demo) h += '<p><strong>Demo:</strong> ' + esc(r.demo) + '</p>';
    if (!r.total) return h + '<div class="panel">No stories are planned in this release yet. Stories appear here once the plan assigns them to <code>' + esc(r.key) + '</code>.</div>';
    h += '<p>' + r.verified + ' of ' + r.total + ' stories verified' + sampleTag(m) + '</p>';
    h += '<div class="table-scroll"><table><thead><tr><th>Story</th><th>Title</th><th>Due</th><th>Status</th></tr></thead><tbody>' +
      m.ordered.filter((s) => r.story_ids.includes(s.id)).map((s) =>
        '<tr><td>' + storyLink(s.id, 'overview') + '</td><td>' + esc(s.title) + '</td><td>' + esc(fmtDay(s.due_on)) + '</td><td>' + statusHtml(m.stateOf(s.id)) + '</td></tr>').join('') +
      '</tbody></table></div>';
    return h;
  }

  function renderCountDetail(m, which) {
    const t = m.progress.totals || {};
    const labels = { stories: 'Stories verified', criteria: 'Acceptance criteria passed', points: 'Points awarded' };
    let h = crumbs([['#/overview', 'Overview'], [null, labels[which] || which]]);
    h += '<h1>' + esc(labels[which] || which) + sampleTag(m) + '</h1>';
    h += '<p class="muted">Totals are read from <code>progress.json → totals</code> as the platform wrote them; the rows below are the per-story detail.</p>';
    if (which === 'stories') {
      h += '<div class="grid">' + [['Verified', t.stories_verified], ['Submitted', t.stories_submitted], ['In progress', t.stories_in_progress], ['Not started', t.stories_not_started]]
        .map(([l, v]) => '<div class="panel"><div class="muted">' + l + '</div><div class="big">' + esc(v ?? '—') + '</div></div>').join('') + '</div>';
    }
    const rows = (m.progress.stories || []).map((p) => {
      const v = p.verification;
      const cell = which === 'stories' ? statusHtml(v?.state ?? null)
        : which === 'criteria' ? (v ? esc(v.criteria_passed) + ' of ' + esc(v.criteria_total) : 'not checked yet')
        : (v?.points_awarded == null ? '<span class="muted">not awarded yet</span>' : esc(v.points_awarded));
      return '<tr><td>' + storyLink(p.id, 'overview') + '</td><td>' + esc(m.titleOf(p.id) || '') + '</td><td>' + cell + '</td></tr>';
    }).join('');
    h += '<h2>By story</h2><div class="table-scroll"><table><thead><tr><th>Story</th><th>Title</th><th>' + esc(labels[which] ? (which === 'stories' ? 'Status' : which === 'criteria' ? 'Criteria' : 'Points') : '') + '</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    return h;
  }

  function renderQuoteDetail(m, dim) {
    const und = m.plan.derived?.understanding || {};
    const hits = (und.entries || []).filter((e) => e.dimension === dim);
    let h = crumbs([['#/overview', 'Overview'], [null, dim]]);
    h += '<h1>What you said: ' + esc(dim.replace(/_/g, ' ')) + sampleTag(m) + '</h1>';
    if (!hits.length) {
      h += '<div class="panel"><p>Nothing recorded yet. <code>plan.derived.understanding</code> has no entry under <code>' + esc(dim) + '</code>.</p>' +
        '<p class="muted" style="margin-bottom:0">This fills in from your intake interview. When the platform records your answer, your own words appear on the Overview and here.</p></div>';
    } else {
      h += hits.map((e) => '<div class="panel" style="margin-bottom:.75rem"><div class="muted">' + esc(e.heading) + '</div><blockquote>“' + esc(e.statement) + '”</blockquote><div class="standing">' + esc(e.standing) + '</div></div>').join('');
    }
    if ((und.unanswered || []).length) h += '<h2>Still unanswered</h2><ul class="plain">' + und.unanswered.map((q) => '<li>' + esc(typeof q === 'string' ? q : q.question || JSON.stringify(q)) + '</li>').join('') + '</ul>';
    return h;
  }

  function renderScheduleDetail(m) {
    const s = m.plan.schedule;
    let h = crumbs([['#/overview', 'Overview'], [null, 'Schedule']]) + '<h1>Schedule</h1>';
    if (!s) return h + '<p>plan.json carries no schedule, so the term is undated.</p>';
    h += '<div class="table-scroll"><table><tbody>' +
      [['Build starts', s.build_start], ['Build ends', s.build_end], ['Demo day', s.demo_day]].map(([l, v]) => '<tr><th>' + l + '</th><td>' + esc(fmtDay(v)) + '</td></tr>').join('') +
      '<tr><th>Demo release</th><td>' + esc(s.demo_release_key || '—') + '</td></tr></tbody></table></div>';
    if ((s.prep || []).length) {
      h += '<h2>Demo prep</h2><div class="table-scroll"><table><thead><tr><th>Key</th><th>Task</th><th>Due</th></tr></thead><tbody>' +
        s.prep.map((p) => '<tr><td>' + esc(p.key) + '</td><td>' + esc(p.title) + '</td><td>' + esc(fmtDay(p.due_on)) + '</td></tr>').join('') + '</tbody></table></div>';
    }
    return h;
  }

  // ------------------------------------------------------------------
  // 7. Boot
  // ------------------------------------------------------------------
  // Shared with tabs.js, which registers the remaining tab renderers.
  const CC = window.CC = {
    tabs: {}, after: [], DATA_SOURCE, DAY_MS, STATE_WORDS, fetchWithTimeout,
    esc, fmtDay, parseDay, statusHtml, sampleTag, storyLink, crumbs, renderStoryDetail,
    rerender: () => render(),
  };
  let realData = null;
  const MODE_KEY = 'cc-mode';
  const getMode = () => (localStorage.getItem(MODE_KEY) === 'sample' ? 'sample' : 'real');

  function render() {
    const mode = getMode();
    document.body.classList.toggle('is-sample', mode === 'sample');
    document.getElementById('sample-banner').hidden = mode !== 'sample';
    document.getElementById('mode-real').setAttribute('aria-pressed', String(mode === 'real'));
    document.getElementById('mode-sample').setAttribute('aria-pressed', String(mode === 'sample'));
    const parts = (location.hash.replace(/^#\/?/, '') || 'overview').split('/').map(decodeURIComponent);
    const tab = TABS.find((t) => t.key === parts[0]) || TABS[0];
    renderTabs(tab.key);
    const app = document.getElementById('app');
    if (!realData) return;
    const m = buildModel(mode === 'sample' ? makeSample(realData) : realData);
    renderFreshness(m.manifest);
    const name = m.plan.project?.name || m.plan.project_name;
    document.getElementById('brand').textContent = name ? name + ' · Command Center' : 'Command Center';
    document.title = (tab.label) + ' · Command Center';
    const renderer = tab.render || CC.tabs[tab.key];
    CC.after = [];
    const sub = parts.slice(1);
    app.innerHTML = sub[0] === 'story' && sub[1] ? renderStoryDetail(m, sub[1], tab.key)
      : renderer ? renderer(m, sub) : renderNotBuilt(m, tab);
    CC.after.forEach((fn) => fn(m));
    document.getElementById('footer').textContent = 'Read at runtime from .colaberry/plan.json (schema ' + (m.plan.schema_version ?? '?') +
      '), .colaberry/progress.json (schema ' + (m.progress.schema_version ?? '?') + ') and .colaberry/manifest.json.';
    window.scrollTo(0, 0);
  }

  document.querySelectorAll('.mode-switch button').forEach((b) => b.addEventListener('click', () => {
    localStorage.setItem(MODE_KEY, b.dataset.mode);
    render();
  }));
  window.addEventListener('hashchange', render);

  loadReal().then((d) => { realData = d; render(); }).catch((err) => {
    console.error(err);
    renderTabs('overview');
    const hint = location.protocol === 'file:'
      ? ' This page was opened as a file, and browsers block it from reading the data files that way. Serve the folder instead, for example <code>python -m http.server</code> in the repo root, then open <code>http://localhost:8000/</code>.'
      : '';
    document.getElementById('freshness').className = 'freshness warn';
    document.getElementById('freshness').textContent = 'Data not loaded';
    document.getElementById('app').innerHTML = '<div class="banner warn"><strong>Could not load the project data.</strong> ' + esc(err.message) + '.' + hint + '</div>';
  });
})();
