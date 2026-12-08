/* =====================================================================
   SPAR Lifecycle – Helpdesk analytics and custom report maker
     • Helpdesk Analytics (hd-analytics): one filter bar (period, store, category, priority, support group,
       technician, open / closed) drives KPIs (created, open, resolved,
       SLA met, first response, average resolution, reopened), trend,
       breakdowns, store ranking, ageing; click any
       bar to list the tickets behind it (Excel export from the table).
     • Report Maker (report-builder): choose a data source (tickets,
       assets, employees, invoices, users, audit), columns, filters
       (equals, contains, greater / less, between dates, last N days,
       empty…), grouping with count / sum / average, sort, chart; run,
       export to Excel, print; save private or shared report definitions
       (collection reportDefinitions).
     Everything runs on the records the person may see (server scope).
   ===================================================================== */
'use strict';
(function () {
  const list = k => (DB[k] || (DB[k] = []));
  const num = v => Number(v) || 0;
  const st = id => list('ticketStatuses').find(x => x.id === id) || {};
  const isOpen = t => st(t.statusId).isOpen !== false;
  const hoursBetween = (a, b) => a && b ? Math.max(0, (new Date(b) - new Date(a)) / 36e5) : null;
  const day = iso => iso ? LOCAL_DAY(new Date(iso)) : '';
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur == null ? '' : cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  const idName = (c, id) => id ? nm(c, id) : '—';

  IC.funnel = IC.funnel || '<path d="M3 4h18l-7 8v6l-4 2v-8z"/>';
  MODULES.push({ k: 'hd-analytics', l: 'Helpdesk Analytics', i: 'chart', p: ['HELPDESK_VIEW_REPORTS', 'HELPDESK_VIEW_ALL'], g: 'Insight' });
  MODULES.push({ k: 'report-builder', l: 'Report Maker', i: 'funnel', p: ['REPORT_VIEW', 'HELPDESK_VIEW_REPORTS', 'ASSET_REPORTS'], g: 'Insight' });
  sortModules();

  const style = document.createElement('style');
  style.textContent = `.rf-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin-bottom:12px}.rf-bar>div{display:flex;flex-direction:column;min-width:130px;flex:1 1 130px;max-width:220px}.rf-bar label{font-size:11.5px;color:var(--muted);margin-bottom:2px}
  .kpi-row{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:12px}.kpi{border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:var(--panel)}.kpi b{display:block;font-size:22px;color:var(--ink)}.kpi span{font-size:12px;color:var(--muted)}.kpi small{display:block;color:var(--muted);font-size:11px}
  .ch-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:12px}.ch-grid .panel{margin:0}.hb{display:grid;grid-template-columns:minmax(90px,38%) 1fr 44px;gap:4px 8px;align-items:center;font-size:12.5px}.hb .lb{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink)}
  .hb .tr{height:14px;background:var(--row);border-radius:0 4px 4px 0;cursor:pointer}.hb .tr i{display:block;height:100%;border-radius:0 4px 4px 0;background:var(--c,var(--green))}.hb .tr:hover i{filter:brightness(1.12)}.hb .vl{text-align:right;font-variant-numeric:tabular-nums;color:var(--muted)}
  .rb-cols{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:2px 10px;max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:6px 10px}
  .rb-f{display:grid;grid-template-columns:1.3fr 1fr 1.3fr auto;gap:6px;margin-bottom:6px}@media (max-width:700px){.rb-f{grid-template-columns:1fr 1fr}}
  @media print{.rf-bar,.rb-edit,.no-print{display:none!important}}`;
  document.head.appendChild(style);

  /* ---------------------------------------------------------------- small charts (thin bars, labelled, hover = tooltip, click = drill down) */
  function hbars(rows, color, drill) {
    if (!rows.length) return '<div class="empty">No data for these filters.</div>';
    const max = Math.max(...rows.map(r => r[1]), 1);
    return `<div class="hb">${rows.map(r => `<div class="lb" title="${esc(r[0])}">${esc(r[0])}</div><div class="tr" style="--c:${color || 'var(--green)'}" title="${esc(r[0])}: ${r[1]}" ${drill ? `onclick="${drill(r)}"` : ''}><i style="width:${Math.max(1.5, r[1] / max * 100)}%"></i></div><div class="vl">${r[1]}</div>`).join('')}</div>`;
  }
  function trendSvg(days, a, b, la, lb) {
    const W = 1000, H = 200, L = 34, B = 24, n = days.length; if (!n) return '<div class="empty">No data.</div>';
    const max = Math.max(1, ...a, ...b), x = i => L + (n === 1 ? (W - L - 10) / 2 : i * (W - L - 10) / (n - 1)), y = v => H - B - v / max * (H - B - 12);
    const path = arr => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
    const ticks = [0, Math.round(max / 2), max], step = Math.max(1, Math.ceil(n / 8));
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;max-height:240px" preserveAspectRatio="xMinYMid meet" role="img" aria-label="${esc(la)} and ${esc(lb)} per day" font-size="10.5">
      ${ticks.map(t => `<line x1="${L}" x2="${W - 6}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 6}" y="${y(t) + 3}" text-anchor="end" fill="var(--muted)">${t}</text>`).join('')}
      ${days.map((d, i) => i % step === 0 ? `<text x="${x(i)}" y="${H - 6}" text-anchor="middle" fill="var(--muted)">${esc(d.slice(5))}</text>` : '').join('')}
      <path d="${path(a)}" fill="none" stroke="#1B5B9E" stroke-width="2"/><path d="${path(b)}" fill="none" stroke="#00843E" stroke-width="2"/>
      ${days.map((d, i) => `<g><rect x="${x(i) - 6}" y="0" width="12" height="${H - B}" fill="transparent"><title>${esc(d)} – ${la}: ${a[i]}, ${lb}: ${b[i]}</title></rect>${a[i] ? `<circle cx="${x(i)}" cy="${y(a[i])}" r="2.6" fill="#1B5B9E"/>` : ''}${b[i] ? `<circle cx="${x(i)}" cy="${y(b[i])}" r="2.6" fill="#00843E"/>` : ''}</g>`).join('')}</svg>
      <div class="small" style="display:flex;gap:14px;margin-top:4px"><span><span style="display:inline-block;width:14px;height:3px;background:#1B5B9E;vertical-align:middle"></span> ${esc(la)}</span><span><span style="display:inline-block;width:14px;height:3px;background:#00843E;vertical-align:middle"></span> ${esc(lb)}</span></div>`;
  }

  /* ---------------------------------------------------------------- helpdesk analytics */
  const AF = { from: '', to: '', loc: '', cat: '', pri: '', grp: '', tech: '', state: '', drill: null };
  const PRESETS = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['MTD', 'This month'], ['YTD', 'This year'], ['ALL', 'All time']];
  function presetRange(p) {
    const t = today();
    if (p === 'ALL') return ['', ''];
    if (p === 'MTD') return [t.slice(0, 8) + '01', t];
    if (p === 'YTD') return [t.slice(0, 4) + '-01-01', t];
    return [addDays(t, -(num(p) - 1)), t];
  }
  if (!AF.from) [AF.from, AF.to] = presetRange('30');
  window.anSet = (k, v) => { AF[k] = v; AF.drill = null; render(); };
  window.anPreset = p => { [AF.from, AF.to] = presetRange(p); AF.drill = null; render(); };
  window.anDrill = (kind, v, label) => { AF.drill = { kind, v, label }; render(); setTimeout(() => { const e = document.getElementById('anDrill'); if (e) e.scrollIntoView({ behavior: 'smooth' }); }, 50); };
  window.anReset = () => { Object.assign(AF, { loc: '', cat: '', pri: '', grp: '', tech: '', state: '', drill: null }); [AF.from, AF.to] = presetRange('30'); render(); };
  function filtered() {
    // only the tickets this person may see, in the helpdesk chosen on the tabs (IT, Maintenance or both)
    return list('helpdeskTickets').filter(t => {
      if (typeof canViewTicket === 'function' && !canViewTicket(t)) return false;
      const d = day(t.createdDate);
      if (AF.from && d < AF.from) return false; if (AF.to && d > AF.to) return false;
      if (AF.loc && t.locationId !== AF.loc) return false;
      if (AF.cat && t.categoryId !== AF.cat) return false; if (AF.pri && t.priorityId !== AF.pri) return false;
      if (AF.grp && t.supportGroupId !== AF.grp) return false; if (AF.tech && t.technicianUserId !== AF.tech) return false;
      if (AF.state === 'OPEN' && !isOpen(t)) return false; if (AF.state === 'CLOSED' && isOpen(t)) return false;
      return true;
    });
  }
  const groupCount = (rows, keyFn, labelFn, top) => { const m = new Map(); rows.forEach(t => { const k = keyFn(t) || ''; m.set(k, (m.get(k) || 0) + 1); }); return [...m.entries()].map(([k, n]) => [labelFn(k), n, k]).sort((a, b) => b[1] - a[1]).slice(0, top || 12); };
  const AGE = [['0–1 day', 0, 1], ['1–3 days', 1, 3], ['3–7 days', 3, 7], ['1–4 weeks', 7, 28], ['Over 4 weeks', 28, 1e9]];
  VIEWS['hd-analytics'] = function () {
    const rows = filtered(), now = new Date();
    const resolved = rows.filter(t => t.resolvedDate || (t.sla && t.sla.resolvedAt));
    const withSla = rows.filter(t => t.sla && t.sla.resolutionDue && !isOpen(t)), met = withSla.filter(t => !t.sla.breached).length;
    const fr = rows.map(t => hoursBetween(t.createdDate, t.sla && t.sla.firstResponseAt)).filter(v => v != null);
    const rh = resolved.map(t => hoursBetween(t.createdDate, t.resolvedDate || t.sla.resolvedAt)).filter(v => v != null);
    const avg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null, fmtH = h => h == null ? '—' : h < 48 ? h.toFixed(1) + ' h' : (h / 24).toFixed(1) + ' days';
    const open = rows.filter(isOpen), breachOpen = open.filter(t => t.sla && t.sla.resolutionDue && new Date(t.sla.resolutionDue) < now).length;
    // trend
    const from = AF.from || (rows.length ? rows.map(t => day(t.createdDate)).sort()[0] : today()), to = AF.to || today();
    const days = []; for (let d = from, i = 0; d <= to && i < 400; d = addDays(d, 1), i++) days.push(d);
    const cA = days.map(d => rows.filter(t => day(t.createdDate) === d).length), cB = days.map(d => rows.filter(t => day(t.resolvedDate || (t.sla && t.sla.resolvedAt)) === d).length);
    const locs = [...new Set(list('helpdeskTickets').map(t => t.locationId))].map(l => [l, nm('locations', l)]).sort((a, b) => a[1].localeCompare(b[1]));
    const techs = [...new Set(list('helpdeskTickets').map(t => t.technicianUserId).filter(Boolean))].map(u => [u, userName(u)]).sort((a, b) => a[1].localeCompare(b[1]));
    const F = (k, l, opts) => `<div><label for="an_${k}">${esc(l)}</label><select class="inp" id="an_${k}" data-nosearch onchange="anSet('${k}',this.value)"><option value="">All</option>${opt(opts, AF[k])}</select></div>`;
    const ageRows = AGE.map(([l, a, b]) => [l, open.filter(t => { const d = (now - new Date(t.createdDate)) / 864e5; return d >= a && d < b; }).length, l]);
    const drillFn = kind => r => `anDrill('${kind}','${esc(String(r[2]).replace(/'/g, ''))}','${esc(String(r[0]).replace(/'/g, ''))}')`;
    let drillRows = null;
    if (AF.drill) {
      const { kind, v } = AF.drill, test = { cat: t => t.categoryId === v, pri: t => t.priorityId === v, loc: t => t.locationId === v, grp: t => (t.supportGroupId || '') === v, status: t => t.statusId === v,
        age: t => { const a = AGE.find(x => x[0] === v); const d = (now - new Date(t.createdDate)) / 864e5; return isOpen(t) && a && d >= a[1] && d < a[2]; }, sub: t => (t.subcategoryId || '') === v }[kind];
      drillRows = test ? rows.filter(test) : rows;
    }
    const flt = [AF.loc && 'Store: ' + nm('locations', AF.loc), AF.cat && 'Category: ' + idName('ticketCategories', AF.cat), AF.pri && 'Priority: ' + idName('priorities', AF.pri), AF.grp && 'Support group: ' + nm('supportGroups', AF.grp), AF.tech && 'Technician: ' + userName(AF.tech), AF.state && 'Status: ' + (AF.state === 'OPEN' ? 'Open' : 'Resolved / closed')].filter(Boolean);
    const barSec = (title, g) => ({ type: 'bars', title, rows: g.map(x => ({ label: x[0], value: x[1] })) });
    SparReport.register({ key: 'hd-analytics', category: 'Helpdesk', title: 'Helpdesk analytics' + (window.SPAR_HDDIV ? ' – ' + SPAR_HDDIV.viewLabel() : ''), fileName: 'SPAR Helpdesk analytics',
      meta: [['Helpdesk', window.SPAR_HDDIV ? SPAR_HDDIV.viewLabel() : 'All'], ['Period', (AF.from ? SparReport.fmtDate(AF.from) : 'Start') + ' – ' + (AF.to ? SparReport.fmtDate(AF.to) : 'today')], ['Filters', flt.length ? flt.join(' · ') : 'None']],
      kpis: [{ l: 'Tickets', v: rows.length, sub: 'created in the period' }, { l: 'Open now', v: open.length, sub: breachOpen + ' past resolution due', tone: breachOpen ? 'warn' : '' }, { l: 'Resolved', v: resolved.length, sub: (rows.length ? Math.round(resolved.length / rows.length * 100) : 0) + ' % of tickets' }, { l: 'SLA met', v: withSla.length ? Math.round(met / withSla.length * 100) + ' %' : null, sub: met + ' of ' + withSla.length + ' closed with SLA' }, { l: 'First response', v: fmtH(avg(fr)), sub: 'average' }, { l: 'Resolution time', v: fmtH(avg(rh)), sub: 'average' }, { l: 'Reopened', v: rows.filter(t => num(t.reopenCount) > 0).length, sub: 'tickets' }],
      sections: [{ type: 'trend', title: 'Created and resolved per day', x: days, series: [{ l: 'Created', vals: cA }, { l: 'Resolved', vals: cB }] },
        barSec('By category', groupCount(rows, t => t.categoryId, k => idName('ticketCategories', k))), barSec('Top issues (subcategory)', groupCount(rows, t => t.subcategoryId, k => k ? nm('ticketSubcategories', k) : '(none)', 10)), barSec('By priority', groupCount(rows, t => t.priorityId, k => idName('priorities', k))), barSec('Stores with most tickets', groupCount(rows, t => t.locationId, k => nm('locations', k), 10)), barSec('Open tickets by age', ageRows), barSec('By support group', groupCount(rows, t => t.supportGroupId, k => k ? nm('supportGroups', k) : '(not assigned)')),
        { type: 'table', title: 'Tickets', cols: [{ k: 'n', l: 'Ticket' }, { k: 't', l: 'Title', wrap: 1 }, { k: 's', l: 'Store' }, { k: 'c', l: 'Category' }, { k: 'p', l: 'Priority', type: 'status' }, { k: 'st', l: 'Status', type: 'status' }, { k: 'd', l: 'Created', type: 'date' }], rows: (drillRows || rows).map(t => ({ n: t.ticketNo, t: t.title, s: nm('locations', t.locationId), c: idName('ticketCategories', t.categoryId), p: idName('priorities', t.priorityId), st: st(t.statusId).name || '', d: t.createdDate })) }], orientation: 'landscape' });
    return pageHead('Helpdesk Analytics', 'Live figures from the tickets you may see. Change any filter; click a bar to list its tickets.', `<button class="btn" onclick="anReset()">Reset filters</button>${SparReport.actions('hd-analytics')}`) +
      `<div class="rf-bar"><div><label for="an_p">Period</label><select class="inp" id="an_p" data-nosearch onchange="anPreset(this.value)"><option value="">Custom…</option>${opt(PRESETS, '')}</select></div>
        <div><label for="an_from">From</label><input class="inp" type="date" id="an_from" value="${esc(AF.from)}" onchange="anSet('from',this.value)"></div><div><label for="an_to">To</label><input class="inp" type="date" id="an_to" value="${esc(AF.to)}" onchange="anSet('to',this.value)"></div>
        ${F('loc', 'Store', locs)}${F('cat', 'Category', list('ticketCategories').map(c => [c.id, c.name]))}${F('pri', 'Priority', list('priorities').map(p => [p.id, p.name]))}
        ${F('grp', 'Support group', list('supportGroups').map(g => [g.id, g.name]))}${F('tech', 'Technician', techs)}${F('state', 'Status', [['OPEN', 'Open'], ['CLOSED', 'Resolved / closed']])}</div>
      <div class="kpi-row"><div class="kpi"><span>Tickets</span><b>${rows.length}</b><small>created in the period</small></div><div class="kpi"><span>Open now</span><b>${open.length}</b><small>${breachOpen} past resolution due</small></div>
        <div class="kpi"><span>Resolved</span><b>${resolved.length}</b><small>${rows.length ? Math.round(resolved.length / rows.length * 100) : 0} % of tickets</small></div><div class="kpi"><span>SLA met</span><b>${withSla.length ? Math.round(met / withSla.length * 100) + ' %' : '—'}</b><small>${met} of ${withSla.length} closed with SLA</small></div>
        <div class="kpi"><span>First response</span><b>${fmtH(avg(fr))}</b><small>average</small></div><div class="kpi"><span>Resolution time</span><b>${fmtH(avg(rh))}</b><small>average</small></div><div class="kpi"><span>Reopened</span><b>${rows.filter(t => num(t.reopenCount) > 0).length}</b><small>tickets</small></div></div>
      <div class="panel"><h3>Created and resolved per day</h3><div class="pb">${trendSvg(days, cA, cB, 'Created', 'Resolved')}</div></div>
      <div class="ch-grid">
        <div class="panel"><h3>By category</h3><div class="pb">${hbars(groupCount(rows, t => t.categoryId, k => idName('ticketCategories', k)), '#1B5B9E', drillFn('cat'))}</div></div>
        <div class="panel"><h3>Top issues (subcategory)</h3><div class="pb">${hbars(groupCount(rows, t => t.subcategoryId, k => k ? nm('ticketSubcategories', k) : '(none)', 10), '#5B3FA0', drillFn('sub'))}</div></div>
        <div class="panel"><h3>By priority</h3><div class="pb">${hbars(groupCount(rows, t => t.priorityId, k => idName('priorities', k)), '#B42318', drillFn('pri'))}</div></div>
        <div class="panel"><h3>Stores with most tickets</h3><div class="pb">${hbars(groupCount(rows, t => t.locationId, k => nm('locations', k), 10), '#00843E', drillFn('loc'))}</div></div>
        <div class="panel"><h3>Open tickets by age</h3><div class="pb">${hbars(ageRows, '#9A5B00', drillFn('age'))}</div></div>
        <div class="panel"><h3>By support group</h3><div class="pb">${hbars(groupCount(rows, t => t.supportGroupId, k => k ? nm('supportGroups', k) : '(not assigned)'), '#0B6E4F', drillFn('grp'))}</div></div>
      </div>
      ${drillRows ? `<div class="panel" id="anDrill"><h3>Tickets – ${esc(AF.drill.label)} (${drillRows.length}) <button class="btn sm no-print" onclick="AFclear()">Close</button></h3>${table([{ h: 'Ticket', f: t => `<b>${esc(t.ticketNo)}</b>` }, { h: 'Title', f: t => esc(t.title) }, { h: 'Store', f: t => esc(nm('locations', t.locationId)) }, { h: 'Category', f: t => esc(idName('ticketCategories', t.categoryId)) }, { h: 'Priority', f: t => esc(idName('priorities', t.priorityId)) }, { h: 'Status', f: t => esc(st(t.statusId).name || '') }, { h: 'Created', f: t => fdt(t.createdDate) }], drillRows, { onRow: t => `go('hd-ticket',{id:'${t.id}'})` })}</div>` : ''}`;
  };
  window.AFclear = () => { AF.drill = null; render(); };

  /* ---------------------------------------------------------------- report maker */
  const D = (k, l, type, f) => ({ k, l, type: type || 'text', f });
  const latestEmp = m => list('employments').filter(e => e.employeeMasterId === m).sort((a, b) => String(b.joinedDate).localeCompare(String(a.joinedDate)))[0];
  const SOURCES = {
    tickets: { l: 'Helpdesk tickets', perm: ['HELPDESK_VIEW_REPORTS', 'HELPDESK_VIEW_ALL', 'REPORT_VIEW'], rows: () => list('helpdeskTickets'), fields: [
      D('ticketNo', 'Ticket no.', 'text', t => t.ticketNo), D('title', 'Title', 'text', t => t.title), D('store', 'Store', 'text', t => nm('locations', t.locationId)),
      D('region', 'Region', 'text', t => nm('regions', (byId('locations', t.locationId) || {}).regionId)), D('type', 'Ticket type', 'text', t => idName('ticketTypes', t.ticketTypeId)), D('category', 'Category', 'text', t => idName('ticketCategories', t.categoryId)),
      D('subcategory', 'Subcategory', 'text', t => t.subcategoryId ? nm('ticketSubcategories', t.subcategoryId) : ''), D('priority', 'Priority', 'text', t => idName('priorities', t.priorityId)), D('status', 'Status', 'text', t => st(t.statusId).name || ''),
      D('open', 'Open?', 'text', t => isOpen(t) ? 'Open' : 'Closed'), D('group', 'Support group', 'text', t => t.supportGroupId ? nm('supportGroups', t.supportGroupId) : ''), D('tech', 'Technician', 'text', t => t.technicianUserId ? userName(t.technicianUserId) : ''),
      D('reporter', 'Reported by', 'text', t => userName(t.reporterUserId)), D('created', 'Created', 'date', t => day(t.createdDate)), D('resolved', 'Resolved', 'date', t => day(t.resolvedDate || (t.sla && t.sla.resolvedAt))),
      D('ageDays', 'Age (days)', 'number', t => Math.round((((isOpen(t) ? new Date() : new Date(t.resolvedDate || t.modifiedDate)) - new Date(t.createdDate)) / 864e5) * 10) / 10),
      D('resHours', 'Resolution (hours)', 'number', t => { const h = hoursBetween(t.createdDate, t.resolvedDate || (t.sla && t.sla.resolvedAt)); return h == null ? '' : Math.round(h * 10) / 10; }),
      D('slaBreached', 'SLA breached', 'text', t => t.sla ? (t.sla.breached ? 'Yes' : 'No') : ''), D('reopened', 'Reopened (times)', 'number', t => num(t.reopenCount))] },
    assets: { l: 'IT assets', perm: ['ASSET_REPORTS', 'REPORT_VIEW'], rows: () => Q.list('items').filter(i => i.categoryId === 'CAT-ASSET'), fields: [
      D('tag', 'Asset tag', 'text', a => a.tag), D('name', 'Name', 'text', a => a.name), D('type', 'Type', 'text', a => idName('assetTypes', a.assetTypeId || a.typeId)), D('model', 'Model', 'text', a => a.modelId ? nm('assetModels', a.modelId) : (a.model || '')),
      D('serial', 'Serial no.', 'text', a => a.serialNo || ''), D('store', 'Location', 'text', a => nm('locations', a.locationId)), D('status', 'Status', 'text', a => idName('itemStatuses', a.statusId)),
      D('stage', 'Lifecycle stage', 'text', a => a.lifecycleStageId ? nm('assetLifecycleStages', a.lifecycleStageId) : ''), D('purchased', 'Purchase date', 'date', a => a.purchaseDate || ''), D('cost', 'Cost', 'number', a => num(a.purchaseCost || a.cost)), D('warranty', 'Warranty end', 'date', a => a.warrantyEnd || '')] },
    employees: { l: 'Employees', perm: ['EMP_VIEW', 'REPORT_VIEW'], rows: () => list('employeeMasters'), fields: [
      D('empId', 'Employee ID', 'text', m => (latestEmp(m.id) || {}).employeeId || ''), D('name', 'Name', 'text', m => m.fullName), D('dept', 'Department', 'text', m => idName('departments', (latestEmp(m.id) || {}).departmentId)),
      D('desig', 'Designation', 'text', m => idName('designations', (latestEmp(m.id) || {}).designationId)), D('store', 'Location', 'text', m => nm('locations', (latestEmp(m.id) || {}).locationId)), D('etype', 'Employment type', 'text', m => idName('employmentTypes', (latestEmp(m.id) || {}).employmentTypeId)),
      D('joined', 'Joined', 'date', m => (latestEmp(m.id) || {}).joinedDate || ''), D('left', 'Last working day', 'date', m => (latestEmp(m.id) || {}).lastWorkingDate || ''), D('active', 'Active?', 'text', m => { const e = latestEmp(m.id); return e && !e.lastWorkingDate ? 'Active' : 'Left'; })] },
    invoices: { l: 'Invoices', perm: ['INV_VIEW_ALL', 'INV_VIEW_DEPT', 'REPORT_VIEW'], rows: () => list('invoices'), fields: [
      D('reg', 'Register no.', 'text', i => i.registerNo), D('invNo', 'Invoice no.', 'text', i => i.invoiceNo || ''), D('supplier', 'Supplier', 'text', i => i.supplierId ? nm('suppliers', i.supplierId) : (i.supplierName || '')),
      D('dept', 'Department', 'text', i => idName('departments', i.departmentId)), D('store', 'Location', 'text', i => i.locationId ? nm('locations', i.locationId) : ''), D('stage', 'Stage', 'text', i => i.stage || ''),
      D('date', 'Invoice date', 'date', i => i.invoiceDate || ''), D('due', 'Due date', 'date', i => i.dueDate || ''), D('amount', 'Amount', 'number', i => num(i.totalAmount || i.amount))] },
    users: { l: 'User accounts', perm: ['USER_ACCOUNTS_MANAGE'], rows: () => list('users'), fields: [
      D('code', 'User name', 'text', u => u.code), D('name', 'Name', 'text', u => u.name), D('kind', 'Account type', 'text', u => u.accountType || 'STAFF'), D('roles', 'Roles', 'text', u => rolesOf(u.id).map(r => r.name).join(', ')),
      D('status', 'Status', 'text', u => u.status), D('last', 'Last sign-in', 'date', u => day((list('authState').find(x => x.userId === u.id) || {}).lastSignIn)), D('pw', 'Password set', 'date', u => day(u.passwordSetDate))] },
    audit: { l: 'Audit trail', perm: ['AUDIT_VIEW'], rows: () => list('audit'), fields: [
      D('ts', 'Date', 'date', a => day(a.ts)), D('user', 'User', 'text', a => userName(a.userId)), D('action', 'Action', 'text', a => a.action), D('entity', 'Record type', 'text', a => a.entityType), D('details', 'Details', 'text', a => a.details)] },
  };
  const OPS = { text: [['eq', 'is'], ['ne', 'is not'], ['has', 'contains'], ['nhas', 'does not contain'], ['empty', 'is empty'], ['set', 'is not empty']], number: [['eq', '='], ['ne', '≠'], ['gt', '>'], ['ge', '≥'], ['lt', '<'], ['le', '≤'], ['empty', 'is empty']],
    date: [['eq', 'on'], ['ge', 'on or after'], ['le', 'on or before'], ['lastn', 'in the last N days'], ['nextn', 'in the next N days'], ['empty', 'is empty'], ['set', 'is not empty']] };
  const canSource = k => SOURCES[k].perm.some(p => hasPermission(p));
  const blank = () => ({ id: '', name: '', source: Object.keys(SOURCES).find(canSource) || 'tickets', cols: [], filters: [], groupBy: '', agg: 'count', aggField: '', sort: '', dir: 'desc', chart: 'bar', limit: 500, shared: false });
  let RB = blank(), RES = null;
  function test(v, op, x, type) {
    const s = v == null ? '' : String(v), X2 = String(x == null ? '' : x).trim();
    if (op === 'empty') return s === ''; if (op === 'set') return s !== '';
    if (type === 'number') { const a = num(v), b = num(X2); return { eq: a === b, ne: a !== b, gt: a > b, ge: a >= b, lt: a < b, le: a <= b }[op]; }
    if (type === 'date') { if (op === 'lastn') return s !== '' && s >= addDays(today(), -num(X2)) && s <= today(); if (op === 'nextn') return s !== '' && s >= today() && s <= addDays(today(), num(X2)); if (!s) return false; return { eq: s === X2, ge: s >= X2, le: s <= X2 }[op]; }
    const a = s.toLowerCase(), b = X2.toLowerCase(); return { eq: a === b, ne: a !== b, has: a.includes(b), nhas: !a.includes(b) }[op];
  }
  function runReport(r) {
    const src = SOURCES[r.source]; if (!src || !canSource(r.source)) throw new Error('You cannot use this data source.');
    const F = k => src.fields.find(x => x.k === k);
    let rows = src.rows().map(o => { const out = {}; src.fields.forEach(f => { try { out[f.k] = f.f(o); } catch (e) { out[f.k] = ''; } }); out.__o = o; return out; });
    (r.filters || []).forEach(fl => { const f = F(fl.field); if (f) rows = rows.filter(x => test(x[f.k], fl.op, fl.value, f.type)); });
    if (r.groupBy) {
      const g = F(r.groupBy), m = new Map(), af = F(r.aggField);
      rows.forEach(x => { const k = String(x[g.k] == null || x[g.k] === '' ? '(blank)' : x[g.k]); if (!m.has(k)) m.set(k, []); m.get(k).push(x); });
      let grouped = [...m.entries()].map(([k, xs]) => { const vals = af ? xs.map(x => num(x[af.k])) : []; const v = r.agg === 'count' || !af ? xs.length : r.agg === 'sum' ? vals.reduce((s, n) => s + n, 0) : r.agg === 'avg' ? (vals.length ? vals.reduce((s, n) => s + n, 0) / vals.length : 0) : r.agg === 'max' ? Math.max(...vals) : Math.min(...vals); return { key: k, value: Math.round(v * 100) / 100, n: xs.length }; });
      grouped.sort((a, b) => r.dir === 'asc' ? a.value - b.value : b.value - a.value);
      return { grouped, total: rows.length, g, af };
    }
    if (r.sort) { const f = F(r.sort); rows.sort((a, b) => { const x = a[f.k], y = b[f.k]; const c = f.type === 'number' ? num(x) - num(y) : String(x).localeCompare(String(y)); return r.dir === 'asc' ? c : -c; }); }
    return { rows: rows.slice(0, num(r.limit) || 500), total: rows.length, cols: (r.cols.length ? r.cols : src.fields.slice(0, 6).map(f => f.k)).map(F).filter(Boolean) };
  }
  const mine = () => list('reportDefinitions').filter(d => d.status !== 'DELETED' && (d.shared || d.createdBy === CU.id) && canSource(d.source));
  VIEWS['report-builder'] = function () {
    const src = SOURCES[RB.source], fields = src.fields, fopt = arr => opt(arr.map(f => [f.k, f.l]), '');
    const saved = mine().sort((a, b) => a.name.localeCompare(b.name));
    let out = '';
    if (RES) {
      if (RES.err) out = `<div class="alert err">${esc(RES.err)}</div>`;
      else {
        const fl = (RB.filters || []).map(x => { const f = fields.find(y => y.k === x.field), o = f ? OPS[f.type].find(p => p[0] === x.op) : null; return (f ? f.l : x.field) + ' ' + (o ? o[1] : x.op) + (x.value ? ' ' + x.value : ''); });
        const head = { key: 'report-builder', category: 'Report Maker · ' + src.l, title: RB.name || 'Custom report', fileName: 'SPAR ' + (RB.name || 'Custom report'), meta: [['Conditions', fl.length ? fl.join(' · ') : 'None']] };
        if (RES.grouped) {
          const lbl = RB.agg === 'count' || !RES.af ? 'Count' : ({ sum: 'Total', avg: 'Average', max: 'Highest', min: 'Lowest' }[RB.agg] + ' ' + RES.af.l.toLowerCase());
          out = SparReport.html(Object.assign(head, { kpis: [{ l: 'Records', v: RES.total }, { l: 'Groups', v: RES.grouped.length }], sections: (RB.chart !== 'none' ? [{ type: 'bars', title: RES.g.l, rows: RES.grouped.slice(0, 25).map(x => ({ label: x.key, value: x.value })) }] : []).concat({ type: 'table', title: RES.g.l, cols: [{ k: 'key', l: RES.g.l }, { k: 'value', l: lbl, type: 'num' }, { k: 'n', l: 'Records', type: 'num', total: 'sum' }], rows: RES.grouped }) }));
        } else out = SparReport.html(Object.assign(head, { kpis: [{ l: 'Records', v: RES.total }, RES.rows.length < RES.total ? { l: 'Shown', v: RES.rows.length } : null], sections: [{ type: 'table', cols: RES.cols.map(c => ({ k: c.k, l: c.l, type: c.type === 'number' ? 'num' : c.type === 'date' ? 'date' : /status|stage/i.test(c.k) ? 'status' : 'text' })), rows: RES.rows }] }));
      }
    }
    return pageHead('Report Maker', 'Build your own report: choose the data, columns and filters, group and total, then export as PDF, Excel or CSV. Save it to run again later.', `${RB.id ? `<span class="badge">Editing: ${esc(RB.name)}</span>` : ''}<button class="btn" onclick="rbNew()">New report</button>`) +
      `<div class="grid2" style="align-items:start"><div class="panel rb-edit"><h3>Report definition</h3><div class="pb">
        <div class="fgrid"><div><label class="f" for="rbS">Data source</label><select class="inp" id="rbS" data-nosearch onchange="rbSet('source',this.value)">${opt(Object.keys(SOURCES).filter(canSource).map(k => [k, SOURCES[k].l]), RB.source)}</select></div>
          <div><label class="f" for="rbL">Maximum rows</label><input class="inp" id="rbL" type="number" min="10" max="20000" value="${RB.limit}" onchange="rbSet('limit',this.value)"></div></div>
        <label class="f" style="margin-top:8px">Columns <span class="small muted">(in the order ticked; none = first six)</span></label><div class="rb-cols">${fields.map(f => `<label class="chk"><input type="checkbox" ${RB.cols.includes(f.k) ? 'checked' : ''} onchange="rbCol('${f.k}',this.checked)"> ${esc(f.l)}</label>`).join('')}</div>
        <label class="f" style="margin-top:10px">Filters <span class="small muted">(all must match)</span></label>
        ${RB.filters.map((fl, i) => { const f = fields.find(x => x.k === fl.field) || fields[0]; return `<div class="rb-f"><select class="inp" data-nosearch onchange="rbFil(${i},'field',this.value)">${opt(fields.map(x => [x.k, x.l]), fl.field)}</select><select class="inp" data-nosearch onchange="rbFil(${i},'op',this.value)">${opt(OPS[f.type], fl.op)}</select>
          ${['empty', 'set'].includes(fl.op) ? '<span></span>' : `<input class="inp" ${f.type === 'date' && !['lastn', 'nextn'].includes(fl.op) ? 'type="date"' : f.type === 'number' || ['lastn', 'nextn'].includes(fl.op) ? 'type="number"' : ''} value="${esc(fl.value || '')}" list="rbv${i}" onchange="rbFil(${i},'value',this.value)"><datalist id="rbv${i}">${f.type === 'text' ? [...new Set(src.rows().slice(0, 3000).map(o => { try { return f.f(o); } catch (e) { return ''; } }).filter(Boolean))].slice(0, 60).map(v => `<option value="${esc(v)}">`).join('') : ''}</datalist>`}
          <button class="btn sm" onclick="rbFilDel(${i})" aria-label="Remove filter">✕</button></div>`; }).join('')}
        <button class="btn sm" onclick="rbFilAdd()">+ Add filter</button>
        <div class="fgrid" style="margin-top:10px"><div><label class="f" for="rbG">Group by (summary)</label><select class="inp" id="rbG" data-nosearch onchange="rbSet('groupBy',this.value)"><option value="">No grouping – list rows</option>${opt(fields.map(f => [f.k, f.l]), RB.groupBy)}</select></div>
          ${RB.groupBy ? `<div><label class="f" for="rbA">Value</label><select class="inp" id="rbA" data-nosearch onchange="rbSet('agg',this.value)">${opt([['count', 'Count of records'], ['sum', 'Sum of'], ['avg', 'Average of'], ['max', 'Highest'], ['min', 'Lowest']], RB.agg)}</select></div>
            ${RB.agg !== 'count' ? `<div><label class="f" for="rbAF">Of field</label><select class="inp" id="rbAF" data-nosearch onchange="rbSet('aggField',this.value)"><option value="">Choose…</option>${opt(fields.filter(f => f.type === 'number').map(f => [f.k, f.l]), RB.aggField)}</select></div>` : ''}
            <div><label class="f" for="rbC">Chart</label><select class="inp" id="rbC" data-nosearch onchange="rbSet('chart',this.value)">${opt([['bar', 'Bar chart'], ['none', 'Table only']], RB.chart)}</select></div>`
            : `<div><label class="f" for="rbO">Sort by</label><select class="inp" id="rbO" data-nosearch onchange="rbSet('sort',this.value)"><option value="">As stored</option>${opt(fields.map(f => [f.k, f.l]), RB.sort)}</select></div>`}
          <div><label class="f" for="rbD">Order</label><select class="inp" id="rbD" data-nosearch onchange="rbSet('dir',this.value)">${opt([['desc', 'Highest / newest first'], ['asc', 'Lowest / oldest first']], RB.dir)}</select></div></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:12px"><button class="btn pri" onclick="rbRun()">Run report</button><button class="btn" onclick="rbSave()">Save…</button>${RB.id ? '<button class="btn" onclick="rbSave(true)">Save as new…</button>' : ''}</div></div></div>
      <div class="panel"><h3>Saved reports</h3>${table([{ h: 'Report', f: d => `<b>${esc(d.name)}</b><div class="small muted">${esc(SOURCES[d.source].l)}${d.shared ? ' · shared' : ' · private'} · ${esc(userName(d.createdBy))}</div>` },
        { h: '', f: d => `<button class="btn sm pri" onclick="stop(event);rbOpen('${d.id}',true)">Run</button> <button class="btn sm" onclick="stop(event);rbOpen('${d.id}')">Edit</button>${d.createdBy === CU.id || hasPermission('CONFIG_EDIT_ALL') ? ` <button class="btn sm" onclick="stop(event);rbDel('${d.id}')">Delete</button>` : ''}` }], saved, { noTools: 1, empty: 'No saved reports yet.' })}</div></div>
      ${RES ? `<div id="rbOut">${RES.err ? '' : `<div class="actions no-print" style="justify-content:flex-end;margin:12px 0 8px">${SparReport.actions('report-builder')}</div>`}${out}</div>` : ''}`;
  };
  window.rbSet = (k, v) => { RB[k] = k === 'limit' ? Math.min(20000, Math.max(10, num(v))) : v; if (k === 'source') { RB.cols = []; RB.filters = []; RB.groupBy = ''; RB.sort = ''; RB.aggField = ''; } RES = null; render(); };
  window.rbCol = (k, on) => { RB.cols = RB.cols.filter(x => x !== k); if (on) RB.cols.push(k); };
  window.rbFilAdd = () => { const f = SOURCES[RB.source].fields[0]; RB.filters.push({ field: f.k, op: OPS[f.type][0][0], value: '' }); render(); };
  window.rbFil = (i, k, v) => { const fl = RB.filters[i]; if (!fl) return; fl[k] = v; if (k === 'field') { const f = SOURCES[RB.source].fields.find(x => x.k === v); fl.op = OPS[f.type][0][0]; fl.value = ''; render(); } else if (k === 'op') render(); };
  window.rbFilDel = i => { RB.filters.splice(i, 1); render(); };
  window.rbNew = () => { RB = blank(); RES = null; render(); };
  window.rbRun = () => { try { RES = runReport(RB); } catch (e) { RES = { err: e.message }; } render(); setTimeout(() => { const e = document.getElementById('rbOut'); if (e) e.scrollIntoView({ behavior: 'smooth' }); }, 50); };
  window.rbOpen = (id, run) => { const d = list('reportDefinitions').find(x => x.id === id); if (!d) return; RB = Object.assign(blank(), JSON.parse(JSON.stringify(d))); RES = null; if (run) rbRun(); else render(); };
  window.rbDel = id => { const d = list('reportDefinitions').find(x => x.id === id); if (!d) return; confirmDlg('Delete the saved report "' + esc(d.name) + '"?', () => { d.status = 'DELETED'; stamp(d); saveDB(); if (RB.id === id) RB = blank(); render(); }, { danger: 1, yes: 'Delete' }); };
  window.rbSave = function (asNew) {
    openModal(asNew || !RB.id ? 'Save report' : 'Save changes', `<label class="f" for="rsN">Name</label><input class="inp" id="rsN" value="${esc(asNew ? RB.name + ' (copy)' : RB.name)}" maxlength="80">
      <label class="chk" style="margin-top:8px"><input type="checkbox" id="rsS" ${RB.shared ? 'checked' : ''}> Share with everyone who can use this data source</label>`,
    [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', onClick: ov => {
      const name = $('#rsN', ov).value.trim(); if (!name) { toast('Give the report a name.', 'warn'); return false; }
      const body = { name, source: RB.source, cols: RB.cols.slice(), filters: JSON.parse(JSON.stringify(RB.filters)), groupBy: RB.groupBy, agg: RB.agg, aggField: RB.aggField, sort: RB.sort, dir: RB.dir, chart: RB.chart, limit: RB.limit, shared: $('#rsS', ov).checked, status: 'ACTIVE' };
      let d = !asNew && RB.id ? list('reportDefinitions').find(x => x.id === RB.id) : null;
      if (d && d.createdBy !== CU.id && !hasPermission('CONFIG_EDIT_ALL')) d = null;
      if (d) { Object.assign(d, body); stamp(d); } else { d = stamp(Object.assign({ id: uid('RPT') }, body), true); list('reportDefinitions').push(d); }
      saveDB(); RB.id = d.id; RB.name = d.name; RB.shared = d.shared; toast('Report saved.'); render();
    } }], 'narrow');
  };
  window.SPAR_REPORTS = { SOURCES, runReport };
})();
