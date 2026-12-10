/* Command Center: the nine tabs after Overview.
 * Every renderer receives the model built in app.js from .colaberry/*.json and
 * reads its content from it. No plan content is written into this file.
 */
(function () {
  'use strict';
  const CC = window.CC;
  const { esc, fmtDay, parseDay, statusHtml, sampleTag, storyLink, crumbs, DAY_MS } = CC;

  // ---------- shared helpers ----------
  const trunc = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const enc = encodeURIComponent;
  const lc = (s) => String(s ?? '').toLowerCase();
  const und = (m) => m.plan.derived?.understanding || { entries: [], unanswered: [] };
  const entriesFor = (m, dim) => (und(m).entries || []).filter((e) => e.dimension === dim);
  const STANDING = { confirmed: 'Confirmed by you', stated_not_confirmed: 'Stated, not yet confirmed', from_build: 'Learned from the build',
    inferred: 'Inferred, not confirmed', question: 'Open question', unknown: 'Unknown' };
  const quote = (m, e) => '<div class="quote"><blockquote>“' + esc(e.statement) + '”</blockquote><div class="standing">' +
    esc(STANDING[e.standing] || e.standing || '') + sampleTag(m) + '</div></div>';
  const card = (href, inner) => '<a class="card" href="' + href + '">' + inner + '<div class="more">Open →</div></a>';
  const planStory = (m, id) => (m.plan.stories || []).find((s) => s.id === id);
  const verifiedCount = (m, ids) => ids.filter((id) => m.stateOf(id) === 'verified').length;
  const agentsOf = (m) => m.plan.agents || [];
  const stateWord = (s) => (s ? (CC.STATE_WORDS[s] || s) : 'Not checked yet');
  function storyTable(m, ids, base, extraCols) {
    if (!ids.length) return '<p class="muted">No stories.</p>';
    return '<div class="table-scroll"><table><thead><tr><th>Story</th><th>Title</th><th>Due</th><th>Status</th>' + (extraCols ? '<th>Owner</th>' : '') + '</tr></thead><tbody>' +
      ids.map((id) => { const s = planStory(m, id);
        return '<tr><td>' + storyLink(id, base) + '</td><td>' + esc(s ? s.title : m.titleOf(id) || '') + '</td><td>' + esc(s ? fmtDay(s.due_on) : '—') +
          '</td><td>' + statusHtml(m.stateOf(id)) + '</td>' + (extraCols ? '<td>' + esc(s?.owner_agent || '') + '</td>' : '') + '</tr>'; }).join('') +
      '</tbody></table></div>';
  }
  const emptyCard = (href, title, body) => '<a class="card empty-card" href="' + href + '"><h3>' + esc(title) + '</h3><p class="muted" style="margin:0">' + body + '</p><div class="more">What goes here →</div></a>';
  function aboutPage(tabKey, tabLabel, title, paras) {
    return crumbs([['#/' + tabKey, tabLabel], [null, title]]) + '<h1>' + esc(title) + '</h1>' + paras.map((p) => '<p>' + p + '</p>').join('');
  }

  // Generic left-to-right column diagram (systems flow).
  function columnDiagram(cols, edges, opts) {
    const colW = 250, gapX = 110, nodeH = 30, gapY = 12, top = 28;
    const pos = {};
    let maxRows = 0;
    cols.forEach((c, ci) => { maxRows = Math.max(maxRows, c.nodes.length);
      c.nodes.forEach((n, ri) => { pos[n.id] = { x: ci * (colW + gapX), y: top + ri * (nodeH + gapY) }; }); });
    const W = cols.length * colW + (cols.length - 1) * gapX, H = top + Math.max(1, maxRows) * (nodeH + gapY) + 4;
    let s = '<svg class="diagram-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(opts?.label || 'diagram') + '"><defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" style="fill:var(--muted)"/></marker></defs>';
    cols.forEach((c, ci) => { s += '<text class="col-title" x="' + (ci * (colW + gapX)) + '" y="14">' + esc(c.title) + '</text>'; });
    edges.forEach((e) => { const a = pos[e.from], b = pos[e.to]; if (!a || !b) return;
      const x1 = a.x + colW, y1 = a.y + nodeH / 2, x2 = b.x - 2, y2 = b.y + nodeH / 2, mx = (x1 + x2) / 2;
      s += '<path d="M' + x1 + ',' + y1 + ' C' + mx + ',' + y1 + ' ' + mx + ',' + y2 + ' ' + x2 + ',' + y2 + '" style="fill:none;stroke:var(--muted);stroke-width:1.2" marker-end="url(#arr)"/>'; });
    cols.forEach((c) => c.nodes.forEach((n) => { const p = pos[n.id];
      s += '<a href="' + esc(n.href || '#') + '"><rect x="' + p.x + '" y="' + p.y + '" width="' + colW + '" height="' + nodeH + '" rx="6" class="node ' + esc(n.cls || '') + '"/>' +
        '<text x="' + (p.x + 10) + '" y="' + (p.y + 19) + '" class="node-label"><title>' + esc(n.label) + '</title>' + esc(trunc(n.label, 36)) + '</text></a>'; }));
    return s + '</svg>';
  }

  // =================================================================
  // 2. Outcomes
  // =================================================================
  CC.tabs.outcomes = function (m, parts) {
    const measures = m.plan.derived?.measures || [];
    const success = entriesFor(m, 'success_definition'), pains = entriesFor(m, 'pain_points');
    if (parts[0] === 'about') return aboutPage('outcomes', 'Outcomes', 'What goes on this tab', [
      'One card per measure in <code>plan.derived.measures</code>: the number this system has to move, drawn from its baseline (what you said it costs today) to its target (the measure).',
      'Your plan has no measures yet, so there is nothing to draw. Measures come from the plan: add a numeric target to a requirement at intake and republish, and a card appears here.',
      'The current value of any measure comes from your running system once it logs it. Until then every card reads <strong>not measured yet</strong>.']);
    if (parts[0] === 'stated') {
      const list = parts[1] === 'pain' ? pains : success;
      return crumbs([['#/outcomes', 'Outcomes'], [null, parts[1] === 'pain' ? 'What it costs today' : 'What good looks like']]) +
        '<h1>' + (parts[1] === 'pain' ? 'What it costs today' : 'What good looks like') + '</h1><p class="muted">As you stated it, not yet a measured target.</p>' +
        (list.length ? list.map((e) => quote(m, e)).join('') : '<div class="panel">Nothing recorded at intake under <code>' + (parts[1] === 'pain' ? 'pain_points' : 'success_definition') + '</code> yet.</div>');
    }
    if (parts[0] === 'measure' && parts[1]) return measureDetail(m, parts[1]);

    let h = '<h1>Outcomes: the numbers this has to move</h1>';
    h += '<div class="grid">' +
      card('#/outcomes/stated/success', '<div class="muted">What good looks like</div>' + (success.length ? success.map((e) => quote(m, e)).join('') + '<p class="muted" style="margin:0">As you stated it, not yet a measured target.</p>' : '<p class="muted">Not recorded at intake yet.</p>')) +
      card('#/outcomes/stated/pain', '<div class="muted">What it costs today</div>' + (pains.length ? pains.map((e) => quote(m, e)).join('') : '<p class="muted">Not recorded at intake yet.</p>')) + '</div>';
    h += '<h2>Measures' + sampleTag(m) + '</h2>';
    if (!measures.length) {
      h += emptyCard('#/outcomes/about', 'No numeric target yet', 'Your plan carries no measures (<code>plan.derived.measures</code> is empty), so there is no baseline or target to draw. Each measure you add gets a card here.');
    } else {
      h += '<div class="grid">' + measures.map((ms) => card('#/outcomes/measure/' + enc(ms.id), measureCardInner(m, ms, pains))).join('') + '</div>';
    }
    return h;
  };
  function measureCardInner(m, ms, pains) {
    const base = pains[0] ? '“' + trunc(pains[0].statement, 60) + '”' : 'not stated';
    return '<div class="muted">' + esc(ms.id) + sampleTag(m) + '</div><h3>' + esc(ms.statement) + '</h3>' +
      '<svg viewBox="0 0 300 50" class="gauge"><rect x="10" y="18" width="280" height="10" rx="5" style="fill:var(--todo)"/>' +
      '<circle cx="14" cy="23" r="7" style="fill:var(--unknown)"/><circle cx="286" cy="23" r="7" style="fill:var(--brand)"/>' +
      '<text x="10" y="45">baseline</text><text x="290" y="45" text-anchor="end">target</text><text x="150" y="12" text-anchor="middle">current: not measured yet</text></svg>' +
      '<p style="font-size:.85rem;margin:.25rem 0"><strong>Baseline</strong> (what you said it costs today): ' + esc(base) + '</p>' +
      '<p style="font-size:.85rem;margin:0"><strong>Target</strong> (from the measure in your plan): ' + esc(ms.statement) + '</p>';
  }
  function storiesForMeasure(m, ms) {
    const cluster = ms.cluster || m.reqById.get(ms.id)?.cluster;
    if (!cluster) return [];
    return [...new Set((m.plan.requirements || []).filter((r) => r.cluster === cluster).flatMap((r) => r.fulfilled_by || []))];
  }
  function measureDetail(m, id) {
    const ms = (m.plan.derived?.measures || []).find((x) => x.id === id);
    let h = crumbs([['#/outcomes', 'Outcomes'], [null, id]]);
    if (!ms) return h + '<p>No measure ' + esc(id) + ' in the plan.</p>';
    h += '<h1>' + esc(ms.statement) + sampleTag(m) + '</h1><div class="panel" style="max-width:520px">' + measureCardInner(m, ms, entriesFor(m, 'pain_points')) + '</div>';
    h += '<h2>How it will be measured</h2><p class="muted">Not defined in the plan yet. The running system has to log it; until then the current value is <strong>not measured yet</strong>.</p>';
    const ids = storiesForMeasure(m, ms);
    h += '<h2>Stories that move it</h2><p class="muted">Stories fulfilling requirements in the same cluster' + (ms.cluster || m.reqById.get(ms.id)?.cluster ? ' (' + esc(ms.cluster || m.reqById.get(ms.id).cluster) + ')' : '') + '.</p>' + storyTable(m, ids, 'outcomes');
    return h;
  }

  // =================================================================
  // 3. Users and use case
  // =================================================================
  function roleStories(m, role) {
    return (m.plan.stories || []).filter((s) => { const r = /^as an? (.+?),/i.exec(s.narrative || ''); return r && lc(r[1]) === lc(role); });
  }
  function touchpoints(stories) {
    const pages = [...new Set(stories.filter((s) => s.workspace?.kind === 'workspace').map((s) => s.workspace.ref))];
    const headless = stories.filter((s) => s.workspace?.kind === 'headless');
    return { pages, headless };
  }
  const wants = (s) => { const r = /I want (?:to )?(.+?)(?: so that|$)/i.exec(s.narrative || ''); return r ? r[1] : s.title; };
  CC.tabs.users = function (m, parts) {
    const roles = m.plan.derived?.roles || [];
    const actors = entriesFor(m, 'actors'), workflow = entriesFor(m, 'current_workflow');
    if (parts[0] === 'role' && parts[1]) {
      const role = parts[1], st = roleStories(m, role), tp = touchpoints(st);
      let h = crumbs([['#/users', 'Users and use case'], [null, role]]) + '<h1>' + esc(role) + '</h1>';
      const said = actors.filter((e) => lc(e.statement).includes(lc(role)));
      h += '<h2>How comfortable they are with tools</h2>' + (said.length ? said.map((e) => quote(m, e)).join('') : '<p class="muted">Not said at intake for this role.</p>');
      h += '<h2>How they touch the system</h2><ul class="plain">' + (tp.pages.length ? tp.pages.map((p) => '<li>Opens a page: <strong>' + esc(p) + '</strong></li>').join('') : '') +
        tp.headless.map((s) => '<li>Never opens a screen for ' + esc(s.id) + ' (' + esc(s.title) + '): it runs headless and they receive the result.</li>').join('') + '</ul>';
      h += '<h2>Their stories</h2>' + st.map((s) => '<div class="panel" style="margin-bottom:.6rem"><a href="#/users/story/' + enc(s.id) + '">' + esc(s.id) + '</a> ' + esc(s.title) + ' — ' + statusHtml(m.stateOf(s.id)) + sampleTag(m) + '<p style="margin:.3rem 0 0">' + esc(s.narrative) + '</p></div>').join('');
      return h;
    }
    let h = '<h1>Users and use case</h1><p class="muted">Roles taken from your stories (“As a … I want …”), from <code>plan.derived.roles</code>.</p>';
    if (workflow.length) h += '<div class="panel" style="margin-bottom:1rem"><div class="muted">How the work starts today</div>' + workflow.map((e) => quote(m, e)).join('') + '</div>';
    if (!roles.length) return h + emptyCard('#/users', 'No roles yet', 'Your stories name no roles.');
    h += '<div class="grid role-grid">' + roles.map((role) => {
      const st = roleStories(m, role), tp = touchpoints(st);
      const said = actors.filter((e) => lc(e.statement).includes(lc(role)));
      return card('#/users/role/' + enc(role),
        '<h3>' + esc(role) + '</h3>' +
        '<dl class="kv"><dt>Today</dt><dd>' + (said.length ? '“' + esc(trunc(said[0].statement, 120)) + '”' + sampleTag(m) : '<span class="muted">Not recorded at intake</span>') + '</dd>' +
        '<dt>What changes for them</dt><dd>' + (st.length ? st.slice(0, 2).map((s) => esc(wants(s))).join('; ') + (st.length > 2 ? ' and ' + (st.length - 2) + ' more' : '') : '<span class="muted">No story is written for this role yet</span>') + '</dd>' +
        '<dt>How they touch the system</dt><dd>' + (tp.pages.length ? 'Opens ' + tp.pages.length + ' page' + (tp.pages.length === 1 ? '' : 's') + ': ' + esc(trunc(tp.pages.join(', '), 90)) : '') +
          (tp.headless.length ? (tp.pages.length ? '; ' : '') + 'receives results from ' + tp.headless.length + ' headless stor' + (tp.headless.length === 1 ? 'y' : 'ies') + ' without opening a screen' : '') + (!tp.pages.length && !tp.headless.length ? '<span class="muted">—</span>' : '') + '</dd>' +
        '<dt>Stories</dt><dd>' + st.length + ' (' + verifiedCount(m, st.map((s) => s.id)) + ' verified)' + sampleTag(m) + '</dd></dl>');
    }).join('') + '</div>';
    return h;
  };

  // =================================================================
  // 4. Guardrails
  // =================================================================
  function guardrailStories(m, g) { return m.reqById.get(g.id)?.fulfilled_by || g.fulfilled_by || []; }
  function approvalPoints(m) {
    const pts = [];
    agentsOf(m).forEach((a) => (a.approval_gates || []).forEach((gate) => pts.push({ what: gate, where: 'Agent: ' + a.name, who: a.approver || null })));
    entriesFor(m, 'approval_points').forEach((e) => pts.push({ what: e.statement, where: 'You said at intake', who: null, quoted: true }));
    return pts;
  }
  const trustLines = (m) => (m.plan.stories || []).map((s) => ({ s, lines: (s.acceptance || []).filter((a) => /^trust\b/i.test(a)) })).filter((x) => x.lines.length);
  CC.tabs.guardrails = function (m, parts) {
    const gs = m.plan.derived?.guardrails || [];
    if (parts[0] === 'about') return aboutPage('guardrails', 'Guardrails', 'What goes on this tab', [
      'One row per guardrail in <code>plan.derived.guardrails</code>, which holds your SAFE requirements: things the system must never do (hard rules) or may only do with a named person’s approval.',
      'Your plan has no SAFE requirement, which usually means a promise from your interview was recorded as an ordinary feature. Raise it with your instructor: it is worth fixing before you build further.',
      'For each row the matrix shows the stories that enforce it, who owns them, and whether they are verified. A guardrail whose stories are not verified is a promise you have made and not yet kept.']);
    if (parts[0] === 'trust') {
      const tl = trustLines(m);
      return crumbs([['#/guardrails', 'Guardrails'], [null, 'Trust criteria']]) + '<h1>Trust criteria in your stories</h1><p class="muted">Not guardrails in the plan: these are the “Trust:” acceptance lines on each story.</p>' +
        '<div class="table-scroll"><table><thead><tr><th>Story</th><th>Trust criterion</th><th>Status</th></tr></thead><tbody>' +
        tl.map((x) => '<tr><td>' + storyLink(x.s.id, 'guardrails') + '</td><td>' + x.lines.map(esc).join('<br>') + '</td><td>' + statusHtml(m.stateOf(x.s.id)) + '</td></tr>').join('') + '</tbody></table></div>';
    }
    if (parts[0] === 'approvals') {
      const pts = approvalPoints(m);
      return crumbs([['#/guardrails', 'Guardrails'], [null, 'Approval points']]) + '<h1>Approval points' + sampleTag(m) + '</h1>' +
        (pts.length ? '<div class="table-scroll"><table><thead><tr><th>What needs approval</th><th>Where it comes from</th><th>Who approves</th></tr></thead><tbody>' +
          pts.map((p) => '<tr><td>' + (p.quoted ? '“' + esc(p.what) + '”' : esc(p.what)) + '</td><td>' + esc(p.where) + '</td><td>' + (p.who ? esc(p.who) : '<span class="gap-text">approver not named</span>') + '</td></tr>').join('') + '</tbody></table></div>'
          : '<div class="panel">No approval points yet: no agent in the plan has an approval gate, and nothing was recorded at intake under <code>approval_points</code>.</div>');
    }
    if (parts[0] === 'g' && parts[1]) {
      const g = gs.find((x) => x.id === parts[1]);
      let h = crumbs([['#/guardrails', 'Guardrails'], [null, parts[1]]]);
      if (!g) return h + '<p>No guardrail ' + esc(parts[1]) + ' in the plan.</p>';
      const ids = guardrailStories(m, g), v = verifiedCount(m, ids);
      h += '<h1>' + esc(g.statement) + sampleTag(m) + '</h1><p>' + (g.kind === 'hard_rule' ? '<strong>Never, no exceptions.</strong>' : '<strong>Needs approval</strong> from ' + (g.approver ? esc(g.approver) : '<span class="gap-text">approver not named yet</span>')) + '</p>';
      h += '<p>' + (ids.length && v === ids.length ? 'Enforced: every story behind it is verified.' : '<span class="gap-text">A promise you have made and not yet kept.</span> ' + (ids.length ? v + ' of ' + ids.length + ' enforcing stories verified.' : 'No story enforces it.')) + '</p>';
      return h + '<h2>Stories that enforce it</h2>' + storyTable(m, ids, 'guardrails', true);
    }

    let h = '<h1>Guardrails: what must never happen</h1>';
    if (!gs.length) {
      h += '<div class="banner warn"><strong>No guardrails in your plan.</strong> Your plan has no requirement typed SAFE, which usually means a promise you made in the interview was recorded as a normal feature. Raise it with your instructor; it is worth fixing early.</div>';
      h += emptyCard('#/guardrails/about', 'Enforcement matrix: empty', 'One row per guardrail will appear here with the stories that enforce it, their owner and whether they are verified.');
    } else {
      h += '<h2>Enforcement matrix' + sampleTag(m) + '</h2><div class="table-scroll"><table><thead><tr><th>Guardrail</th><th>Rule</th><th>Enforcing stories</th><th>Owner</th><th>Verified</th></tr></thead><tbody>' +
        gs.map((g) => { const ids = guardrailStories(m, g), v = verifiedCount(m, ids), kept = ids.length && v === ids.length;
          const owners = [...new Set(ids.map((id) => planStory(m, id)?.owner_agent).filter(Boolean))];
          return '<tr class="' + (kept ? '' : 'gap-row') + '"><td><a href="#/guardrails/g/' + enc(g.id) + '">' + esc(g.id) + '</a> ' + esc(g.statement) + '</td>' +
            '<td>' + (g.kind === 'hard_rule' ? 'Never, no exceptions' : 'Approval: ' + (g.approver ? esc(g.approver) : '<span class="gap-text">approver not named yet</span>')) + '</td>' +
            '<td>' + (ids.length ? ids.map((id) => storyLink(id, 'guardrails')).join(', ') : '<span class="gap-text">no story</span>') + '</td><td>' + esc(owners.join(', ') || '—') + '</td>' +
            '<td>' + (kept ? 'yes' : '<span class="gap-text">' + (ids.length ? v + ' of ' + ids.length + ': not yet kept' : 'nothing enforces it') + '</span>') + '</td></tr>'; }).join('') +
        '</tbody></table></div>';
    }
    const pts = approvalPoints(m), tl = trustLines(m);
    h += '<h2>Beside it</h2><div class="grid">' +
      card('#/guardrails/approvals', '<div class="muted">Approval points</div><div class="big">' + pts.length + '</div><p class="muted" style="margin:0">' +
        (pts.length ? pts.filter((p) => !p.who).length + ' with no approver named' + sampleTag(m) : 'No agent approval gates and no approval points recorded at intake.') + '</p>') +
      card('#/guardrails/trust', '<div class="muted">Trust criteria in your stories</div><div class="big">' + tl.length + ' <small>of ' + (m.plan.stories || []).length + ' stories</small></div>' +
        '<p class="muted" style="margin:0">Each carries a “Trust:” line (mostly audit logging). They are not guardrails, but they are where your promises currently live. ' + verifiedCount(m, tl.map((x) => x.s.id)) + ' verified.' + sampleTag(m) + '</p>') + '</div>';
    return h;
  };

  // =================================================================
  // 5. Systems
  // =================================================================
  function systemLinks(m, name) {
    const n = lc(name);
    const reqs = (m.plan.requirements || []).filter((r) => lc(r.statement).includes(n));
    const ids = new Set(reqs.flatMap((r) => r.fulfilled_by || []));
    (m.plan.stories || []).forEach((s) => { if ([s.title, s.narrative, ...(s.acceptance || [])].some((t) => lc(t).includes(n))) ids.add(s.id); });
    const agents = agentsOf(m).filter((a) => [a.purpose, a.trigger, ...(a.inputs || []), ...(a.outputs || [])].some((t) => lc(t).includes(n)));
    return { reqs, stories: [...ids], agents };
  }
  function sysStatus(m, name) {
    const st = m.systemStatus?.[name];
    if (!st) return { cls: 'unknown', word: 'not checked from here', checked: 'never' };
    return { cls: st.state, word: st.state === 'connected' ? 'connected' : st.state === 'error' ? 'error' : 'not connected', checked: new Date(st.checked_at).toLocaleString() };
  }
  CC.tabs.systems = function (m, parts) {
    const systems = m.plan.derived?.systems || [];
    if (parts[0] === 's' && parts[1]) {
      const name = parts[1], L = systemLinks(m, name), st = sysStatus(m, name);
      let h = crumbs([['#/systems', 'Systems'], [null, name]]) + '<h1>' + esc(name) + '</h1>';
      h += '<p><span class="status"><span class="dot ' + esc(st.cls) + '"></span>' + esc(st.word) + '</span>' + (m.systemStatus?.[name] ? sampleTag(m) : '') + ' · last checked: ' + esc(st.checked) + '</p>';
      h += '<h2>Requirements that name it</h2><ul class="plain">' + L.reqs.map((r) => '<li><a href="#/knowledge/req/' + enc(r.id) + '">' + esc(r.id) + '</a> (' + esc(r.kind) + ') ' + esc(r.statement) + '</li>').join('') + '</ul>';
      h += '<h2>Agents that use it</h2>' + (L.agents.length ? '<ul class="plain">' + L.agents.map((a) => '<li><a href="#/agents/a/' + enc(a.name) + '">' + esc(a.name) + '</a>' + sampleTag(m) + '</li>').join('') + '</ul>' : '<p class="muted">No agent in the plan names it.</p>');
      return h + '<h2>Stories that use it</h2>' + storyTable(m, L.stories, 'systems', true);
    }
    let h = '<h1>Systems: what this connects to</h1>';
    if (!systems.length) return h + emptyCard('#/systems', 'No systems named', 'No CONSTRAINT requirement in your plan names an external system.');
    // Data flow: systems -> agents (or stories, when the plan has no agents) -> what they produce
    const agents = agentsOf(m);
    const cols = [{ title: 'Systems', nodes: systems.map((s) => ({ id: 'sys:' + s, label: s, href: '#/systems/s/' + enc(s), cls: 'sys' })) }];
    const edges = [];
    let note;
    if (agents.length) {
      const mids = [], outs = new Map();
      systems.forEach((s) => systemLinks(m, s).agents.forEach((a) => { if (!mids.find((x) => x.id === 'ag:' + a.name)) mids.push({ id: 'ag:' + a.name, label: a.name, href: '#/agents/a/' + enc(a.name), cls: 'agent' }); edges.push({ from: 'sys:' + s, to: 'ag:' + a.name }); }));
      mids.forEach((n) => { const a = agents.find((x) => 'ag:' + x.name === n.id); (a.outputs || []).forEach((o) => { outs.set(o, { id: 'out:' + o, label: o, href: '#/agents/a/' + enc(a.name), cls: 'out' }); edges.push({ from: n.id, to: 'out:' + o }); }); });
      cols.push({ title: 'Agents', nodes: mids }, { title: 'What they produce', nodes: [...outs.values()] });
      note = 'Arrows from agent inputs and outputs in the plan.' + sampleTag(m);
    } else {
      const mids = [], outs = new Map();
      systems.forEach((s) => { const L = systemLinks(m, s);
        L.stories.forEach((id) => { if (!mids.find((x) => x.id === id)) mids.push({ id, label: id + ' ' + (planStory(m, id)?.title || ''), href: '#/systems/story/' + enc(id), cls: 'story' }); edges.push({ from: 'sys:' + s, to: id }); });
        L.reqs.forEach((r) => outs.set(r.id, { id: 'req:' + r.id, label: r.id + ' ' + r.statement, href: '#/knowledge/req/' + enc(r.id), cls: 'out' }));
        L.stories.forEach((id) => (planStory(m, id)?.fulfills || []).forEach((rid) => { if (outs.has(rid)) edges.push({ from: id, to: 'req:' + rid }); })); });
      cols.push({ title: 'Stories (no agents in the plan)', nodes: mids }, { title: 'Requirement it serves', nodes: [...outs.values()] });
      note = 'Your plan has no agents and no agent inputs or outputs (<code>plan.derived.artifacts</code> is empty), so the middle column shows the stories whose text names each system, and the right column the requirement they serve. Agents replace them here once the plan scopes them.';
    }
    h += '<h2>Data flow</h2><div class="panel diagram-card">' + columnDiagram(cols, edges, { label: 'Data flow from systems' }) + '<p class="muted" style="font-size:.85rem;margin-bottom:0">' + note + '</p></div>';
    h += '<h2>Status</h2><p class="muted">Nothing in this repo can reach these systems, so every indicator stays grey until your running system reports otherwise.</p>' +
      '<div class="table-scroll"><table><thead><tr><th>System</th><th>Status</th><th>Last checked</th><th>Used by</th></tr></thead><tbody>' +
      systems.map((s) => { const st = sysStatus(m, s), L = systemLinks(m, s);
        return '<tr><td><a href="#/systems/s/' + enc(s) + '">' + esc(s) + '</a></td><td><span class="status"><span class="dot ' + esc(st.cls) + '"></span>' + esc(st.word) + '</span>' + (m.systemStatus?.[s] ? sampleTag(m) : '') + '</td><td>' + esc(st.checked) + '</td><td>' +
          L.stories.length + ' stor' + (L.stories.length === 1 ? 'y' : 'ies') + (L.agents.length ? ', ' + L.agents.length + ' agent' + (L.agents.length === 1 ? '' : 's') : '') + '</td></tr>'; }).join('') +
      '</tbody></table></div>';
    return h;
  };

  // =================================================================
  // 6. Project management
  // =================================================================
  let sortKey = 'due', sortDir = 1;
  function slipDays(s) { const a = parseDay(s.due_on), b = parseDay(s.due_baseline_on); return a && b ? Math.round((a - b) / DAY_MS) : null; }
  function gantt(m) {
    const sch = m.plan.schedule || {};
    const dated = m.releases.filter((r) => r.starts_on && r.ends_on);
    const days = [sch.build_start, sch.build_end, sch.demo_day, ...dated.flatMap((r) => [r.starts_on, r.ends_on])].map(parseDay).filter(Boolean);
    if (!days.length) return '<p class="muted">Undated: plan.json carries no schedule and no release dates.</p>';
    const start = new Date(Math.min(...days)), end = new Date(Math.max(...days) + DAY_MS);
    const W = 1000, LW = 170, rowH = 34, top = 30, H = top + m.releases.length * rowH + 10;
    const x = (d) => LW + (d - start) / (end - start) * (W - LW - 10);
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="gantt" role="img" aria-label="Release Gantt chart">';
    for (let d = new Date(start); d < end; d = new Date(+d + DAY_MS)) {
      s += '<line x1="' + x(d) + '" x2="' + x(d) + '" y1="' + (top - 6) + '" y2="' + (H - 6) + '" style="stroke:var(--line)"/>' +
        '<text x="' + (x(d) + 2) + '" y="' + (top - 10) + '">' + esc(d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })) + '</text>';
    }
    m.releases.forEach((r, i) => {
      const y = top + i * rowH;
      s += '<a href="#/project/release/' + enc(r.key) + '"><text x="0" y="' + (y + 19) + '" class="row-label">' + esc(trunc(r.key + ' · ' + r.name, 24)) + '</text>';
      if (r.starts_on && r.ends_on) {
        const x1 = x(parseDay(r.starts_on)), x2 = x(new Date(+parseDay(r.ends_on) + DAY_MS)), w = Math.max(4, x2 - x1);
        s += '<rect x="' + x1 + '" y="' + (y + 6) + '" width="' + w + '" height="20" rx="4" class="gbar' + (r.is_roadmap ? ' roadmap' : '') + (r.is_demo_target ? ' demo' : '') + '"/>' +
          (r.total ? '<rect x="' + x1 + '" y="' + (y + 6) + '" width="' + (w * r.verified / r.total) + '" height="20" rx="4" style="fill:var(--ok)"/>' : '') +
          '<text x="' + (x1 + 6) + '" y="' + (y + 20) + '" class="bar-label">' + r.verified + '/' + r.total + ' verified' + (r.is_demo_target ? ' · demo target' : '') + (r.is_roadmap ? ' · roadmap' : '') + '</text>';
      } else {
        s += '<text x="' + LW + '" y="' + (y + 20) + '" class="bar-label muted-text">undated' + (r.total ? '' : ', no stories') + '</text>';
      }
      s += '</a>';
    });
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (today >= start && today < end) s += '<line x1="' + x(today) + '" x2="' + x(today) + '" y1="' + (top - 6) + '" y2="' + (H - 4) + '" style="stroke:var(--brand);stroke-width:2.5"/><text x="' + (x(today) + 3) + '" y="' + (H - 2) + '" class="today-label">today</text>';
    const demo = parseDay(sch.demo_day);
    if (demo) s += '<line x1="' + x(new Date(+demo + DAY_MS)) + '" x2="' + x(new Date(+demo + DAY_MS)) + '" y1="' + (top - 6) + '" y2="' + (H - 4) + '" style="stroke:var(--ink);stroke-dasharray:4 3"/>';
    return s + '</svg><p class="muted" style="font-size:.8rem;margin:.3rem 0 0">Solid blue line: today. Dashed line: end of demo day (' + esc(fmtDay(sch.demo_day)) + '). Green fill: share of stories verified' + sampleTag(m) + '.</p>';
  }
  function depGraph(m) {
    const stories = m.ordered, byId = new Map(stories.map((s) => [s.id, s])), depth = {};
    const d = (id, seen) => { if (depth[id] != null) return depth[id]; if (seen.has(id)) return 0; seen.add(id);
      const s = byId.get(id); const bs = (s?.blocked_by || []).filter((b) => byId.has(b));
      return (depth[id] = bs.length ? 1 + Math.max(...bs.map((b) => d(b, seen))) : 0); };
    stories.forEach((s) => d(s.id, new Set()));
    const cols = []; stories.forEach((s) => { (cols[depth[s.id]] = cols[depth[s.id]] || []).push(s); });
    const nw = 92, nh = 26, gx = 34, gy = 8, top = 6, pos = {};
    cols.forEach((c, ci) => c.forEach((s, ri) => { pos[s.id] = { x: ci * (nw + gx), y: top + ri * (nh + gy) }; }));
    const W = cols.length * (nw + gx), H = top + Math.max(...cols.map((c) => c.length)) * (nh + gy);
    const ready = new Set(stories.filter((s) => m.stateOf(s.id) !== 'verified' && (s.blocked_by || []).every((b) => m.stateOf(b) === 'verified')).map((s) => s.id));
    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="dep" style="min-width:' + Math.min(W, 1100) + 'px" role="img" aria-label="Story dependencies">';
    stories.forEach((s) => (s.blocked_by || []).forEach((b) => { const a = pos[b], c = pos[s.id]; if (!a || !c) return;
      const x1 = a.x + nw, y1 = a.y + nh / 2, x2 = c.x, y2 = c.y + nh / 2, mx = (x1 + x2) / 2;
      svg += '<path d="M' + x1 + ',' + y1 + ' C' + mx + ',' + y1 + ' ' + mx + ',' + y2 + ' ' + x2 + ',' + y2 + '" style="fill:none;stroke:var(--unknown);stroke-width:1"/>'; }));
    stories.forEach((s) => { const p = pos[s.id], st = m.stateOf(s.id) || 'unknown';
      svg += '<a href="#/project/story/' + enc(s.id) + '"><rect x="' + p.x + '" y="' + p.y + '" width="' + nw + '" height="' + nh + '" rx="5" class="dnode ' + esc(st) + (ready.has(s.id) ? ' ready' : '') + '"><title>' + esc(s.id + ' ' + s.title + ' — ' + stateWord(m.stateOf(s.id))) + '</title></rect>' +
        '<text x="' + (p.x + nw / 2) + '" y="' + (p.y + 17) + '" text-anchor="middle" class="dlabel">' + esc(s.id) + '</text></a>'; });
    return { svg: svg + '</svg>', ready };
  }
  CC.tabs.project = function (m, parts) {
    if (parts[0] === 'release' && parts[1]) {
      const r = m.releases.find((x) => x.key === parts[1]);
      let h = crumbs([['#/project', 'Project management'], [null, 'Release ' + parts[1]]]);
      if (!r) return h + '<p>No release ' + esc(parts[1]) + ' in the plan.</p>';
      h += '<h1>' + esc(r.key) + ' · ' + esc(r.name) + (r.is_demo_target ? ' <span class="pill demo">demo target</span>' : '') + (r.is_roadmap ? ' <span class="pill">roadmap</span>' : '') + '</h1>' +
        '<p class="muted">' + (r.starts_on ? esc(fmtDay(r.starts_on)) + ' → ' + esc(fmtDay(r.ends_on)) : 'Undated') + '</p>' +
        (r.goal ? '<p><strong>Goal:</strong> ' + esc(r.goal) + '</p>' : '') + (r.demo ? '<p><strong>Demo:</strong> ' + esc(r.demo) + '</p>' : '');
      return h + (r.total ? storyTable(m, m.ordered.filter((s) => r.story_ids.includes(s.id)).map((s) => s.id), 'project', true) : '<div class="panel">No stories are assigned to this release yet.</div>');
    }
    if (parts[0] === 'prep') {
      const prep = m.plan.schedule?.prep || [];
      return crumbs([['#/project', 'Project management'], [null, 'Demo prep']]) + '<h1>Demo prep</h1>' + (prep.length ? '<div class="table-scroll"><table><thead><tr><th>Key</th><th>Task</th><th>Due</th></tr></thead><tbody>' +
        prep.map((p) => '<tr><td>' + esc(p.key) + '</td><td>' + esc(p.title) + '</td><td>' + esc(fmtDay(p.due_on)) + '</td></tr>').join('') + '</tbody></table></div>' : '<p>No prep tasks in the plan.</p>');
    }
    const sch = m.plan.schedule;
    let h = '<h1>Project management</h1>';
    h += '<p class="muted">' + (sch ? 'Build ' + esc(fmtDay(sch.build_start)) + ' → ' + esc(fmtDay(sch.build_end)) + ' · demo day ' + esc(fmtDay(sch.demo_day)) + ' · demo release ' + esc(sch.demo_release_key || '—') : 'Undated: plan.json has no schedule.') + '</p>';
    h += '<h2>Releases</h2><div class="panel diagram-card">' + gantt(m) + '</div>';
    if ((sch?.prep || []).length) h += '<p><a href="#/project/prep">Demo prep: ' + sch.prep.length + ' tasks due ' + esc(fmtDay(sch.prep[0].due_on)) + ' →</a></p>';
    // Sortable story table
    const cols = [['id', 'Story'], ['title', 'Title'], ['release', 'Release'], ['owner', 'Owner'], ['status', 'Status'], ['due', 'Due'], ['baseline', 'First given'], ['slip', 'Slip (days)']];
    const order = { verified: 0, submitted: 1, in_progress: 2, not_started: 3 };
    const val = (s, k) => ({ id: s.id, title: s.title, release: s.release, owner: s.owner_agent, status: order[m.stateOf(s.id)] ?? 4, due: s.due_on || '9999', baseline: s.due_baseline_on || '9999', slip: slipDays(s) ?? -999 })[k];
    const rows = m.ordered.slice().sort((a, b) => { const x = val(a, sortKey), y = val(b, sortKey); return (x < y ? -1 : x > y ? 1 : a.id.localeCompare(b.id)) * sortDir; });
    h += '<h2>Stories</h2><p class="muted" style="font-size:.85rem">Click a column to sort. “First given” is the date a story was first due; the gap is slippage.' + sampleTag(m) + '</p><div class="table-scroll"><table class="sortable"><thead><tr>' +
      cols.map(([k, l]) => '<th><button type="button" class="sort" data-sort="' + k + '">' + esc(l) + (sortKey === k ? (sortDir > 0 ? ' ▲' : ' ▼') : '') + '</button></th>').join('') + '</tr></thead><tbody>' +
      rows.map((s) => { const sl = slipDays(s);
        return '<tr><td>' + storyLink(s.id, 'project') + '</td><td>' + esc(s.title) + '</td><td>' + esc(s.release) + '</td><td>' + esc(s.owner_agent) + '</td><td>' + statusHtml(m.stateOf(s.id)) + '</td><td>' + esc(fmtDay(s.due_on)) + '</td><td>' + esc(fmtDay(s.due_baseline_on)) +
          '</td><td' + (sl > 0 ? ' class="gap-text"' : '') + '>' + (sl == null ? '—' : sl > 0 ? '+' + sl : sl) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    const dg = depGraph(m);
    h += '<h2>Dependencies</h2><p class="muted" style="font-size:.85rem">Each column waits on the one before it (from <code>blocked_by</code>). Outlined in blue: ready to build now, because nothing it waits on is unverified.</p>' +
      '<div class="panel diagram-card"><div class="table-scroll">' + dg.svg + '</div><p style="margin-bottom:0"><strong>Ready now:</strong> ' + ([...dg.ready].map((id) => storyLink(id, 'project')).join(', ') || 'nothing') + sampleTag(m) + '</p></div>';
    CC.after.push(() => document.querySelectorAll('button.sort').forEach((b) => b.addEventListener('click', () => {
      if (sortKey === b.dataset.sort) sortDir = -sortDir; else { sortKey = b.dataset.sort; sortDir = 1; }
      CC.rerender();
    })));
    return h;
  };

  // =================================================================
  // 7. AI agents
  // =================================================================
  const AUTONOMY = { autonomous: 'Autonomous', supervised: 'Supervised', human_approves: 'A person approves', suggest_only: 'Suggests only', role: 'A person (role)' };
  function roster(m) {
    const agents = agentsOf(m);
    if (agents.length) return { isAgents: true, list: agents.map((a) => ({ ...a, owns: a.owns || [] })) };
    const owners = new Map();
    m.ordered.forEach((s) => { const o = s.owner_agent || 'Unowned'; if (!owners.has(o)) owners.set(o, []); owners.get(o).push(s.id); });
    return { isAgents: false, list: [...owners.entries()].map(([name, owns]) => ({ name, owns, autonomy_level: 'role' })) };
  }
  function agentDiagram(m, R) {
    const handoffs = R.isAgents ? (m.plan.derived?.handoffs || []) : [];
    const names = R.list.map((a) => a.name), col = {};
    const incoming = (n) => handoffs.filter((h) => h.to_agent === n);
    const depth = (n, seen = new Set()) => { if (col[n] != null) return col[n]; if (seen.has(n)) return 0; seen.add(n);
      const ins = incoming(n).filter((h) => names.includes(h.from_agent)); return (col[n] = ins.length ? 1 + Math.max(...ins.map((h) => depth(h.from_agent, seen))) : 0); };
    names.forEach((n) => depth(n));
    let columns = [];
    if (handoffs.length) { names.forEach((n) => { (columns[col[n]] = columns[col[n]] || []).push(n); }); }
    else { const per = Math.min(5, Math.max(1, Math.ceil(names.length / 3))); names.forEach((n, i) => { (columns[i % per] = columns[i % per] || []).push(n); }); }
    const nodeW = 170, nodeH = 44, gapX = 90, gapY = 22, left = R.isAgents ? 130 : 0, top = 10, pos = {};
    columns.forEach((c, ci) => c.forEach((n, ri) => { pos[n] = { x: left + ci * (nodeW + gapX), y: top + ri * (nodeH + gapY) }; }));
    const W = left + columns.length * (nodeW + gapX) - gapX + 10, H = top + Math.max(...columns.map((c) => c.length)) * (nodeH + gapY) + 10;
    let svg = '<svg class="diagram-svg agent-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Agent workflow"><defs><marker id="arr2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" style="fill:var(--muted)"/></marker></defs>';
    const key = [];
    // triggers: entry points for agents with no incoming hand-off
    if (R.isAgents) R.list.forEach((a) => { if (!incoming(a.name).length && pos[a.name]) { const p = pos[a.name];
      svg += '<rect x="0" y="' + (p.y + 8) + '" width="104" height="28" rx="14" class="node trigger"/><text x="52" y="' + (p.y + 26) + '" text-anchor="middle" class="tiny">' + esc(trunc(a.trigger_type || 'trigger', 14)) + '</text>' +
        '<line x1="104" y1="' + (p.y + 22) + '" x2="' + (p.x - 2) + '" y2="' + (p.y + 22) + '" style="stroke:var(--muted)" marker-end="url(#arr2)"/>'; } });
    // one arrow per pair, numbered; labels listed in a key under the diagram
    const pairs = new Map();
    handoffs.forEach((h) => { const k = h.from_agent + '→' + h.to_agent; if (!pairs.has(k)) pairs.set(k, { ...h, via: [] }); pairs.get(k).via.push(h.via); });
    [...pairs.values()].forEach((h, i) => { const a = pos[h.from_agent], b = pos[h.to_agent]; if (!a || !b) return; const n = i + 1; key.push({ n, text: h.from_agent + ' → ' + h.to_agent + ': ' + h.via.join(', ') });
      const off = (i % 3 - 1) * 6, x1 = a.x + nodeW, y1 = a.y + nodeH / 2 + off, x2 = b.x - 2, y2 = b.y + nodeH / 2 + off;
      const skip = (col[h.to_agent] - col[h.from_agent]) > 1, mid = (x1 + x2) / 2, lift = skip ? Math.min(y1, y2) - nodeH - 4 : null;
      const d = skip ? 'M' + x1 + ',' + y1 + ' C' + (x1 + 40) + ',' + lift + ' ' + (x2 - 40) + ',' + lift + ' ' + x2 + ',' + y2 : 'M' + x1 + ',' + y1 + ' C' + mid + ',' + y1 + ' ' + mid + ',' + y2 + ' ' + x2 + ',' + y2;
      svg += '<path d="' + d + '" style="fill:none;stroke:var(--muted);stroke-width:1.4" marker-end="url(#arr2)"/>' +
        '<circle cx="' + (x2 - 16) + '" cy="' + (y2 - 10) + '" r="8" style="fill:var(--surface);stroke:var(--muted)"/><text x="' + (x2 - 16) + '" y="' + (y2 - 6) + '" text-anchor="middle" class="tiny">' + n + '</text>'; });
    R.list.forEach((a) => { const p = pos[a.name];
      svg += '<a href="#/agents/a/' + enc(a.name) + '"><rect x="' + p.x + '" y="' + p.y + '" width="' + nodeW + '" height="' + nodeH + '" rx="' + (a.autonomy_level === 'role' ? 4 : 12) + '" class="node aut-' + esc(a.autonomy_level || 'unknown') + '"/>' +
        '<text x="' + (p.x + 10) + '" y="' + (p.y + 19) + '" class="node-label"><title>' + esc(a.name) + '</title>' + esc(trunc(a.name, 22)) + '</text>' +
        '<text x="' + (p.x + 10) + '" y="' + (p.y + 35) + '" class="tiny">' + esc(trunc(AUTONOMY[a.autonomy_level] || a.autonomy_level || '', 26)) + '</text></a>'; });
    svg += '</svg>';
    // below 700px the lines are dropped: nodes stacked in column order with their hand-offs
    const list = '<ol class="diagram-list">' + columns.flat().map((n) => '<li><a href="#/agents/a/' + enc(n) + '">' + esc(n) + '</a>' +
      (handoffs.filter((h) => h.from_agent === n).map((h) => '<div class="muted" style="font-size:.85rem">hands “' + esc(h.via) + '” to ' + esc(h.to_agent) + '</div>').join('')) + '</li>').join('') + '</ol>';
    const keyHtml = key.length ? '<ol class="arrow-key">' + key.map((k) => '<li value="' + k.n + '">' + esc(k.text) + '</li>').join('') + '</ol>' : '';
    return svg + list + keyHtml;
  }
  CC.tabs.agents = function (m, parts) {
    const R = roster(m);
    if (parts[0] === 'a' && parts[1]) {
      const a = R.list.find((x) => x.name === parts[1]);
      let h = crumbs([['#/agents', 'AI agents'], [null, parts[1]]]);
      if (!a) return h + '<p>No agent or owner called ' + esc(parts[1]) + ' in the plan.</p>';
      h += '<h1>' + esc(a.name) + (R.isAgents ? sampleTag(m) : '') + '</h1>';
      if (!R.isAgents) h += '<p class="banner warn">A role that owns stories in your plan, not an AI agent. Your plan has no agents scoped yet.</p>';
      else h += '<p>' + esc(a.purpose || '') + '</p>' + agentFacts(m, a, true);
      h += '<h2>Runs</h2><p class="muted">No runs recorded.</p>';
      return h + '<h2>Stories it owns</h2>' + storyTable(m, a.owns, 'agents');
    }
    let h = '<h1>AI agents</h1>';
    if (!R.isAgents) h += '<div class="banner warn"><strong>Your plan does not carry a scoped agent roster yet.</strong> Below are the <em>owners</em> of your stories (<code>owner_agent</code>). They are roles, not AI agents, and are drawn as people.</div>';
    const byAut = m.plan.derived?.counts?.agents_by_autonomy || {};
    if (R.isAgents) h += '<p class="muted">' + Object.entries(byAut).map(([k, v]) => esc(v) + ' ' + esc(AUTONOMY[k] || k)).join(' · ') + sampleTag(m) + '</p>';
    h += '<h2>Workflow</h2><div class="panel diagram-card">' + agentDiagram(m, R) +
      '<p class="legend"><span class="lg aut-autonomous"></span>Autonomous <span class="lg aut-supervised"></span>Supervised <span class="lg aut-human_approves"></span>A person approves <span class="lg aut-role"></span>A person (role)</p>' +
      (R.isAgents ? '' : '<p class="muted" style="font-size:.85rem;margin-bottom:0">No hand-offs are recorded (<code>plan.derived.handoffs</code> is empty), so no arrows are drawn. Each role is started by a person: themselves.</p>') + '</div>';
    const gated = R.isAgents ? R.list.filter((a) => (a.approval_gates || []).length) : [];
    h += '<h2>Approval queue</h2>' + (gated.length
      ? '<div class="table-scroll"><table><thead><tr><th>Agent</th><th>Would wait on</th><th>Released by</th><th>Waiting now</th></tr></thead><tbody>' +
        gated.map((a) => '<tr><td><a href="#/agents/a/' + enc(a.name) + '">' + esc(a.name) + '</a>' + sampleTag(m) + '</td><td>' + a.approval_gates.map(esc).join('<br>') + '</td><td>' + (a.approver ? esc(a.approver) : '<span class="gap-text">not named in the plan</span>') + '</td><td class="muted">nothing: no runs recorded</td></tr>').join('') + '</tbody></table></div>'
      : '<div class="panel">Empty. ' + (R.isAgents ? 'No agent in the plan waits on a person.' : 'No agents in the plan, so nothing waits on a person yet.') + '</div>');
    h += '<h2>' + (R.isAgents ? 'Agents' : 'Story owners (not agents)') + '</h2><div class="grid agent-grid">' + R.list.map((a) => {
      const v = verifiedCount(m, a.owns);
      return card('#/agents/a/' + enc(a.name), '<h3>' + esc(a.name) + '</h3>' +
        '<div class="pills"><span class="pill aut-pill aut-' + esc(a.autonomy_level || 'unknown') + '">' + esc(AUTONOMY[a.autonomy_level] || a.autonomy_level || 'autonomy not set') + '</span>' + (R.isAgents && a.trigger_type ? '<span class="pill">' + esc(a.trigger_type) + '</span>' : '') + '</div>' +
        (R.isAgents ? agentFacts(m, a, false) : '<dl class="kv"><dt>What it is</dt><dd>A role from your stories, not an AI agent</dd><dt>Skills it needs</dt><dd class="muted">Not defined: roles carry no skills list</dd><dt>Skills built</dt><dd>None built yet</dd></dl>') +
        '<dl class="kv"><dt>Runs</dt><dd class="muted">No runs recorded</dd><dt>Stories owned</dt><dd>' + a.owns.length + ' (' + v + ' verified)' + sampleTag(m) + '</dd></dl>');
    }).join('') + '</div>';
    return h;
  };
  function agentFacts(m, a, full) {
    const list = (xs, empty) => (xs && xs.length ? xs.map(esc).join('; ') : '<span class="muted">' + empty + '</span>');
    return '<dl class="kv">' + (full ? '' : '<dt>Purpose</dt><dd>' + esc(a.purpose || '—') + '</dd>') +
      '<dt>Trigger</dt><dd>' + esc(a.trigger || '—') + '</dd>' +
      (full ? '<dt>Inputs</dt><dd>' + list(a.inputs, 'none') + '</dd><dt>Outputs</dt><dd>' + list(a.outputs, 'none') + '</dd><dt>Approval gates</dt><dd>' + list(a.approval_gates, 'none') + '</dd>' +
        '<dt>Hard rules</dt><dd>' + list(a.hard_rules, 'none in the plan') + '</dd><dt>Escalation</dt><dd>' + list(a.escalation_rules, 'none') + '</dd>' : '') +
      '<dt>Skills it needs</dt><dd>' + list(a.skills, 'not defined in the plan') + '</dd><dt>Skills built</dt><dd>None built yet</dd></dl>';
  }

  // =================================================================
  // 8. Knowledge base
  // =================================================================
  function reqState(m, r) {
    const ids = r.fulfilled_by || [];
    if (!ids.length) return 'none';
    const v = verifiedCount(m, ids);
    return v === ids.length ? 'built' : v ? 'partial' : 'open';
  }
  function searchAll(m, q) {
    const terms = lc(q).split(/[^a-z0-9-]+/).filter((t) => t.length > 2 && !['the', 'and', 'for', 'what', 'which', 'does', 'how', 'who', 'are', 'with', 'this', 'that'].includes(t));
    if (!terms.length) return [];
    const docs = [];
    (m.plan.requirements || []).forEach((r) => docs.push({ tab: 'Knowledge base', href: '#/knowledge/req/' + enc(r.id), title: r.id + ' (' + r.kind + ')', text: r.statement + ' ' + r.cluster }));
    (m.plan.stories || []).forEach((s) => docs.push({ tab: 'Project management', href: '#/project/story/' + enc(s.id), title: s.id + ' ' + s.title, text: [s.title, s.narrative, s.owner_agent, ...(s.acceptance || []), ...(s.failure_paths || [])].join(' ') }));
    agentsOf(m).forEach((a) => docs.push({ tab: 'AI agents', href: '#/agents/a/' + enc(a.name), title: a.name, text: [a.purpose, a.trigger, ...(a.inputs || []), ...(a.outputs || []), ...(a.skills || [])].join(' '), sample: m.isSample }));
    (und(m).entries || []).forEach((e) => docs.push({ tab: 'Knowledge base', href: '#/knowledge/understanding', title: 'You said: ' + e.heading, text: e.statement, sample: m.isSample }));
    (m.plan.derived?.systems || []).forEach((s) => docs.push({ tab: 'Systems', href: '#/systems/s/' + enc(s), title: s, text: s }));
    (m.plan.derived?.roles || []).forEach((r) => docs.push({ tab: 'Users and use case', href: '#/users/role/' + enc(r), title: 'Role: ' + r, text: r }));
    return docs.map((d) => { const t = lc(d.title + ' ' + d.text); return { ...d, score: terms.filter((x) => t.includes(x)).length }; })
      .filter((d) => d.score > 0).sort((a, b) => b.score - a.score).slice(0, 12);
  }
  CC.tabs.knowledge = function (m, parts) {
    const reqs = m.plan.requirements || [];
    if (parts[0] === 'req' && parts[1]) {
      const r = m.reqById.get(parts[1]);
      let h = crumbs([['#/knowledge', 'Knowledge base'], [null, parts[1]]]);
      if (!r) return h + '<p>No requirement ' + esc(parts[1]) + ' in the plan.</p>';
      const st = reqState(m, r);
      h += '<h1>' + esc(r.id) + '</h1><p style="font-size:1.1rem">' + esc(r.statement) + '</p><p class="muted">' + esc(r.kind) + ' · ' + esc(r.priority) + ' · ' + esc(r.cluster) + '</p>';
      if (r.kind === 'CONSTRAINT') h += '<p><strong>Built with, not built.</strong> The stories below use this tool; none builds it, by design.</p>';
      else h += '<p>' + (st === 'none' ? (r.priority === 'must' ? '<span class="gap-text">Gap: a must requirement with no story.</span>' : 'No story covers it yet (priority: ' + esc(r.priority) + ').') : st === 'built' ? 'Built: every story behind it is verified.' : 'Not built yet: ' + verifiedCount(m, r.fulfilled_by) + ' of ' + r.fulfilled_by.length + ' stories verified.') + sampleTag(m) + '</p>';
      return h + '<h2>' + (r.kind === 'CONSTRAINT' ? 'Used by' : 'Covered by') + '</h2>' + storyTable(m, r.fulfilled_by || [], 'knowledge', true);
    }
    if (parts[0] === 'understanding') {
      const u = und(m), groups = {};
      (u.entries || []).forEach((e) => { (groups[e.heading || e.dimension] = groups[e.heading || e.dimension] || []).push(e); });
      return crumbs([['#/knowledge', 'Knowledge base'], [null, 'What you told us']]) + '<h1>What you told us' + sampleTag(m) + '</h1>' +
        (Object.keys(groups).length ? Object.entries(groups).map(([k, es]) => '<h2>' + esc(k) + '</h2>' + es.map((e) => quote(m, e)).join('')).join('') : '<div class="panel">Nothing from your intake is recorded in <code>plan.derived.understanding</code> yet.</div>') +
        '<h2>Open questions</h2>' + ((u.unanswered || []).length ? '<ul class="plain">' + u.unanswered.map((q) => '<li>' + esc(typeof q === 'string' ? q : q.question || q.heading || JSON.stringify(q)) + '</li>').join('') + '</ul>' : '<p class="muted">None recorded.</p>');
    }
    if (parts[0] === 'decisions') {
      const rows = decisionRows(m);
      return crumbs([['#/knowledge', 'Knowledge base'], [null, 'Decisions and limits']]) + '<h1>Decisions and limits</h1><p class="muted">From <code>.colaberry/enrichment/&lt;story&gt;.json</code>, written as each story finishes.</p>' +
        (rows.length ? '<div class="table-scroll"><table><thead><tr><th>Story</th><th>Kind</th><th>Statement</th><th>Why / evidence</th></tr></thead><tbody>' + rows.map((r) => '<tr><td>' + storyLink(r.story, 'knowledge') + '</td><td>' + esc(r.kind) + '</td><td>' + esc(r.statement) + sampleTag(m) + '</td><td>' + esc([r.rationale, r.evidence].filter(Boolean).join(' · ')) + '</td></tr>').join('') + '</tbody></table></div>'
          : '<div class="panel">No story has recorded a decision or limit yet.</div>');
    }
    if (parts[0] === 'notes') {
      const notes = m.notes || [];
      return crumbs([['#/knowledge', 'Knowledge base'], [null, 'Notes']]) + '<h1>Notes</h1><p class="muted">Yours, from <code>command-center/notes.json</code>. Add to that file and reload.</p>' +
        (notes.length ? notes.map((n) => '<div class="panel" style="margin-bottom:.6rem"><div class="muted">' + esc(n.at || '') + sampleTag(m) + '</div>' + esc(n.text || '') + '</div>').join('') : '<div class="panel">No notes yet.</div>');
    }
    const stories = m.ordered;
    const kinds = [...new Set(reqs.map((r) => r.kind))], prios = [...new Set(reqs.map((r) => r.priority))];
    let h = '<h1>Knowledge base</h1>';
    h += '<form class="ask" id="ask"><label for="q"><strong>Ask the data on this page</strong></label><div class="ask-row"><input id="q" type="search" placeholder="e.g. Which stories touch PeopleSoft?" autocomplete="off"><button type="submit">Search</button></div>' +
      '<p class="muted" style="font-size:.8rem;margin:.3rem 0 0">A local search across the loaded files, not an AI model. It only finds what is written in your plan.</p><div id="answers"></div></form>';
    const matrixReqs = reqs.filter((r) => r.kind !== 'CONSTRAINT'), cons = reqs.filter((r) => r.kind === 'CONSTRAINT');
    h += '<h2>Traceability</h2><div class="filters"><label>Kind <select id="f-kind"><option value="">all</option>' + kinds.filter((k) => k !== 'CONSTRAINT').map((k) => '<option>' + esc(k) + '</option>').join('') + '</select></label>' +
      '<label>Priority <select id="f-prio"><option value="">all</option>' + prios.map((p) => '<option>' + esc(p) + '</option>').join('') + '</select></label>' +
      '<label>Text <input id="f-text" type="search" placeholder="filter requirements"></label></div>';
    h += '<div class="table-scroll"><table class="matrix"><thead><tr><th class="req-col">Requirement</th>' + stories.map((s) => '<th class="sc"><a href="#/knowledge/story/' + enc(s.id) + '" title="' + esc(s.id + ' ' + s.title) + '">' + esc(s.id.replace(/^STORY-0*/, '')) + '</a></th>').join('') + '<th>State</th></tr></thead><tbody>' +
      matrixReqs.map((r) => { const st = reqState(m, r), gap = st === 'none' && r.priority === 'must';
        return '<tr class="mrow' + (gap ? ' gap-row' : '') + '" data-kind="' + esc(r.kind) + '" data-prio="' + esc(r.priority) + '" data-text="' + esc(lc(r.id + ' ' + r.statement + ' ' + r.cluster)) + '"><td class="req-col"><a href="#/knowledge/req/' + enc(r.id) + '">' + esc(r.id) + '</a> <span class="muted">' + esc(r.kind) + ' · ' + esc(r.priority) + '</span><div class="req-text">' + esc(trunc(r.statement, 90)) + '</div></td>' +
          stories.map((s) => (r.fulfilled_by || []).includes(s.id) ? '<td class="cell on ' + esc(m.stateOf(s.id) || 'unknown') + '" title="' + esc(s.id + ': ' + stateWord(m.stateOf(s.id))) + '"><a href="#/knowledge/story/' + enc(s.id) + '">●</a></td>' : '<td class="cell"></td>').join('') +
          '<td>' + (gap ? '<span class="gap-text">gap: no story</span>' : st === 'none' ? '<span class="muted">no story (' + esc(r.priority) + ')</span>' : st === 'built' ? 'built' : 'not built') + '</td></tr>'; }).join('') +
      '</tbody></table></div><p class="muted" style="font-size:.8rem">Filled cell: the story fulfils the requirement, coloured by its verification state' + sampleTag(m) + '. Hover a column number for the story title.</p>';
    if (cons.length) h += '<h2>Built with, not built</h2><p class="muted" style="font-size:.85rem">Constraints name the tools the other stories are built with. They never get a story of their own; the stories listed use them.</p><div class="table-scroll"><table><thead><tr><th>Constraint</th><th>Used by</th></tr></thead><tbody>' +
      cons.map((r) => '<tr><td><a href="#/knowledge/req/' + enc(r.id) + '">' + esc(r.id) + '</a> ' + esc(r.statement) + '</td><td>' + ((r.fulfilled_by || []).map((id) => storyLink(id, 'knowledge')).join(', ') || '—') + '</td></tr>').join('') + '</tbody></table></div>';
    const u = und(m), rows = decisionRows(m), notes = m.notes || [];
    h += '<h2>Also in the knowledge base</h2><div class="grid">' +
      card('#/knowledge/understanding', '<div class="muted">What you told us</div><div class="big">' + (u.entries || []).length + '</div><p class="muted" style="margin:0">' + ((u.entries || []).length ? (u.entries.filter((e) => e.standing === 'confirmed').length + ' confirmed, ' + (u.unanswered || []).length + ' open questions' + sampleTag(m)) : 'Nothing from your intake is recorded yet.') + '</p>') +
      card('#/knowledge/decisions', '<div class="muted">Decisions and limits</div><div class="big">' + rows.length + '</div><p class="muted" style="margin:0">' + (rows.length ? 'From the stories’ enrichment files' + sampleTag(m) : 'No story has recorded one yet.') + '</p>') +
      card('#/knowledge/notes', '<div class="muted">Your notes</div><div class="big">' + notes.length + '</div><p class="muted" style="margin:0">' + (notes.length ? 'From command-center/notes.json' + sampleTag(m) : 'Add notes to command-center/notes.json.') + '</p>') + '</div>';

    CC.after.push((mm) => {
      const apply = () => { const k = document.getElementById('f-kind').value, p = document.getElementById('f-prio').value, t = lc(document.getElementById('f-text').value);
        document.querySelectorAll('tr.mrow').forEach((tr) => { tr.hidden = (k && tr.dataset.kind !== k) || (p && tr.dataset.prio !== p) || (t && !tr.dataset.text.includes(t)); }); };
      ['f-kind', 'f-prio', 'f-text'].forEach((id) => document.getElementById(id).addEventListener('input', apply));
      document.getElementById('ask').addEventListener('submit', (ev) => { ev.preventDefault();
        const q = document.getElementById('q').value.trim(), out = document.getElementById('answers');
        if (!q) { out.innerHTML = ''; return; }
        const hits = searchAll(mm, q);
        out.innerHTML = hits.length ? '<ul class="answers">' + hits.map((d) => '<li><a href="' + esc(d.href) + '">' + esc(d.title) + '</a>' + (d.sample ? ' <span class="sample-tag">SAMPLE</span>' : '') + ' <span class="muted">— from ' + esc(d.tab) + '</span><div class="muted" style="font-size:.85rem">' + esc(trunc(d.text, 160)) + '</div></li>').join('') + '</ul>'
          : '<p><strong>Nothing on this page matches “' + esc(q) + '”.</strong> The search only looks at your plan, stories, agents and intake answers; it does not guess.</p>'; });
    });
    return h;
  };
  function decisionRows(m) {
    const rows = [];
    Object.entries(m.enrichment || {}).forEach(([story, e]) => {
      (e.decisions || []).forEach((d) => rows.push({ story, kind: 'decision', statement: d.statement, rationale: d.rationale, evidence: d.evidence }));
      (e.limitations || []).forEach((d) => rows.push({ story, kind: 'limit', statement: d.statement, evidence: d.evidence }));
    });
    return rows;
  }

  // =================================================================
  // 9. Data model
  // =================================================================
  let dataModel, dataModelError;
  function loadDataModel() {
    if (dataModel !== undefined || dataModelError) return;
    dataModel = null;
    CC.fetchWithTimeout(CC.DATA_SOURCE.dataModel).then((d) => { dataModel = normalizeModel(d); CC.rerender(); })
      .catch((err) => { console.error(err); dataModelError = err.message; CC.rerender(); });
  }
  // data-model.json lists tables with typed fields (the format the demo scaffold reads).
  // Relationships are not typed twice: each ref field IS one, from the table it points at.
  function normalizeModel(d) {
    const tables = d.tables || [];
    const names = tables.map((t) => t.name);
    const target = (f) => names.find((n) => String(f.note || '').split(/[\s,]/)[0] === n) ||
      names.filter((n) => f.name.includes(n)).sort((a, b) => b.length - a.length)[0];
    const entities = tables.map((t, i) => ({
      name: t.name, col: t.col ?? i % 5, row: t.row ?? Math.floor(i / 5), description: t.purpose || '',
      fields: (t.fields || []).filter((f) => f.type !== 'id').map((f) => f.name),
      typed: (t.fields || []).filter((f) => f.type !== 'id'),
      requirements: t.derived_from || [],
    }));
    const relationships = [];
    tables.forEach((t) => (t.fields || []).filter((f) => f.type === 'ref').forEach((f) => {
      const to = target(f);
      if (to) relationships.push({ from: to, to: t.name, cardinality: /null/i.test(f.note || '') ? '0..*' : '1..*', via: f.name });
    }));
    return { entities, relationships, external: d.external || [] };
  }
  function erd(dm) {
    const bw = 158, fh = 14, gx = 32, gy = 26, padL = 130, top = 10;
    const ents = dm.entities || [];
    const rowsH = {}; ents.forEach((e) => { const h = 24 + Math.min(5, e.fields.length) * fh + 8; rowsH[e.row] = Math.max(rowsH[e.row] || 0, h); });
    const rowY = {}; let acc = top; Object.keys(rowsH).map(Number).sort((a, b) => a - b).forEach((r) => { rowY[r] = acc; acc += rowsH[r] + gy; });
    const maxCol = Math.max(...ents.map((e) => e.col));
    const W = padL + (maxCol + 1) * (bw + gx) + 20, H = acc;
    const box = {}; ents.forEach((e) => { box[e.name] = { x: padL + e.col * (bw + gx), y: rowY[e.row], w: bw, h: 24 + Math.min(5, e.fields.length) * fh + 8 }; });
    let s = '<svg class="diagram-svg erd" style="min-width:' + W + 'px" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Proposed entity-relationship diagram">';
    (dm.relationships || []).forEach((r) => { const a = box[r.from], b = box[r.to]; if (!a || !b) return;
      let x1, y1, x2, y2, d;
      if (a.x === b.x) { x1 = a.x + 20; y1 = a.y + a.h; x2 = b.x + 20; y2 = b.y; if (b.y < a.y) { y1 = a.y; y2 = b.y + b.h; }
        const bend = Math.abs(y2 - y1) > gy + 4 ? 'M' + (a.x + a.w) + ',' + (a.y + 12) + ' C' + (a.x + a.w + 30) + ',' + (a.y + 12) + ' ' + (b.x + b.w + 30) + ',' + (b.y + 12) + ' ' + (b.x + b.w) + ',' + (b.y + 12) : null;
        if (bend) { d = bend; x2 = b.x + b.w + 4; y2 = b.y + 12; } else d = 'M' + x1 + ',' + y1 + ' L' + x2 + ',' + y2;
      } else { const lr = a.x < b.x; x1 = lr ? a.x + a.w : a.x; y1 = a.y + 12; x2 = lr ? b.x : b.x + b.w; y2 = b.y + 12; const mx = (x1 + x2) / 2;
        d = 'M' + x1 + ',' + y1 + ' C' + mx + ',' + y1 + ' ' + mx + ',' + y2 + ' ' + x2 + ',' + y2; }
      s += '<path d="' + d + '" style="fill:none;stroke:var(--unknown);stroke-width:1.2"/><text x="' + (x2 + (a.x < b.x ? -4 : 4)) + '" y="' + (y2 - 4) + '" text-anchor="' + (a.x < b.x ? 'end' : 'start') + '" class="tiny card-label">' + esc(r.cardinality) + '</text>'; });
    (dm.external || []).forEach((x, i) => { const b = box[x.connects_to]; if (!b) return; const left = x.side === 'left';
      const ex = left ? 0 : W - 160, ey = b.y + 4;
      s += '<rect x="' + ex + '" y="' + ey + '" width="160" height="30" rx="15" class="node ext"/><text x="' + (ex + 80) + '" y="' + (ey + 19) + '" text-anchor="middle" class="tiny"><title>' + esc(x.name) + '</title>' + esc(trunc(x.name, 26)) + '</text>' +
        '<path d="M' + (left ? ex + 160 : ex) + ',' + (ey + 15) + ' L' + (left ? b.x : b.x + b.w) + ',' + (b.y + b.h - 10) + '" style="fill:none;stroke:var(--brand);stroke-dasharray:4 3"/>'; void i; });
    ents.forEach((e) => { const b = box[e.name];
      s += '<a href="#/data-model/e/' + enc(e.name) + '"><rect x="' + b.x + '" y="' + b.y + '" width="' + b.w + '" height="' + b.h + '" rx="6" class="node entity"/><rect x="' + b.x + '" y="' + b.y + '" width="' + b.w + '" height="22" rx="6" class="entity-head"/>' +
        '<text x="' + (b.x + 8) + '" y="' + (b.y + 15) + '" class="entity-name">' + esc(e.name) + '</text>' +
        e.fields.slice(0, 5).map((f, i) => '<text x="' + (b.x + 8) + '" y="' + (b.y + 36 + i * fh) + '" class="tiny">' + esc(f) + '</text>').join('') +
        (e.fields.length > 5 ? '<text x="' + (b.x + b.w - 8) + '" y="' + (b.y + 36 + 4 * fh) + '" text-anchor="end" class="tiny">+' + (e.fields.length - 5) + '</text>' : '') + '</a>'; });
    return s + '</svg>';
  }
  CC.tabs['data-model'] = function (m, parts) {
    loadDataModel();
    const arts = m.plan.derived?.artifacts || [];
    if (dataModelError) return '<h1>Data model</h1><div class="banner warn">Could not load <code>command-center/data-model.json</code>: ' + esc(dataModelError) + '</div>';
    if (!dataModel) return '<h1>Data model</h1><p class="muted">Loading the proposed model…</p>';
    const dm = dataModel, ents = dm.entities || [];
    if (parts[0] === 'e' && parts[1]) {
      const e = ents.find((x) => x.name === parts[1]);
      let h = crumbs([['#/data-model', 'Data model'], [null, parts[1]]]);
      if (!e) return h + '<p>No entity ' + esc(parts[1]) + ' in the proposed model.</p>';
      h += '<h1>' + esc(e.name) + ' <span class="pill">proposed, not built</span></h1><p>' + esc(e.description || '') + '</p>';
      h += '<h2>Fields</h2><div class="table-scroll"><table><thead><tr><th>Field</th><th>Type</th><th>Note</th></tr></thead><tbody>' +
        (e.typed || e.fields.map((f) => ({ name: f }))).map((f) => '<tr><td><code>' + esc(f.name) + '</code></td><td>' + esc(f.type || '') + '</td><td>' + esc(f.note || '') + '</td></tr>').join('') + '</tbody></table></div>';
      const rel = (dm.relationships || []).filter((r) => r.from === e.name || r.to === e.name);
      h += '<h2>Relationships</h2><ul class="plain">' + (rel.map((r) => '<li>One ' + esc(r.from) + ' has ' + esc(r.cardinality) + ' ' + esc(r.to) + (r.via ? ' (via <code>' + esc(r.via) + '</code>)' : '') + '</li>').join('') || '<li class="muted">none</li>') + '</ul>';
      const ext = (dm.external || []).filter((x) => x.connects_to === e.name);
      if (ext.length) h += '<h2>Crosses the edge</h2><ul class="plain">' + ext.map((x) => '<li>' + esc(x.direction === 'in' ? 'Comes in from ' : 'Goes out to ') + esc(x.name) + '</li>').join('') + '</ul>';
      h += '<h2>Requirements it serves</h2><ul class="plain">' + e.requirements.map((id) => { const r = m.reqById.get(id);
        return '<li><a href="#/knowledge/req/' + enc(id) + '">' + esc(id) + '</a> ' + (r ? esc(r.statement) : '<span class="gap-text">not in the current plan</span>') + '</li>'; }).join('') + '</ul>';
      const n = lc(e.name), writers = agentsOf(m).filter((a) => (a.outputs || []).some((o) => lc(o).includes(n))), readers = agentsOf(m).filter((a) => (a.inputs || []).some((o) => lc(o).includes(n)));
      h += '<h2>Agents</h2><p>' + (agentsOf(m).length ? 'Writes it: ' + (writers.map((a) => esc(a.name)).join(', ') || 'none') + ' · reads it: ' + (readers.map((a) => esc(a.name)).join(', ') || 'none') + sampleTag(m) : '<span class="muted">No agents in the plan yet, so no agent writes or reads it.</span>') + '</p>';
      const sids = [...new Set(e.requirements.flatMap((id) => m.reqById.get(id)?.fulfilled_by || []))];
      return h + '<h2>Stories that touch it</h2>' + storyTable(m, sids, 'data-model');
    }
    let h = '<h1>Data model</h1><div class="banner warn"><strong>Proposed, not built.</strong> These tables are a first proposal derived from your requirements, kept in <code>command-center/data-model.json</code>. Review it before any table is created.</div>';
    h += '<h2>Entities and relationships</h2><div class="panel diagram-card"><div class="table-scroll">' + erd(dm) + '</div><p class="muted" style="font-size:.8rem;margin-bottom:0">Click an entity for its fields, requirements and stories. Dashed blue: data crossing the edge of the system.</p></div>';
    h += '<h2>Named things the agents move</h2>' + (arts.length
      ? '<div class="table-scroll"><table><thead><tr><th>Artifact</th><th>Produced by</th><th>Read by</th></tr></thead><tbody>' + arts.map((a) => '<tr><td>' + esc(a.name) + sampleTag(m) + '</td><td>' + esc((a.produced_by || []).join(', ') || 'from outside') + '</td><td>' + esc((a.read_by || []).join(', ') || 'leaves the system') + '</td></tr>').join('') + '</tbody></table></div>'
      : '<div class="panel"><code>plan.derived.artifacts</code> is empty: the plan has no agents, so nothing is named as read or produced by one. The diagram above is drawn from your proposed model only.</div>');
    h += '<h2>All entities</h2><div class="grid">' + ents.map((e) => card('#/data-model/e/' + enc(e.name), '<h3>' + esc(e.name) + '</h3><p class="muted" style="margin:0;font-size:.85rem">' + esc(e.description || '') + '</p><p style="margin:.3rem 0 0;font-size:.8rem">' + e.fields.length + ' fields · ' + e.requirements.map(esc).join(', ') + '</p>')).join('') + '</div>';
    return h;
  };

  // =================================================================
  // 10. Potential ROI and time savings
  // =================================================================
  const ROI_INPUTS = [
    { key: 'volume', label: 'Items a week', unit: 'items', max: 1000, step: 1 },
    { key: 'minToday', label: 'Minutes per item today', unit: 'min', max: 240, step: 1 },
    { key: 'headless', label: 'Share of items handled headless', unit: '%', max: 100, step: 1 },
    { key: 'minAfter', label: 'Minutes per item once the system runs (items a person still touches)', unit: 'min', max: 240, step: 1 },
    { key: 'gated', label: 'Share of items that need a person to release a gate', unit: '%', max: 100, step: 1 },
    { key: 'review', label: 'Minutes a reviewer spends releasing one gated item', unit: 'min', max: 120, step: 1 },
    { key: 'rate', label: 'Loaded hourly rate', unit: '$/h', max: 300, step: 1 },
    { key: 'cost', label: 'What the build cost', unit: '$', max: 500000, step: 100 },
  ];
  const roiState = {};
  function firstNumber(text) {
    const r = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)?/i.exec(text || ''); if (!r) return null;
    const n = parseFloat(r[1]); return /^h/i.test(r[2] || '') ? n * 60 : n;
  }
  function roiSeeds(m) {
    const seeds = {};
    const vol = entriesFor(m, 'current_workflow').find((e) => /how many/i.test(e.heading || '')) || entriesFor(m, 'current_workflow')[0];
    const pain = entriesFor(m, 'pain_points').find((e) => /how long|how often/i.test(e.heading || '')) || entriesFor(m, 'pain_points')[0];
    if (vol && firstNumber(vol.statement) != null) seeds.volume = { value: firstNumber(vol.statement), source: 'student', quote: vol.statement };
    if (pain && firstNumber(pain.statement) != null) seeds.minToday = { value: firstNumber(pain.statement), source: 'student', quote: pain.statement };
    return seeds;
  }
  function roiFor(m) {
    const k = m.isSample ? 'sample' : 'real';
    if (!roiState[k]) roiState[k] = { seeds: roiSeeds(m), vals: {} };
    const st = roiState[k];
    if (!Object.keys(st.vals).length) Object.entries(st.seeds).forEach(([key, s]) => { st.vals[key] = { ...s }; });
    return st;
  }
  const fmtN = (n, d = 1) => (Math.round(n * 10 ** d) / 10 ** d).toLocaleString();
  function roiResults(m, st) {
    const v = (k) => st.vals[k]?.value, src = (k) => st.vals[k]?.source || null;
    const conf = (keys) => keys.some((k) => v(k) == null) ? 'unset' : keys.some((k) => src(k) === 'reader') ? 'reader' : 'student';
    const V = v('volume'), T = v('minToday'), h = v('headless') / 100, A = v('minAfter'), g = v('gated') / 100, R = v('review');
    const bars = [
      { label: 'Hours a week today', keys: ['volume', 'minToday'], val: () => V * T / 60, math: () => fmtN(V, 0) + ' items × ' + fmtN(T, 0) + ' min ÷ 60' },
      { label: 'Goes headless', keys: ['volume', 'minToday', 'headless'], val: () => -(V * h * T / 60), math: () => fmtN(V, 0) + ' × ' + fmtN(h * 100, 0) + '% × ' + fmtN(T, 0) + ' min ÷ 60' },
      { label: 'Shrinks, stays human', keys: ['volume', 'minToday', 'headless', 'minAfter'], val: () => -(V * (1 - h) * (T - A) / 60), math: () => fmtN(V, 0) + ' × ' + fmtN((1 - h) * 100, 0) + '% × (' + fmtN(T, 0) + ' − ' + fmtN(A, 0) + ') min ÷ 60' },
      { label: 'Review added back', keys: ['volume', 'gated', 'review'], val: () => V * g * R / 60, math: () => fmtN(V, 0) + ' × ' + fmtN(g * 100, 0) + '% × ' + fmtN(R, 0) + ' min ÷ 60' },
    ].map((b) => ({ ...b, conf: conf(b.keys), value: conf(b.keys) === 'unset' ? null : b.val() }));
    const allKeys = ['volume', 'minToday', 'headless', 'minAfter', 'gated', 'review'];
    const savedConf = conf(allKeys);
    const saved = savedConf === 'unset' ? null : -(bars[1].value + bars[2].value + bars[3].value);
    bars.push({ label: 'Hours a week saved', conf: savedConf, value: saved, total: true, math: () => 'headless + shrink − review = ' + fmtN(-bars[1].value) + ' + ' + fmtN(-bars[2].value) + ' − ' + fmtN(bars[3].value) });
    // waterfall
    const known = bars.filter((b) => b.value != null).map((b) => Math.abs(b.value));
    const maxV = Math.max(1, bars[0].value || 0, ...known);
    const W = 760, H = 250, bw = 110, gap = 40, base = 200, sc = (n) => n / maxV * 160;
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="waterfall" role="img" aria-label="Savings waterfall"><defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" style="fill:var(--bg)"/><line x1="0" y1="0" x2="0" y2="6" style="stroke:var(--unknown);stroke-width:2"/></pattern></defs>';
    s += '<line x1="0" x2="' + W + '" y1="' + base + '" y2="' + base + '" style="stroke:var(--line)"/>';
    let run = bars[0].value || 0;
    bars.forEach((b, i) => { const x = 10 + i * (bw + gap);
      let y, hgt;
      if (b.value == null) { y = base - 60; hgt = 60; }
      else if (i === 0 || b.total) { hgt = sc(Math.abs(b.value)); y = base - hgt; }
      else { const before = run, after = run + b.value; run = after; hgt = Math.max(1, sc(Math.abs(b.value))); y = base - sc(Math.max(before, after)); }
      s += '<rect x="' + x + '" y="' + y + '" width="' + bw + '" height="' + hgt + '" class="wf ' + b.conf + '"/>' +
        '<text x="' + (x + bw / 2) + '" y="' + (y - 6) + '" text-anchor="middle" class="wf-val">' + (b.value == null ? '—' : (b.value < 0 ? '−' : i && !b.total ? '+' : '') + fmtN(Math.abs(b.value)) + ' h') + '</text>' +
        '<text x="' + (x + bw / 2) + '" y="' + (base + 16) + '" text-anchor="middle" class="tiny">' + esc(b.label) + '</text>'; });
    s += '</svg>';
    let out = s + '<ul class="math">' + bars.map((b) => '<li class="' + b.conf + '"><strong>' + esc(b.label) + ':</strong> ' + (b.value == null ? 'set an assumption to see this' : esc(b.math()) + ' = ' + fmtN(b.value) + ' h') + '</li>').join('') + '</ul>';
    const rate = v('rate'), cost = v('cost');
    out += '<div class="grid">' +
      '<div class="panel"><div class="muted">Value a year</div><div class="big">' + (saved != null && rate != null ? '$' + fmtN(saved * rate * 52, 0) : '—') + '</div><div class="tiny-text">' + (saved != null && rate != null ? fmtN(saved) + ' h × $' + fmtN(rate, 0) + ' × 52 weeks' : 'set an assumption to see this') + '</div></div>' +
      '<div class="panel"><div class="muted">Payback</div><div class="big">' + (saved > 0 && rate && cost != null ? fmtN(cost / (saved * rate)) + ' weeks' : '—') + '</div><div class="tiny-text">' + (saved > 0 && rate && cost != null ? '$' + fmtN(cost, 0) + ' ÷ (' + fmtN(saved) + ' h × $' + fmtN(rate, 0) + ')' : 'set an assumption to see this') + '</div></div></div>';
    const used = ROI_INPUTS.map((i) => src(i.key));
    const nS = used.filter((x) => x === 'student').length, nR = used.filter((x) => x === 'reader').length, nU = used.filter((x) => !x).length;
    out += '<p class="share"><strong>' + nR + ' of ' + ROI_INPUTS.length + ' inputs are your own assumptions, ' + nS + ' came from you at intake, and ' + nU + ' are not set.</strong> ' +
      (nU ? 'The total cannot be computed until every input it needs is set.' : nR ? 'Most of what this total says rests on the assumptions you chose.' : 'Every input came from your intake.') + '</p>';
    return out;
  }
  CC.tabs.roi = function (m, parts) {
    const st = roiFor(m);
    const stories = m.plan.stories || [], headless = stories.filter((s) => s.workspace?.kind === 'headless'), ws = stories.filter((s) => s.workspace?.kind !== 'headless');
    if (parts[0] === 'stories') return crumbs([['#/roi', 'Potential ROI'], [null, parts[1] === 'headless' ? 'Headless stories' : 'Stories with a screen']]) +
      '<h1>' + (parts[1] === 'headless' ? 'Headless stories: where time comes back' : 'Stories that put a person in front of a screen') + '</h1>' + storyTable(m, (parts[1] === 'headless' ? headless : ws).map((s) => s.id), 'roi', true);
    let h = '<div class="banner warn"><strong>Modelled, not measured.</strong> Every figure here is computed from the inputs on this screen. It becomes a measurement once the system logs how long each run actually took and how often a gate was released without a change.</div>';
    h += '<h1>Potential ROI and time savings</h1>';
    h += '<p>This tab states no return of its own. ' + (Object.keys(st.seeds).length ? 'Inputs marked “as you stated it” came from your intake; everything else is yours to set.' + sampleTag(m) : 'Your intake recorded no volume and no time-per-item, so every input starts empty. Set them to see the model.') + '</p>';
    h += '<div class="grid">' + card('#/roi/stories/headless', '<div class="muted">Headless: no human surface</div><div class="big">' + headless.length + ' <small>of ' + stories.length + ' stories</small></div><p class="muted" style="margin:0">Where the time comes back.</p>') +
      card('#/roi/stories/workspace', '<div class="muted">A person in front of a screen</div><div class="big">' + ws.length + ' <small>of ' + stories.length + ' stories</small></div><p class="muted" style="margin:0">Where time moves rather than disappears.</p>') + '</div>';
    h += '<h2>Savings waterfall</h2><div class="roi-layout"><div class="panel" id="roi-results">' + roiResults(m, st) + '</div>';
    h += '<div class="panel roi-controls"><h3>Assumptions</h3>' + ROI_INPUTS.map((i) => { const c = st.vals[i.key];
      const tag = !c ? '<span class="src unset">not set</span>' : c.source === 'student' ? '<span class="src student">as you stated it</span>' : '<span class="src reader">your assumption</span>';
      return '<div class="ctl"><label for="roi-' + i.key + '">' + esc(i.label) + ' ' + tag + '</label>' +
        '<div class="ctl-row"><input type="range" id="roi-r-' + i.key + '" data-key="' + i.key + '" min="0" max="' + i.max + '" step="' + i.step + '" value="' + (c ? c.value : 0) + '"' + (c ? '' : ' class="unset-range"') + '>' +
        '<input type="number" id="roi-' + i.key + '" data-key="' + i.key + '" min="0" step="' + i.step + '" value="' + (c ? c.value : '') + '" placeholder="—"> <span class="muted">' + esc(i.unit) + '</span></div>' +
        (c?.quote ? '<div class="tiny-text">“' + esc(c.quote) + '”' + sampleTag(m) + '</div>' : '') + '</div>'; }).join('') +
      '<button type="button" id="roi-reset">Reset to what the intake stated</button></div></div>';
    // today vs after
    const wf = entriesFor(m, 'current_workflow');
    h += '<h2>Where an item travels</h2><div class="panel">' + (wf.length ? '<p style="margin-top:0"><strong>Today, as you put it:</strong> “' + esc(wf.map((e) => e.statement).join(' ')) + '”' + sampleTag(m) + '</p>' : '<p style="margin-top:0" class="muted">Your intake recorded no steps for how the work runs today, so there is no “today” path to draw.</p>') +
      '<p style="margin-bottom:0"><strong>Once this runs, from your plan:</strong> ' + headless.length + ' stor' + (headless.length === 1 ? 'y runs' : 'ies run') + ' with no person (' + headless.map((s) => esc(s.workspace?.ref || s.title)).join(', ') + '); ' + ws.length + ' still put a person in front of a screen.</p></div>';
    // per-release timeline
    const dated = m.releases.filter((r) => r.starts_on);
    h += '<h2>When each saving could start</h2>' + (dated.length ? '<div class="table-scroll"><table><thead><tr><th>Release</th><th>Starts</th><th>Headless stories in it</th><th>Screen stories in it</th></tr></thead><tbody>' +
      m.releases.map((r) => { const ids = r.story_ids || []; const hl = ids.filter((id) => planStory(m, id)?.workspace?.kind === 'headless').length;
        return '<tr><td><a href="#/project/release/' + enc(r.key) + '">' + esc(r.key + ' · ' + r.name) + '</a></td><td>' + esc(r.starts_on ? fmtDay(r.starts_on) : 'undated') + '</td><td>' + hl + '</td><td>' + (ids.length - hl) + '</td></tr>'; }).join('') +
      '</tbody></table></div><p class="muted" style="font-size:.85rem">Nothing is saved before the first release ships; this model shows no saving before ' + esc(fmtDay(dated.map((r) => r.starts_on).sort()[0])) + '.</p>' : '<p class="muted">The plan has no release dates.</p>');
    // agents table
    const agents = agentsOf(m);
    h += '<h2>Agents and the review they owe</h2>' + (agents.length ? '<div class="table-scroll"><table><thead><tr><th>Agent</th><th>Autonomy</th><th>Gates</th><th>Minutes per gated item</th></tr></thead><tbody>' +
      agents.map((a) => '<tr><td><a href="#/agents/a/' + enc(a.name) + '">' + esc(a.name) + '</a>' + sampleTag(m) + '</td><td>' + esc(AUTONOMY[a.autonomy_level] || a.autonomy_level) + '</td><td>' + ((a.approval_gates || []).map(esc).join('<br>') || 'none') + '</td><td>' + ((a.approval_gates || []).length ? (st.vals.review ? esc(st.vals.review.value) + ' (your assumption)' : 'not set') : '—') + '</td></tr>').join('') + '</tbody></table></div>'
      : '<div class="panel">No agents in the plan, so no agent carries gates or minutes yet.</div>');
    CC.after.push((mm) => {
      const update = (key, raw) => { const n = raw === '' ? null : parseFloat(raw);
        if (n == null || isNaN(n)) delete st.vals[key]; else st.vals[key] = { value: n, source: 'reader' };
        document.getElementById('roi-results').innerHTML = roiResults(mm, st);
        const c = st.vals[key], lab = document.querySelector('label[for="roi-' + key + '"] .src');
        if (lab) { lab.className = 'src ' + (c ? 'reader' : 'unset'); lab.textContent = c ? 'your assumption' : 'not set'; }
        const r = document.getElementById('roi-r-' + key), num = document.getElementById('roi-' + key);
        if (r && c) { r.value = c.value; r.classList.remove('unset-range'); } if (num && document.activeElement !== num) num.value = c ? c.value : ''; };
      document.querySelectorAll('.roi-controls input').forEach((inp) => inp.addEventListener('input', () => update(inp.dataset.key, inp.value)));
      document.getElementById('roi-reset').addEventListener('click', () => { st.vals = {}; CC.rerender(); });
    });
    return h;
  };
})();
