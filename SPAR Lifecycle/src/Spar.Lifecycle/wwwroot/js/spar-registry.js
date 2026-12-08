/* SPAR Lifecycle – Administration › IT Systems Registry (phase 1: registry foundation, 2026-12-06).
   One place to find every IT system and the infrastructure it runs on. Reuses what the platform already has:
     • applications – the existing Applications list (system access, accounts); a registry manager can add a system that has no
       user accounts (e.g. a backup tool) and it is a normal application record
     • devices – the existing asset register (items) and the ELV network register (ipAddresses: IP, host name, MAC)
     • locations, departments, suppliers, criticalities – the existing master data
   New: registryDetails – one profile record per application (kind APP) or device (kind ASSET) with what the registry adds
   (purpose, versions, URLs, hosting, support, where it is used, what runs on what). The server sends these only to people with
   REGISTRY_VIEW / REGISTRY_MANAGE (Security/ScopeFilter.cs) and only REGISTRY_MANAGE may change them (Security/AccessRules.cs).
   No passwords are kept here – the credential vault is a later phase and needs HTTPS first.
   Tabs: Overview · Applications · Infrastructure · By location. Also: registry panel on the asset page, multi-word search inside
   the registry and in the global search (Ctrl+K). */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const X = window.SPARX || {};
  const list = k => (DB[k] || (DB[k] = []));
  const can = () => safe(() => hasPermission('REGISTRY_MANAGE'), false);
  const canView = () => can() || safe(() => hasPermission('REGISTRY_VIEW'), false);

  /* ------------------------------------------------------------------ permissions and reference data */
  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) {
      d = base(d);
      safe(() => {
        X.ensurePermission(d, 'REGISTRY_VIEW', 'View the IT Systems Registry', 'Administration');
        X.ensurePermission(d, 'REGISTRY_MANAGE', 'Maintain the IT Systems Registry', 'Administration');
        ['SYS_ADMIN', 'IT_ADMIN', 'IT_USER', 'AUDITOR'].forEach(r => safe(() => X.grantPermission(d, r, 'REGISTRY_VIEW')));
        ['SYS_ADMIN', 'IT_ADMIN'].forEach(r => safe(() => X.grantPermission(d, r, 'REGISTRY_MANAGE')));
      });
      safe(() => {
        const rt = d.assetRelationTypes || (d.assetRelationTypes = []);
        let order = rt.reduce((m, x) => Math.max(m, Number(x.order) || 0), 0);
        [['PROTECTS', 'Protects', 'Protected by'], ['MANAGED_BY', 'Managed by', 'Manages'], ['REPLICATES_TO', 'Replicates to', 'Replica of']].forEach(([c, n, inv]) => {
          if (rt.some(x => x.code === c)) return;
          order += 10;
          rt.push(stamp({ id: 'ART-' + c, code: c, name: n, inverseName: inv, description: 'IT Systems Registry', status: 'ACTIVE', order, effFrom: '2024-01-01', effTo: '' }, true));
        });
      });
      if (!d.registryDetails) d.registryDetails = [];
      return d;
    };
  }

  MODULES.push({ k: 'registry', l: 'IT Systems Registry', i: 'settings', p: ['REGISTRY_VIEW', 'REGISTRY_MANAGE'], g: 'Administration' });
  if (typeof sortModules === 'function') sortModules();

  /* ------------------------------------------------------------------ lookups */
  const CATS = [['BUSINESS', 'Business application'], ['INFRA_SERVICE', 'Infrastructure service'], ['INTEGRATION', 'Integration / interface'], ['WEB', 'Website / portal'], ['MOBILE', 'Mobile app'], ['TOOL', 'IT tool']];
  const STAT = [['LIVE', 'Live', 'green'], ['PILOT', 'Pilot', 'blue'], ['DEVELOPMENT', 'In development', 'blue'], ['RETIRING', 'Being retired', 'amber'], ['RETIRED', 'Retired', '']];
  const HOST = [['ON_PREM', 'On premises (our servers)'], ['CLOUD', 'Cloud (our subscription)'], ['SAAS', 'Supplier-hosted (SaaS)'], ['HYBRID', 'Hybrid'], ['DEVICE', 'On the device']];
  const SCOPE = [['ALL', 'All locations'], ['HO', 'Head office'], ['STORES', 'All stores'], ['DC', 'Distribution centre'], ['SELECTED', 'Selected locations']];
  const ROLES = [['SERVER', 'Server'], ['VIRTUAL', 'Virtual machine'], ['STORAGE', 'Storage / NAS'], ['FIREWALL', 'Firewall'], ['ROUTER', 'Router'], ['SWITCH', 'Switch'], ['WIFI', 'Wireless'], ['NVR', 'CCTV recorder'], ['UPS', 'UPS'], ['DOOR', 'Door access'], ['ENV', 'Environment monitoring'], ['RACK', 'Rack / cabinet'], ['POS', 'POS / till'], ['OTHER', 'Other']];
  const GUESS = [[/environment/i, 'ENV'], [/virtual|\bvm\b/i, 'VIRTUAL'], [/server/i, 'SERVER'], [/nas|storage|san\b/i, 'STORAGE'], [/firewall/i, 'FIREWALL'], [/router|gateway|modem/i, 'ROUTER'], [/switch/i, 'SWITCH'], [/wi-?fi|wireless|access point/i, 'WIFI'], [/nvr|dvr|cctv/i, 'NVR'], [/\bups\b/i, 'UPS'], [/door|access control/i, 'DOOR'], [/rack|cabinet/i, 'RACK'], [/\bpos\b|\btill\b/i, 'POS']];
  const lbl = (arr, v) => (arr.find(x => x[0] === v) || [, v || '—'])[1];
  const statBadge = v => { const s = STAT.find(x => x[0] === v); return s ? badge(s[1], s[2]) : '<span class="muted">—</span>'; };
  const opts = (arr, v, blank) => (blank ? `<option value="">${esc(blank)}</option>` : '') + arr.map(x => `<option value="${esc(x[0])}" ${x[0] === v ? 'selected' : ''}>${esc(x[1])}</option>`).join('');
  const optList = (rows, v, blank) => `<option value="">${esc(blank || '—')}</option>` + rows.map(x => `<option value="${esc(x.id)}" ${x.id === v ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
  const act = k => safe(() => activeList(k), list(k).filter(x => x.status !== 'INACTIVE'));
  const code = (k, id) => safe(() => byId(k, id).code, '');
  const locType = l => code('locationTypes', l && l.locationTypeId) || 'OTHER';

  const profile = (kind, id) => list('registryDetails').find(r => r.kind === kind && r.refId === id) || null;
  const apps = () => list('applications').slice().sort((a, b) => String(a.name).localeCompare(b.name));
  const isAsset = i => code('assignmentCategories', i.categoryId) === 'ASSET' || i.categoryId === 'CAT-ASSET';
  const gone = i => !!i.disposalDate || ['DISPOSED', 'RETIRED', 'WRITTEN_OFF'].includes(code('itemStatuses', i.itemStatusId));
  const ipsOf = id => list('ipAddresses').filter(x => x.assetId === id && x.status !== 'RETIRED');
  const INFRA_RX = /server|switch|router|firewall|nvr|dvr|access point|wi-?fi|wireless|\bups\b|\bnas\b|storage|gateway|controller|hypervisor|modem|rack/i;
  function infra() {
    const withIp = new Set(list('ipAddresses').map(x => x.assetId).filter(Boolean));
    const typeIds = new Set(safe(() => DB.settings.registry.infraTypeIds, []) || []);
    return list('items').filter(i => isAsset(i) && !gone(i) && (profile('ASSET', i.id) || withIp.has(i.id) || typeIds.has(i.typeId) || INFRA_RX.test(nm('assetTypes', i.typeId))));
  }
  const devName = a => [a.tag, a.name].filter(Boolean).join(' – ') || a.id;
  const devRole = a => { const p = profile('ASSET', a.id); if (p && p.role) return p.role; const t = nm('assetTypes', a.typeId), g = GUESS.find(x => x[0].test(t)); return g ? g[1] : 'OTHER'; };

  /* where an application is used */
  function appLocations(app) {
    const p = profile('APP', app.id) || {}, s = p.scope || 'ALL', locs = act('locations');
    if (s === 'SELECTED') return locs.filter(l => (p.locationIds || []).includes(l.id));
    if (s === 'ALL') return locs;
    return locs.filter(l => locType(l) === (s === 'STORES' ? 'STORE' : s));
  }
  const appsAt = loc => apps().filter(a => a.status !== 'INACTIVE' && appLocations(a).some(l => l.id === loc.id));
  const runsOn = app => ((profile('APP', app.id) || {}).serverAssetIds || []).map(id => Q.get('items', id)).filter(Boolean);
  const hosted = asset => apps().filter(a => ((profile('APP', a.id) || {}).serverAssetIds || []).includes(asset.id));

  /* ------------------------------------------------------------------ search: every word must match somewhere */
  function appText(a) {
    const p = profile('APP', a.id) || {};
    return [a.name, a.code, a.description, nm('departments', a.ownerDepartmentId), p.purpose, p.vendor, Q.nm('suppliers', p.vendorSupplierId), p.version, p.technology,
      p.prodUrl, p.testUrl, p.adminUrl, p.businessOwner, p.technicalOwner, p.database, lbl(CATS, p.category), lbl(HOST, p.hosting), ...runsOn(a).map(devName)].join(' ').toLowerCase();
  }
  function devText(a) {
    const p = profile('ASSET', a.id) || {};
    return [a.tag, a.name, a.id, a.serialNo, a.brand, a.manufacturer, a.model, a.makeModel, nm('assetTypes', a.typeId), nm('locations', a.locationId), p.role && lbl(ROLES, p.role), p.osVersion, p.firmware,
      p.mgmtUrl, p.supportContact, Q.nm('suppliers', p.supportSupplierId), p.rack, ...ipsOf(a.id).flatMap(x => [x.ip, x.hostname, x.mac]), ...hosted(a).map(x => x.name)].join(' ').toLowerCase();
  }
  const matches = (text, q) => String(q || '').toLowerCase().split(/\s+/).filter(Boolean).every(w => text.includes(w));
  function search(q) {
    if (!String(q || '').trim()) return { apps: [], devs: [] };
    return { apps: apps().filter(a => matches(appText(a), q)), devs: infra().filter(a => matches(devText(a), q)) };
  }

  /* ------------------------------------------------------------------ views */
  const kpi = (n, l, go_, tone) => `<button type="button" class="card ${tone || ''}" ${go_ ? `onclick="${esc(go_)}"` : ''}><div class="n">${n}</div><div class="l">${esc(l)}</div></button>`;
  const soon = (d, days) => d && d <= new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
  const appRows = rows => table([
    { h: 'System', f: a => `<b>${esc(a.name)}</b>${a.status === 'INACTIVE' ? ' ' + badge('Inactive') : ''}<div class="small muted">${esc(lbl(CATS, (profile('APP', a.id) || {}).category))}</div>` },
    { h: 'Status', f: a => statBadge((profile('APP', a.id) || {}).lifecycle) },
    { h: 'Owner', f: a => esc(nm('departments', a.ownerDepartmentId)) + ((profile('APP', a.id) || {}).businessOwner ? `<div class="small muted">${esc(profile('APP', a.id).businessOwner)}</div>` : '') },
    { h: 'Vendor / support', f: a => { const p = profile('APP', a.id) || {}; return esc([Q.nm('suppliers', p.vendorSupplierId), p.vendor].filter(x => x && x !== '—').join(' · ') || '—'); } },
    { h: 'Hosting', f: a => esc(lbl(HOST, (profile('APP', a.id) || {}).hosting)) },
    { h: 'Runs on', f: a => runsOn(a).map(d => esc(d.tag || d.name)).join(', ') || '<span class="muted">—</span>' },
    { h: 'Used at', f: a => esc(lbl(SCOPE, (profile('APP', a.id) || {}).scope || 'ALL')) + ` <span class="small muted">(${appLocations(a).length})</span>` }
  ], rows, { onRow: a => `regOpenApp('${a.id}')`, empty: 'No applications match.' });
  const devRows = rows => table([
    { h: 'Device', f: a => `<b>${esc(a.tag || a.id)}</b> ${esc(a.name || '')}<div class="small muted">${esc(nm('assetTypes', a.typeId))}${devRole(a) ? ' · ' + esc(lbl(ROLES, devRole(a))) : ''}</div>` },
    { h: 'IP / host name', f: a => ipsOf(a.id).map(x => `<span class="mono">${esc(x.ip)}</span>${x.hostname ? ' ' + esc(x.hostname) : ''}`).join('<br>') || '<span class="muted">—</span>' },
    { h: 'Location', f: a => esc(nm('locations', a.locationId)) },
    { h: 'Make / model', f: a => esc([a.brand || a.manufacturer, a.model || a.makeModel].filter(Boolean).join(' ') || '—') },
    { h: 'OS / firmware', f: a => { const p = profile('ASSET', a.id) || {}; return esc([p.osVersion, p.firmware].filter(Boolean).join(' · ') || '—'); } },
    { h: 'Systems hosted', f: a => hosted(a).map(x => esc(x.name)).join(', ') || '<span class="muted">—</span>' },
    { h: 'End of support', f: a => { const e = (profile('ASSET', a.id) || {}).endOfSupport; return e ? (e < today() ? badge(fd(e), 'red') : soon(e, 180) ? badge(fd(e), 'amber') : esc(fd(e))) : '<span class="muted">—</span>'; } }
  ], rows, { onRow: a => `go('as-asset',{id:'${a.id}'})`, empty: 'No infrastructure devices match.' });

  function overview() {
    const A = apps().filter(a => a.status !== 'INACTIVE'), D = infra(), P = list('registryDetails');
    const noProfile = A.filter(a => !profile('APP', a.id)), noOwner = A.filter(a => !a.ownerDepartmentId);
    const eos = D.filter(a => soon((profile('ASSET', a.id) || {}).endOfSupport, 180));
    const crit = A.filter(a => /critical|high/i.test(Q.nm('assetCriticalities', (profile('APP', a.id) || {}).criticalityId)));
    const byCat = CATS.map(([k, l]) => [l, A.filter(a => (profile('APP', a.id) || {}).category === k).length]).filter(x => x[1]);
    const byRole = ROLES.map(([k, l]) => [l, D.filter(a => devRole(a) === k).length]).filter(x => x[1]);
    const pill = rows => rows.length ? rows.map(([l, n]) => `<span class="badge" style="margin:0 6px 6px 0">${esc(l)} · ${n}</span>`).join('') : '<span class="muted small">Nothing classified yet.</span>';
    return `<div class="cards">${kpi(A.length, 'Applications', "go('registry',{tab:'apps'})")}${kpi(D.length, 'Infrastructure devices', "go('registry',{tab:'infra'})")}${kpi(crit.length, 'Critical / high systems', "go('registry',{tab:'apps'})")}
      ${kpi(noProfile.length, 'Applications without a profile', "go('registry',{tab:'apps',f:'noprofile'})", noProfile.length ? 'warn' : '')}${kpi(noOwner.length, 'Applications without an owner', "go('registry',{tab:'apps',f:'noowner'})", noOwner.length ? 'warn' : '')}
      ${kpi(eos.length, 'Devices out of support within 6 months', "go('registry',{tab:'infra',f:'eos'})", eos.length ? 'warn' : '')}${kpi(P.length, 'Registry profiles')}</div>
      <div class="grid2"><div class="panel"><h3>Applications by category</h3><div class="pb">${pill(byCat)}</div></div><div class="panel"><h3>Devices by role</h3><div class="pb">${pill(byRole)}</div></div></div>
      <div class="panel"><h3>Recently changed</h3><div class="pb">${P.slice().sort((a, b) => String(b.modifiedDate).localeCompare(a.modifiedDate)).slice(0, 8).map(p => {
        const ref = p.kind === 'APP' ? Q.get('applications', p.refId) : Q.get('items', p.refId); if (!ref) return '';
        return `<div style="padding:4px 0">${badge(p.kind === 'APP' ? 'Application' : 'Device')} <a href="javascript:void 0" onclick="${p.kind === 'APP' ? `regOpenApp('${ref.id}')` : `go('as-asset',{id:'${ref.id}'})`}">${esc(p.kind === 'APP' ? ref.name : devName(ref))}</a> <span class="small muted">${fdt(p.modifiedDate)} · ${esc(userName(p.modifiedBy))}</span></div>`;
      }).join('') || '<span class="muted small">No registry profiles yet – open Applications or Infrastructure to add them.</span>'}</div></div>`;
  }
  function appsTab() {
    let A = apps(); const f = ROUTE.p.f;
    if (f === 'noprofile') A = A.filter(a => a.status !== 'INACTIVE' && !profile('APP', a.id));
    if (f === 'noowner') A = A.filter(a => a.status !== 'INACTIVE' && !a.ownerDepartmentId);
    return `${f ? `<div class="alert info">Filtered: ${f === 'noprofile' ? 'applications without a registry profile' : 'applications without an owner department'} · <a href="javascript:void 0" onclick="go('registry',{tab:'apps'})">show all</a></div>` : ''}
      <div class="panel">${appRows(A)}</div>`;
  }
  function infraTab() {
    let D = infra(); const f = ROUTE.p.f;
    if (f === 'eos') D = D.filter(a => soon((profile('ASSET', a.id) || {}).endOfSupport, 180));
    if (ROUTE.p.role) D = D.filter(a => devRole(a) === ROUTE.p.role);
    return `<div class="actions" style="margin-bottom:12px"><select class="inp" style="max-width:220px" aria-label="Device role" onchange="go('registry',{tab:'infra',role:this.value})">${opts(ROLES, ROUTE.p.role, 'All roles')}</select>
      ${f ? `<span class="small">Filtered: out of support within 6 months · <a href="javascript:void 0" onclick="go('registry',{tab:'infra'})">show all</a></span>` : ''}</div>
      <p class="small muted">Assets whose type looks like infrastructure (server, switch, firewall, NVR, UPS …), assets with an IP address in ELV Systems, and assets with a registry profile. Add details from the asset page.</p>
      <div class="panel">${devRows(D)}</div>`;
  }
  function locTab() {
    const D = infra(), locs = act('locations').filter(l => safe(() => canAccessLocation(l.id), true));
    const groups = [['HO', 'Head office'], ['DC', 'Distribution centres'], ['STORE', 'Stores'], ['OTHER', 'Other']];
    const sel = ROUTE.p.loc && locs.find(l => l.id === ROUTE.p.loc);
    const tree = groups.map(([g, gl]) => {
      const ls = locs.filter(l => (['HO', 'DC', 'STORE'].includes(locType(l)) ? locType(l) : 'OTHER') === g).sort((a, b) => String(a.name).localeCompare(b.name));
      if (!ls.length) return '';
      return `<details open><summary><b>${esc(gl)}</b> <span class="small muted">(${ls.length})</span></summary><ul style="list-style:none;padding-left:14px;margin:4px 0">${ls.map(l => {
        const n = D.filter(a => a.locationId === l.id).length;
        return `<li><a href="javascript:void 0" ${sel && sel.id === l.id ? 'style="font-weight:700"' : ''} onclick="go('registry',{tab:'loc',loc:'${l.id}'})">${esc(l.name)}</a> <span class="small muted">${n} device${n === 1 ? '' : 's'}</span></li>`;
      }).join('')}</ul></details>`;
    }).join('');
    let body = '<div class="empty">Select a location to see its systems and infrastructure.</div>';
    if (sel) {
      const ds = D.filter(a => a.locationId === sel.id), as = appsAt(sel);
      const byRole = ROLES.map(([k, l]) => [l, ds.filter(a => devRole(a) === k)]).filter(x => x[1].length);
      body = `<h3 style="margin-top:0">${esc(sel.name)} <span class="small muted">${esc(nm('locationTypes', sel.locationTypeId))} · ${esc(nm('regions', sel.regionId))}</span></h3>
        <div class="panel"><h3>Applications used here (${as.length})</h3><div class="pb">${as.map(a => `<button class="btn sm" style="margin:0 6px 6px 0" onclick="regOpenApp('${a.id}')">${esc(a.name)}</button>`).join('') || '<span class="muted small">None recorded.</span>'}</div></div>
        <div class="panel"><h3>Infrastructure (${ds.length})</h3><div class="pb">${byRole.map(([l, rows]) => `<h4 style="margin:8px 0 4px">${esc(l)}</h4>${rows.map(a => `<div><a href="javascript:void 0" onclick="go('as-asset',{id:'${a.id}'})">${esc(devName(a))}</a> <span class="small muted mono">${ipsOf(a.id).map(x => esc(x.ip)).join(', ')}</span></div>`).join('')}`).join('') || '<span class="muted small">No infrastructure devices here.</span>'}</div></div>`;
    }
    return `<div style="display:grid;grid-template-columns:minmax(220px,300px) 1fr;gap:16px;align-items:start"><div class="panel"><div class="pb">${tree || '<span class="muted">No locations.</span>'}</div></div><div>${body}</div></div>`;
  }
  /* later phases add their own search sections, tabs and pages (js/spar-regcode.js) */
  const SEARCHERS = [], GSEARCH = [], PAGES = {};
  function searchTab(q) {
    const r = search(q), extra = SEARCHERS.map(f => safe(() => f(q), null)).filter(Boolean);
    const n = r.apps.length + r.devs.length + extra.reduce((s, x) => s + x.count, 0);
    return `<p class="small muted">${n} result(s) for “${esc(q)}” – every word must match (name, vendor, URL, version, IP, host name, location, repository …).</p>
      <div class="panel"><h3>Applications (${r.apps.length})</h3>${appRows(r.apps)}</div><div class="panel"><h3>Infrastructure (${r.devs.length})</h3>${devRows(r.devs)}</div>${extra.map(x => x.html).join('')}`;
  }

  const TABS = [['overview', 'Overview', overview], ['apps', 'Applications', appsTab], ['infra', 'Infrastructure', infraTab], ['loc', 'By location', locTab]];
  VIEWS.registry = function () {
    if (!canView()) return pageHead('IT Systems Registry', '') + '<div class="empty">You do not have access to the IT Systems Registry.</div>';
    for (const k of Object.keys(PAGES)) if (ROUTE.p[k]) { try { return PAGES[k](ROUTE.p[k]); } catch (e) { console.error(e); return `<div class="alert err">This page could not be shown: ${esc(e.message)}</div>`; } }
    const q = ROUTE.p.q || '', tab = q ? 'search' : (TABS.some(t => t[0] === ROUTE.p.tab) ? ROUTE.p.tab : 'overview');
    let body; try { body = q ? searchTab(q) : TABS.find(t => t[0] === tab)[2](); } catch (e) { console.error(e); body = `<div class="alert err">This page could not be shown: ${esc(e.message)}</div>`; }
    const actions = can() ? `<button class="btn pri" onclick="regApp('')">${ic('plus')} Add application</button>` : '';
    return pageHead('IT Systems Registry', 'Every IT system, where it runs, who owns it and who supports it – applications, servers and network devices by location.', actions) +
      `<form class="actions" style="margin-bottom:12px" onsubmit="event.preventDefault();go('registry',{q:this.q.value.trim(),tab:'${tab === 'search' ? 'overview' : tab}'})"><input class="inp" name="q" type="search" value="${esc(q)}" placeholder="Search the registry – e.g. pos server kandy, 10.1.2.5, oracle" aria-label="Search the registry" style="max-width:460px"><button class="btn">Search</button>${q ? `<button type="button" class="btn link" onclick="go('registry')">Clear</button>` : ''}</form>
      <div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${tab === k}" onclick="go('registry',{tab:'${k}'})">${esc(l)}</button>`).join('')}</div>` + body;
  };

  /* ------------------------------------------------------------------ application profile */
  const fld = (label, html, full) => `<div class="${full ? 'full' : ''}"><label class="f">${label}</label>${html}</div>`;
  const inp = (id, v, ph, type) => `<input class="inp" id="${id}" ${type ? `type="${type}"` : ''} value="${esc(v || '')}" ${ph ? `placeholder="${esc(ph)}"` : ''} maxlength="300">`;
  const link = u => u ? `<a href="${esc(/^https?:\/\//i.test(u) ? u : 'http://' + u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>` : '—';
  window.regApp = function (id) {
    const a = id ? Q.get('applications', id) : null;
    if (id && !a) return toast('Application not found.', 'err');
    if (a && !can()) return regOpenApp(a.id);
    if (!can()) return toast('You cannot add applications.', 'err');
    const p = (a && profile('APP', a.id)) || {}, servers = infra().sort((x, y) => devName(x).localeCompare(devName(y)));
    const locs = act('locations').sort((x, y) => String(x.name).localeCompare(y.name));
    const users = list('users').filter(u => u.status === 'ACTIVE' || u.id === p.businessOwnerUserId || u.id === p.technicalOwnerUserId).map(u => ({ id: u.id, name: u.name || u.code })).sort((x, y) => String(x.name).localeCompare(y.name));
    const lics = list('softwareLicences').filter(l => l.status !== 'CANCELLED').sort((x, y) => String(x.name).localeCompare(y.name));
    openModal(a ? a.name + ' – registry profile' : 'Add application', `${a ? `<p class="small muted" style="margin-top:0">${a ? `<a href="javascript:void 0" onclick="regAppView(Q.get('applications','${a.id}'))">View summary</a> · ` : ''}System access settings (accounts, provisioning) stay in Configuration › Applications.</p>` : ''}
      <div class="fgrid">
      ${fld('Application name <span class="req">*</span>', inp('rgName', a && a.name, 'e.g. myPOS'))}${fld('Category', `<select class="inp" id="rgCat">${opts(CATS, p.category, '—')}</select>`)}
      ${fld('Business purpose', `<textarea class="inp" id="rgPurpose" rows="2" maxlength="600">${esc(p.purpose || (a && a.description) || '')}</textarea>`, true)}
      ${fld('Status', `<select class="inp" id="rgLife">${opts(STAT.map(x => [x[0], x[1]]), p.lifecycle || 'LIVE')}</select>`)}${fld('Criticality', `<select class="inp" id="rgCrit">${optList(act('assetCriticalities'), p.criticalityId)}</select>`)}
      ${fld('System owner department', `<select class="inp" id="rgOwnDep">${optList(act('departments').sort((x, y) => String(x.name).localeCompare(y.name)), a && a.ownerDepartmentId)}</select>`)}${fld('Business owner (user)', `<select class="inp" id="rgBizUser">${optList(users, p.businessOwnerUserId, 'Not a SPAR Lifecycle user')}</select>`)}
      ${fld('Business owner (name, if not a user)', inp('rgBizOwner', p.businessOwner, 'name and designation'))}${fld('Technical owner (user)', `<select class="inp" id="rgTechUser">${optList(users, p.technicalOwnerUserId, 'Not a SPAR Lifecycle user')}</select>`)}
      ${fld('Technical owner (name, if not a user)', inp('rgTechOwner', p.technicalOwner))}${fld('Vendor / developer (supplier)', `<select class="inp" id="rgVendorSup">${optList(act('suppliers').sort((x, y) => String(x.name).localeCompare(y.name)), p.vendorSupplierId)}</select>`)}
      ${fld('Vendor (if not a supplier)', inp('rgVendor', p.vendor))}${fld('Support contact', inp('rgSupport', p.supportContact, 'name, phone, e-mail, hotline'))}
      ${fld('Version', inp('rgVer', p.version))}${fld('Technology', inp('rgTech', p.technology, 'e.g. .NET, Oracle, PHP'))}
      ${fld('Hosting', `<select class="inp" id="rgHost">${opts(HOST, p.hosting, '—')}</select>`)}${fld('Database', inp('rgDb', p.database, 'server / database name'))}
      ${fld('Production URL', inp('rgProd', p.prodUrl, 'https://'))}${fld('Test URL', inp('rgTest', p.testUrl, 'https://'))}
      ${fld('Admin URL', inp('rgAdmin', p.adminUrl, 'https://'))}${fld('Licence / contract end', inp('rgCEnd', p.contractEnd, '', 'date'))}
      ${lics.length ? fld('Software licences', `<select class="inp" id="rgLics" multiple size="4">${lics.map(l => `<option value="${esc(l.id)}" ${(p.licenceIds || []).includes(l.id) ? 'selected' : ''}>${esc((l.licNo ? l.licNo + ' – ' : '') + l.name)}${l.expiryDate ? ' · expires ' + esc(l.expiryDate) : ''}</option>`).join('')}</select><div class="small muted">From Assets › Software licences. Ctrl+click to choose several.</div>`, true) : ''}
      ${fld('Runs on (servers and devices)', `<select class="inp" id="rgServers" multiple size="5">${servers.map(d => `<option value="${esc(d.id)}" ${(p.serverAssetIds || []).includes(d.id) ? 'selected' : ''}>${esc(devName(d))} · ${esc(nm('locations', d.locationId))}</option>`).join('')}</select><div class="small muted">Ctrl+click to choose several. Only infrastructure devices are listed.</div>`, true)}
      ${fld('Used at', `<select class="inp" id="rgScope" onchange="document.getElementById('rgLocWrap').style.display=this.value==='SELECTED'?'':'none'">${opts(SCOPE, p.scope || 'ALL')}</select>`)}
      <div class="full" id="rgLocWrap" style="${p.scope === 'SELECTED' ? '' : 'display:none'}"><label class="f">Locations</label><select class="inp" id="rgLocs" multiple size="6">${locs.map(l => `<option value="${esc(l.id)}" ${(p.locationIds || []).includes(l.id) ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
      ${fld('Documentation link', inp('rgDocs', p.docsUrl, 'manual, SharePoint folder …'), true)}
      ${fld('Notes', `<textarea class="inp" id="rgNotes" rows="2" maxlength="1000">${esc(p.notes || '')}</textarea><div class="small muted">Do not write passwords here.</div>`, true)}
      </div>`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: o => {
        const v = s => $(s, o).value.trim(), multi = s => [...$(s, o).selectedOptions].map(x => x.value);
        const name = v('#rgName').replace(/\s+/g, ' ');
        if (name.length < 2) throw new Error('Enter the application name.');
        if (list('applications').some(x => x.id !== (a && a.id) && String(x.name).trim().toLowerCase() === name.toLowerCase())) throw new Error(`“${name}” is already in the Applications list.`);
        const notes = v('#rgNotes');
        if (/pass(word)?\s*[:=]|pwd\s*[:=]/i.test(notes)) throw new Error('Passwords must not be written in the registry.');
        const scope = v('#rgScope'), locIds = scope === 'SELECTED' ? multi('#rgLocs') : [];
        if (scope === 'SELECTED' && !locIds.length) throw new Error('Choose the locations where it is used.');
        let app = a;
        if (!app) {
          const codeBase = name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 20) || 'APP';
          let c = codeBase, n = 2; while (list('applications').some(x => x.code === c)) c = codeBase + '_' + n++;
          app = stamp({ id: uid('APP'), code: c, name, description: v('#rgPurpose').slice(0, 300), status: 'ACTIVE', order: list('applications').reduce((m, x) => Math.max(m, Number(x.order) || 0), 0) + 10, effFrom: today(), effTo: '',
            ownerDepartmentId: v('#rgOwnDep'), provisioningDepartmentId: '', supportsLocationAccess: false, supportsMultipleAccounts: false, requiresLicence: false }, true);
          list('applications').push(app);
        } else if (app.name !== name || (app.ownerDepartmentId || '') !== v('#rgOwnDep')) { app.name = name; app.ownerDepartmentId = v('#rgOwnDep'); stamp(app); }
        const vals = { category: v('#rgCat'), purpose: v('#rgPurpose'), lifecycle: v('#rgLife'), criticalityId: v('#rgCrit'), businessOwner: v('#rgBizOwner'), technicalOwner: v('#rgTechOwner'), businessOwnerUserId: v('#rgBizUser'), technicalOwnerUserId: v('#rgTechUser'), licenceIds: $('#rgLics', o) ? multi('#rgLics') : (p.licenceIds || []),
          vendorSupplierId: v('#rgVendorSup'), vendor: v('#rgVendor'), supportContact: v('#rgSupport'), version: v('#rgVer'), technology: v('#rgTech'), hosting: v('#rgHost'), database: v('#rgDb'),
          prodUrl: v('#rgProd'), testUrl: v('#rgTest'), adminUrl: v('#rgAdmin'), contractEnd: v('#rgCEnd'), serverAssetIds: multi('#rgServers'), scope, locationIds: locIds, docsUrl: v('#rgDocs'), notes };
        saveProfile('APP', app.id, vals, app.name);
        closeModal(o.id);
        commit(a ? `Registry profile of ${app.name} saved.` : `${app.name} added to the registry.`);
        return false;
      } }], 'wide');
  };
  function saveProfile(kind, refId, vals, label) {
    let p = profile(kind, refId);
    if (p) { Object.assign(p, vals); stamp(p); }
    else { p = stamp(Object.assign({ id: uid('RGD'), kind, refId, status: 'ACTIVE' }, vals), true); list('registryDetails').push(p); }
    audit('REGISTRY_PROFILE_SAVED', kind === 'APP' ? 'Application' : 'Asset', refId, `IT Systems Registry profile of ${label} saved`);
    return p;
  }
  window.regOpenApp = id => PAGES.app ? go('registry', { app: id }) : regAppView(Q.get('applications', id));
  window.regAppView = function (a) {
    if (!a) return;
    const p = profile('APP', a.id) || {}, accs = list('accounts').filter(x => x.applicationId === a.id && !/CLOSED|DISABLED|DEACTIVATED/i.test(code('accountStatuses', x.accountStatusId) || x.status || ''));
    const rows = [['Category', lbl(CATS, p.category)], ['Status', STAT.find(x => x[0] === p.lifecycle) ? lbl(STAT, p.lifecycle) : '—'], ['Criticality', Q.nm('assetCriticalities', p.criticalityId)], ['Business purpose', p.purpose || a.description],
      ['System owner department', nm('departments', a.ownerDepartmentId)], ['Business owner', p.businessOwner], ['Technical owner', p.technicalOwner], ['Vendor', [Q.nm('suppliers', p.vendorSupplierId), p.vendor].filter(x => x && x !== '—').join(' · ')],
      ['Support contact', p.supportContact], ['Version', p.version], ['Technology', p.technology], ['Hosting', p.hosting ? lbl(HOST, p.hosting) : ''], ['Database', p.database], ['Licence / contract end', p.contractEnd ? fd(p.contractEnd) : ''],
      ['Used at', lbl(SCOPE, p.scope || 'ALL') + ' (' + appLocations(a).length + ' locations)'], ['Accounts in SPAR Lifecycle', accs.length ? accs.length + ' active' : ''], ['Notes', p.notes]];
    openModal(a.name, `<dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v || '—')}</dd>`).join('')}
      <dt>Production URL</dt><dd>${link(p.prodUrl)}</dd><dt>Test URL</dt><dd>${link(p.testUrl)}</dd><dt>Admin URL</dt><dd>${link(p.adminUrl)}</dd><dt>Documentation</dt><dd>${link(p.docsUrl)}</dd>
      <dt>Runs on</dt><dd>${runsOn(a).map(d => `<a href="javascript:void 0" onclick="closeModal(this.closest('.modal').id);go('as-asset',{id:'${d.id}'})">${esc(devName(d))}</a>`).join('<br>') || '—'}</dd></dl>`,
      [{ label: 'Close' }].concat(can() ? [{ label: 'Edit', cls: 'pri', onClick: o => { closeModal(o.id); regApp(a.id); return false; } }] : []), 'wide');
  };

  /* ------------------------------------------------------------------ device profile (from the asset page) */
  window.regDevice = function (id) {
    const a = Q.get('items', id); if (!a) return;
    if (!can()) return toast('You cannot change the registry.', 'err');
    const p = Object.assign({ role: devRole(a) }, profile('ASSET', a.id) || {});
    openModal(devName(a) + ' – registry details', `<p class="small muted" style="margin-top:0">IP addresses and host names come from ELV Systems › Network; purchase, warranty and custody stay on the asset.</p><div class="fgrid">
      ${fld('Role', `<select class="inp" id="rdRole">${opts(ROLES, p.role, '—')}</select>`)}${fld('Operating system / version', inp('rdOs', p.osVersion, 'e.g. Windows Server 2019'))}
      ${fld('Firmware', inp('rdFw', p.firmware))}${fld('Management address', inp('rdMgmt', p.mgmtUrl, 'https://10.0.0.1'))}
      ${fld('Support supplier', `<select class="inp" id="rdSup">${optList(act('suppliers').sort((x, y) => String(x.name).localeCompare(y.name)), p.supportSupplierId)}</select>`)}${fld('Support contact', inp('rdCon', p.supportContact, 'name, phone, e-mail'))}
      ${fld('End of support', inp('rdEos', p.endOfSupport, '', 'date'))}${fld('Rack / room', inp('rdRack', p.rack, 'e.g. Server room, rack 2, U14'))}
      ${fld('Backup', inp('rdBk', p.backup, 'what is backed up, how often, where'), true)}
      ${fld('Notes', `<textarea class="inp" id="rdNotes" rows="2" maxlength="1000">${esc(p.notes || '')}</textarea><div class="small muted">Do not write passwords here.</div>`, true)}</div>`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: o => {
        const v = s => $(s, o).value.trim(), notes = v('#rdNotes');
        if (/pass(word)?\s*[:=]|pwd\s*[:=]/i.test(notes)) throw new Error('Passwords must not be written in the registry.');
        saveProfile('ASSET', a.id, { role: v('#rdRole'), osVersion: v('#rdOs'), firmware: v('#rdFw'), mgmtUrl: v('#rdMgmt'), supportSupplierId: v('#rdSup'), supportContact: v('#rdCon'), endOfSupport: v('#rdEos'), rack: v('#rdRack'), backup: v('#rdBk'), notes }, devName(a));
        closeModal(o.id); commit('Registry details saved.'); return false;
      } }], 'wide');
  };
  const baseAsset = VIEWS['as-asset'];
  VIEWS['as-asset'] = function () {
    const html = baseAsset(); const a = Q.get('items', ROUTE.p.id);
    if (!a || !canView() || (ROUTE.p.tab && ROUTE.p.tab !== 'overview')) return html;
    const p = profile('ASSET', a.id), h = hosted(a);
    if (!p && !h.length && !can()) return html;
    const rows = p ? [['Role', p.role ? lbl(ROLES, p.role) : ''], ['Operating system', p.osVersion], ['Firmware', p.firmware], ['Support', [Q.nm('suppliers', p.supportSupplierId), p.supportContact].filter(x => x && x !== '—').join(' · ')],
      ['End of support', p.endOfSupport ? fd(p.endOfSupport) : ''], ['Rack / room', p.rack], ['Backup', p.backup], ['Notes', p.notes]].filter(r => r[1]) : [];
    return html + `<div class="panel"><h3>IT Systems Registry</h3><div class="pb">${rows.length || p ? `<dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}${p && p.mgmtUrl ? `<dt>Management</dt><dd>${link(p.mgmtUrl)}</dd>` : ''}</dl>` : '<p class="small muted" style="margin-top:0">No registry details yet.</p>'}
      ${h.length ? `<p><b>Systems running here:</b> ${h.map(x => `<a href="javascript:void 0" onclick="regOpenApp('${x.id}')">${esc(x.name)}</a>`).join(', ')}</p>` : ''}
      ${can() ? `<button class="btn sm" onclick="regDevice('${a.id}')">${p ? 'Edit registry details' : 'Add registry details'}</button>` : ''} <button class="btn sm" onclick="go('registry',{tab:'infra'})">Open the registry</button></div></div>`;
  };

  /* ------------------------------------------------------------------ global search (Ctrl+K) */
  if (typeof globalSearch === 'function') {
    const baseSearch = globalSearch;
    globalSearch = function (q) {
      baseSearch.apply(this, arguments);
      safe(() => {
        const box = $('#gsearchRes'), t = String(q || '').trim(); if (!box || t.length < 2 || !canView()) return;
        const r = search(t), out = [];
        const add = (type, lab, sub, a_) => out.push(`<button onclick="$('#gsearchRes').classList.add('hidden');$('#gsearch').value='';${esc(a_)}"><span class="badge" style="margin-right:6px">${esc(type)}</span><b>${esc(lab)}</b> <span class="small muted">${esc(sub)}</span></button>`);
        r.apps.slice(0, 4).forEach(a => add('System', a.name, lbl(CATS, (profile('APP', a.id) || {}).category) + ' · ' + nm('departments', a.ownerDepartmentId), `regOpenApp('${a.id}')`));
        r.devs.slice(0, 4).forEach(a => add('Device', devName(a), [nm('locations', a.locationId), ...ipsOf(a.id).map(x => x.ip)].join(' · '), `go('as-asset',{id:'${a.id}'})`));
        GSEARCH.forEach(g => safe(() => g(t, add)));
        if (r.apps.length + r.devs.length > 8) add('Registry', 'All ' + (r.apps.length + r.devs.length) + ' registry results', 'IT Systems Registry', `go('registry',{q:decodeURIComponent('${encodeURIComponent(t).replace(/'/g, '%27')}')})`);
        if (!out.length) return;
        const empty = box.querySelector('.empty'); if (empty) empty.remove();
        box.insertAdjacentHTML('beforeend', out.join('')); box.classList.remove('hidden');
      });
    };
  }

  window.SPAR_REGISTRY = { search, infra, profile, appLocations, runsOn, hosted, saveProfile, devName, devRole, ipsOf, matches, appText, canView, can, lbl, statBadge, opts, optList, fld, inp, link, act, CATS, ROLES, STAT, HOST, SCOPE, TABS, PAGES, SEARCHERS, GSEARCH };
})();
