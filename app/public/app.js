// Grant and Contract Management: the browser side. Plain JS, hash routes, no build step.
(function () {
  'use strict';
  const $app = document.getElementById('app');
  const S = { me: null, meta: null };

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const words = (s) => String(s || '').replace(/_/g, ' ');
  const cap = (s) => { s = words(s); return s.charAt(0).toUpperCase() + s.slice(1); };
  const pill = (s) => `<span class="pill ${esc(s)}">${esc(cap(s))}</span>`;
  const when = (iso) => { if (!iso) return '—'; const d = new Date(iso); return Number.isNaN(d.getTime()) ? esc(iso) : d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); };
  const day = (iso) => { if (!iso) return '—'; const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso); return Number.isNaN(d.getTime()) ? esc(iso) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };
  // Shorten before escaping: cutting escaped text can split an entity and show "&quo".
  const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const can = (p) => !!(S.me && S.me.permissions.includes(p));
  const typeLabel = (t) => ({ rfq: 'RFQ', rfp: 'RFP' }[t] || cap(t));
  const person = (id) => (S.meta.people.find((p) => p.id === id) || {}).name || id;

  // ---------- API: every call has a timeout; every write carries an idempotency key ----------
  async function api(method, path, body, key) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (key) headers['Idempotency-Key'] = key;
    let res;
    try {
      res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: 'same-origin', signal: AbortSignal.timeout(15000) });
    } catch (err) {
      throw new Error(err.name === 'TimeoutError' ? 'The server did not answer in time. Nothing was changed twice; try again.' : 'Could not reach the server: ' + err.message);
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (err) { throw new Error('The server sent something unreadable (' + res.status + ')'); }
    if (res.status === 401 && path !== '/api/me') { S.me = null; location.hash = '#/signin'; }
    if (!res.ok) { const e = new Error((data && data.message) || res.statusText); e.status = res.status; e.data = data; throw e; }
    return data;
  }
  const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());

  function flash(msg, kind = 'ok') {
    const f = document.getElementById('flash');
    f.innerHTML = msg ? `<div class="${kind}">${esc(msg)}</div>` : '';
    if (msg && kind === 'ok') setTimeout(() => { if (f.textContent === msg) f.innerHTML = ''; }, 5000);
  }
  const fail = (err) => { flash(err.message, 'err'); return null; };

  // ---------- chrome ----------
  async function counts() {
    const out = {};
    const jobs = [api('GET', '/api/messages').then((m) => { out.inbox = m.filter((x) => !x.read_at).length; }), api('GET', '/api/tasks/mine').then((t) => { out.tasks = t.filter((x) => x.status !== 'done').length; })];
    if (can('review.decide')) jobs.push(api('GET', '/api/reviews/mine').then((r) => { out.reviews = r.length; }));
    const results = await Promise.allSettled(jobs);
    results.filter((r) => r.status === 'rejected').forEach((r) => console.error('count failed', r.reason));
    return out;
  }
  async function drawChrome(route) {
    const who = document.getElementById('who'); const nav = document.getElementById('nav');
    if (!S.me) { who.innerHTML = ''; nav.innerHTML = ''; return; }
    who.innerHTML = `<span>${esc(S.me.name)} · ${esc(S.me.role)}</span><button type="button" class="secondary" data-action="signout">Sign out</button>`;
    const c = await counts();
    const b = (n) => (n ? `<span class="badge">${n}</span>` : '');
    const items = [
      can('document.search') && ['documents', 'Documents'],
      can('review.decide') && ['reviews', 'My reviews' + b(c.reviews)],
      ['tasks', 'My tasks' + b(c.tasks)],
      ['inbox', 'Inbox' + b(c.inbox)],
      can('report.run') && ['insights', 'Insights'],
      can('report.run') && ['reports', 'Reports'],
      can('document.search') && ['routes', 'Approval routes'],
      can('role.manage') && ['admin', 'Roles and permissions'],
      can('audit.read') && ['audit', 'Audit trail'],
    ].filter(Boolean);
    nav.innerHTML = items.map(([k, label]) => `<a href="#/${k}" class="${route === k ? 'on' : ''}">${label}</a>`).join('');
  }

  // ---------- screens ----------
  async function signin() {
    const people = await api('GET', '/api/session/people');
    $app.innerHTML = `<h1>Sign in</h1>
      <div class="dev-note">Development sign-in: choose a person to act as. Every name here is fictional. This is replaced by TxDOT single sign-on before real use.</div>
      <div class="people">${people.map((p) => `<button type="button" data-action="signin" data-id="${esc(p.id)}"><strong>${esc(p.name)}</strong><br><span class="muted small">${esc(p.role)}${p.is_external ? ' · external' : ''}</span></button>`).join('')}</div>`;
  }

  function searchForm(q) {
    const opt = (list, val, label) => `<option value="">Any</option>` + list.map((x) => `<option value="${esc(x.v)}"${x.v === val ? ' selected' : ''}>${esc(x.l)}</option>`).join('');
    return `<form class="panel" data-form="search"><div class="row">
      <div><label>Words in the title or fields<input name="q" value="${esc(q.q || '')}" placeholder="e.g. Pine Hollow"></label></div>
      <div><label>Type<select name="document_type">${opt(S.meta.document_types.map((t) => ({ v: t, l: typeLabel(t) })), q.document_type)}</select></label></div>
      <div><label>Status<select name="status">${opt(S.meta.statuses.map((t) => ({ v: t, l: cap(t) })), q.status)}</select></label></div>
      <div><label>District or division<select name="org_segment_id">${opt(S.meta.org_segments.map((s) => ({ v: s.id, l: s.name })), q.org_segment_id)}</select></label></div>
      <div class="actions"><button type="submit">Search</button><a class="btn secondary" href="#/documents">Clear</a></div>
    </div></form>`;
  }
  async function documents(q) {
    const r = await api('GET', '/api/documents?' + new URLSearchParams(q));
    $app.innerHTML = `<div class="actions"><h1>Documents</h1>${can('document.create') ? '<a class="btn" href="#/new">Initiate a document</a>' : ''}</div>
      ${searchForm(q)}
      <p class="muted small">${r.total} found</p>
      ${r.results.length ? `<div class="table-wrap"><table><thead><tr><th>Title</th><th>Type</th><th>Status</th><th>District</th><th>Owner</th><th>Due</th></tr></thead><tbody>
        ${r.results.map((d) => `<tr class="click" data-href="#/doc/${esc(d.id)}"><td><a href="#/doc/${esc(d.id)}">${esc(d.title)}</a></td><td>${esc(typeLabel(d.document_type))}</td><td>${pill(d.status)}</td><td>${esc(d.org_segment)}</td><td>${esc(d.owner)}</td><td>${day(d.due_at)}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="panel empty">${esc(r.message)} Try fewer filters${can('document.create') ? ', or <a href="#/new">initiate a new document</a>' : ''}.</div>`}`;
  }

  function templateInputs(type, values = {}) {
    const t = S.meta.templates[type] || {};
    const kind = { money: 'number" step="0.01" min="0', percent: 'number" step="0.1" min="0" max="100', number: 'number', date: 'date', email: 'email', text: 'text' };
    return Object.entries(t).map(([k, f]) => `<div><label>${esc(cap(k))}<input name="data.${esc(k)}" type="${kind[f] || 'text'}" value="${esc(values[k] == null ? '' : values[k])}" data-format="${esc(f)}"></label></div>`).join('');
  }
  function newDoc() {
    if (!can('document.create')) { $app.innerHTML = '<div class="panel empty">Your role cannot initiate documents.</div>'; return; }
    const type = S.newType || 'grant';
    $app.innerHTML = `<p><a href="#/documents">← Documents</a></p><h1>Initiate a document</h1>
      <form class="panel" data-form="new" data-key="${newKey()}">
        <div class="row">
          <div><label>Title<input name="title" required maxlength="200"></label></div>
          <div><label>Type<select name="document_type" data-action="pick-type">${S.meta.document_types.map((t) => `<option value="${t}"${t === type ? ' selected' : ''}>${esc(typeLabel(t))}</option>`).join('')}</select></label></div>
          <div><label>District or division<select name="org_segment_id">${S.meta.org_segments.map((s) => `<option value="${esc(s.id)}"${s.id === S.me.org_segment_id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label></div>
          <div><label>Due<input name="due_at" type="date"></label></div>
        </div>
        <h2>What the ${esc(typeLabel(type))} template needs</h2>
        <p class="muted small">Fill in what you know now. Anything left blank is flagged when the document is generated, not lost.</p>
        <div class="row">${templateInputs(type)}</div>
        <p class="actions"><button type="submit">Initiate</button><a class="btn secondary" href="#/documents">Cancel</a></p>
      </form>`;
  }

  function routeView(d) {
    if (!d.steps.length) return `<div class="warn">No approval route is defined for ${esc(typeLabel(d.document_type))} documents yet. An administrator can add one under Approval routes.</div>`;
    // Reviews arrive oldest first, so the last one per step is the current round's.
    const latest = {};
    d.reviews.forEach((r) => { latest[r.workflow_step_id] = r; });
    const tiers = [...new Set(d.steps.map((s) => s.tier))];
    return tiers.map((t) => `<div class="tier"><h3>Tier ${t}${d.steps.filter((s) => s.tier === t).length > 1 ? ' · reviewed at the same time' : ''}</h3>
      ${d.steps.filter((s) => s.tier === t).map((s) => { const r = latest[s.id]; return `<div class="step"><span>${esc(s.name)} <span class="muted small">· ${esc(s.approver_role)}</span></span><span>${r ? `${esc(r.reviewer)} ${pill(r.decision)}` : '<span class="muted small">not yet opened</span>'}</span></div>`; }).join('')}
    </div>`).join('');
  }

  async function docPage(id) {
    const d = await api('GET', '/api/documents/' + encodeURIComponent(id));
    const myReview = d.reviews.find((r) => r.reviewer_id === S.me.id && r.decision === 'pending');
    const t = S.meta.templates[d.document_type] || {};
    const fieldRows = Object.entries(d.data).map(([k, v]) => `<dt>${esc(cap(k))}</dt><dd>${esc(t[k] === 'money' ? Number(v).toLocaleString(undefined, { style: 'currency', currency: 'USD' }) : v)}</dd>`).join('');
    const audit = can('audit.read') ? await api('GET', '/api/audit?document_id=' + encodeURIComponent(id) + '&limit=50') : null;
    $app.innerHTML = `<p><a href="#/documents">← Documents</a></p>
      <div class="actions"><h1>${esc(d.title)}</h1>${pill(d.status)}</div>
      <p class="muted">${esc(typeLabel(d.document_type))} · ${esc(d.org_segment)} · owned by ${esc(d.owner)} · due ${day(d.due_at)}</p>
      <div class="actions">
        ${can('workflow.start') && d.status === 'draft' ? `<button type="button" data-action="start" data-id="${esc(d.id)}" data-key="${newKey()}">Send for review</button>` : ''}
        ${can('workflow.start') && d.status === 'in_review' ? `<button type="button" class="secondary" data-action="advance" data-id="${esc(d.id)}">Retry routing</button>` : ''}
        ${myReview ? `<a class="btn" href="#/reviews">Your review is waiting</a>` : ''}
      </div>
      <div class="grid2">
        <div>
          <h2>Approval route${d.workflow ? ': ' + esc(d.workflow) : ''}</h2><div class="panel">${routeView(d)}</div>
          <h2>Review history</h2>
          ${d.reviews.length ? `<div class="table-wrap"><table><thead><tr><th>Step</th><th>Reviewer</th><th>Decision</th><th>Comment</th><th>Decided</th></tr></thead><tbody>
            ${d.reviews.map((r) => `<tr><td>${esc(r.step)} <span class="muted small">tier ${r.tier}</span></td><td>${esc(r.reviewer)}</td><td>${pill(r.decision)}</td><td>${esc(r.comment || '')}</td><td>${when(r.decided_at)}</td></tr>`).join('')}
          </tbody></table></div>` : '<div class="panel empty">Not sent for review yet.</div>'}
          <h2>Tasks</h2>
          ${d.tasks.length ? `<div class="table-wrap"><table><thead><tr><th>Task</th><th>Assigned to</th><th>By</th><th>Status</th><th>Due</th></tr></thead><tbody>
            ${d.tasks.map((x) => `<tr><td>${esc(x.summary)}</td><td>${esc(x.assignee)}</td><td>${esc(x.assigner)}</td><td>${pill(x.status)}</td><td>${day(x.due_on)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="panel empty">No tasks yet.</div>'}
          ${can('task.create') ? `<form class="panel" data-form="task" data-id="${esc(d.id)}" data-key="${newKey()}"><h3>Assign a task</h3><div class="row">
            <div><label>What needs doing<input name="summary" required maxlength="300"></label></div>
            <div><label>Assign to<select name="assigned_to" required><option value="">Choose…</option>${S.meta.people.filter((p) => p.id !== S.me.id).map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.role)}</option>`).join('')}</select></label></div>
            <div><label>Due<input name="due_on" type="date"></label></div>
            <div class="actions"><button type="submit">Assign</button></div></div></form>` : ''}
          ${audit ? `<h2>Audit trail for this document</h2><div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Outcome</th></tr></thead><tbody>
            ${audit.map((a) => `<tr><td>${when(a.at)}</td><td>${esc(a.actor_name || 'System')}</td><td>${esc(a.action)}</td><td>${pill(a.outcome)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        </div>
        <div>
          <h2>Fields</h2><div class="panel">${fieldRows ? `<dl class="fields">${fieldRows}</dl>` : '<span class="muted">None recorded.</span>'}</div>
          <h2>Versions</h2><div class="panel">${d.versions.map((v) => `<div class="step"><span><a href="#/doc/${esc(d.id)}/v/${v.version_no}">v${v.version_no}</a> · ${esc(v.change_summary)}<br><span class="muted small">${esc(v.created_by)}, ${when(v.created_at)}</span>${v.warnings.length ? `<br><span class="small">⚠ ${esc(v.warnings.join('; '))}</span>` : ''}</span></div>`).join('')}</div>
          ${can('document.generate') ? `<form class="panel" data-form="generate" data-id="${esc(d.id)}" data-key="${newKey()}"><h3>Generate a new version</h3>
            <p class="muted small">Carries forward every field already recorded. Add or correct fields below; blanks leave the current value.</p>
            ${templateInputs(d.document_type, {})}
            <label>What changed<input name="change_summary" maxlength="300" placeholder="Generated from existing information"></label>
            <p><button type="submit">Generate</button></p><div id="gen-out"></div></form>` : ''}
        </div>
      </div>`;
  }

  async function versionPage(id, no) {
    const v = await api('GET', `/api/documents/${encodeURIComponent(id)}/versions/${encodeURIComponent(no)}`);
    $app.innerHTML = `<p><a href="#/doc/${esc(id)}">← Back to the document</a></p><h1>Version ${v.version_no}</h1>
      <p class="muted">${esc(v.change_summary)} · ${esc(v.created_by)}, ${when(v.created_at)}</p>
      ${v.intact ? '' : '<div class="flash"><div class="err">This version fails its integrity check and is not shown.</div></div>'}
      ${v.warnings.length ? `<div class="warn">${esc(v.warnings.join('; '))}</div>` : ''}
      ${v.content ? `<div class="panel"><dl class="fields">${Object.entries(v.content).filter(([k]) => k !== '_meta').map(([k, val]) => `<dt>${esc(cap(k))}</dt><dd>${esc(val)}</dd>`).join('')}</dl></div>
      ${v.content._meta ? `<p class="muted small">Generated by ${esc(v.content._meta.generated_by)} from version ${esc(v.content._meta.from_version)}; owner ${esc(v.content._meta.owner)}, ${esc(v.content._meta.org_segment)}.</p>` : ''}` : ''}`;
  }

  async function reviews() {
    const list = await api('GET', '/api/reviews/mine');
    $app.innerHTML = `<h1>My reviews</h1><p class="muted">Reviews where you are the next approver. Reviews in the same tier run at the same time; the next tier opens when all are approved.</p>
      ${list.length ? list.map((r) => `<form class="panel" data-form="decide" data-id="${esc(r.id)}" data-key="${newKey()}">
        <div class="actions"><h3><a href="#/doc/${esc(r.document_id)}">${esc(r.title)}</a></h3>${pill('pending')}</div>
        <p class="muted small">${esc(typeLabel(r.document_type))} · ${esc(r.step)}, tier ${r.tier} · from ${esc(r.owner)} · requested ${when(r.requested_at)}</p>
        <label>Comment (needed to return it)<textarea name="comment" maxlength="2000"></textarea></label>
        <p class="actions"><button type="submit" name="decision" value="approved">Approve</button><button type="submit" class="danger" name="decision" value="returned">Return to author</button></p>
      </form>`).join('') : '<div class="panel empty">Nothing is waiting on you.</div>'}`;
  }

  async function tasks() {
    const list = await api('GET', '/api/tasks/mine');
    $app.innerHTML = `<h1>My tasks</h1>${list.length ? `<div class="table-wrap"><table><thead><tr><th>Task</th><th>Document</th><th>From</th><th>Due</th><th>Status</th></tr></thead><tbody>
      ${list.map((t) => `<tr><td>${esc(t.summary)}</td><td>${can('document.search') ? `<a href="#/doc/${esc(t.document_id)}">${esc(t.document)}</a>` : esc(t.document)}</td><td>${esc(t.assigner)}</td><td>${day(t.due_on)}</td>
        <td><select data-action="task-status" data-id="${esc(t.id)}" aria-label="Status">${['open', 'in_progress', 'done'].map((s) => `<option value="${s}"${s === t.status ? ' selected' : ''}>${cap(s)}</option>`).join('')}</select></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="panel empty">No tasks assigned to you.</div>'}`;
  }

  async function inbox() {
    const list = await api('GET', '/api/messages');
    $app.innerHTML = `<h1>Inbox</h1>${list.length ? `<div class="table-wrap"><table><thead><tr><th></th><th>Subject</th><th>From</th><th>Sent</th></tr></thead><tbody>
      ${list.map((m) => `<tr class="click" data-action="read" data-id="${esc(m.id)}" data-href="${m.document_id && can('document.search') ? '#/doc/' + esc(m.document_id) : ''}"><td>${m.read_at ? '' : '●'}</td><td><strong>${esc(m.subject)}</strong><br><span class="small muted">${esc(m.body)}</span></td><td>${esc(m.sender || 'System')}</td><td>${when(m.sent_at)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="panel empty">No messages.</div>'}`;
  }

  // Real-time insights (STORY-025): figures computed on request; out-of-date or conflicting data is called out.
  const num = (v, unit) => (unit === 'USD' ? Number(v).toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }) : Number(v).toLocaleString());
  function barChart(c) {
    if (!c.series.length) return '<p class="muted small">No data yet.</p>';
    const max = Math.max(...c.series.map((s) => Math.abs(s.value)), 1);
    return `<table class="bars" aria-label="${esc(c.title)}"><tbody>${c.series.map((s) => `<tr><th scope="row">${esc(typeLabel(s.label))}</th>
      <td><progress class="bar" max="100" value="${Math.max(2, Math.round((Math.abs(s.value) / max) * 100))}" aria-hidden="true"></progress></td><td class="num">${esc(num(s.value, c.unit))}</td></tr>`).join('')}</tbody></table>`;
  }
  async function insights(data) {
    const d = data || await api('GET', '/api/insights');
    $app.innerHTML = `<div class="actions"><h1>Insights</h1>${can('payment.submit') ? `<button type="button" data-action="insights-refresh">Refresh from PeopleSoft</button>` : ''}<button type="button" class="secondary" data-action="insights-reload">Regenerate</button></div>
      <p class="muted">Computed from live data at ${when(d.generated_at)} for ${esc(d.generated_by.name)}. Payment settlement last synced from PeopleSoft: ${d.sources.peoplesoft.last_synced_at ? when(d.sources.peoplesoft.last_synced_at) : 'never'}.</p>
      ${d.warnings.map((w) => `<div class="warn" role="alert">⚠ ${esc(w.message)}</div>`).join('')}
      <div class="kpis">${d.kpis.map((k) => `<div class="panel kpi${k.stale ? ' stale' : ''}"><div class="small muted">${esc(k.label)}${k.stale ? ' · may be out of date' : ''}</div><div class="kpi-value">${esc(num(k.value, k.unit))}</div></div>`).join('')}</div>
      ${d.charts.map((c) => `<div class="panel"><h3>${esc(c.title)}${c.stale ? ' <span class="small muted">· may be out of date</span>' : ''}</h3>${barChart(c)}</div>`).join('')}`;
  }

  // Custom reports and export (STORY-026). A download is checked against the server's SHA-256, so a
  // file cut off by the network is reported rather than saved.
  const FORMATS = { csv: 'CSV', xlsx: 'Excel', json: 'JSON', pdf: 'PDF' };
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  async function download(path) {
    let res; let buf;
    try { res = await fetch(path, { credentials: 'same-origin', signal: AbortSignal.timeout(30000) }); } catch (err) {
      throw new Error(err.name === 'TimeoutError' ? 'The export did not finish in time. Nothing was saved; try again.' : 'The export was interrupted (' + err.message + '). Nothing was saved; try again.');
    }
    if (!res.ok) {
      let msg = res.statusText;
      try { msg = (await res.json()).message || msg; } catch (err) { console.error('unreadable error reply', err); }
      throw new Error(msg);
    }
    try { buf = await res.arrayBuffer(); } catch (err) { throw new Error('The export was interrupted while downloading. Nothing was saved; try again.'); }
    const want = res.headers.get('X-Content-SHA256');
    if (want && crypto.subtle && hex(await crypto.subtle.digest('SHA-256', buf)) !== want) throw new Error('The downloaded file does not match what the server sent (it may have been cut off). Nothing was saved; try again.');
    const name = (/filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '') || [])[1] || 'report';
    const url = URL.createObjectURL(new Blob([buf], { type: res.headers.get('Content-Type') || 'application/octet-stream' }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return { name, rows: res.headers.get('X-Row-Count'), truncated: res.headers.get('X-Report-Truncated') === 'true' };
  }
  async function reports(result) {
    const [list, meta] = await Promise.all([api('GET', '/api/reports'), api('GET', '/api/reports/meta')]);
    $app.innerHTML = `<h1>Reports</h1><p class="muted">Your saved reports, limited to what your role may see. Export any of them as ${Object.values(FORMATS).join(', ')}.</p>
      ${list.length ? `<div class="table-wrap"><table><thead><tr><th>Report</th><th>Source</th><th>Updated</th><th>Export</th></tr></thead><tbody>
        ${list.map((r) => `<tr><td><a href="#/reports" data-action="report-run" data-id="${esc(r.id)}">${esc(r.name)}</a></td><td>${esc((meta.sources[r.query.source] || {}).label || r.query.source)}</td><td>${when(r.updated_at)}</td>
          <td class="wrap">${Object.entries(FORMATS).map(([f, label]) => `<button type="button" class="secondary" data-action="report-export" data-id="${esc(r.id)}" data-format="${f}">${label}</button>`).join(' ')}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="panel empty">No saved reports yet.</div>'}
      <div id="report-out">${result ? reportTable(result, meta) : ''}</div>
      <form class="panel" data-form="report-new" data-key="${newKey()}"><h3>Save a report</h3><div class="row">
        <div><label>Name<input name="name" required maxlength="120"></label></div>
        <div><label>Source<select name="source">${Object.entries(meta.sources).map(([k, s]) => `<option value="${esc(k)}">${esc(s.label)}</option>`).join('')}</select></label></div>
        <div><label>Default export<select name="export_format">${Object.entries(FORMATS).map(([f, l]) => `<option value="${f}">${l}</option>`).join('')}</select></label></div>
        <div class="actions"><button type="submit">Save report</button></div></div></form>`;
  }
  // Show values the way people read them; exports keep the raw values.
  const CODED = ['status', 'document_type', 'agreement_type'];
  function cellView(v, col, type) {
    if (v === null || v === undefined || v === '') return '—';
    if (type === 'date') return String(v).length > 10 ? when(v) : day(v);
    if (type === 'number' || typeof v === 'number') return esc(/budget|value|amount|total/.test(col) && !/^count/.test(col) ? num(v, 'USD') : num(v));
    if (CODED.includes(col)) return esc(typeLabel(v));
    return esc(v);
  }
  function reportTable(r, meta) {
    const fields = ((meta && meta.sources[r.report.query.source]) || {}).fields || {};
    const numeric = (c) => fields[c] === 'number' || /^(count|sum_|avg_|min_|max_)/.test(c);
    return `<div class="panel"><h3>${esc(r.report.name)}</h3><p class="small muted">Generated ${when(r.generated_at)} · ${r.row_count} row(s)${r.truncated ? ' · more rows matched than the limit' : ''}</p>
      <div class="table-wrap"><table><thead><tr>${r.columns.map((c) => `<th${numeric(c) ? ' class="num"' : ''}>${esc(cap(c))}</th>`).join('')}</tr></thead><tbody>${r.rows.map((row) => `<tr>${r.columns.map((c) => `<td${numeric(c) ? ' class="num"' : ''}>${cellView(row[c], c, fields[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  }

  async function routes() {
    const list = await api('GET', '/api/workflows');
    const roles = can('workflow.manage') ? await api('GET', '/api/roles').catch(() => S.meta.people.map((p) => ({ id: p.role_id, name: p.role }))) : [];
    const uniq = [...new Map(roles.map((r) => [r.id, r])).values()];
    const stepRow = (i) => `<div class="row"><div><label>Step ${i + 1} name<input name="step_name_${i}"></label></div><div><label>Tier<input name="step_tier_${i}" type="number" min="1" value="${i < 2 ? 1 : 2}"></label></div><div><label>Approver role<select name="step_role_${i}"><option value="">—</option>${uniq.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}</select></label></div></div>`;
    $app.innerHTML = `<h1>Approval routes</h1><p class="muted">Each document type follows its own route. Steps in the same tier are reviewed at the same time.</p>
      ${list.filter((w) => w.is_active).map((w) => `<div class="panel"><div class="actions"><h3>${esc(w.name)}</h3><span class="pill">${esc(typeLabel(w.document_type))}</span></div>
        ${[...new Set(w.steps.map((s) => s.tier))].map((t) => `<div class="tier"><h3>Tier ${t}</h3>${w.steps.filter((s) => s.tier === t).map((s) => `<div class="step"><span>${esc(s.name)}</span><span class="muted">${esc(s.approver_role)}</span></div>`).join('')}</div>`).join('')}</div>`).join('')}
      ${S.meta.document_types.filter((t) => !list.some((w) => w.is_active && w.document_type === t)).map((t) => `<div class="warn">No route for ${esc(typeLabel(t))} documents: they cannot be sent for review.</div>`).join('')}
      ${can('workflow.manage') ? `<form class="panel" data-form="route" data-key="${newKey()}"><h3>Define a route</h3><p class="muted small">Replaces the active route for that type. Drafts move to the new route; documents already in review keep theirs.</p>
        <div class="row"><div><label>Route name<input name="name" required></label></div><div><label>Document type<select name="document_type">${S.meta.document_types.map((t) => `<option value="${t}">${esc(typeLabel(t))}</option>`).join('')}</select></label></div></div>
        ${[0, 1, 2, 3].map(stepRow).join('')}<p><button type="submit">Save route</button></p></form>` : ''}`;
  }

  async function admin() {
    const roles = await api('GET', '/api/roles');
    const perms = Object.entries(S.meta.permissions);
    $app.innerHTML = `<h1>Roles and permissions</h1><p class="muted">Sensitive actions are allowed only to roles that hold the permission. Every change and every access attempt is in the audit trail.</p>
      <form class="table-wrap" data-form="perms"><table class="check-grid"><thead><tr><th>Permission</th>${roles.map((r) => `<th>${esc(r.name)}</th>`).join('')}</tr></thead><tbody>
        ${perms.map(([p, label]) => `<tr><td>${esc(label)}<br><span class="muted small">${esc(p)}</span></td>${roles.map((r) => `<td><input type="checkbox" name="${esc(r.id)}" value="${esc(p)}"${r.permissions.includes(p) ? ' checked' : ''} aria-label="${esc(r.name)}: ${esc(label)}"></td>`).join('')}</tr>`).join('')}
      </tbody></table><p class="wrap actions"><button type="submit">Save permissions</button></p></form>
      <h2>People and their roles</h2><div class="table-wrap"><table><thead><tr><th>Person</th><th>Role</th></tr></thead><tbody>
        ${S.meta.people.map((p) => `<tr><td>${esc(p.name)}${p.is_external ? ' <span class="muted small">external</span>' : ''}</td><td><select data-action="assign-role" data-id="${esc(p.id)}" aria-label="Role for ${esc(p.name)}">${roles.map((r) => `<option value="${esc(r.id)}"${r.id === p.role_id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select></td></tr>`).join('')}
      </tbody></table></div>
      <form class="panel" data-form="role" data-key="${newKey()}"><h3>Add a role</h3><div class="row"><div><label>Name<input name="name" required maxlength="80"></label></div><div><label>Description<input name="description" maxlength="300"></label></div><div class="actions"><button type="submit">Add role</button></div></div></form>`;
  }

  async function auditPage(q) {
    const list = await api('GET', '/api/audit?' + new URLSearchParams({ limit: 200, ...q }));
    $app.innerHTML = `<h1>Audit trail</h1><p class="muted">Append-only. Every search, change, routing step, access attempt and refusal, newest first.</p>
      <form class="panel" data-form="audit"><div class="row"><div><label>Action starts with<input name="action" value="${esc(q.action || '')}" placeholder="e.g. review."></label></div>
        <div><label>Outcome<select name="outcome"><option value="">Any</option>${['ok', 'allowed', 'denied', 'failed'].map((o) => `<option${o === q.outcome ? ' selected' : ''}>${o}</option>`).join('')}</select></label></div>
        <div class="actions"><button type="submit">Filter</button></div></div></form>
      <div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Outcome</th><th>Detail</th></tr></thead><tbody>
      ${list.map((a) => `<tr><td>${when(a.at)}</td><td>${esc(a.actor_name || 'System')}</td><td>${esc(a.action)}${a.document_id ? `<br><a class="small" href="#/doc/${esc(a.document_id)}">document</a>` : ''}</td><td>${pill(a.outcome)}</td><td class="small" title="${esc(JSON.stringify(a.detail))}">${esc(short(JSON.stringify(a.detail), 220))}</td></tr>`).join('')}
      </tbody></table></div>`;
  }

  // ---------- router ----------
  // Renders run one after another, so a slow earlier screen can never paint over a later one.
  let chain = Promise.resolve();
  function render() { chain = chain.then(renderNow, renderNow); return chain; }
  async function renderNow() {
    const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
    const parts = path.split('/').filter(Boolean);
    const q = Object.fromEntries(new URLSearchParams(qs || ''));
    try {
      if (!S.me) {
        try { S.me = await api('GET', '/api/me'); } catch (err) { if (err.status !== 401) throw err; }
      }
      if (!S.me) { await drawChrome(); return await signin(); }
      if (!S.meta) S.meta = await api('GET', '/api/meta');
      const top = parts[0] || (can('document.search') ? 'documents' : 'tasks');
      await drawChrome(top === 'doc' || top === 'new' ? 'documents' : top);
      if (top === 'signin') return await signin();
      if (top === 'documents') return await documents(q);
      if (top === 'new') return await newDoc();
      if (top === 'doc' && parts[2] === 'v') return await versionPage(parts[1], parts[3]);
      if (top === 'doc') return await docPage(parts[1]);
      if (top === 'reviews') return await reviews();
      if (top === 'tasks') return await tasks();
      if (top === 'inbox') return await inbox();
      if (top === 'insights') return await insights();
      if (top === 'reports') return await reports();
      if (top === 'routes') return await routes();
      if (top === 'admin') return await admin();
      if (top === 'audit') return await auditPage(q);
      $app.innerHTML = '<div class="panel empty">No such page. <a href="#/documents">Go to documents</a></div>';
    } catch (err) {
      $app.innerHTML = `<div class="panel empty">${esc(err.status === 403 ? 'Your role cannot see this page.' : err.message)}</div>`;
    }
  }
  // A message set just before navigating survives that one navigation.
  window.addEventListener('hashchange', () => { if (S.keepFlash) S.keepFlash = false; else flash(''); render(); });

  // ---------- actions ----------
  const formData = (form, submitter) => {
    const out = { data: {} };
    new FormData(form, submitter).forEach((v, k) => {
      if (k.startsWith('data.')) {
        if (v === '') return;
        const f = form.querySelector(`[name="${CSS.escape(k)}"]`).dataset.format;
        out.data[k.slice(5)] = ['money', 'number', 'percent'].includes(f) ? Number(v) : v;
      } else out[k] = v;
    });
    return out;
  };
  async function busy(el, fn) { if (el) el.disabled = true; try { return await fn(); } catch (err) { return fail(err); } finally { if (el) el.disabled = false; } }

  document.addEventListener('submit', async (e) => {
    const form = e.target; const kind = form.dataset.form; if (!kind) return;
    e.preventDefault();
    const btn = e.submitter; const v = formData(form, btn); const key = form.dataset.key;
    if (kind === 'search') { const q = Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== 'data' && x)); location.hash = '#/documents?' + new URLSearchParams(q); return; }
    if (kind === 'audit') { const q = Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== 'data' && x)); location.hash = '#/audit?' + new URLSearchParams(q); return; }
    await busy(btn, async () => {
      if (kind === 'new') {
        const d = await api('POST', '/api/documents', { title: v.title, document_type: v.document_type, org_segment_id: v.org_segment_id, due_at: v.due_at || null, data: v.data }, key);
        flash('Document initiated.'); S.keepFlash = true; location.hash = '#/doc/' + d.id;
      } else if (kind === 'task') {
        const t = await api('POST', `/api/documents/${form.dataset.id}/tasks`, { summary: v.summary, assigned_to: v.assigned_to, due_on: v.due_on || null }, key);
        flash(`Assigned to ${t.assignee}${t.notified ? ', who has been notified' : ''}.`); render();
      } else if (kind === 'generate') {
        const g = await api('POST', `/api/documents/${form.dataset.id}/generate`, { data: v.data, change_summary: v.change_summary || undefined }, key);
        flash(`Version ${g.version_no} generated with ${g.carried_forward.length} fields carried forward.`);
        await render();
        if (g.warnings.length) { const out = document.getElementById('gen-out'); if (out) out.innerHTML = `<div class="warn">Generated, but some information is missing: ${esc(g.warnings.join('; '))}.</div>`; }
      } else if (kind === 'decide') {
        const r = await api('POST', `/api/reviews/${form.dataset.id}/decision`, { decision: btn.value, comment: v.comment || null }, key);
        flash(r.routing_error ? `Recorded, but the next tier could not be assigned: ${r.routing_error}` : r.decision === 'approved' ? (r.document_status === 'approved' ? 'Approved. That was the last step on the route.' : 'Approved.') : 'Returned to the author.', r.routing_error ? 'err' : 'ok');
        render();
      } else if (kind === 'route') {
        const steps = [0, 1, 2, 3].map((i) => ({ name: v['step_name_' + i], tier: Number(v['step_tier_' + i]), approver_role_id: v['step_role_' + i] })).filter((s) => s.name && s.approver_role_id);
        await api('POST', '/api/workflows', { name: v.name, document_type: v.document_type, steps }, key);
        flash('Route saved.'); render();
      } else if (kind === 'perms') {
        const roles = await api('GET', '/api/roles');
        for (const r of roles) {
          const want = [...form.querySelectorAll(`input[name="${CSS.escape(r.id)}"]:checked`)].map((i) => i.value).sort();
          if (want.join() !== [...r.permissions].sort().join()) await api('PUT', `/api/roles/${r.id}/permissions`, { permissions: want });
        }
        S.me = await api('GET', '/api/me'); flash('Permissions saved.'); render();
      } else if (kind === 'report-new') {
        await api('POST', '/api/reports', { name: v.name, query: { source: v.source }, export_format: v.export_format }, key);
        flash('Report saved.'); render();
      } else if (kind === 'role') {
        await api('POST', '/api/roles', { name: v.name, description: v.description, permissions: [] }, key);
        flash('Role added. Tick its permissions above.'); render();
      }
    });
  });

  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-action], tr[data-href]'); if (!el) return;
    const a = el.dataset.action;
    if (a === 'signin') return busy(el, async () => { S.me = await api('POST', '/api/session', { user_id: el.dataset.id }); S.meta = null; location.hash = '#/'; render(); });
    if (a === 'signout') return busy(el, async () => { await api('DELETE', '/api/session', {}); S.me = null; S.meta = null; location.hash = '#/signin'; render(); });
    if (a === 'start') return busy(el, async () => {
      const r = await api('POST', `/api/documents/${el.dataset.id}/start`, {}, el.dataset.key);
      flash(r.opened.length ? `Sent for review: ${r.opened.map((o) => `${o.step} → ${o.reviewer}`).join(', ')}.` : 'Sent for review.'); render();
    });
    if (a === 'advance') return busy(el, async () => { const r = await api('POST', `/api/documents/${el.dataset.id}/advance`, {}); flash(r.opened.length ? 'Routing resumed.' : 'Nothing to route: the current tier is still under review.'); render(); });
    if (a === 'insights-reload') return busy(el, () => insights());
    if (a === 'report-run') { e.preventDefault(); return busy(el, async () => reports(await api('POST', `/api/reports/${el.dataset.id}/run`, {}))); }
    if (a === 'report-export') return busy(el, async () => { const d = await download(`/api/reports/${el.dataset.id}/export?format=${encodeURIComponent(el.dataset.format)}`); flash(`Exported ${d.name} (${d.rows} row(s))${d.truncated ? '. More rows matched than the report limit.' : '.'}`); });
    if (a === 'insights-refresh') return busy(el, async () => { const d = await api('POST', '/api/insights/refresh', {}); await insights(d); flash(d.refreshed.ok ? 'Refreshed from PeopleSoft.' : 'PeopleSoft could not be fully refreshed; see the warning.', d.refreshed.ok ? 'ok' : 'err'); });
    if (a === 'read') { busy(null, () => api('POST', `/api/messages/${el.dataset.id}/read`, {})).then(() => { if (el.dataset.href) location.hash = el.dataset.href; else render(); }); return; }
    if (!a && el.dataset.href && !e.target.closest('a')) location.hash = el.dataset.href;
  });

  document.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.dataset.action === 'pick-type') { S.newType = el.value; const title = el.form.title.value; newDoc(); document.querySelector('[name=title]').value = title; }
    if (el.dataset.action === 'task-status') busy(el, async () => { await api('PATCH', `/api/tasks/${el.dataset.id}`, { status: el.value }); flash('Task updated.'); });
    if (el.dataset.action === 'assign-role') busy(el, async () => { await api('PUT', `/api/users/${el.dataset.id}/role`, { role_id: el.value }); S.meta = await api('GET', '/api/meta'); flash('Role changed.'); }).then((r) => { if (r === null) render(); });
  });

  render();
})();
