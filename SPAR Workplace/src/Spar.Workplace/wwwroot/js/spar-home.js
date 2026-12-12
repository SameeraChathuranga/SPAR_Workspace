/* SPAR Workplace – UX step 3: “My work” home and a sectioned menu (2026-12-06). Loaded after spar-links.js.
   Presentation only – screens, permissions and records are unchanged.
   • Home: “My work” at the top – approvals waiting for me, my tasks, my open tickets, my requests in progress; critical alerts;
     licences, calibrations and contracts expiring in 90 days; assets needing attention. Each block appears only when the person
     has the permission and something to show. The existing blocks follow; the figure charts fold into “More figures”.
   • Menu: the module workspaces grouped under six headings (Home · People & access · Service · Assets · Operations & finance ·
     Insight & admin), with “Pinned” (the star beside any page title – kept on the person's own profile, so it follows them to
     other devices) and “Recent” (the last screens opened on this device).
   • Administration workspace: its screens grouped into Users & security, Configuration, Data, Platform. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || typeof MODULES === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = k => (typeof DB !== 'undefined' && DB && DB[k]) || [];
  const can = p => safe(() => hasPermission(p), false);
  const mod = k => MODULES.find(m => m.k === k);
  const vis = k => { const m = mod(k); return !!m && safe(() => canSeeModule(m), false); };
  const dayN = n => safe(() => addDays(today(), n), new Date(Date.now() + n * 864e5).toISOString().slice(0, 10));
  const goStr = (m, p) => `go('${m}'${p && Object.keys(p).length ? ',' + esc(JSON.stringify(p)) : ''})`;
  const cleanP = p => { const o = {}; Object.entries(p || {}).forEach(([k, v]) => { if (k !== 'q' && v != null && v !== '' && typeof v !== 'object') o[k] = String(v); }); return o; };
  const routeKey = (m, p) => m + '?' + new URLSearchParams(cleanP(p)).toString();
  const pageTitle = () => { const h = document.querySelector('#content .page-h h1, #content .ws-t h1'); return h ? h.textContent.trim() : safe(() => mod(ROUTE.m).l, ''); };

  /* ================================================================== pinned and recent */
  const profile = () => list('userProfiles').find(p => p.userId === CU.id);
  const pins = () => (safe(() => profile().pinned, []) || []).filter(x => x && vis(x.m));
  const isPinned = () => pins().some(x => routeKey(x.m, x.p) === routeKey(ROUTE.m, ROUTE.p));
  window.uxTogglePin = function () {
    if (!CU) return;
    let p = profile();
    if (!p) { p = stamp({ id: 'UPR-' + CU.id, userId: CU.id }, true); list('userProfiles').push(p); }
    const key = routeKey(ROUTE.m, ROUTE.p), cur = (p.pinned || []).filter(x => x && x.m);
    const on = cur.some(x => routeKey(x.m, x.p) === key);
    if (on) p.pinned = cur.filter(x => routeKey(x.m, x.p) !== key);
    else {
      if (cur.length >= 12) return toast('Up to 12 screens can be pinned – unpin one first.', 'warn');
      p.pinned = cur.concat([{ m: ROUTE.m, p: cleanP(ROUTE.p), l: pageTitle().slice(0, 80) }]);
    }
    stamp(p); commit(on ? 'Removed from the menu.' : 'Pinned to the menu.');
    renderNav(); markPin();
  };
  const RKEY = () => 'sparRecent:' + (CU ? CU.id : '');
  const recent = () => safe(() => JSON.parse(localStorage.getItem(RKEY()) || '[]'), []).filter(x => x && vis(x.m));
  function remember() {
    if (!CU || ['dashboard', 'ws', 'search'].includes(ROUTE.m)) return;
    const l = pageTitle(); if (!l) return;
    const key = routeKey(ROUTE.m, ROUTE.p);
    const r = [{ m: ROUTE.m, p: cleanP(ROUTE.p), l: l.slice(0, 80) }].concat(recent().filter(x => routeKey(x.m, x.p) !== key && x.l !== l.slice(0, 80))).slice(0, 8);   // one entry per page (tabs of the same page count once)
    safe(() => localStorage.setItem(RKEY(), JSON.stringify(r)));
  }
  // the star beside the page title
  const STAR = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="var(--pin-fill,none)" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';
  function markPin() {
    const h = document.querySelector('#content .page-h h1, #content .ws-t h1'); if (!h || ROUTE.m === 'dashboard' || ROUTE.m === 'search') return;
    let b = h.querySelector('.ux-pin');
    if (!b) { b = document.createElement('button'); b.type = 'button'; b.className = 'ux-pin'; b.setAttribute('onclick', 'uxTogglePin()'); b.innerHTML = STAR; h.appendChild(b); }
    const on = isPinned();
    b.setAttribute('aria-pressed', String(on)); b.title = on ? 'Remove from the menu' : 'Pin to the menu'; b.setAttribute('aria-label', b.title);
    b.classList.toggle('on', on);
  }
  if (typeof render === 'function') {
    const baseRender = render;
    render = function () { const r = baseRender.apply(this, arguments); safe(() => markPin()); return r; };
  }
  if (typeof go === 'function') {
    const baseGo = go;
    go = function () { const r = baseGo.apply(this, arguments); safe(() => remember()); return r; };
  }

  /* ================================================================== menu sections */
  const SECTIONS = [
    ['Home', ['Overview', 'Supplier portal']],
    ['People & access', ['People', 'Access', 'Lifecycle']],
    ['Service', ['Helpdesk', 'Service management', 'Repair logistics', 'Customer care']],
    ['Assets', ['Asset management', 'Issued items', 'Registers', 'ELV Systems']],
    ['Operations & finance', ['Store operations', 'Documents', 'Finance']],
    ['Insight & admin', ['Insight', 'Master Data', 'Custom registers', 'Administration', 'Help']]
  ];
  const navItem = (x, cur) => { const m = mod(x.m); return `<button type="button" class="nav-i ux-nx" onclick="${goStr(x.m, x.p)}" ${cur ? 'aria-current="page"' : ''} title="${esc(x.l)}">${safe(() => ic((m && m.i) || 'file'), '')}<span>${esc(x.l)}</span></button>`; };
  function sectionNav() {
    const sb = document.getElementById('sidebar'); if (!sb || !CU || !sb.classList.contains('ws-nav')) return;
    if (typeof NAVQ !== 'undefined' && String(NAVQ || '').trim()) return;   // “Find a screen” keeps its flat list
    const groups = [...sb.querySelectorAll(':scope > .nav-i.ws-g')]; if (!groups.length) return;
    const byG = new Map(groups.map(b => [b.dataset.g, b])), used = new Set();
    const frag = document.createDocumentFragment();
    const head = (t, extra) => { const h = document.createElement('div'); h.className = 'nav-sec' + (extra ? ' ' + extra : ''); h.textContent = t; frag.appendChild(h); };
    const here = routeKey(ROUTE.m, ROUTE.p);
    const P = pins(), seen = new Set(P.map(p => p.l)), Rc = recent().filter(x => !P.some(p => routeKey(p.m, p.p) === routeKey(x.m, x.p)) && !seen.has(x.l) && (seen.add(x.l), true)).slice(0, 5);   // one line per page
    const add = html => { const t = document.createElement('template'); t.innerHTML = html; frag.appendChild(t.content); };
    if (P.length) { head('Pinned', 'ux-sec-pin'); P.forEach(x => add(navItem(x, routeKey(x.m, x.p) === here))); }
    if (Rc.length) { head('Recent', 'ux-sec-rec'); Rc.forEach(x => add(navItem(x, false))); }
    SECTIONS.forEach(([title, gs]) => {
      const items = gs.map(g => byG.get(g)).filter(Boolean); if (!items.length) return;
      head(title); items.forEach(b => { frag.appendChild(b); used.add(b); });
    });
    const rest = groups.filter(b => !used.has(b));
    if (rest.length) { head('More'); rest.forEach(b => frag.appendChild(b)); }
    const top = sb.querySelector('.nav-top');
    sb.innerHTML = ''; if (top) sb.appendChild(top); sb.appendChild(frag);
  }
  if (typeof renderNav === 'function') {
    const baseNav = renderNav;
    renderNav = function () { const r = baseNav.apply(this, arguments); safe(() => sectionNav()); return r; };
  }

  /* ================================================================== Administration workspace grouped */
  const ADMIN = [
    ['Users and security', ['users', 'useraccts', 'userperms', 'permgroups', 'pwrequests', 'dataprotection']],
    ['Configuration', ['config', 'workflows', 'hd-config', 'notifychannels', 'appearance', 'branding', 'builder']],
    ['Data', ['dataadmin', 'excel', 'bulkupdate', 'legacy', 'gcimport', 'dataclear']],
    ['Platform', ['about', 'registry', 'selftest', 'apidocs']]
  ];
  if (typeof VIEWS.ws === 'function') {
    const baseWs = VIEWS.ws;
    VIEWS.ws = function () {
      const html = baseWs.apply(this, arguments);
      if (!ROUTE.p || ROUTE.p.g !== 'Administration') return html;
      return safe(() => {
        const t = document.createElement('template'); t.innerHTML = html;
        const sec = [...t.content.querySelectorAll('.ws-sec')].find(s => /^\s*Screens/i.test((s.querySelector('h2') || {}).textContent || ''));
        const grid = sec && sec.querySelector('.ws-tiles'); if (!grid) return html;
        const tiles = [...grid.querySelectorAll('.ws-tile')], keyOf = b => ((b.getAttribute('onclick') || '').match(/go\('([^']+)'/) || [])[1];
        const used = new Set(), out = [];
        ADMIN.concat([['Other', null]]).forEach(([title, keys]) => {
          const mine = tiles.filter(b => !used.has(b) && (keys ? keys.includes(keyOf(b)) : true)); if (!mine.length) return;
          mine.forEach(b => used.add(b));
          const g = document.createElement('div'); g.className = 'ws-tiles'; mine.forEach(b => g.appendChild(b));
          const h = document.createElement('h3'); h.className = 'ux-adm-h'; h.textContent = title;
          out.push(h, g);
        });
        grid.replaceWith(...out);
        return t.innerHTML;
      }, html);
    };
  }

  /* ================================================================== “My work” home */
  const tOpen = t => safe(() => tstOf(t).isOpen, false);
  const card = (n, l, go_, tone) => `<button type="button" class="card ${tone || ''}" ${go_ ? `onclick="${go_}"` : 'tabindex="-1"'}><div class="n">${n}</div><div class="l">${esc(l)}</div></button>`;
  const line = (text, chip, tone, go_) => `<div class="ux-li"${go_ ? ` role="button" tabindex="0" onclick="${go_}" onkeydown="if(event.key==='Enter')this.click()"` : ''}><span>${text}</span>${chip ? `<span class="badge ${tone ? 'b-' + tone : ''}">${esc(chip)}</span>` : ''}</div>`;
  const panel = (title, rows, more) => rows.length ? `<div class="panel ux-mw"><h3>${esc(title)}${more || ''}</h3><div class="pb">${rows.slice(0, 8).join('')}${rows.length > 8 ? `<p class="small muted" style="margin:6px 0 0">and ${rows.length - 8} more</p>` : ''}</div></div>` : '';
  const left = d => { const n = Math.round((Date.parse(d + 'T00:00:00') - Date.parse(today() + 'T00:00:00')) / 864e5); return n < 0 ? 'Expired ' + (-n) + ' d ago' : n === 0 ? 'Today' : n + ' d'; };
  const tone = d => d < today() ? 'red' : d <= dayN(30) ? 'amber' : '';
  function myWork() {
    const me = CU.id;
    // counters
    const appr = safe(() => myPendingApprovals().length, 0) + safe(() => window.SPAR_REQVIS ? SPAR_REQVIS.inboxRows().length : 0, 0);
    const tasks = list('tasks').filter(t => t.ownerUserId === me && safe(() => taskOpen(t), false)).length + safe(() => SPAR_DOCS.myTasks().filter(s => s.status !== 'PENDING').length, 0);
    const myT = safe(() => visibleTickets(), []).filter(t => (t.reporterUserId === me || t.technicianUserId === me) && tOpen(t)).length;
    const myR = list('formSubmissions').filter(s => s.requesterId === me && s.status === 'PENDING').length + list('accessRequests').filter(r => r.requestedBy === me && !['COMPLETED', 'REJECTED', 'CANCELLED', 'CLOSED'].includes(r.statusCode)).length;
    const counters = `<div class="cards ux-cards">${card(appr, 'Approvals waiting for me', vis('approvals') ? "go('approvals')" : vis('eforms') ? "go('eforms')" : '', appr ? 'warn' : '')}${card(tasks, 'My tasks', vis('tasks') ? "go('tasks')" : vis('eforms') ? "go('eforms')" : '')}${card(myT, 'My open tickets', vis('hd-my') ? "go('hd-my')" : '')}${card(myR, 'My requests in progress', vis('eforms') ? "go('eforms')" : vis('requests') ? "go('requests')" : '')}</div>`;
    // critical alerts
    const crit = [];
    const T = safe(() => visibleTickets(), []).filter(tOpen);
    T.filter(t => /P1|critical/i.test(safe(() => Q.nm('priorities', t.priorityId), '')) ).slice(0, 5).forEach(t => crit.push(line(`<b>${esc(t.ticketNo)}</b> ${esc(t.title || '')} <span class="small muted">${esc(nm('locations', t.locationId))}</span>`, 'Critical', 'red', `go('hd-ticket',{id:'${t.id}'})`)));
    const late = T.filter(t => safe(() => slaInfo(t).code === 'BREACHED', false));
    if (late.length) crit.push(line(`${late.length} open ticket${late.length === 1 ? '' : 's'} past the SLA target`, 'SLA', 'red', vis('hd-queue') ? "go('hd-queue')" : ''));
    if (can('LICENCE_VIEW') || can('LICENCE_MANAGE')) { const ex = list('softwareLicences').filter(l => l.status === 'ACTIVE' && l.expiryDate && l.expiryDate < today()); if (ex.length) crit.push(line(`${ex.length} software licence${ex.length === 1 ? '' : 's'} expired`, 'Renew', 'red', vis('licences') ? "go('licences')" : '')); }
    if (can('REG_EQUIP_VIEW')) { const ex = list('assetLicences').filter(l => l.status === 'ACTIVE' && l.expiryDate && l.expiryDate < today() && safe(() => canAccessLocation(l.locationId), true)); if (ex.length) crit.push(line(`${ex.length} scale licence${ex.length === 1 ? '' : 's'} expired`, 'Renew', 'red', "go('reg-dash',{t:'lic'})")); }
    const failed = list('checklistRuns').filter(r => r.criticalFailed && String(r.submittedAt || '') >= dayN(-7) && safe(() => canAccessLocation(r.locationId), false));
    if (failed.length && vis('storeops')) crit.push(line(`${failed.length} checklist${failed.length === 1 ? '' : 's'} with a failed critical item in 7 days`, 'Check', 'amber', "go('storeops')"));
    // expiring within 90 days
    const exp = [];
    if (can('LICENCE_VIEW') || can('LICENCE_MANAGE')) list('softwareLicences').filter(l => l.status === 'ACTIVE' && l.expiryDate && l.expiryDate >= today() && l.expiryDate <= dayN(90)).forEach(l => exp.push([l.expiryDate, `Software licence · ${esc(l.name)}`, vis('licences') ? "go('licences')" : '']));
    if (can('REG_EQUIP_VIEW')) {
      list('assetLicences').filter(l => l.status === 'ACTIVE' && l.expiryDate && l.expiryDate >= today() && l.expiryDate <= dayN(90) && safe(() => canAccessLocation(l.locationId), true)).forEach(l => exp.push([l.expiryDate, `Scale licence · ${esc(safe(() => Q.get('items', l.assetId).tag, '') || l.licenceNo || '')} · ${esc(nm('locations', l.locationId))}`, `go('as-asset',{id:'${l.assetId}',tab:'compliance'})`]));
      list('assetCalibrations').filter(c => c.status === 'RECORDED' && c.nextDueDate && c.nextDueDate <= dayN(90) && safe(() => canAccessLocation(c.locationId), true)).forEach(c => exp.push([c.nextDueDate, `Calibration due · ${esc(safe(() => Q.get('items', c.assetId).tag, ''))} · ${esc(nm('locations', c.locationId))}`, `go('as-asset',{id:'${c.assetId}',tab:'compliance'})`]));
    }
    if (can('ASSET_REGISTER_VIEW')) list('serviceContracts').filter(c => c.status !== 'CANCELLED' && c.endDate && c.endDate >= dayN(-30) && c.endDate <= dayN(90)).forEach(c => exp.push([c.endDate, `Service contract · ${esc(c.contractNo || c.name || '')}`, vis('as-contracts') ? "go('as-contracts')" : '']));
    exp.sort((a, b) => a[0].localeCompare(b[0]));
    // assets needing attention
    const att = [];
    if (can('ASSET_REGISTER_VIEW')) {
      const assets = safe(() => Q.list('items'), []).filter(i => i.categoryId === 'CAT-ASSET' && safe(() => canAccessLocation(i.locationId), true));
      const inRep = assets.filter(i => ['REPAIR', 'WITH_SUPPLIER'].includes(safe(() => byId('itemStatuses', i.itemStatusId).code, '')) && String(i.modifiedDate || '') <= dayN(-14));
      if (inRep.length) att.push(line(`${inRep.length} asset${inRep.length === 1 ? '' : 's'} in repair or with a supplier for over 14 days`, 'Follow up', 'amber', vis('as-repairs') ? "go('as-repairs')" : ''));
      const wEnd = assets.filter(i => safe(() => warrantyState(i).code === 'EXPIRING', false));
      if (wEnd.length) att.push(line(`${wEnd.length} warrant${wEnd.length === 1 ? 'y' : 'ies'} ending soon`, 'Warranty', 'amber', vis('as-warranty') ? "go('as-warranty')" : ''));
      const openRep = list('assetRepairs').filter(r => !['COMPLETED', 'CANCELLED'].includes(r.status) && String(r.reportedDate || '') <= dayN(-14) && safe(() => canAccessLocation(r.locationId), true));
      if (openRep.length) att.push(line(`${openRep.length} scale repair${openRep.length === 1 ? '' : 's'} open for over 14 days`, 'Repair', 'amber', vis('reg-dash') ? "go('reg-dash',{t:'rpr'})" : ''));
    }
    const ret = safe(() => outstandingReturns().length, 0);
    if (ret) att.push(line(`${ret} item${ret === 1 ? '' : 's'} not yet returned by leavers or transfers`, 'Returns', 'amber', vis('separations') ? "go('separations')" : ''));
    return `<section class="ux-home" aria-label="My work"><h2 class="ux-h2">My work</h2>${counters}
      ${crit.length ? `<div class="panel ux-mw ux-crit"><h3>Critical alerts</h3><div class="pb">${crit.join('')}</div></div>` : ''}
      <div class="ux-two">${panel('Expiring in the next 90 days', exp.map(([d, t, g]) => line(t, left(d), tone(d), g)))}${panel('Assets needing attention', att)}</div></section>`;
  }
  const FIGS = /^\s*(Active headcount by location|Access requests by status|Location account limits|Inventory by status)/i;
  if (typeof VIEWS.dashboard === 'function') {
    const baseDash = VIEWS.dashboard;
    VIEWS.dashboard = function () {
      const html = baseDash.apply(this, arguments);
      return safe(() => {
        const t = document.createElement('template'); t.innerHTML = html;
        const f = t.content, head = f.querySelector('.page-h'); if (!head) return html;
        const mw = document.createElement('template'); mw.innerHTML = myWork(); head.after(mw.content);
        const figs = [...f.querySelectorAll('.panel')].filter(p => FIGS.test((p.querySelector('h3') || {}).textContent || ''));
        if (figs.length) {
          const d = document.createElement('details'); d.className = 'ux-figs';
          d.innerHTML = '<summary>More figures – headcount, access requests, account limits, inventory</summary>';
          figs[0].before(d); figs.forEach(p => d.appendChild(p));
        }
        return t.innerHTML;
      }, html);
    };
  }

  const css = document.createElement('style');
  css.textContent = `.nav-sec{font-size:11.5px;font-weight:600;color:var(--muted);padding:12px 12px 4px;letter-spacing:.01em}
  .nav-sec:first-of-type{padding-top:6px}
  .ux-nx span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ux-pin{all:unset;cursor:pointer;display:inline-grid;place-items:center;width:30px;height:30px;margin-left:6px;vertical-align:middle;border-radius:8px;color:var(--muted)}
  .ux-pin:hover,.ux-pin:focus-visible{background:var(--hover,rgba(127,127,127,.15));color:var(--ink)}
  .ux-pin.on{color:#f0b44c;--pin-fill:#f0b44c}
  .ux-home{margin:0 0 16px}.ux-h2{font-size:18px;margin:0 0 10px}
  .ux-cards{margin-bottom:12px;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
  .ux-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:12px}
  .ux-mw .pb{padding-top:4px}
  .ux-li{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:7px 0;border-top:1px solid var(--line)}
  .ux-li:first-child{border-top:0}
  .ux-li[role=button]{cursor:pointer}.ux-li[role=button]:hover span:first-child{text-decoration:underline}
  .ux-li .badge{white-space:nowrap;flex:none}
  .ux-crit{border-color:color-mix(in srgb,var(--red) 45%,var(--line))}
  .ux-figs{margin:12px 0}.ux-figs>summary{cursor:pointer;font-weight:600;padding:10px 4px;color:var(--muted)}
  .ux-adm-h{font-size:14px;color:var(--muted);margin:14px 0 8px}
  .ux-adm-h:first-of-type{margin-top:4px}`;
  document.head.appendChild(css);

  window.SPAR_HOME = { myWork, pins, recent, SECTIONS, ADMIN };
})();
