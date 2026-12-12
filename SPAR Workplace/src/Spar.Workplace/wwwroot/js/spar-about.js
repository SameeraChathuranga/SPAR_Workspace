/* SPAR Workplace – Administration › About System: the single place for platform information.
   Reuses what the platform already has – nothing is copied into new master data:
     • version, build, environment, health and statistics: GET /api/about (server: assembly version, build stamp, site mode,
       counts over the existing records, database and backup checks, active sessions, open P1 tickets)
     • release history, What's New and platform capabilities: help/release-notes.json (shipped with every update, beside the
       Help Centre content)
     • modules: the platform's own module list (MODULES) and menu groups
     • documentation: the existing User Guide, user journey PDFs and the Help Centre
     • owners, support and escalation contacts, upcoming enhancements, module status and the maintenance log: the existing
       settings record (DB.settings.about), changed by configuration administrators on the Manage tab
   The former "About and Security Notice" text stays as the Security notice tab. Module key and permission (about, ABOUT_VIEW)
   are unchanged. Loaded after server-adapter.js and spar-workspace.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const nf = n => n == null || n === '' ? '—' : Number(n).toLocaleString('en-LK');
  const day = v => v ? (String(v).length <= 7 ? String(v) : fd(v)) : '—';
  const ago = v => { if (!v) return ''; const h = (Date.now() - new Date(v)) / 36e5; return h < 1 ? Math.max(1, Math.round(h * 60)) + ' min ago' : h < 48 ? Math.round(h) + ' h ago' : Math.round(h / 24) + ' days ago'; };
  const canManage = () => hasPermission('CONFIG_EDIT_ALL');
  const cfgOf = () => (DB.settings && DB.settings.about) || {};

  safe(() => { const m = MODULES.find(x => x.k === 'about'); if (m) { m.l = 'About System'; m.i = 'info'; } });

  /* ------------------------------------------------------------------ data from the server and the release notes */
  let INFO = null, NOTES = null, LOADING = false, ERR = '';
  function load(force) {
    if (LOADING || (INFO && NOTES && !force)) return;
    LOADING = true;
    Promise.all([
      fetch('api/about', { credentials: 'include', headers: { 'Accept': 'application/json' } }).then(r => r.ok ? r.json() : r.json().then(j => { throw new Error(j.error || j.message || r.status); })),
      fetch('help/release-notes.json', { cache: 'no-cache' }).then(r => r.json())
    ]).then(([a, n]) => { INFO = a; NOTES = n; ERR = ''; }).catch(e => { ERR = e.message || String(e); })
      .finally(() => { LOADING = false; if (ROUTE.m === 'about') render(); });
  }
  window.abRefresh = () => { INFO = null; load(true); render(); };

  /* ------------------------------------------------------------------ small widgets */
  const ENV = { Development: ['DEVELOPMENT', 'blue'], Test: ['TEST', 'amber'], Production: ['PRODUCTION', 'green'] };
  const dot = s => `<span class="ab-dot ${s}" aria-hidden="true"></span>`;
  const kpi = (n, l, sub, go_, tone) => `<button type="button" class="ab-kpi ${tone || ''}" ${go_ ? `onclick="${esc(go_)}"` : 'tabindex="-1"'}><span class="ab-kpi-n">${n}</span><span class="ab-kpi-l">${esc(l)}</span>${sub ? `<span class="ab-kpi-s">${esc(sub)}</span>` : ''}</button>`;
  const MSTAT = { ENABLED: ['Enabled', 'green'], DISABLED: ['Disabled', ''], DEVELOPMENT: ['Under development', 'blue'], PLANNED: ['Planned', 'amber'] };
  const USTAT = { PLANNED: ['Planned', 'amber'], IN_PROGRESS: ['In progress', 'blue'], DONE: ['Delivered', 'green'], ON_HOLD: ['On hold', ''] };
  const current = () => NOTES && (NOTES.releases || []).find(r => r.version === NOTES.current) || (NOTES && (NOTES.releases || [])[0]) || null;

  function platformNames() {
    const b = DB.settings.branding || {};
    return { name: (NOTES && NOTES.system) || 'SPAR Workplace', title: (NOTES && NOTES.subtitle) || 'People • Assets • Services • Operations', org: DB.settings.orgName || 'SPAR Sri Lanka', desc: (NOTES && NOTES.description) || '' };
  }
  function hero() {
    const p = platformNames(), r = current() || {}, env = ENV[INFO && INFO.environment] || ['—', ''];
    const mismatch = INFO && NOTES && INFO.version && NOTES.current && INFO.version !== NOTES.current;
    return `<div class="ab-hero"><div class="ab-hero-l"><div class="ab-logo">${ic('info')}</div><div><h2>${esc(p.name)} <span class="ab-ver">v${esc((INFO && INFO.version) || (NOTES && NOTES.current) || '…')}</span> ${badge(env[0], env[1])}</h2>
        <div class="ab-sub">${esc(p.title)} · ${esc(p.org)}</div>${p.desc ? `<p class="ab-desc">${esc(p.desc)}</p>` : ''}</div></div>
      <dl class="ab-facts">${[['Current version', (INFO && INFO.version) || '…'], ['Build number', (INFO && INFO.build) || '…'], ['Release number', r.release || '—'], ['Environment', INFO ? INFO.environment + ' (' + INFO.site + ' site)' : '…'], ['Release date', day(r.date)], ['Last updated', INFO ? fdt(INFO.builtAt) : '…']]
        .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></div>
      ${mismatch ? `<div class="alert warn">The server reports version ${esc(INFO.version)} but the release notes describe ${esc(NOTES.current)}. Install the complete update package.</div>` : ''}`;
  }
  function stats() {
    if (!INFO) return `<div class="ab-kpis">${Array.from({ length: 9 }, () => '<div class="ab-kpi ab-skel"></div>').join('')}</div>`;
    const s = INFO.stats || {}, forms = safe(() => window.SPAR_FORMS.keys().length, s.formDesigns);
    return `<div class="ab-kpis">${kpi(nf(s.employees), 'Total employees', 'people ever registered', "go('employees')")}${kpi(nf(s.activeEmployees), 'Active employees', 'in an active employment', "go('employees')")}
      ${kpi(nf(s.assets), 'Total assets', nf(s.registerItems) + ' register items in all', "go('as-register')")}${kpi(nf(s.tickets), 'Helpdesk tickets', nf(s.openTickets) + ' open now', "go('hd-all')")}
      ${kpi(nf(s.documents), 'Documents', 'in the document library', "go('doclib')")}${kpi(nf(forms), 'Digital forms', 'forms and request types', "go('reqcat')")}
      ${kpi(nf((s.formSubmissions || 0) + (s.accessRequests || 0)), 'Requests', nf(s.formSubmissions) + ' forms · ' + nf(s.accessRequests) + ' access', "go('req-reports')")}${kpi(nf(s.locations), 'Locations', 'active stores and offices', "go('config',{c:'locations'})")}
      ${kpi(nf(s.users), 'Users', 'active of ' + nf(s.usersTotal) + ' accounts', "go('useraccts')")}${s.registryApps != null ? kpi(nf(s.registryApps), 'IT systems', nf(s.repositories) + ' source-code repositories', "go('registry')") : ''}</div>`;
  }
  function healthItems() {
    if (!INFO) return [];
    const d = INFO.database || {}, maint = (cfgOf().maintenance || []).slice().sort((a, b) => String(b.date).localeCompare(a.date))[0];
    const backups = [d.lastSqlBackup, d.lastAppBackup].filter(Boolean).sort().reverse(), last = backups[0];
    const bh = last ? (Date.now() - new Date(last)) / 36e5 : null;
    return [
      ['Application', 'ok', 'Running', `Since ${fdt(INFO.serverStarted)} · ${INFO.runtime}`],
      ['Database', d.state === 'OK' ? 'ok' : 'bad', d.state === 'OK' ? 'Connected' : d.state === 'EMPTY' ? 'Not set up' : 'Not available', (d.engine || 'PostgreSQL') + (d.name ? ' · ' + d.name : '')],
      ['Last backup', bh == null ? 'warn' : bh <= 26 ? 'ok' : bh <= 24 * 7 ? 'warn' : 'bad', last ? fdt(last) : 'None found', last ? ago(last) + (d.lastSqlBackup && last === d.lastSqlBackup ? ' · database dump' : ' · in-app backup') : 'Take one in SPAR Workplace Server Manager › Backup and restore'],
      ['Last maintenance', maint ? 'ok' : 'warn', maint ? day(maint.date) : fdt(INFO.builtAt), maint ? maint.note || '' : 'Last update installed (no maintenance recorded)'],
      ['Active users', 'ok', nf(INFO.activeUsers), 'signed in and active in the last 15 minutes'],
      ['Open critical tickets', INFO.openCritical ? 'bad' : 'ok', nf(INFO.openCritical), INFO.openCritical ? 'P1 tickets not yet resolved' : 'No open P1 tickets']
    ];
  }
  const healthGrid = compact => `<div class="ab-health ${compact ? 'compact' : ''}">${healthItems().map(([l, s, v, sub]) => `<div class="ab-h ${s}">${dot(s)}<div><div class="ab-h-l">${esc(l)}</div><div class="ab-h-v">${esc(v)}</div>${compact ? '' : `<div class="ab-h-s">${esc(sub)}</div>`}</div></div>`).join('') || '<p class="small muted">Loading…</p>'}</div>`;

  /* ------------------------------------------------------------------ tabs */
  function overview() {
    const r = current(), c = cfgOf(), up = (c.upcoming || []).filter(u => u.status !== 'DONE').slice(0, 5), own = c.owners || {};
    const owners = [['Business owner', own.business], ['System owner', own.system], ['Technical owner', own.technical], ['Support team', own.support], ['Development team', own.development]];
    return stats() + `<div class="ab-grid">
      <div class="panel"><h3><span>What's new in ${esc(r ? 'v' + r.version : 'this release')}</span><button class="btn sm" onclick="go('about',{tab:'releases'})">All release notes</button></h3><div class="pb">
        ${r ? `<div class="small muted">${esc(day(r.date))} · ${esc(r.title || '')}</div><ul class="ab-list">${(r.highlights || []).map(h => `<li>${esc(h)}</li>`).join('')}</ul>${(r.newModules || []).length ? `<div class="ab-tags">${r.newModules.map(m => `<span class="ab-tag">New: ${esc(m)}</span>`).join('')}</div>` : ''}` : '<p class="small muted">Loading…</p>'}</div></div>
      <div class="panel"><h3><span>System health</span><button class="btn sm" onclick="go('about',{tab:'health'})">Details</button></h3><div class="pb">${healthGrid(true)}</div></div>
      <div class="panel"><h3>Platform ownership</h3><div class="pb"><dl class="ab-kv">${owners.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v ? esc(v) : '<span class="muted">Not set' + (canManage() ? ' – Manage tab' : '') + '</span>'}</dd>`).join('')}</dl></div></div>
      <div class="panel"><h3><span>Upcoming enhancements</span>${canManage() ? `<button class="btn sm" onclick="go('about',{tab:'manage'})">Publish</button>` : ''}</h3><div class="pb">${up.length ? `<ul class="ab-up">${up.map(u => `<li><div><b>${esc(u.title)}</b>${u.description ? `<div class="small muted">${esc(u.description)}</div>` : ''}</div><div class="ab-up-r">${badge(...(USTAT[u.status] || USTAT.PLANNED))}${u.target ? `<div class="small muted">${esc(day(u.target))}</div>` : ''}</div></li>`).join('')}</ul>` : '<p class="small muted" style="margin:0">No planned enhancements have been published yet.</p>'}</div></div>
    </div>
    <div class="panel"><h3>Platform capabilities</h3><div class="pb"><div class="ab-caps">${((NOTES && NOTES.capabilities) || []).map(([t, d]) => `<div class="ab-cap"><b>${esc(t)}</b><span>${esc(d)}</span></div>`).join('') || '<p class="small muted">Loading…</p>'}</div></div></div>`;
  }
  const ICONS = { People: 'users', Access: 'key', 'Store operations': 'box', 'Customer care': 'crm', Helpdesk: 'laptop', 'Repair logistics': 'swap', 'Service management': 'settings', 'Issued items': 'box', Registers: 'db', 'Asset management': 'server', 'ELV Systems': 'plug', Lifecycle: 'history', Documents: 'file', Finance: 'invoice', Insight: 'chart', Administration: 'settings', 'Master Data': 'masterdata', Overview: 'home' };
  function moduleGroups() {
    const ms = cfgOf().moduleStatus || {}, groups = new Map();
    MODULES.filter(m => m.g && !['Help', 'Supplier portal', 'Custom registers'].includes(m.g)).forEach(m => { if (!groups.has(m.g)) groups.set(m.g, []); groups.get(m.g).push(m); });
    const extra = [];
    if (window.SPAR_COMPLIANCE_ON === false) extra.push({ g: 'People', k: 'compliance', l: 'Compliance Documents', status: 'DISABLED', note: 'Kept in the HR system' });
    return [...groups.entries()].map(([g, mods]) => {
      const st = ms[g] || 'ENABLED', label = g === 'Documents' ? 'Documents & Requests' : g;
      const screens = mods.filter(m => m.nav !== false).map(m => ({ l: m.l, status: ms['m:' + m.k] || 'ENABLED', mine: safe(() => canSeeModule(m), false), k: m.k }))
        .concat(extra.filter(x => x.g === g).map(x => ({ l: x.l, status: x.status, note: x.note })));
      return { g, label, st, screens };
    }).concat((cfgOf().plannedModules || []).map(p => ({ g: p.name, label: p.name, st: p.status || 'PLANNED', screens: [], note: p.description })));
  }
  function modulesTab() {
    const gs = moduleGroups(), counts = Object.keys(MSTAT).map(k => [k, gs.filter(g => g.st === k).length]);
    return `<div class="ab-legend">${counts.map(([k, n]) => `${badge(MSTAT[k][0] + ' · ' + n, MSTAT[k][1])}`).join(' ')}<span class="small muted">Modules marked “Yours” are open to you; others depend on your role.</span></div>
      <div class="ab-mods">${gs.map(g => `<div class="ab-mod ${g.st.toLowerCase()}"><div class="ab-mod-h"><span class="ab-mod-i">${ic(ICONS[g.g] || 'file')}</span><b>${esc(g.label)}</b>${badge(...MSTAT[g.st])}</div>
        ${g.note ? `<div class="small muted">${esc(g.note)}</div>` : ''}<ul>${g.screens.map(sc => `<li><span>${esc(sc.l)}${sc.note ? ` <span class="small muted">– ${esc(sc.note)}</span>` : ''}</span><span>${sc.mine ? '<span class="ab-mine">Yours</span>' : ''}${sc.status !== 'ENABLED' ? badge(...MSTAT[sc.status]) : ''}</span></li>`).join('')}</ul></div>`).join('')}</div>`;
  }
  function releaseBlock(r, open) {
    const sec = (t, a) => a && a.length ? `<div class="ab-rs"><b>${esc(t)}</b><ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '';
    return `<li class="ab-rel ${open ? 'cur' : ''}"><span class="ab-rel-dot" aria-hidden="true"></span><details ${open ? 'open' : ''}><summary><span class="ab-ver">v${esc(r.version)}</span> <b>${esc(r.title || '')}</b> <span class="small muted">${esc(day(r.date))}${r.release ? ' · ' + esc(r.release) : ''}</span>${open ? ' ' + badge('Current release', 'green') : ''}</summary>
      <div class="ab-rel-b">${sec('Highlights', r.highlights)}${sec('New modules', r.newModules)}${sec('Enhancements', r.enhancements)}${sec('Improvements', r.improvements)}${sec('Bug fixes', r.fixes)}${sec('Removed', r.removed)}</div></details></li>`;
  }
  const releasesTab = () => !NOTES ? '<p class="small muted">Loading…</p>' : `<div class="panel"><div class="pb"><ol class="ab-timeline">${(NOTES.releases || []).map((r, i) => releaseBlock(r, r.version === NOTES.current || (!NOTES.current && i === 0))).join('')}</ol></div></div>`;
  function healthTab() {
    const s = (INFO && INFO.stats) || {};
    return `<div class="panel"><h3><span>System health</span><button class="btn sm" onclick="abRefresh()">${ic('refresh')}Check again</button></h3><div class="pb">${healthGrid(false)}</div></div>
      <div class="ab-grid"><div class="panel"><h3>Audit and change history</h3><div class="pb"><dl class="ab-kv"><dt>Audit trail entries</dt><dd>${nf(s.auditEntries)}</dd><dt>Change history</dt><dd>Every saved change is kept on the server with who, when and what</dd><dt>Open tickets</dt><dd>${nf(s.openTickets)}</dd></dl>${hasPermission('AUDIT_VIEW') ? `<button class="btn sm" onclick="go('audit')">Open the audit trail</button>` : ''}</div></div>
      <div class="panel"><h3>Maintenance log</h3><div class="pb">${(cfgOf().maintenance || []).length ? `<ul class="ab-list">${cfgOf().maintenance.slice().sort((a, b) => String(b.date).localeCompare(a.date)).slice(0, 8).map(m => `<li><b>${esc(day(m.date))}</b> – ${esc(m.note || '')}</li>`).join('')}</ul>` : '<p class="small muted" style="margin:0">No maintenance recorded yet.' + (canManage() ? ' Add it on the Manage tab.' : '') + '</p>'}</div></div></div>`;
  }
  function supportTab() {
    const c = cfgOf(), contacts = (rows, empty) => rows && rows.length ? table([{ h: 'Role', f: x => esc(x.role || '') }, { h: 'Name', f: x => `<b>${esc(x.name || '')}</b>` }, { h: 'Phone', f: x => x.phone ? `<a href="tel:${esc(x.phone)}">${esc(x.phone)}</a>` : '' }, { h: 'E-mail', f: x => x.email ? `<a href="mailto:${esc(x.email)}">${esc(x.email)}</a>` : '' }], rows, { noTools: 1 }) : `<p class="small muted" style="padding:0 12px 12px">${empty}</p>`;
    const docs = [['User Guide', 'Step-by-step guide for every module (PDF)', 'help/SPAR_User_Guide.pdf', 'book'], ['User Guide (web)', 'The same guide, in the browser', 'help/user-guide.html', 'book'], ['Help Centre', 'Guides for your role, FAQ and the tour', '#help', 'info'],
      ['Release notes', 'What changed in each version', '#releases', 'history'], ['Training: People and lifecycle journeys', 'Worked examples for HR, stores and IT (PDF)', 'help/SPAR_Workplace_User_Journeys.pdf', 'users'], ['Training: IT helpdesk journey', 'Reporting and handling tickets (PDF)', 'help/SPAR_IT_Helpdesk_User_Journey.pdf', 'laptop'],
      ['Technical documentation', 'Installation guide, update guide and go-live guide – in the installation package on the server (C:\\SPAR\\Workplace and the update package)', '', 'server']].concat((c.docs || []).map(d => [d.title, d.description || '', d.url, 'file']));
    const open = u => u === '#help' ? "go('help')" : u === '#releases' ? "go('about',{tab:'releases'})" : u ? `window.open('${esc(u)}','_blank','noopener')` : '';
    return `<div class="panel"><h3>Documentation and training</h3><div class="pb"><div class="ab-docs">${docs.map(([t, d, u, i]) => `<button type="button" class="ab-doc" ${u ? `onclick="${open(u)}"` : 'disabled'}><span class="ab-mod-i">${ic(i)}</span><span><b>${esc(t)}</b><span class="small muted">${esc(d)}</span></span></button>`).join('')}</div></div></div>
      <div class="panel"><h3>Support contacts</h3>${contacts(c.support, 'No support contacts published yet. For IT problems, report an issue in the Helpdesk.')}</div>
      <div class="panel"><h3>Escalation contacts</h3>${contacts(c.escalation, 'No escalation contacts published yet.')}</div>`;
  }

  /* ------------------------------------------------------------------ manage (configuration administrators) */
  const lines = (rows, keys) => (rows || []).map(r => keys.map(k => r[k] || '').join(' | ')).join('\n');
  const parse = (text, keys) => String(text || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => { const p = l.split('|').map(x => x.trim()); return Object.fromEntries(keys.map((k, i) => [k, p[i] || ''])); });
  function manageTab() {
    if (!canManage()) return '<div class="alert info">Only configuration administrators can change this information.</div>';
    const c = cfgOf(), o = c.owners || {}, ms = c.moduleStatus || {}, gs = moduleGroups().filter(g => g.screens.length);
    const inp = (id, l, v, ph) => `<div><label class="f" for="${id}">${esc(l)}</label><input class="inp" id="${id}" value="${esc(v || '')}" placeholder="${esc(ph || '')}"></div>`;
    const ta = (id, l, v, help) => `<div class="full"><label class="f" for="${id}">${esc(l)}</label><textarea class="inp mono" id="${id}" style="min-height:90px">${esc(v || '')}</textarea><div class="help">${esc(help)}</div></div>`;
    return `<div class="panel"><h3>Platform ownership</h3><div class="pb"><div class="fgrid">${inp('abBiz', 'Business owner', o.business, 'e.g. Director – Commercial')}${inp('abSys', 'System owner', o.system, 'e.g. Head of IT')}${inp('abTech', 'Technical owner', o.technical)}${inp('abSup', 'Support team', o.support, 'e.g. IT Helpdesk, ext. 214')}${inp('abDev', 'Development team', o.development)}</div></div></div>
      <div class="panel"><h3>Support and documentation</h3><div class="pb"><div class="fgrid">${ta('abSupport', 'Support contacts', lines(c.support, ['role', 'name', 'phone', 'email']), 'One per line: Role | Name | Phone | E-mail')}${ta('abEsc', 'Escalation contacts', lines(c.escalation, ['role', 'name', 'phone', 'email']), 'One per line: Level / role | Name | Phone | E-mail')}
        ${ta('abDocs', 'Extra documents and links', lines(c.docs, ['title', 'url', 'description']), 'One per line: Title | Link | Description (e.g. a SharePoint training folder)')}</div></div></div>
      <div class="panel"><h3>Upcoming enhancements</h3><div class="pb"><div class="fgrid">${ta('abUp', 'Planned improvements (shown to everyone)', lines(c.upcoming, ['title', 'description', 'target', 'status']), 'One per line: Title | Description | Target date (YYYY-MM-DD or YYYY-MM) | PLANNED, IN_PROGRESS, ON_HOLD or DONE')}
        ${ta('abPlanned', 'Planned new modules', lines(c.plannedModules, ['name', 'description', 'status']), 'One per line: Module name | Description | PLANNED or DEVELOPMENT')}</div></div></div>
      <div class="panel"><h3>Module status</h3><div class="pb"><div class="fgrid">${gs.map(g => `<div><label class="f" for="abm_${esc(g.g)}">${esc(g.label)}</label><select class="inp" id="abm_${esc(g.g)}" data-g="${esc(g.g)}">${Object.entries(MSTAT).map(([k, v]) => `<option value="${k}" ${(ms[g.g] || 'ENABLED') === k ? 'selected' : ''}>${esc(v[0])}</option>`).join('')}</select></div>`).join('')}</div>
        <div class="help">Shown on the Modules tab. Changing it here does not switch screens on or off – permissions do that.</div></div></div>
      <div class="panel"><h3>Maintenance log</h3><div class="pb"><div class="fgrid">${ta('abMaint', 'Maintenance done (newest shown on System health)', lines(c.maintenance, ['date', 'note']), 'One per line: YYYY-MM-DD | What was done (e.g. Database check and index rebuild)')}</div></div></div>
      <div class="actions" style="justify-content:flex-start;margin-bottom:12px"><button class="btn pri" onclick="abSave()">Save</button></div>`;
  }
  window.abSave = function () {
    if (!canManage()) return toast('Only configuration administrators can change this.', 'err');
    const v = id => (document.getElementById(id) || {}).value || '';
    const up = parse(v('abUp'), ['title', 'description', 'target', 'status']).map(u => Object.assign(u, { status: USTAT[String(u.status).toUpperCase()] ? String(u.status).toUpperCase() : 'PLANNED' }));
    const maint = parse(v('abMaint'), ['date', 'note']);
    const bad = maint.find(m => !/^\d{4}-\d{2}-\d{2}$/.test(m.date)); if (bad) return toast('Maintenance log: use the date format YYYY-MM-DD (' + bad.date + ').', 'err');
    const moduleStatus = {}; document.querySelectorAll('[data-g]').forEach(s => { if (s.value !== 'ENABLED') moduleStatus[s.dataset.g] = s.value; });
    DB.settings.about = { owners: { business: v('abBiz').trim(), system: v('abSys').trim(), technical: v('abTech').trim(), support: v('abSup').trim(), development: v('abDev').trim() },
      support: parse(v('abSupport'), ['role', 'name', 'phone', 'email']), escalation: parse(v('abEsc'), ['role', 'name', 'phone', 'email']), docs: parse(v('abDocs'), ['title', 'url', 'description']).filter(d => /^(https?:\/\/|help\/|forms\/)/i.test(d.url)),
      upcoming: up, plannedModules: parse(v('abPlanned'), ['name', 'description', 'status']).map(p => Object.assign(p, { status: p.status === 'DEVELOPMENT' ? 'DEVELOPMENT' : 'PLANNED' })), moduleStatus, maintenance: maint };
    audit('ABOUT_SYSTEM_UPDATED', 'Settings', 'about', 'About System information updated');
    commit('About System information saved.');
  };

  /* ------------------------------------------------------------------ the page */
  const baseAbout = VIEWS.about;
  /** The former About and Security Notice text (purpose, security and design notes), without its own page header. */
  function noticeHtml() {
    const box = document.createElement('div'); box.innerHTML = safe(() => baseAbout(), '');
    box.querySelectorAll('.crumbs, .page-h').forEach(e => e.remove());
    return box.innerHTML;
  }
  VIEWS.about = function () {
    load(false);
    const tabs = [['overview', 'Overview'], ['modules', 'Modules'], ['releases', 'Release notes'], ['health', 'System health'], ['support', 'Documentation & support'], ['notice', 'Security notice']].concat(canManage() ? [['manage', 'Manage']] : []);
    const t = tabs.some(x => x[0] === ROUTE.p.tab) ? ROUTE.p.tab : 'overview';
    let body;
    try { body = t === 'modules' ? modulesTab() : t === 'releases' ? releasesTab() : t === 'health' ? healthTab() : t === 'support' ? supportTab() : t === 'manage' ? manageTab() : t === 'notice' ? noticeHtml() : overview(); }
    catch (e) { console.error(e); body = `<div class="alert err">${esc(e.message)}</div>`; }
    return pageHead('About System', 'Platform information, statistics, modules, releases, health and support – the reference for management, auditors, support teams and users.', `<button class="btn" onclick="abRefresh()">${ic('refresh')}Refresh</button>`) +
      (ERR ? `<div class="alert warn">Some information could not be loaded: ${esc(ERR)}</div>` : '') + hero() +
      `<div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${k === t}" onclick="go('about',{tab:'${k}'})">${esc(l)}</button>`).join('')}</div>` + body;
  };

  const css = document.createElement('style');
  css.textContent = `
  .ab-hero{display:flex;flex-wrap:wrap;gap:16px;justify-content:space-between;align-items:flex-start;padding:16px 18px;margin-bottom:12px;border:1px solid var(--line);border-radius:12px;background:linear-gradient(135deg,rgba(0,132,62,.12),rgba(0,132,62,0) 60%),var(--card,var(--bg))}
  .ab-hero-l{display:flex;gap:14px;align-items:flex-start;min-width:280px;flex:1}.ab-logo{width:52px;height:52px;border-radius:12px;display:grid;place-items:center;background:var(--green);color:#fff;flex:none}.ab-logo svg{width:28px;height:28px}
  .ab-hero h2{margin:0;font-size:22px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}.ab-sub{color:var(--muted);margin-top:2px}.ab-desc{margin:6px 0 0;max-width:640px}
  .ab-ver{display:inline-block;padding:2px 8px;border-radius:999px;background:var(--green);color:#fff;font-size:12px;font-weight:700;letter-spacing:.2px}
  .ab-facts{display:grid;grid-template-columns:repeat(3,minmax(130px,auto));gap:8px 18px;margin:0}.ab-facts dt{font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:var(--muted)}.ab-facts dd{margin:0;font-weight:600}
  @media(max-width:760px){.ab-facts{grid-template-columns:repeat(2,minmax(120px,1fr))}}
  .ab-kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;margin-bottom:12px}
  .ab-kpi{display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left;padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--card,var(--bg));color:inherit;font:inherit;cursor:pointer;min-height:84px}
  .ab-kpi:hover{border-color:var(--green)}.ab-kpi-n{font-size:24px;font-weight:700;font-variant-numeric:tabular-nums}.ab-kpi-l{font-weight:600}.ab-kpi-s{font-size:12px;color:var(--muted)}
  .ab-skel{background:linear-gradient(90deg,var(--line),transparent,var(--line));opacity:.5;cursor:default}
  .ab-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px}.ab-grid>.panel{margin:0 0 12px}
  .ab-list{margin:6px 0 0;padding-left:18px}.ab-list li{margin:3px 0}.ab-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.ab-tag{font-size:12px;padding:2px 8px;border-radius:999px;border:1px solid var(--green);color:var(--green)}
  .ab-kv{display:grid;grid-template-columns:150px 1fr;gap:6px 12px;margin:0}.ab-kv dt{color:var(--muted)}.ab-kv dd{margin:0;font-weight:600}
  .ab-up{list-style:none;margin:0;padding:0}.ab-up li{display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid var(--line)}.ab-up li:last-child{border-bottom:0}.ab-up-r{text-align:right;white-space:nowrap}
  .ab-caps{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px}.ab-cap{display:flex;flex-direction:column;gap:3px;padding:10px 12px;border-left:3px solid var(--green);background:rgba(0,132,62,.06);border-radius:6px}.ab-cap span{font-size:13px;color:var(--muted)}
  .ab-health{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}.ab-health.compact{grid-template-columns:repeat(2,minmax(0,1fr))}
  .ab-h{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid var(--line);border-radius:10px}.ab-h.bad{border-color:var(--red)}.ab-h.warn{border-color:var(--amber,#B7791F)}
  .ab-h-l{font-size:12px;color:var(--muted)}.ab-h-v{font-weight:700}.ab-h-s{font-size:12px;color:var(--muted);margin-top:2px}
  .ab-dot{width:12px;height:12px;border-radius:50%;margin-top:4px;flex:none;background:var(--muted)}.ab-dot.ok{background:var(--green);box-shadow:0 0 0 3px rgba(0,132,62,.18)}.ab-dot.warn{background:var(--amber,#B7791F);box-shadow:0 0 0 3px rgba(183,121,31,.18)}.ab-dot.bad{background:var(--red);box-shadow:0 0 0 3px rgba(228,37,58,.18)}
  .ab-legend{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:10px}
  .ab-mods{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;margin-bottom:12px}
  .ab-mod{border:1px solid var(--line);border-radius:10px;padding:12px;background:var(--card,var(--bg))}.ab-mod.disabled{opacity:.6}.ab-mod.planned,.ab-mod.development{border-style:dashed}
  .ab-mod-h{display:flex;gap:8px;align-items:center;margin-bottom:6px}.ab-mod-h b{flex:1}.ab-mod-i{width:30px;height:30px;border-radius:8px;display:grid;place-items:center;background:rgba(0,132,62,.12);color:var(--green);flex:none}.ab-mod-i svg{width:16px;height:16px}
  .ab-mod ul{list-style:none;margin:0;padding:0;font-size:13px}.ab-mod li{display:flex;justify-content:space-between;gap:6px;padding:3px 0;border-top:1px dashed var(--line)}.ab-mine{font-size:11px;color:var(--green);font-weight:600;margin-right:4px}
  .ab-timeline{list-style:none;margin:0;padding:0 0 0 18px;border-left:2px solid var(--line)}.ab-rel{position:relative;margin:0 0 14px;padding-left:10px}.ab-rel-dot{position:absolute;left:-26px;top:4px;width:14px;height:14px;border-radius:50%;background:var(--line);border:2px solid var(--bg,#fff)}.ab-rel.cur .ab-rel-dot{background:var(--green)}
  .ab-rel summary{cursor:pointer;display:flex;flex-wrap:wrap;gap:8px;align-items:center}.ab-rel-b{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:4px 18px;margin-top:6px}.ab-rs ul{margin:4px 0 6px;padding-left:18px;font-size:13px}
  .ab-docs{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px}.ab-doc{display:flex;gap:10px;align-items:flex-start;text-align:left;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--card,var(--bg));color:inherit;font:inherit;cursor:pointer}
  .ab-doc:hover:not([disabled]){border-color:var(--green)}.ab-doc[disabled]{cursor:default}.ab-doc span{display:flex;flex-direction:column;gap:2px}`;
  document.head.appendChild(css);
})();
