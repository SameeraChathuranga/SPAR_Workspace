/* spar-execdash.js - Insight › Management Dashboards: CEO, Operations, Finance, HR and IT.
   One page with a tab per audience; each tab is shown only to people with the matching permissions, and every figure
   is limited to the locations the person can see (the server sends nothing else). Each number opens the screen behind it. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const X = window.SPARX || {};
  const since = n => new Date(Date.now() - n * 864e5).toISOString();
  const money = v => 'LKR ' + Math.round(Number(v) || 0).toLocaleString();
  const vis = () => Q.list('helpdeskTickets').filter(t => safe(() => canViewTicket(t), false));
  const open = t => safe(() => tstOf(t).isOpen, false);
  const div = t => safe(() => SPAR_HDDIV.hdDiv(t), 'IT');
  const isAsset = i => safe(() => byId('assignmentCategories', i.categoryId).code === 'ASSET', false);
  const inScope = l => !l || safe(() => canAccessLocation(l), true);
  const stores = () => DB.locations.filter(l => l.status !== 'INACTIVE' && canAccessLocation(l.id));
  const repairCost = r => safe(() => ['spareParts', 'labour', 'travel', 'serviceCharge', 'other'].reduce((n, k) => n + (Number((r.costs || {})[k]) || 0), 0), 0) || Number(r.totalCost) || 0;

  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) { d = base(d); safe(() => { X.ensurePermission(d, 'EXEC_DASH_VIEW', 'See the management dashboards (CEO and operations)', 'Insight'); ['SYS_ADMIN', 'HOO', 'OPS_MGR'].forEach(r => X.grantPermission(d, r, 'EXEC_DASH_VIEW')); }); return d; };
  }
  const TABS = [
    ['ceo', 'CEO', ['EXEC_DASH_VIEW']],
    ['ops', 'Operations', ['EXEC_DASH_VIEW', 'STORE_AUDIT']],
    ['fin', 'Finance', ['INV_VIEW_ALL', 'FIN_MANAGER']],
    ['hr', 'HR', ['EMP_VIEW']],
    ['it', 'IT', ['HELPDESK_VIEW_ALL', 'HD_DIV_IT', 'HD_DIV_ALL']]
  ];
  MODULES.push({ k: 'exec', l: 'Management Dashboards', i: 'chart', p: [...new Set(TABS.flatMap(t => t[2]))], g: 'Insight' });
  if (typeof sortModules === 'function') sortModules();

  /* ------------------------------------------------------------------ building blocks */
  const kpi = (n, l, go_, tone) => `<button type="button" class="card ${tone || ''}" ${go_ ? `onclick="${esc(go_)}"` : ''}><div class="n">${n}</div><div class="l">${esc(l)}</div></button>`;
  const bars = (title, rows, fmt, empty) => {
    rows = rows.filter(r => r.v > 0); const max = Math.max(1, ...rows.map(r => r.v));
    return `<div class="panel ex-panel"><h3>${esc(title)}</h3><div class="pb">${rows.length ? `<div class="ex-bars">${rows.map(r => `<div class="ex-row" ${r.go ? `onclick="${esc(r.go)}" role="button" tabindex="0"` : ''}><span class="ex-l" title="${esc(r.l)}">${esc(r.l)}</span><span class="ex-b"><i style="width:${Math.max(2, Math.round(r.v / max * 100))}%"></i></span><span class="ex-v">${esc(fmt ? fmt(r.v) : String(r.v))}</span></div>`).join('')}</div>` : `<div class="empty">${esc(empty || 'Nothing to show.')}</div>`}</div></div>`;
  };
  const countBy = (list, key, label, top) => { const m = {}; list.forEach(x => { const k = key(x); if (k) m[k] = (m[k] || 0) + 1; }); return Object.entries(m).map(([k, v]) => ({ k, l: label(k), v })).sort((a, b) => b.v - a.v).slice(0, top || 8); };
  const sumBy = (list, key, val, label, top) => { const m = {}; list.forEach(x => { const k = key(x); if (k) m[k] = (m[k] || 0) + (Number(val(x)) || 0); }); return Object.entries(m).map(([k, v]) => ({ k, l: label(k), v })).sort((a, b) => b.v - a.v).slice(0, top || 8); };
  const months = n => [...Array(n)].map((_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - (n - 1 - i)); return d.toISOString().slice(0, 7); });
  const slaMet = list => { const done = list.filter(t => t.sla && t.sla.resolvedAt && t.sla.policyId); const ok = done.filter(t => safe(() => slaInfo(t).code === 'WITHIN', false)); return done.length ? Math.round(ok.length / done.length * 100) : null; };
  const complianceOf = l => safe(() => SPAR_STOREOPS.storeCompliance(l), null);

  function ceo() {
    const T = vis(), op = T.filter(open), emps = safe(() => scopedEmployments(true), []);
    const assets = Q.list('items').filter(i => isAsset(i) && inScope(i.locationId));
    const inv = (DB.invoices || []).filter(i => !['ARCHIVED', 'CANCELLED', 'PAID'].includes(i.stage));
    const cf = (DB.customerFeedback || []).filter(r => ['NEW', 'IN_PROGRESS'].includes(r.status));
    const comp = stores().map(l => complianceOf(l.id)).filter(v => v != null), compAvg = comp.length ? Math.round(comp.reduce((a, b) => a + b, 0) / comp.length) : null;
    const met = slaMet(T.filter(t => (t.sla && t.sla.resolvedAt || '') >= since(30)));
    const attention = stores().map(l => { const o = op.filter(t => t.locationId === l.id).length, c = cf.filter(r => r.locationId === l.id).length, k = (DB.checklistRuns || []).filter(r => r.locationId === l.id && r.criticalFailed && r.submittedAt >= since(7)).length; return { l: l.name, v: o + c * 2 + k * 3, go: `go('hd-all')` }; });
    const mths = months(6);
    return `<div class="cards">${kpi(stores().length, 'Locations')}${kpi(emps.length, 'Active employees', "go('employees')")}${kpi(op.filter(t => div(t) === 'IT').length, 'Open IT tickets', "sparHdDiv('IT');go('hd-all')")}${kpi(op.filter(t => div(t) === 'FM').length, 'Open maintenance tickets', "sparHdDiv('FM');go('hd-all')")}
      ${kpi(met == null ? '—' : met + '%', 'Resolved on time (30 days)', "go('hd-dash')", met != null && met < 80 ? 'warn' : '')}${kpi(cf.length, 'Open customer complaints', "go('crm')", cf.length ? 'warn' : '')}${kpi(compAvg == null ? '—' : compAvg + '%', 'Store checklist compliance', "go('store-checks',{tab:'compliance'})", compAvg != null && compAvg < 80 ? 'warn' : '')}
      ${kpi(money(assets.reduce((n, a) => n + (Number(a.acquisitionCost) || 0), 0)), 'Asset base (cost)', "go('as-dash')")}${kpi(money(inv.reduce((n, i) => n + (Number(i.grandTotal) || 0), 0)), 'Invoices in progress', "go('inv-dash')")}</div>
      <div class="ex-two">${bars('Stores needing attention (open tickets, complaints, failed checks)', attention.sort((a, b) => b.v - a.v).slice(0, 8))}
      ${bars('Tickets reported per month', mths.map(m => ({ l: m, v: T.filter(t => String(t.createdDate).slice(0, 7) === m).length })))}</div>`;
  }
  function ops() {
    const T = vis(), op = T.filter(open), cf = (DB.customerFeedback || []).filter(r => ['NEW', 'IN_PROGRESS'].includes(r.status));
    const lic = (DB.assetLicences || []).filter(l => l.status === 'ACTIVE' && inScope(l.locationId) && l.expiryDate && l.expiryDate <= since(-30));
    const cal = (DB.assetCalibrations || []).filter(c => c.status === 'RECORDED' && inScope(c.locationId) && c.nextDueDate && c.nextDueDate <= since(-30));
    const gp = (DB.gatePasses || []).filter(g => g.status === 'OUT' && inScope(g.fromLocationId || g.locationId));
    const rows = stores().map(l => { const o = op.filter(t => t.locationId === l.id); const audit = (DB.checklistRuns || []).filter(r => r.locationId === l.id && r.kind === 'AUDIT' && r.status === 'SUBMITTED').sort((a, b) => String(b.period).localeCompare(a.period))[0];
      return { l, it: o.filter(t => div(t) === 'IT').length, fm: o.filter(t => div(t) === 'FM').length, late: o.filter(t => safe(() => slaInfo(t).code === 'BREACHED', false)).length, comp: complianceOf(l.id), cf: cf.filter(r => r.locationId === l.id).length, audit }; });
    const tone = v => v == null ? '' : v >= 90 ? 'green' : v >= 70 ? 'amber' : 'red';
    return `<div class="cards">${kpi(op.filter(t => div(t) === 'FM').length, 'Maintenance backlog', "sparHdDiv('FM');go('hd-queue')")}${kpi(op.filter(t => safe(() => slaInfo(t).code === 'BREACHED', false)).length, 'Tickets past their target', "go('hd-queue')", 'warn')}
      ${kpi(lic.length, 'Scale licences expiring in 30 days', "go('reg-dash',{t:'lic'})", lic.length ? 'warn' : '')}${kpi(cal.length, 'Calibrations due in 30 days', "go('reg-dash',{t:'cal'})", cal.length ? 'warn' : '')}${kpi(gp.length, 'Assets out on gate passes', "go('as-gatepass')")}</div>
      <div class="panel"><h3>Store by store</h3><div class="tbl-wrap"><table class="t"><thead><tr><th>Store</th><th>Open IT</th><th>Open maintenance</th><th>Past target</th><th>Checklists (7 days)</th><th>Open complaints</th><th>Last audit</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td><b>${esc(r.l.name)}</b></td><td>${r.it}</td><td>${r.fm}</td><td>${r.late ? badge(r.late, 'red') : 0}</td><td>${r.comp == null ? '—' : badge(r.comp + '%', tone(r.comp))}</td><td>${r.cf ? badge(r.cf, 'amber') : 0}</td><td>${r.audit ? badge(r.audit.score + '%', tone(r.audit.score)) + ' <span class="small muted">' + esc(r.audit.period) + '</span>' : '<span class="muted small">—</span>'}</td></tr>`).join('')}</tbody></table></div></div>
      ${bars('Most reported maintenance issues (30 days)', countBy(T.filter(t => div(t) === 'FM' && t.createdDate >= since(30)), t => t.subcategoryId || t.categoryId, k => Q.nm('ticketSubcategories', k) !== '—' ? Q.nm('ticketCategories', (Q.get('ticketSubcategories', k) || {}).categoryId) + ' – ' + Q.nm('ticketSubcategories', k) : Q.nm('ticketCategories', k)))}`;
  }
  function fin() {
    const inv = (DB.invoices || []).filter(i => !['CANCELLED'].includes(i.stage));
    const live = inv.filter(i => !['ARCHIVED', 'PAID'].includes(i.stage));
    const due7 = live.filter(i => i.dueDate && i.dueDate <= since(-7).slice(0, 10));
    const reps = (DB.assetRepairs || []).filter(r => r.status !== 'CANCELLED' && inScope(r.locationId));
    const mth = new Date().toISOString().slice(0, 7), repM = reps.filter(r => String(r.completedDate || r.repairDate || r.createdDate).slice(0, 7) === mth);
    const assets = Q.list('items').filter(i => isAsset(i) && inScope(i.locationId));
    return `<div class="cards">${kpi(money(live.reduce((n, i) => n + (Number(i.grandTotal) || 0), 0)), live.length + ' invoices in progress', "go('inv-register')")}${kpi(money(due7.reduce((n, i) => n + (Number(i.grandTotal) || 0), 0)), due7.length + ' invoices due in 7 days', "go('inv-register')", due7.length ? 'warn' : '')}
      ${kpi(money(repM.reduce((n, r) => n + repairCost(r), 0)), 'Repair costs this month', "go('reg-dash',{t:'rpr'})")}${kpi(money(assets.reduce((n, a) => n + (Number(a.acquisitionCost) || 0), 0)), 'Asset base (cost)', "go('as-deprec')")}</div>
      <div class="ex-two">${bars('Invoices in progress by stage (amount)', sumBy(live, i => i.stage, i => i.grandTotal, k => k.replace(/_/g, ' ').toLowerCase()), money)}
      ${bars('Repair costs by store (all time)', sumBy(reps, r => r.locationId, repairCost, k => nm('locations', k)), money, 'No repair costs recorded.')}</div>
      ${bars('Asset cost by category', sumBy(assets, a => a.typeId, a => a.acquisitionCost, k => Q.nm('assetTypes', k), 10), money)}`;
  }
  function hr() {
    const emps = safe(() => scopedEmployments(true), []);
    const join = emps.filter(e => e.joinedDate >= since(30).slice(0, 10));
    const seps = safe(() => openSeparations(), []);
    const tr = (DB.transfers || []).filter(t => t.statusCode === 'PENDING_APPROVAL');
    const docs = (DB.complianceDocs || []).filter(d => d.status === 'ACTIVE' && d.expiryDate && d.expiryDate <= since(-30).slice(0, 10));
    const ida = (DB.employeeIdApprovals || []).filter(a => a.status === 'PENDING');
    return `<div class="cards">${kpi(emps.length, 'Active employees', "go('employees')")}${kpi(join.length, 'Joined in 30 days', "go('employments')")}${kpi(seps.length, 'Leaving (open clearances)', "go('separations')", seps.length ? 'warn' : '')}
      ${kpi(tr.length, 'Transfers waiting', "go('transfers')")}${window.SPAR_COMPLIANCE_ON ? kpi(docs.length, 'Documents expiring in 30 days', "go('compliance')", docs.length ? 'warn' : '') : ''}${kpi(ida.length, 'Identity approvals waiting', "go('idapprovals')")}</div>
      <div class="ex-two">${bars('Headcount by location', countBy(emps, e => e.locationId, k => nm('locations', k), 12))}${bars('Headcount by department', countBy(emps, e => e.departmentId, k => nm('departments', k), 12))}</div>`;
  }
  function it() {
    const T = vis().filter(t => div(t) === 'IT'), op = T.filter(open);
    const inRepair = Q.list('items').filter(i => isAsset(i) && inScope(i.locationId) && ['REPAIR', 'WITH_SUPPLIER'].includes(safe(() => byId('itemStatuses', i.itemStatusId).code, '')));
    const lic = (DB.softwareLicences || []).filter(l => l.status === 'ACTIVE' && l.expiryDate && l.expiryDate <= since(-60).slice(0, 10));
    const met = slaMet(T.filter(t => (t.sla && t.sla.resolvedAt || '') >= since(30)));
    return `<div class="cards">${kpi(op.length, 'Open IT tickets', "sparHdDiv('IT');go('hd-queue')")}${kpi(op.filter(t => !t.technicianUserId).length, 'Not yet assigned', "go('hd-queue',{f:'unassigned'})", 'warn')}${kpi(met == null ? '—' : met + '%', 'Resolved on time (30 days)', "go('hd-dash')")}
      ${kpi(inRepair.length, 'Assets in repair', "go('as-repairs')")}${kpi(lic.length, 'Software licences expiring in 60 days', "go('licences')", lic.length ? 'warn' : '')}</div>
      <div class="ex-two">${bars('Open IT tickets by issue type', countBy(op, t => t.subcategoryId || t.categoryId, k => Q.nm('ticketSubcategories', k) !== '—' ? Q.nm('ticketSubcategories', k) : Q.nm('ticketCategories', k)))}
      ${bars('Open IT tickets by store', countBy(op, t => t.locationId, k => nm('locations', k)))}</div>
      ${bars('Most repeated IT issues (30 days)', countBy(T.filter(t => t.createdDate >= since(30)), t => t.subcategoryId, k => Q.nm('ticketSubcategories', k)))}`;
  }
  const BODY = { ceo, ops, fin, hr, it };

  VIEWS.exec = function () {
    const mine = TABS.filter(t => t[2].some(p => safe(() => hasPermission(p), false)));
    if (!mine.length) return pageHead('Management dashboards', '') + '<div class="empty">No dashboards are available to you.</div>';
    const tab = mine.some(t => t[0] === ROUTE.p.tab) ? ROUTE.p.tab : mine[0][0];
    let body; try { body = BODY[tab](); if (window.SPAR_REQVIS) body += window.SPAR_REQVIS.dash(tab); } catch (e) { console.error(e); body = `<div class="alert err">This dashboard could not be shown: ${esc(e.message)}</div>`; }
    return pageHead('Management dashboards', 'Live figures for the locations you can see. Select any number to open the records behind it.') +
      `<div class="tabs" role="tablist">${mine.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${tab === k}" onclick="go('exec',{tab:'${k}'})">${esc(l)}</button>`).join('')}</div>` + body;
  };

  const css = document.createElement('style');
  css.textContent = `.ex-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}@media (max-width:1000px){.ex-two{grid-template-columns:minmax(0,1fr)}}
  .ex-bars{display:flex;flex-direction:column;gap:6px}.ex-row{display:grid;grid-template-columns:minmax(90px,38%) 1fr auto;gap:10px;align-items:center;font-size:13px}.ex-row[role=button]{cursor:pointer}.ex-row[role=button]:hover .ex-l{text-decoration:underline}
  .ex-l{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ex-b{height:12px;border-radius:0 4px 4px 0;background:transparent}.ex-b i{display:block;height:100%;border-radius:0 4px 4px 0;background:var(--green)}.ex-v{font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}
  .cards .card.warn .n{color:var(--amber,#B7791F)}`;
  document.head.appendChild(css);
})();
