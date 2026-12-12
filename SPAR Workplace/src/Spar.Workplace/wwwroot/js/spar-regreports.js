/* SPAR Workplace – IT Systems Registry, phase 4: dashboards, reports and leaver hand-over (2026-12-06).
   Loaded after spar-registry.js and spar-regcode.js; uses only what they keep (applications, registryDetails, codeRepositories,
   asset register, ELV IP register, software licences, suppliers).
   • Dashboards tab – systems by location and by type, licences and contracts expiring, systems without documentation, systems
     without owners (including owners who have left), unsupported systems, vendor coverage, leavers waiting for hand-over.
     Every figure opens its list. Credential figures come with the credential vault (phase 3, waits for HTTPS).
   • Reports tab – application register, infrastructure site sheet by location, source-code register, ownership by person
     (flags leavers), documentation coverage, support and contract coverage; PDF / Excel / CSV on the report framework.
   • Report Maker – data sources: IT applications, IT infrastructure, source-code repositories (registry users only).
   • Leaver hand-over – the separation page lists the applications and repositories the leaver owns; a registry manager hands
     them to a new owner. Final clearance waits until nothing is left (also checked by the server, Data/RecordStore.cs
     HandoverError). */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || !window.SPAR_REGISTRY) return;
  const R = window.SPAR_REGISTRY, C = window.SPAR_REGCODE || { repos: () => [], reposOf: () => [], linksOf: () => ({ docs: [], kb: [] }), RTYPE: [], HOLDER: [] };
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = k => (DB[k] || (DB[k] = []));
  const { profile, runsOn, devName, devRole, ipsOf, lbl, can, CATS, ROLES, STAT, HOST, SCOPE } = R;
  const dayN = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const userOf = id => id ? (list('users').find(u => u.id === id) || null) : null;
  const left = u => !!u && u.status !== 'ACTIVE';
  const uname = id => { const u = userOf(id); return u ? (u.name || u.code) : ''; };

  /* ------------------------------------------------------------------ facts shared by dashboards and reports */
  const liveApps = () => list('applications').filter(a => a.status !== 'INACTIVE' && (profile('APP', a.id) || {}).lifecycle !== 'RETIRED').sort((a, b) => String(a.name).localeCompare(b.name));
  const P = a => profile('APP', a.id) || {};
  const documented = a => { const l = C.linksOf('APP', a.id); return l.docs.length + l.kb.length > 0 || C.reposOf(a.id).some(r => (r.docIds || []).length) || !!P(a).docsUrl; };
  function ownerState(a) {
    const p = P(a), b = userOf(p.businessOwnerUserId), t = userOf(p.technicalOwnerUserId);
    if (left(b) || left(t)) return 'LEFT';
    if (!b && !t && !p.businessOwner && !p.technicalOwner) return 'NONE';
    return 'OK';
  }
  const vendorOf = p => (p.vendorSupplierId && Q.nm('suppliers', p.vendorSupplierId) !== '—') ? Q.nm('suppliers', p.vendorSupplierId) : (p.vendor || '');
  function appSupport(a) {
    const p = P(a), why = [];
    if (p.contractEnd && p.contractEnd < today()) why.push('Contract ended ' + fd(p.contractEnd));
    if (!vendorOf(p) && p.hosting !== 'ON_PREM') why.push('No vendor recorded');
    if (!p.supportContact && !vendorOf(p)) why.push('No support contact');
    return why;
  }
  function devSupport(d) {
    const p = profile('ASSET', d.id) || {}, why = [];
    if (p.endOfSupport && p.endOfSupport < today()) why.push('End of support ' + fd(p.endOfSupport));
    if (['SERVER', 'STORAGE', 'FIREWALL', 'ROUTER', 'SWITCH'].includes(devRole(d)) && !p.supportSupplierId && !p.supportContact && !d.serviceContractId && !d.supplierId) why.push('No support supplier or contract');
    return why;
  }
  function licRows() {
    const out = [];
    liveApps().forEach(a => {
      const p = P(a);
      if (p.contractEnd) out.push({ what: 'Contract', app: a, name: a.name + ' – licence / contract', date: p.contractEnd });
      (p.licenceIds || []).map(id => list('softwareLicences').find(l => l.id === id)).filter(l => l && l.expiryDate && l.status !== 'CANCELLED').forEach(l => out.push({ what: 'Software licence', app: a, name: (l.licNo ? l.licNo + ' – ' : '') + l.name, date: l.expiryDate }));
    });
    return out.sort((x, y) => x.date.localeCompare(y.date));
  }
  const bucket = d => d < today() ? 'Overdue' : d <= dayN(30) ? '30 days' : d <= dayN(60) ? '60 days' : d <= dayN(90) ? '90 days' : '';

  /* who owns what: user id → items */
  function ownedBy(userIds) {
    const ids = new Set(userIds); const out = [];
    list('applications').forEach(a => {
      const p = profile('APP', a.id); if (!p || p.lifecycle === 'RETIRED' || a.status === 'INACTIVE') return;
      if (ids.has(p.businessOwnerUserId)) out.push({ kind: 'APP', role: 'Business owner', field: 'businessOwnerUserId', ref: a, name: a.name, userId: p.businessOwnerUserId });
      if (ids.has(p.technicalOwnerUserId)) out.push({ kind: 'APP', role: 'Technical owner', field: 'technicalOwnerUserId', ref: a, name: a.name, userId: p.technicalOwnerUserId });
    });
    C.repos().filter(r => r.status !== 'ARCHIVED').forEach(r => (r.ownerUserIds || []).filter(x => ids.has(x)).forEach(x => out.push({ kind: 'REPO', role: 'Repository owner', ref: r, name: r.name, userId: x })));
    return out;
  }
  const usersOfSep = s => list('users').filter(u => (s.employeeMasterId && u.employeeMasterId === s.employeeMasterId) || (s.employmentId && u.employmentId === s.employmentId)).map(u => u.id);
  const sepOpen = s => ['NOTIFIED', 'OPEN'].includes(safe(() => byId('clearanceStatuses', s.clearanceStatusId).code, ''));
  const pendingLeavers = () => list('separations').filter(sepOpen).map(s => ({ s, items: ownedBy(usersOfSep(s)) })).filter(x => x.items.length);

  /* ------------------------------------------------------------------ dashboards */
  const card = (n, l, go_, tone) => `<button type="button" class="card ${tone || ''}" ${go_ ? `onclick="${esc(go_)}"` : ''}><div class="n">${n}</div><div class="l">${esc(l)}</div></button>`;
  const bars = (title, rows, go_) => {
    rows = rows.filter(r => r.v > 0).sort((a, b) => b.v - a.v).slice(0, 12); const max = Math.max(1, ...rows.map(r => r.v));
    return `<div class="panel"><h3>${esc(title)}</h3><div class="pb">${rows.length ? rows.map(r => `<div class="rgd-row" ${r.go ? `role="button" tabindex="0" onclick="${esc(r.go)}" onkeydown="if(event.key==='Enter')this.click()"` : ''}><span class="rgd-l" title="${esc(r.l)}">${esc(r.l)}</span><span class="rgd-t"><i style="width:${Math.round(r.v / max * 100)}%"></i></span><span class="rgd-v">${r.v}</span></div>`).join('') : '<span class="muted small">Nothing to show.</span>'}</div></div>`;
  };
  const listPanel = (title, rows, empty) => `<div class="panel"><h3>${esc(title)} (${rows.length})</h3><div class="pb" style="max-height:300px;overflow:auto">${rows.length ? rows.join('') : `<span class="muted small">${esc(empty || 'None.')}</span>`}</div></div>`;
  const appLink = (a, extra) => `<div style="padding:3px 0"><a href="javascript:void 0" onclick="regOpenApp('${a.id}')">${esc(a.name)}</a>${extra ? ' <span class="small muted">' + extra + '</span>' : ''}</div>`;
  const devLink = (d, extra) => `<div style="padding:3px 0"><a href="javascript:void 0" onclick="go('as-asset',{id:'${d.id}'})">${esc(devName(d))}</a> <span class="small muted">${esc(nm('locations', d.locationId))}${extra ? ' · ' + extra : ''}</span></div>`;

  function dashTab() {
    const A = liveApps(), D = R.infra(), lic = licRows().filter(x => bucket(x.date));
    const noDoc = A.filter(a => !documented(a)), noOwn = A.filter(a => ownerState(a) !== 'OK');
    const unA = A.map(a => [a, appSupport(a)]).filter(x => x[1].length), unD = D.map(d => [d, devSupport(d)]).filter(x => x[1].length);
    const leavers = pendingLeavers();
    const f = ROUTE.p.f || '';
    const locs = act => safe(() => activeList('locations'), list('locations')).filter(l => safe(() => canAccessLocation(l.id), true));
    const byLoc = locs().map(l => ({ l: l.name, v: D.filter(d => d.locationId === l.id).length + A.filter(a => R.appLocations(a).some(x => x.id === l.id)).length, go: `go('registry',{tab:'loc',loc:'${l.id}'})` }));
    const vendors = {};
    A.forEach(a => { const v = vendorOf(P(a)); if (!v) return; (vendors[v] = vendors[v] || { apps: 0, devs: 0, sup: P(a).vendorSupplierId, ends: [] }).apps++; if (P(a).contractEnd) vendors[v].ends.push(P(a).contractEnd); });
    D.forEach(d => { const p = profile('ASSET', d.id) || {}; const v = p.supportSupplierId ? Q.nm('suppliers', p.supportSupplierId) : ''; if (!v || v === '—') return; (vendors[v] = vendors[v] || { apps: 0, devs: 0, sup: p.supportSupplierId, ends: [] }).devs++; });
    const vrows = Object.entries(vendors).sort((a, b) => (b[1].apps + b[1].devs) - (a[1].apps + a[1].devs));
    const sections = {
      lic: listPanel('Licences and contracts expiring or overdue', lic.map(x => appLink(x.app, `${esc(x.what)}: ${esc(x.name)} · ${x.date < today() ? badge('Overdue ' + fd(x.date), 'red') : badge(bucket(x.date) + ' · ' + fd(x.date), 'amber')}`)), 'Nothing expires within 90 days.'),
      nodoc: listPanel('Applications without documentation', noDoc.map(a => appLink(a, esc(lbl(CATS, P(a).category))))),
      noown: listPanel('Applications without an owner or with an owner who has left', noOwn.map(a => appLink(a, ownerState(a) === 'LEFT' ? badge('Owner has left SPAR', 'red') : badge('No owner', 'amber')))),
      unsup: listPanel('Unsupported systems', unA.map(([a, w]) => appLink(a, esc(w.join(' · ')))).concat(unD.map(([d, w]) => devLink(d, esc(w.join(' · ')))))),
      leave: listPanel('Leavers waiting for the IT systems hand-over', leavers.map(x => `<div style="padding:3px 0"><a href="javascript:void 0" onclick="go('separations',{id:'${x.s.id}'})">${esc(x.s.separationNo || x.s.id)}</a> ${esc(safe(() => empLabel(byId('employments', x.s.employmentId)), ''))} <span class="small muted">${x.items.length} item(s) to hand over</span></div>`), 'No open separation is waiting for a hand-over.')
    };
    return `<div class="cards">${card(A.length, 'Live applications', "go('registry',{tab:'apps'})")}${card(D.length, 'Infrastructure devices', "go('registry',{tab:'infra'})")}${card(new Set(D.map(d => d.locationId)).size, 'Locations with devices', "go('registry',{tab:'loc'})")}
        ${card(lic.length, 'Licences / contracts due in 90 days or overdue', "go('registry',{tab:'dash',f:'lic'})", lic.some(x => x.date < today()) ? 'warn' : '')}${card(noOwn.length, 'Systems without an owner', "go('registry',{tab:'dash',f:'noown'})", noOwn.length ? 'warn' : '')}
        ${card(noDoc.length, 'Systems without documentation', "go('registry',{tab:'dash',f:'nodoc'})", noDoc.length ? 'warn' : '')}${card(unA.length + unD.length, 'Unsupported systems', "go('registry',{tab:'dash',f:'unsup'})", unA.length + unD.length ? 'warn' : '')}
        ${card(leavers.length, 'Leavers waiting for hand-over', "go('registry',{tab:'dash',f:'leave'})", leavers.length ? 'warn' : '')}</div>
      ${f && sections[f] ? `<p><a href="javascript:void 0" onclick="go('registry',{tab:'dash'})">← All dashboards</a></p>${sections[f]}` : `
      <div class="grid2">${bars('Systems by location (applications used and devices)', byLoc)}${bars('Applications by category', CATS.map(([k, l]) => ({ l, v: A.filter(a => P(a).category === k).length, go: "go('registry',{tab:'apps'})" })).concat([{ l: 'Not classified', v: A.filter(a => !P(a).category).length }]))}</div>
      <div class="grid2">${bars('Devices by role', ROLES.map(([k, l]) => ({ l, v: D.filter(d => devRole(d) === k).length, go: `go('registry',{tab:'infra',role:'${k}'})` })))}${sections.lic}</div>
      <div class="grid2">${sections.noown}${sections.nodoc}</div><div class="grid2">${sections.unsup}${sections.leave}</div>
      <div class="panel"><h3>Vendor coverage (${vrows.length})</h3>${table([{ h: 'Vendor', f: x => `<b>${esc(x[0])}</b>` }, { h: 'Applications', f: x => x[1].apps, num: 1 }, { h: 'Devices supported', f: x => x[1].devs, num: 1 },
        { h: 'Contacts', f: x => x[1].sup ? list('supplierContacts').filter(c => c.supplierId === x[1].sup && c.status !== 'INACTIVE').length : '—', num: 1 },
        { h: 'Contracts', f: x => { const e = x[1].ends.sort()[0]; return e ? (e < today() ? badge('Ended ' + fd(e), 'red') : e <= dayN(90) ? badge('Ends ' + fd(e), 'amber') : esc('Until ' + fd(e))) : '<span class="muted">—</span>'; } }], vrows, { empty: 'No vendors recorded on applications or devices yet.' })}</div>
      <p class="small muted">Credential figures (expiring, due for change) arrive with the credential vault.</p>`}`;
  }

  /* ------------------------------------------------------------------ reports */
  const REPS = [['apps', 'Application register'], ['site', 'Infrastructure site sheet'], ['code', 'Source-code register'], ['owners', 'Ownership by person'], ['docs', 'Documentation coverage'], ['support', 'Support and contract coverage']];
  const meta = () => [['As at', fdt(nowIso())], ['Prepared by', safe(() => CU.name, '')]];
  const groupBars = (rows, keyF) => { const g = {}; rows.forEach(r => { const k = keyF(r) || '—'; g[k] = (g[k] || 0) + 1; }); return Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([label, value]) => ({ label, value })); };
  function doc(k) {
    const A = liveApps();
    if (k === 'apps') {
      const rows = list('applications').slice().sort((a, b) => String(a.name).localeCompare(b.name)).map(a => { const p = P(a); return { name: a.name, cat: lbl(CATS, p.category), status: a.status === 'INACTIVE' ? 'Inactive' : lbl(STAT, p.lifecycle), crit: Q.nm('assetCriticalities', p.criticalityId), dept: nm('departments', a.ownerDepartmentId), bo: uname(p.businessOwnerUserId) || p.businessOwner || '', to: uname(p.technicalOwnerUserId) || p.technicalOwner || '', vendor: vendorOf(p), ver: p.version || '', host: p.hosting ? lbl(HOST, p.hosting) : '', srv: runsOn(a).map(d => d.tag || d.name).join(', '), used: lbl(SCOPE, p.scope || 'ALL'), url: p.prodUrl || '' }; });
      return { key: 'rg-apps', category: 'IT Systems Registry', title: 'Application register', orientation: 'landscape', meta: meta(), kpis: [{ l: 'Applications', v: rows.length }, { l: 'Live', v: A.length }, { l: 'Without a profile', v: list('applications').filter(a => !profile('APP', a.id)).length, tone: 'warn' }],
        sections: [{ type: 'bars', title: 'By category', rows: groupBars(rows, r => r.cat) }, { type: 'bars', title: 'By hosting', rows: groupBars(rows, r => r.host) },
          { type: 'table', title: 'Applications', cols: [{ k: 'name', l: 'Application' }, { k: 'cat', l: 'Category' }, { k: 'status', l: 'Status' }, { k: 'crit', l: 'Criticality' }, { k: 'dept', l: 'Owner department' }, { k: 'bo', l: 'Business owner' }, { k: 'to', l: 'Technical owner' }, { k: 'vendor', l: 'Vendor' }, { k: 'ver', l: 'Version' }, { k: 'host', l: 'Hosting' }, { k: 'srv', l: 'Runs on', wrap: 1 }, { k: 'used', l: 'Used at' }, { k: 'url', l: 'Live URL', wrap: 1 }], rows }] };
    }
    if (k === 'site') {
      const loc = ROUTE.p.loc || '', D = R.infra().filter(d => !loc || d.locationId === loc);
      const rows = D.map(d => { const p = profile('ASSET', d.id) || {}; return { loc: nm('locations', d.locationId), role: lbl(ROLES, devRole(d)), tag: d.tag || d.id, name: d.name || '', model: [d.brand || d.manufacturer, d.model || d.makeModel].filter(Boolean).join(' '), serial: d.serialNo || '', ip: ipsOf(d.id).map(x => x.ip + (x.hostname ? ' ' + x.hostname : '')).join(', '), os: [p.osVersion, p.firmware].filter(Boolean).join(' · '), rack: p.rack || '', support: [Q.nm('suppliers', p.supportSupplierId), p.supportContact].filter(x => x && x !== '—').join(' · '), eos: p.endOfSupport || '' }; })
        .sort((a, b) => (a.loc + a.role + a.tag).localeCompare(b.loc + b.role + b.tag));
      return { key: 'rg-site', category: 'IT Systems Registry', title: 'Infrastructure site sheet' + (loc ? ' – ' + nm('locations', loc) : ''), orientation: 'landscape', meta: meta().concat([['Location', loc ? nm('locations', loc) : 'All']]), kpis: [{ l: 'Devices', v: rows.length }, { l: 'With an IP address', v: D.filter(d => ipsOf(d.id).length).length }, { l: 'Out of support', v: rows.filter(r => r.eos && r.eos < today()).length, tone: 'warn' }],
        sections: [{ type: 'bars', title: 'By role', rows: groupBars(rows, r => r.role) }, { type: 'bars', title: 'By location', rows: groupBars(rows, r => r.loc) },
          { type: 'table', title: 'Devices', cols: [{ k: 'loc', l: 'Location' }, { k: 'role', l: 'Role' }, { k: 'tag', l: 'Asset tag' }, { k: 'name', l: 'Name', wrap: 1 }, { k: 'model', l: 'Make / model' }, { k: 'serial', l: 'Serial' }, { k: 'ip', l: 'IP / host name', wrap: 1 }, { k: 'os', l: 'OS / firmware' }, { k: 'rack', l: 'Rack / room' }, { k: 'support', l: 'Support' }, { k: 'eos', l: 'End of support', type: 'date' }], rows }] };
    }
    if (k === 'code') {
      const rows = C.repos().map(r => ({ name: r.name, app: nm('applications', r.applicationId), type: lbl(C.RTYPE, r.repoType), url: r.repoUrl || '', branch: r.defaultBranch || '', stack: (r.stack || []).join(', '), owners: (r.ownerUserIds || []).map(x => uname(x) + (left(userOf(x)) ? ' (left)' : '')).join(', '), holder: lbl(C.HOLDER, r.holder), rel: [r.lastVersion, r.lastReleaseDate].filter(Boolean).join(' · '), rev: r.lastReviewed || '', status: r.status === 'ARCHIVED' ? 'Archived' : 'Active', steps: ['build', 'deploy', 'release'].filter(x => String(r[x] || '').trim()).length + ' of 3' }));
      return { key: 'rg-code', category: 'IT Systems Registry', title: 'Source-code register', orientation: 'landscape', meta: meta(), kpis: [{ l: 'Repositories', v: rows.filter(r => r.status === 'Active').length }, { l: 'Held by the vendor', v: C.repos().filter(r => r.holder === 'VENDOR' && r.status !== 'ARCHIVED').length, tone: 'warn' }, { l: 'Not reviewed in 12 months', v: rows.filter(r => r.status === 'Active' && (!r.rev || r.rev < dayN(-365))).length, tone: 'warn' }],
        sections: [{ type: 'table', title: 'Repositories', cols: [{ k: 'name', l: 'Repository' }, { k: 'app', l: 'Application' }, { k: 'type', l: 'Where' }, { k: 'url', l: 'Address', wrap: 1 }, { k: 'branch', l: 'Branch' }, { k: 'stack', l: 'Technology', wrap: 1 }, { k: 'owners', l: 'Owners', wrap: 1 }, { k: 'holder', l: 'Code held by' }, { k: 'steps', l: 'Procedures written' }, { k: 'rel', l: 'Last release' }, { k: 'rev', l: 'Last reviewed', type: 'date' }, { k: 'status', l: 'Status' }], rows }] };
    }
    if (k === 'owners') {
      const all = ownedBy(list('users').map(u => u.id));
      const rows = all.map(x => { const u = userOf(x.userId); return { person: u ? (u.name || u.code) : x.userId, state: left(u) ? 'Left / disabled' : 'Active', role: x.role, item: x.name, kind: x.kind === 'APP' ? 'Application' : 'Repository' }; }).sort((a, b) => (a.person + a.item).localeCompare(b.person + b.item));
      return { key: 'rg-owners', category: 'IT Systems Registry', title: 'Ownership by person', meta: meta(), kpis: [{ l: 'People owning systems', v: new Set(rows.map(r => r.person)).size }, { l: 'Items owned', v: rows.length }, { l: 'Owned by people who left', v: rows.filter(r => r.state !== 'Active').length, tone: 'warn' }, { l: 'Applications without an owner', v: A.filter(a => ownerState(a) === 'NONE').length, tone: 'warn' }],
        sections: [{ type: 'bars', title: 'Items per person', rows: groupBars(rows, r => r.person) }, { type: 'table', title: 'Ownership', cols: [{ k: 'person', l: 'Person' }, { k: 'state', l: 'Account' }, { k: 'role', l: 'Role' }, { k: 'kind', l: 'Kind' }, { k: 'item', l: 'Application / repository' }], rows }] };
    }
    if (k === 'docs') {
      const rows = A.map(a => { const l = C.linksOf('APP', a.id), rp = C.reposOf(a.id); return { name: a.name, cat: lbl(CATS, P(a).category), docs: l.docs.length, kb: l.kb.length, repos: rp.length, procs: rp.filter(r => ['build', 'deploy', 'release'].every(x => String(r[x] || '').trim())).length, link: P(a).docsUrl ? 'Yes' : '', state: documented(a) ? 'Documented' : 'Missing' }; });
      const ok = rows.filter(r => r.state === 'Documented').length;
      return { key: 'rg-docs', category: 'IT Systems Registry', title: 'Documentation coverage', meta: meta(), kpis: [{ l: 'Live applications', v: rows.length }, { l: 'Documented', v: ok }, { l: 'Coverage', v: rows.length ? Math.round(ok / rows.length * 100) + ' %' : '—' }, { l: 'Missing', v: rows.length - ok, tone: 'warn' }],
        sections: [{ type: 'table', title: 'Applications', cols: [{ k: 'name', l: 'Application' }, { k: 'cat', l: 'Category' }, { k: 'docs', l: 'Documents', type: 'num' }, { k: 'kb', l: 'Knowledge articles', type: 'num' }, { k: 'repos', l: 'Repositories', type: 'num' }, { k: 'procs', l: 'With all procedures', type: 'num' }, { k: 'link', l: 'Documentation link' }, { k: 'state', l: 'Coverage' }], rows: rows.sort((a, b) => a.state.localeCompare(b.state) || a.name.localeCompare(b.name)) }] };
    }
    const rows = A.map(a => { const p = P(a), w = appSupport(a); return { kind: 'Application', name: a.name, loc: lbl(SCOPE, p.scope || 'ALL'), vendor: vendorOf(p), contact: p.supportContact || '', end: p.contractEnd || '', issue: w.join(' · ') || 'Covered' }; })
      .concat(R.infra().map(d => { const p = profile('ASSET', d.id) || {}, w = devSupport(d); return { kind: lbl(ROLES, devRole(d)), name: devName(d), loc: nm('locations', d.locationId), vendor: Q.nm('suppliers', p.supportSupplierId) !== '—' ? Q.nm('suppliers', p.supportSupplierId) : '', contact: p.supportContact || '', end: p.endOfSupport || '', issue: w.join(' · ') || 'Covered' }; }));
    const bad = rows.filter(r => r.issue !== 'Covered');
    return { key: 'rg-support', category: 'IT Systems Registry', title: 'Support and contract coverage', orientation: 'landscape', meta: meta(), kpis: [{ l: 'Systems', v: rows.length }, { l: 'Covered', v: rows.length - bad.length }, { l: 'Gaps', v: bad.length, tone: 'warn' }],
      sections: [{ type: 'bars', title: 'Gaps by kind', rows: groupBars(bad, r => r.kind) }, { type: 'table', title: 'Systems with a support gap', cols: [{ k: 'kind', l: 'Kind' }, { k: 'name', l: 'System', wrap: 1 }, { k: 'loc', l: 'Location' }, { k: 'vendor', l: 'Vendor / supplier' }, { k: 'contact', l: 'Support contact' }, { k: 'end', l: 'Contract / support end', type: 'date' }, { k: 'issue', l: 'Gap', wrap: 1 }], rows: bad, empty: 'Every system has support recorded.' }] };
  }
  function reportsTab() {
    const r = REPS.some(x => x[0] === ROUTE.p.r) ? ROUTE.p.r : 'apps';
    let d; try { d = doc(r); } catch (e) { console.error(e); return `<div class="alert err">${esc(e.message)}</div>`; }
    const locs = safe(() => activeList('locations'), list('locations')).filter(l => safe(() => canAccessLocation(l.id), true)).sort((a, b) => String(a.name).localeCompare(b.name));
    return `<div class="actions" style="margin:4px 0 12px;flex-wrap:wrap"><select class="inp" style="max-width:280px" aria-label="Report" onchange="go('registry',{tab:'reports',r:this.value})">${REPS.map(([k, l]) => `<option value="${k}" ${k === r ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      ${r === 'site' ? `<select class="inp" style="max-width:240px" aria-label="Location" onchange="go('registry',{tab:'reports',r:'site',loc:this.value})"><option value="">All locations</option>${locs.map(l => `<option value="${esc(l.id)}" ${l.id === ROUTE.p.loc ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>` : ''}
      <span style="margin-left:auto">${SparReport.actions(d.key)}</span></div>${SparReport.html(d)}`;
  }

  /* ------------------------------------------------------------------ wire into the registry */
  const T = R.TABS;
  T.splice(1, 0, ['dash', 'Dashboards', dashTab]);
  T.push(['reports', 'Reports', reportsTab]);

  const addSources = () => safe(() => {
    const S = window.SPAR_REPORTS && window.SPAR_REPORTS.SOURCES; if (!S || S.registryApps) return;
    const Df = (k, l, type, f) => ({ k, l, type, f }), perm = ['REGISTRY_VIEW', 'REGISTRY_MANAGE'];
    S.registryApps = { l: 'IT applications', perm, rows: () => list('applications'), fields: [
      Df('name', 'Application', 'text', a => a.name), Df('cat', 'Category', 'text', a => lbl(CATS, P(a).category)), Df('status', 'Status', 'text', a => a.status === 'INACTIVE' ? 'Inactive' : lbl(STAT, P(a).lifecycle)),
      Df('crit', 'Criticality', 'text', a => Q.nm('assetCriticalities', P(a).criticalityId)), Df('dept', 'Owner department', 'text', a => nm('departments', a.ownerDepartmentId)),
      Df('bo', 'Business owner', 'text', a => uname(P(a).businessOwnerUserId) || P(a).businessOwner || ''), Df('to', 'Technical owner', 'text', a => uname(P(a).technicalOwnerUserId) || P(a).technicalOwner || ''),
      Df('owner', 'Owner state', 'text', a => ({ OK: 'Has owner', NONE: 'No owner', LEFT: 'Owner has left' })[ownerState(a)]), Df('vendor', 'Vendor', 'text', a => vendorOf(P(a))), Df('version', 'Version', 'text', a => P(a).version || ''),
      Df('hosting', 'Hosting', 'text', a => P(a).hosting ? lbl(HOST, P(a).hosting) : ''), Df('servers', 'Servers', 'number', a => runsOn(a).length), Df('locations', 'Locations used', 'number', a => R.appLocations(a).length),
      Df('repos', 'Repositories', 'number', a => C.reposOf(a.id).length), Df('documented', 'Documented', 'text', a => documented(a) ? 'Yes' : 'No'), Df('contractEnd', 'Contract end', 'date', a => P(a).contractEnd || '')] };
    S.registryInfra = { l: 'IT infrastructure', perm, rows: () => R.infra(), fields: [
      Df('tag', 'Asset tag', 'text', d => d.tag || d.id), Df('name', 'Name', 'text', d => d.name || ''), Df('role', 'Role', 'text', d => lbl(ROLES, devRole(d))), Df('type', 'Asset type', 'text', d => nm('assetTypes', d.typeId)),
      Df('loc', 'Location', 'text', d => nm('locations', d.locationId)), Df('ip', 'IP address', 'text', d => ipsOf(d.id).map(x => x.ip).join(', ')), Df('host', 'Host name', 'text', d => ipsOf(d.id).map(x => x.hostname).filter(Boolean).join(', ')),
      Df('os', 'Operating system', 'text', d => (profile('ASSET', d.id) || {}).osVersion || ''), Df('fw', 'Firmware', 'text', d => (profile('ASSET', d.id) || {}).firmware || ''),
      Df('support', 'Support supplier', 'text', d => { const v = Q.nm('suppliers', (profile('ASSET', d.id) || {}).supportSupplierId); return v === '—' ? '' : v; }), Df('eos', 'End of support', 'date', d => (profile('ASSET', d.id) || {}).endOfSupport || ''),
      Df('systems', 'Systems hosted', 'number', d => R.hosted(d).length)] };
    S.registryRepos = { l: 'Source-code repositories', perm, rows: () => C.repos(), fields: [
      Df('name', 'Repository', 'text', r => r.name), Df('app', 'Application', 'text', r => nm('applications', r.applicationId)), Df('type', 'Where', 'text', r => lbl(C.RTYPE, r.repoType)), Df('holder', 'Code held by', 'text', r => lbl(C.HOLDER, r.holder)),
      Df('branch', 'Default branch', 'text', r => r.defaultBranch || ''), Df('stack', 'Technology', 'text', r => (r.stack || []).join(', ')), Df('owners', 'Owners', 'text', r => (r.ownerUserIds || []).map(uname).join(', ')),
      Df('status', 'Status', 'text', r => r.status === 'ARCHIVED' ? 'Archived' : 'Active'), Df('reviewed', 'Last reviewed', 'date', r => r.lastReviewed || ''), Df('release', 'Last release date', 'date', r => r.lastReleaseDate || '')] };
  });
  if (document.readyState === 'complete') addSources(); else window.addEventListener('load', addSources);

  /* ------------------------------------------------------------------ leaver hand-over in separation and clearance */
  window.regHandover = function (sepId) {
    const s = byId('separations', sepId); if (!s) return;
    if (!can()) return toast('Only a registry manager (IT) can hand over systems.', 'err');
    const items = ownedBy(usersOfSep(s)); if (!items.length) return toast('Nothing to hand over.');
    const users = list('users').filter(u => u.status === 'ACTIVE' && !usersOfSep(s).includes(u.id)).sort((a, b) => String(a.name).localeCompare(b.name));
    const sel = (id, v) => `<select class="inp" id="${id}"><option value="">Choose the new owner…</option>${users.map(u => `<option value="${esc(u.id)}" ${u.id === v ? 'selected' : ''}>${esc(u.name || u.code)}</option>`).join('')}</select>`;
    openModal('Hand over IT systems – ' + safe(() => empLabel(byId('employments', s.employmentId)), ''), `<p class="small muted" style="margin-top:0">Every application and repository the leaver owns needs a new owner before final clearance.</p>
      <div class="fgrid"><div class="full"><label class="f">New owner for everything</label>${sel('hoAll', '')}<div class="small muted">Or choose per item below.</div></div></div>
      <table class="t" style="margin-top:10px"><thead><tr><th>Item</th><th>Role</th><th>New owner</th></tr></thead><tbody>${items.map((x, i) => `<tr><td><b>${esc(x.name)}</b><div class="small muted">${x.kind === 'APP' ? 'Application' : 'Repository'}</div></td><td>${esc(x.role)}</td><td>${sel('ho' + i, '')}</td></tr>`).join('')}</tbody></table>`, [{ label: 'Cancel' }, {
      label: 'Hand over', cls: 'pri', onClick: o => {
        const all = $('#hoAll', o).value;
        const picks = items.map((x, i) => [x, $('#ho' + i, o).value || all]);
        if (picks.some(p => !p[1])) throw new Error('Choose a new owner for every item (or one for everything).');
        picks.forEach(([x, to]) => {
          if (x.kind === 'APP') { const p = profile('APP', x.ref.id); p[x.field] = to; stamp(p); }
          else { x.ref.ownerUserIds = [...new Set((x.ref.ownerUserIds || []).map(u => u === x.userId ? to : u))]; stamp(x.ref); }
          audit('REGISTRY_HANDOVER', x.kind === 'APP' ? 'Application' : 'Repository', x.ref.id, `${x.name}: ${x.role} ${uname(x.userId)} → ${uname(to)} (${s.separationNo || s.id})`);
        });
        closeModal(o.id); commit(`${picks.length} item(s) handed over.`); return false;
      } }], 'wide');
  };
  if (typeof separationDetail === 'function') {
    const baseDetail = separationDetail;
    separationDetail = function (s) {
      const html = baseDetail.apply(this, arguments);
      if (!s || !R.canView()) return html;
      const items = ownedBy(usersOfSep(s));
      if (!items.length && !sepOpen(s)) return html;
      const body = items.length ? `<div class="alert warn">The leaver owns ${items.length} item(s) in the IT Systems Registry. Final clearance waits until each has a new owner.</div>
        <ul style="margin:6px 0">${items.map(x => `<li>${esc(x.name)} <span class="small muted">${x.kind === 'APP' ? 'Application' : 'Repository'} · ${esc(x.role)}</span></li>`).join('')}</ul>
        ${can() ? `<button class="btn pri sm" onclick="regHandover('${s.id}')">Hand over to a new owner</button>` : '<p class="small muted">Ask IT (a registry manager) to hand these over.</p>'}` : '<p class="small muted" style="margin:0">The leaver owns no applications or repositories in the IT Systems Registry.</p>';
      return html + `<div class="panel"><h3>IT systems hand-over</h3><div class="pb">${body}</div></div>`;
    };
  }
  if (typeof finaliseClearance === 'function') {
    const baseFinal = finaliseClearance;
    finaliseClearance = function (s) {
      const items = s ? ownedBy(usersOfSep(s)) : [];
      if (items.length) throw new Error(`Final clearance is waiting for the IT systems hand-over: ${items.map(x => x.name).join(', ')}. A registry manager hands them to a new owner on this page.`);
      return baseFinal.apply(this, arguments);
    };
  }

  const css = document.createElement('style');
  css.textContent = `.rgd-row{display:grid;grid-template-columns:minmax(110px,38%) 1fr 42px;gap:8px;align-items:center;padding:3px 0;font-size:13px}.rgd-row[role=button]{cursor:pointer}.rgd-row[role=button]:hover .rgd-l{text-decoration:underline}
  .rgd-l{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rgd-t{height:10px;background:var(--line,#e5e7eb);border-radius:5px;overflow:hidden}.rgd-t i{display:block;height:100%;background:var(--green,#16a34a);border-radius:5px}.rgd-v{text-align:right;font-variant-numeric:tabular-nums}`;
  document.head.appendChild(css);

  window.SPAR_REGREPORTS = { doc, ownedBy, usersOfSep, pendingLeavers, documented, ownerState };
})();
