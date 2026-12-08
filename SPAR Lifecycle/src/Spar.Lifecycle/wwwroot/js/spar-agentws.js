/* spar-agentws.js - helpdesk agent workspace on the ticket page.
   Adds, above the existing details: a visual lifecycle (New → Assigned → In progress → Repair → Resolved → Closed, with
   times), an SLA countdown bar, and a "Related" panel: the same asset (other tickets, repairs, repair cost, warranty,
   vendor and contract), the same store (open tickets, the same issue recently) and a problem suggestion when the
   same issue keeps coming back across stores. Everything shown respects ticket visibility (division and scope). */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || !VIEWS['hd-ticket']) return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const days = n => new Date(Date.now() - n * 864e5).toISOString();
  const dur = ms => { const m = Math.round(Math.abs(ms) / 60000); return m < 60 ? m + ' min' : m < 1440 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : Math.floor(m / 1440) + ' d ' + Math.floor((m % 1440) / 60) + ' h'; };
  const link = t => `<button class="btn link small" onclick="go('hd-ticket',{id:'${t.id}'})">${esc(t.ticketNo)}</button>`;

  function stepper(t) {
    const st = safe(() => tstOf(t), {}), cat = st.statusCategory, code = st.code, s = t.sla || {};
    if (cat === 'CANCELLED') return `<div class="aw-steps"><div class="aw-st done"><i></i><b>Logged</b><small>${fdt(t.createdDate)}</small></div><div class="aw-st cur bad"><i></i><b>Cancelled</b><small>${fdt(t.modifiedDate)}</small></div></div>`;
    const repair = !!t.routeTypeId || cat === 'LOGISTICS';
    const steps = [['New', t.createdDate], ['Assigned', s.assignedAt || (t.technicianUserId ? '' : null)], ['In progress', s.firstResponseAt], repair ? ['Repair / logistics', ''] : null, ['Resolved', s.resolvedAt || t.resolvedDate], ['Closed', t.closedDate]].filter(Boolean);
    const at = cat === 'NEW' ? 0 : cat === 'IN_PROGRESS' ? (code === 'ASSIGNED' ? 1 : 2) : cat === 'WAITING' ? 2 : cat === 'LOGISTICS' ? 3 : cat === 'RESOLVED' ? steps.length - 2 : cat === 'CLOSED' ? steps.length - 1 : 0;
    return `<div class="aw-steps" role="list" aria-label="Ticket lifecycle">${steps.map(([l, ts], i) => `<div role="listitem" class="aw-st ${i < at ? 'done' : i === at ? 'cur' : ''}"><i></i><b>${esc(i === at && cat === 'WAITING' ? 'Waiting (' + esc(st.name) + ')' : l)}</b><small>${ts ? fdt(ts) : i <= at ? '—' : ''}</small></div>`).join('')}</div>`;
  }
  function slaBar(t) {
    const i = safe(() => slaInfo(t), { code: 'NA' }); if (!i || i.code === 'NA' || !t.sla || !t.sla.start) return '';
    const start = Date.parse(t.sla.start), due = i.due, end = i.final ? Date.parse(t.sla.resolvedAt) : Date.now();
    const pct = Math.max(0, Math.min(100, Math.round((end - start - (i.pausedMs || 0)) / Math.max(60000, due - start - (i.pausedMs || 0)) * 100)));
    const late = i.code === 'BREACHED', warn = i.code === 'WARNING' || pct >= 75;
    const txt = i.final ? (late ? `Resolved ${dur(-i.remaining)} after the target` : `Resolved ${dur(i.remaining)} before the target`) : i.code === 'PAUSED' ? `Paused – ${dur(i.remaining)} left when it restarts` : late ? `Overdue by ${dur(-i.remaining)}` : `${dur(i.remaining)} left to resolve`;
    return `<div class="aw-sla ${late ? 'bad' : warn ? 'warn' : 'ok'}"><div class="aw-sla-h"><b>Resolution target</b><span>${esc(txt)}</span><span class="muted small">due ${fdt(new Date(due).toISOString())}</span></div><div class="aw-sla-bar"><i style="width:${pct}%"></i></div></div>`;
  }
  function related(t) {
    const out = [], vis = x => safe(() => canViewTicket(x), false);
    const a = t.assetId ? safe(() => assetOf(t.assetId), null) : null;
    if (a) {
      const others = Q.list('helpdeskTickets').filter(x => x.id !== t.id && x.assetId === a.id && vis(x)).sort((x, y) => String(y.createdDate).localeCompare(x.createdDate));
      const reps = (DB.assetRepairs || []).filter(r => r.assetId === a.id);
      const cost = reps.reduce((n, r) => n + (+r.totalCost || safe(() => repairTotal(r), 0) || 0), 0);
      const sj = Q.list('supplierServiceJobs').filter(j => j.assetId === a.id || others.some(o => o.id === j.ticketId));
      const ir = Q.list('internalRepairJobs').filter(j => others.some(o => o.id === j.ticketId) || j.ticketId === t.id);
      const sup = a.supplierId ? Q.nm('suppliers', a.supplierId) : '', con = a.serviceContractId ? Q.get('serviceContracts', a.serviceContractId) : null;
      out.push(`<div class="aw-rel"><h4>${ic('laptop')} This asset · ${esc(a.tag)}</h4><dl class="kv">
        <dt>Other tickets</dt><dd>${others.length ? others.length + ' · ' + others.slice(0, 3).map(link).join(' ') : 'None'}</dd>
        <dt>Repairs</dt><dd>${reps.length + sj.length + ir.length} (${reps.length} recorded, ${ir.length} internal, ${sj.length} supplier)${cost ? ' · cost ' + esc(typeof fmtMoney === 'function' ? safe(() => fmtMoney(cost), cost) : 'LKR ' + Number(cost).toLocaleString()) : ''}</dd>
        <dt>Warranty</dt><dd>${esc(safe(() => warrantyState(a).label, a.warrantyEnd || '—'))}</dd>
        <dt>Vendor</dt><dd>${esc(sup || '—')}${con ? ' · contract ' + esc(con.contractNo || con.name || '') : ''}</dd></dl>
        ${hasPermission('ASSET_REGISTER_VIEW') ? `<button class="btn sm" onclick="go('as-asset',{id:'${a.id}'})">Asset history</button>` : ''}</div>`);
    }
    const open = Q.list('helpdeskTickets').filter(x => x.id !== t.id && x.locationId === t.locationId && vis(x) && safe(() => tstOf(x).isOpen, false));
    const same = Q.list('helpdeskTickets').filter(x => x.id !== t.id && x.locationId === t.locationId && vis(x) && x.subcategoryId && x.subcategoryId === t.subcategoryId && x.createdDate >= days(30));
    out.push(`<div class="aw-rel"><h4>${ic('home')} This store · ${esc(nm('locations', t.locationId))}</h4><dl class="kv">
      <dt>Open tickets</dt><dd>${open.length ? open.length + ' · ' + open.slice(0, 4).map(link).join(' ') : 'None'}</dd>
      <dt>Same issue, 30 days</dt><dd>${same.length ? same.length + ' · ' + same.slice(0, 4).map(link).join(' ') : 'None'}</dd></dl></div>`);
    const wide = t.subcategoryId ? Q.list('helpdeskTickets').filter(x => x.id !== t.id && x.subcategoryId === t.subcategoryId && x.createdDate >= days(30) && vis(x)) : [];
    const stores = new Set(wide.map(x => x.locationId)).size;
    const prob = t.problemId ? Q.get('problems', t.problemId) : null;
    const canProb = hasPermission('PROBLEM_MANAGE') || hasPermission('HELPDESK_MANAGE_CATALOGUE');
    out.push(`<div class="aw-rel"><h4>${ic('info')} Pattern</h4>${prob ? `<p class="small" style="margin:0 0 6px">Linked to problem <b>${esc(prob.problemNo || prob.title || '')}</b>.</p><button class="btn sm" onclick="go('hd-problems',{id:'${prob.id}'})">Open problem</button>`
      : wide.length >= 2 ? `<div class="alert warn" style="margin:0 0 6px">The same issue was reported <b>${wide.length + 1} times</b> in 30 days${stores > 1 ? ' at <b>' + stores + ' stores</b>' : ''}. It may be a problem with one root cause.</div>${canProb ? `<button class="btn sm" onclick="go('hd-problems')">Open problem management</button>` : ''}`
      : '<p class="small muted" style="margin:0">No repeat of this issue elsewhere in the last 30 days.</p>'}</div>`);
    return `<div class="panel aw-related"><h3>Related</h3><div class="aw-grid">${out.join('')}</div></div>`;
  }

  const baseRender = render;
  render = function () {
    const r = baseRender.apply(this, arguments);
    safe(() => {
      if (ROUTE.m !== 'hd-ticket') return;
      const t = Q.get('helpdeskTickets', ROUTE.p.id); if (!t || !canViewTicket(t)) return;
      const c = document.getElementById('content'); if (!c || c.querySelector('.aw-steps')) return;
      const cards = c.querySelector('.cards');
      const top = `<div class="panel aw-top"><div class="pb">${stepper(t)}${slaBar(t)}</div></div>`;
      if (cards) cards.insertAdjacentHTML('beforebegin', top); else c.insertAdjacentHTML('afterbegin', top);
      const grid = c.querySelector('.grid2');
      if (grid) grid.insertAdjacentHTML('beforebegin', related(t)); else c.insertAdjacentHTML('beforeend', related(t));
    });
    return r;
  };

  const css = document.createElement('style');
  css.textContent = `.aw-steps{display:flex;gap:0;overflow-x:auto;padding:2px 0 8px}
  .aw-st{flex:1 1 0;min-width:110px;position:relative;padding-top:18px;text-align:center}
  .aw-st i{position:absolute;top:4px;left:50%;width:14px;height:14px;margin-left:-7px;border-radius:50%;background:var(--panel);border:2px solid var(--line);z-index:1}
  .aw-st::before{content:"";position:absolute;top:10px;left:-50%;width:100%;height:2px;background:var(--line)}.aw-st:first-child::before{display:none}
  .aw-st.done i{background:var(--green);border-color:var(--green)}.aw-st.done::before,.aw-st.cur::before{background:var(--green)}
  .aw-st.cur i{border-color:var(--green);box-shadow:0 0 0 4px var(--green-l)}.aw-st.cur.bad i{border-color:var(--red,#C62828)}
  .aw-st b{display:block;font-size:12.5px}.aw-st small{display:block;color:var(--muted);font-size:11px}.aw-st:not(.done):not(.cur) b{color:var(--muted);font-weight:500}
  .aw-sla{margin-top:8px}.aw-sla-h{display:flex;gap:12px;align-items:baseline;flex-wrap:wrap;font-size:13px}
  .aw-sla-bar{height:8px;border-radius:6px;background:var(--line);overflow:hidden;margin-top:4px}.aw-sla-bar i{display:block;height:100%}
  .aw-sla.ok .aw-sla-bar i{background:var(--green)}.aw-sla.warn .aw-sla-bar i{background:var(--amber,#B7791F)}.aw-sla.bad .aw-sla-bar i{background:var(--red,#C62828)}.aw-sla.bad .aw-sla-h span:first-of-type{color:var(--red,#C62828);font-weight:700}
  .aw-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;padding:12px 16px}
  .aw-rel{border:1px solid var(--line);border-radius:10px;padding:10px 12px}.aw-rel h4{margin:0 0 6px;font-size:14px;display:flex;align-items:center;gap:6px}.aw-rel h4 svg{width:16px;height:16px}
  .aw-rel .kv{margin:0 0 8px}.aw-rel .btn.link{padding:0 4px}`;
  document.head.appendChild(css);
})();
