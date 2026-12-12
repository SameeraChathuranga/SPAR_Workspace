/* SPAR Workplace – UX step 4: one record layout (2026-12-06). Loaded after spar-home.js. Presentation only.
   • Record pages get a main column and a right-hand rail of related information when the screen is wide enough
     (screens 1280 px wide or more); on narrower screens the rail stacks under the main column.
       – Ticket: lifecycle and SLA stay across the top; Details, Actions, updates, timeline and attachments in the main column;
         Related, the affected asset, suggested articles and remote sessions in the rail.
       – Asset (overview): master data, purchase, timelines and scale details in the main column; documents, invoices,
         registry, network / power and run books in the rail.
   • Asset page, two new tabs built from the records that already exist (nothing new is stored):
       – History: one timeline of everything that happened – purchase, lifecycle stages, custody, assignments, transfers,
         tickets, internal and supplier repairs, scale repairs, licences, calibrations, warranties and claims, maintenance,
         value adjustments and disposal – with a filter by kind.
       – Costs: purchase + repairs = total cost of ownership, cost by year, every cost line, and the carrying amount (IAS 16)
         for people with the fixed-asset permission. Scale repair costs follow the existing repair-cost permission. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = k => safe(() => Q.list(k), null) || (typeof DB !== 'undefined' && DB && DB[k]) || [];
  const can = p => safe(() => hasPermission(p), false);
  const num = v => Number(v) || 0;
  const money = n => num(n).toLocaleString('en-LK', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const d10 = v => String(v || '').slice(0, 10);
  const who = id => id ? safe(() => userName(id), '') : '';

  /* ------------------------------------------------------------------ main column + rail */
  function layout(html, railTest, keepTop) {
    const t = document.createElement('template'); t.innerHTML = html;
    const f = t.content;
    const kids = [...f.children];
    const isTop = el => el.matches('.crumbs, .page-h, .tabs, .ux-facts') || keepTop(el);
    // split two-column blocks so each panel can go where it belongs
    kids.forEach(el => { if (el.matches('.grid2') && [...el.children].some(railTest)) { const parts = [...el.children]; el.replaceWith(...parts); } });
    const all = [...f.children];
    const firstBody = all.findIndex(el => !isTop(el)); if (firstBody < 0) return html;
    const body = all.slice(firstBody).filter(el => !isTop(el));
    const rail = body.filter(railTest), main = body.filter(el => !railTest(el));
    if (!rail.length || !main.length) return html;
    const wrap = document.createElement('div'); wrap.className = 'rec';
    const m = document.createElement('div'); m.className = 'rec-main'; main.forEach(el => m.appendChild(el));
    const r = document.createElement('aside'); r.className = 'rec-rail'; r.setAttribute('aria-label', 'Related information'); rail.forEach(el => r.appendChild(el));
    wrap.append(m, r);
    f.appendChild(wrap);
    return t.innerHTML;
  }
  const h3 = el => ((el.querySelector && el.querySelector(':scope > h3, :scope > .panel-h, h3')) || {}).textContent || '';

  if (typeof VIEWS['hd-ticket'] === 'function') {
    const baseT = VIEWS['hd-ticket'];
    VIEWS['hd-ticket'] = function () {
      const html = baseT.apply(this, arguments);
      return safe(() => layout(html,
        el => el.matches('.aw-related') || /^\s*(Related|Affected asset|Suggested knowledge|Remote diagnosis)/i.test(h3(el)),
        el => el.matches('.aw-top')), html);
    };
  }

  // the agent workspace (spar-agentws.js) adds the lifecycle bar and the Related panel after the page is drawn:
  // lifecycle across the top, Related first in the rail
  if (typeof render === 'function') {
    const baseRender = render;
    render = function () {
      const r = baseRender.apply(this, arguments);
      safe(() => {
        if (ROUTE.m !== 'hd-ticket') return;
        const c = document.getElementById('content'), rec = c && c.querySelector('.rec'); if (!rec) return;
        const top = c.querySelector('.aw-top'), rel = c.querySelector('.aw-related'), rail = rec.querySelector('.rec-rail');
        if (top && top.parentElement !== c) rec.before(top);
        if (rel && rail && rel.parentElement !== rail) rail.prepend(rel);
      });
      return r;
    };
  }

  /* ------------------------------------------------------------------ asset: History and Costs */
  const KINDS = [['', 'Everything'], ['life', 'Purchase, stages and disposal'], ['custody', 'Custody, assignments and transfers'], ['repair', 'Tickets and repairs'], ['warranty', 'Warranty and maintenance'], ['compliance', 'Licences and calibration'], ['finance', 'Value adjustments']];
  function history(a) {
    const ev = [], add = (d, kind, text, sub, go_, tone) => { if (d) ev.push({ d: String(d), kind, text, sub: sub || '', go: go_ || '', tone: tone || '' }); };
    const mine = k => list(k).filter(x => x.assetId === a.id);
    add(a.purchaseDate, 'life', 'Purchased', [safe(() => Q.nm('suppliers', a.supplierId), ''), a.purchaseOrder ? 'PO ' + a.purchaseOrder : '', a.acquisitionCost ? (a.currency || 'LKR') + ' ' + money(a.acquisitionCost) : ''].filter(x => x && x !== '—').join(' · '));
    add(a.receivedDate, 'life', 'Received', '');
    mine('assetLifecycleEvents').forEach(e => add(e.ts, 'life', `Stage: ${Q.nm('assetLifecycleStages', e.fromStageId)} → ${Q.nm('assetLifecycleStages', e.toStageId)}`, [e.reason, who(e.by), e.ref].filter(Boolean).join(' · '), '', safe(() => Q.get('assetLifecycleStages', e.toStageId).isFinal, false) ? 'red' : ''));
    mine('custodyEvents').forEach(c => add(c.ts, 'custody', `${Q.nm('custodyEventTypes', c.eventTypeId)}: ${c.previousCustodian || '—'} → ${c.newCustodian || '—'}`, [who(c.recordedBy), c.trackingNo].filter(Boolean).join(' · '), "go('as-asset',{id:'" + a.id + "',tab:'custody'})"));
    list('assignments').filter(x => x.itemId === a.id).forEach(x => {
      const e = safe(() => empLabel(byId('employments', x.employmentId)), '');
      add(x.issuedDate, 'custody', 'Issued to ' + e, who(x.issuedBy), "go('as-asset',{id:'" + a.id + "',tab:'assign'})");
      add(x.returnedDate, 'custody', 'Returned by ' + e, safe(() => nm('returnConditions', x.returnConditionId), ''), "go('as-asset',{id:'" + a.id + "',tab:'assign'})");
    });
    mine('assetTransfers').forEach(x => add(x.completedDate || x.createdDate, 'custody', `Transfer ${x.transferNo || ''}: ${nm('locations', x.fromLocationId)} → ${nm('locations', x.toLocationId)}`, [safe(() => Q.nm('assetTransferStatuses', x.statusId), ''), x.reason].filter(Boolean).join(' · '), "go('as-asset',{id:'" + a.id + "',tab:'assign'})"));
    list('helpdeskTickets').filter(t => t.assetId === a.id || t.replacementAssetId === a.id).forEach(t => add(t.createdDate, 'repair', `Ticket ${t.ticketNo}: ${t.title || ''}`, safe(() => tstOf(t).name, ''), `go('hd-ticket',{id:'${t.id}'})`));
    mine('internalRepairJobs').forEach(j => add(j.repairEnd || j.repairStart || j.createdDate, 'repair', `Internal repair ${j.jobNo || ''}: ${j.diagnosis || ''}`, [safe(() => Q.nm('repairOutcomes', j.outcomeId), ''), num(j.repairCost) ? 'LKR ' + money(j.repairCost) : ''].filter(x => x && x !== '—').join(' · ')));
    mine('supplierServiceJobs').forEach(j => add(j.completedDate || j.createdDate, 'repair', `Supplier job ${j.jobNo || ''}: ${safe(() => Q.nm('suppliers', j.supplierId), '')}`, [j.repairDetails, num(j.serviceCost) ? 'LKR ' + money(j.serviceCost) : ''].filter(Boolean).join(' · ')));
    const seeRegCost = can('REPAIR_COST_VIEW') || can('ASSET_REPAIR_MANAGE');
    mine('assetRepairs').forEach(r => {
      add(r.reportedDate, 'repair', `Scale repair ${r.repairNo || ''} reported: ${r.fault || r.faultDescription || ''}`, r.status ? String(r.status).replace(/_/g, ' ').toLowerCase() : '', "go('as-asset',{id:'" + a.id + "',tab:'repairs'})");
      if (r.completedDate) add(r.completedDate, 'repair', `Scale repair ${r.repairNo || ''} completed`, seeRegCost ? 'LKR ' + money(regCost(r)) : '', "go('as-asset',{id:'" + a.id + "',tab:'repairs'})");
    });
    mine('assetLicences').forEach(l => { add(l.issueDate || l.validFrom || l.createdDate, 'compliance', `Scale licence ${l.licenceNo || ''} issued`, l.expiryDate ? 'valid to ' + fd(l.expiryDate) : '', "go('as-asset',{id:'" + a.id + "',tab:'compliance'})"); });
    mine('assetCalibrations').forEach(c => add(c.calDate || c.date || c.createdDate, 'compliance', `Calibration${c.result ? ' – ' + String(c.result).toLowerCase() : ''}`, c.nextDueDate ? 'next due ' + fd(c.nextDueDate) : '', "go('as-asset',{id:'" + a.id + "',tab:'compliance'})", /fail/i.test(c.result || '') ? 'red' : ''));
    mine('warranties').forEach(w => { add(w.start, 'warranty', `Warranty starts (${w.type || 'warranty'})`, safe(() => Q.nm('suppliers', w.providerId), '')); add(w.end, 'warranty', 'Warranty ends', w.reference || '', '', w.end < today() ? 'red' : ''); });
    if (a.warrantyEnd && !mine('warranties').some(w => w.end === a.warrantyEnd)) add(a.warrantyEnd, 'warranty', 'Warranty ends', '', '', a.warrantyEnd < today() ? 'red' : '');
    mine('warrantyClaims').forEach(c => add(c.claimDate || c.createdDate, 'warranty', `Warranty claim ${c.claimNo || ''}`, safe(() => Q.nm('suppliers', c.supplierId), '')));
    mine('maintenanceWorkOrders').forEach(w => add(w.completedDate || w.dueDate, 'warranty', `Maintenance ${w.woNo || ''}${w.completedDate ? '' : ' due'}`, safe(() => Q.nm('maintenanceActivityTypes', w.activityTypeId), '')));
    mine('assetValueAdjustments').forEach(x => add(x.date, 'finance', `${String(x.type || 'Adjustment').toLowerCase().replace(/^\w/, c => c.toUpperCase())}: LKR ${money(x.amount)}`, x.reason || ''));
    add(a.disposalDate, 'life', 'Disposed', [safe(() => Q.nm('disposalMethods', a.disposalMethodId), ''), a.disposalReference].filter(x => x && x !== '—').join(' · '), '', 'red');
    return ev.sort((x, y) => y.d.localeCompare(x.d));
  }
  const regCost = r => (['spareParts', 'labour', 'travel', 'serviceCharge', 'other'].reduce((n, k) => n + num((r.costs || {})[k]), 0)) || num(r.totalCost);
  function historyTab(a) {
    const all = history(a), k = KINDS.some(x => x[0] === ROUTE.p.k) ? ROUTE.p.k : '', ev = k ? all.filter(e => e.kind === k) : all;
    const counts = {}; all.forEach(e => counts[e.kind] = (counts[e.kind] || 0) + 1);
    let year = '';
    const rows = ev.map(e => {
      const y = e.d.slice(0, 4), yh = y !== year ? `<li class="rh-year">${esc(y)}</li>` : ''; year = y;
      const time = e.d.length > 10 ? safe(() => fdt(e.d), e.d) : safe(() => fd(e.d), e.d);
      return yh + `<li class="rh-ev ${esc(e.kind)} ${e.tone}"${e.go ? ` role="button" tabindex="0" onclick="${e.go}" onkeydown="if(event.key==='Enter')this.click()"` : ''}><span class="rh-dot" aria-hidden="true"></span><div><b>${esc(e.text)}</b>${e.sub ? `<div class="small muted">${esc(e.sub)}</div>` : ''}</div><time datetime="${esc(d10(e.d))}">${esc(time)}</time></li>`;
    }).join('');
    return `<div class="panel"><div class="t-tools" style="flex-wrap:wrap;gap:6px">${KINDS.filter(([key]) => !key || counts[key]).map(([key, l]) => `<button type="button" class="chip-f${key === k ? ' on' : ''}" aria-pressed="${key === k}" onclick="go('as-asset',{id:'${a.id}',tab:'history'${key ? `,k:'${key}'` : ''}})">${esc(l)} <span class="muted">${key ? counts[key] : all.length}</span></button>`).join('')}</div>
      <div class="pb">${ev.length ? `<ol class="rh">${rows}</ol>` : '<div class="empty">Nothing recorded yet.</div>'}</div></div>`;
  }
  function costsTab(a) {
    const lines = [], add = (d, kind, ref, amt, go_) => { if (num(amt)) lines.push({ d: d10(d), kind, ref, amt: num(amt), go: go_ || '' }); };
    add(a.purchaseDate || a.receivedDate, 'Purchase', [safe(() => Q.nm('suppliers', a.supplierId), ''), a.invoiceNumber ? 'Invoice ' + a.invoiceNumber : ''].filter(x => x && x !== '—').join(' · '), a.acquisitionCost);
    list('internalRepairJobs').filter(j => j.assetId === a.id).forEach(j => add(j.repairEnd || j.createdDate, 'Internal repair', j.jobNo || '', j.repairCost, "go('as-asset',{id:'" + a.id + "',tab:'repairs'})"));
    list('supplierServiceJobs').filter(j => j.assetId === a.id).forEach(j => add(j.completedDate || j.createdDate, 'Supplier repair', [j.jobNo, safe(() => Q.nm('suppliers', j.supplierId), '')].filter(x => x && x !== '—').join(' · '), j.serviceCost, "go('as-asset',{id:'" + a.id + "',tab:'repairs'})"));
    const seeRegCost = can('REPAIR_COST_VIEW') || can('ASSET_REPAIR_MANAGE');
    const regDone = list('assetRepairs').filter(r => r.assetId === a.id && r.status === 'COMPLETED');
    if (seeRegCost) regDone.forEach(r => add(r.completedDate || r.reportedDate, 'Scale repair', r.repairNo || '', regCost(r), "go('as-asset',{id:'" + a.id + "',tab:'repairs'})"));
    lines.sort((x, y) => y.d.localeCompare(x.d));
    const purchase = num(a.acquisitionCost), repairs = lines.filter(l => l.kind !== 'Purchase').reduce((n, l) => n + l.amt, 0), tco = purchase + repairs;
    const fa = safe(() => window.SPAR_FA && SPAR_FA.canSee() ? SPAR_FA.value(a) : null, null);
    const byYear = {}; lines.filter(l => l.kind !== 'Purchase').forEach(l => { const y = l.d.slice(0, 4) || '—'; byYear[y] = (byYear[y] || 0) + l.amt; });
    const years = Object.entries(byYear).sort((x, y) => x[0].localeCompare(y[0])), max = Math.max(1, ...years.map(y => y[1]));
    const cur = a.currency || 'LKR';
    const card = (v, l, tone) => `<div class="card ${tone || ''}"><div class="n">${v}</div><div class="l">${esc(l)}</div></div>`;
    return `<div class="cards">${card(cur + ' ' + money(purchase), 'Purchase cost')}${card(cur + ' ' + money(repairs), 'Repairs to date', purchase && repairs > purchase * 0.5 ? 'warn' : '')}${card(cur + ' ' + money(tco), 'Total cost of ownership')}${purchase ? card(Math.round(repairs / purchase * 100) + '%', 'Repairs as share of purchase', repairs > purchase * 0.5 ? 'warn' : '') : ''}${fa && fa.p && fa.p.capital ? card(cur + ' ' + money(fa.nbv), 'Carrying amount (IAS 16)' + (Math.round(fa.cost) !== Math.round(purchase) ? ' – register cost ' + money(fa.cost) : '')) + card(cur + ' ' + money(fa.acc), 'Accumulated depreciation') : ''}</div>
      ${years.length ? `<div class="panel"><h3>Repair cost by year</h3><div class="pb">${years.map(([y, v]) => `<div class="rc-row"><span>${esc(y)}</span><span class="rc-t"><i style="width:${Math.round(v / max * 100)}%"></i></span><span class="rc-v">${money(v)}</span></div>`).join('')}</div></div>` : ''}
      <div class="panel"><h3>Cost lines</h3>${table([{ h: 'Date', f: l => l.d ? esc(fd(l.d)) : '—' }, { h: 'Kind', f: l => esc(l.kind) }, { h: 'Reference', f: l => esc(l.ref || '—') }, { h: 'Amount (' + cur + ')', num: 1, f: l => money(l.amt) }], lines, { noTools: lines.length < 8, empty: 'No costs recorded.', onRow: l => l.go || "void 0" })}
      ${!seeRegCost && regDone.length ? '<p class="small muted" style="margin:8px 0 0">Scale repair costs are shown to people with the repair-cost permission.</p>' : ''}
      ${!fa && window.SPAR_FA ? '<p class="small muted" style="margin:8px 0 0">The carrying amount is shown to people with the fixed-asset permission.</p>' : ''}</div>`;
  }
  if (typeof VIEWS['as-asset'] === 'function') {
    const baseA = VIEWS['as-asset'];
    VIEWS['as-asset'] = function () {
      const a = safe(() => Q.get('items', ROUTE.p.id), null);
      const mine = a && ['history', 'costs'].includes(ROUTE.p.tab), keep = ROUTE.p.tab;
      if (mine) ROUTE.p.tab = '__rec';
      let html; try { html = baseA.apply(this, arguments); } finally { if (mine) ROUTE.p.tab = keep; }
      if (!a) return html;
      return safe(() => {
        const tb = (k, l) => `<button class="tab" role="tab" aria-selected="${ROUTE.p.tab === k}" onclick="go('as-asset',{id:'${a.id}',tab:'${k}'})">${l}</button>`;
        const i = html.indexOf('role="tablist"'), j = i >= 0 ? html.indexOf('>', i) + 1 : -1;
        if (j > 0) { const ov = html.indexOf('</button>', j) + 9; html = html.slice(0, ov) + tb('history', 'History (' + history(a).length + ')') + tb('costs', 'Costs') + html.slice(ov); }
        if (ROUTE.p.tab === 'history') return html + historyTab(a);
        if (ROUTE.p.tab === 'costs') return html + costsTab(a);
        if (!ROUTE.p.tab || ROUTE.p.tab === 'overview') return layout(html, el => /^\s*(Documents|Invoices|IT Systems Registry|Network & power|Network &amp; power|Run books|Documents and knowledge)/i.test(h3(el)), () => false);
        return html;
      }, html);
    };
  }

  const css = document.createElement('style');
  css.textContent = `.rec{display:grid;grid-template-columns:minmax(0,1fr);gap:0 16px;align-items:start}
  @media (min-width:1280px){.rec{grid-template-columns:minmax(0,1fr) minmax(300px,360px)}}
  .rec-main>*,.rec-rail>*{min-width:0}
  .rec-rail .panel{margin-bottom:12px}
  .rh{list-style:none;margin:0;padding:0;position:relative}
  .rh::before{content:"";position:absolute;left:7px;top:6px;bottom:6px;width:2px;background:var(--line)}
  .rh-year{font-weight:700;font-size:13px;color:var(--muted);padding:12px 0 4px 24px}
  .rh-ev{display:grid;grid-template-columns:16px minmax(0,1fr) auto;gap:10px;align-items:start;padding:7px 0}
  .rh-ev[role=button]{cursor:pointer}.rh-ev[role=button]:hover b{text-decoration:underline}
  .rh-dot{width:12px;height:12px;border-radius:50%;margin:4px 0 0 2px;background:var(--muted);box-shadow:0 0 0 3px var(--bg,var(--card));position:relative;z-index:1}
  .rh-ev.life .rh-dot{background:var(--green)}.rh-ev.custody .rh-dot{background:var(--blue,#3b82f6)}.rh-ev.repair .rh-dot{background:var(--amber,#d97706)}
  .rh-ev.warranty .rh-dot{background:#8b5cf6}.rh-ev.compliance .rh-dot{background:#0ea5e9}.rh-ev.finance .rh-dot{background:#64748b}.rh-ev.red .rh-dot{background:var(--red)}
  .rh-ev time{font-size:12px;color:var(--muted);white-space:nowrap}
  .chip-f{border:1px solid var(--line);background:none;color:inherit;border-radius:16px;padding:5px 11px;font-size:13px;cursor:pointer}
  .chip-f.on{border-color:var(--green);background:color-mix(in srgb,var(--green) 14%,transparent)}
  .rc-row{display:grid;grid-template-columns:60px minmax(0,1fr) 110px;gap:10px;align-items:center;padding:4px 0}
  .rc-t{height:10px;border-radius:5px;background:var(--line);overflow:hidden}.rc-t i{display:block;height:100%;background:var(--amber,#d97706)}
  .rc-v{text-align:right;font-variant-numeric:tabular-nums}`;
  document.head.appendChild(css);

  window.SPAR_RECORD = { history, layout };
})();
