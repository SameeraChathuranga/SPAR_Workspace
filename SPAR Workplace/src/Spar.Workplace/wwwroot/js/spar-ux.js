/* SPAR Workplace – UX step 1 quick wins (2026-12-06, docs/reviews/spar-central-ux-review.html). Loaded last.
   Changes presentation only – every screen, button, permission and record stays as it was.
     • Action bars: a page header with more than four buttons keeps the main ones (highlighted button, Edit, Transfer,
       Assign, Resolve …, at most three) and puts the rest in a “More actions” menu; removing / disposal actions go last.
     • Home: “Waiting for your action” comes first; system notices follow it; the foreign-employee documents table is
       shown to HR only (EMP_EDIT / EMP_CREATE).
     • Asset page: a summary strip under the title – status, stage, location, custodian, warranty, open tickets, cost to date.
     • Search: “Show all results” at the foot of the search box opens a results page with a tab per type.
     • Phone: the TEST SITE label sits above the bottom tab bar and lets taps through. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = k => (typeof DB !== 'undefined' && DB && DB[k]) || [];
  const can = p => safe(() => hasPermission(p), false);
  const money = n => Number(n || 0).toLocaleString('en-LK', { maximumFractionDigits: 0 });

  /* ------------------------------------------------------------------ action bars: “More actions” */
  const PREFERRED = /^(edit|transfer|assign|resolve|approve|submit|save|report a problem|issue|return)\b/i;
  const LAST = /disposal|delete|remove|cancel|loss|reject|retire|write.?off/i;
  let menuSeq = 0;
  function collapseActions(root) {
    root.querySelectorAll('.page-h .actions').forEach(box => {
      if (box.dataset.ux) return;
      const btns = [...box.children].filter(b => b.tagName === 'BUTTON' || (b.tagName === 'A' && b.classList.contains('btn')));
      const isReport = b => /^report$/i.test(b.textContent.trim()) || b.hasAttribute('data-sr-page');
      const work = btns.filter(b => !isReport(b));
      if (work.length <= 4) return;
      const rank = b => b.classList.contains('pri') ? 0 : PREFERRED.test(b.textContent.trim()) ? 1 : LAST.test(b.textContent) ? 3 : 2;
      const keep = new Set(work.filter(b => rank(b) < 3).sort((a, b) => rank(a) - rank(b) || work.indexOf(a) - work.indexOf(b)).slice(0, 3));
      const rest = work.filter(b => !keep.has(b)).sort((a, b) => (LAST.test(a.textContent) ? 1 : 0) - (LAST.test(b.textContent) ? 1 : 0));
      const id = 'uxm' + (++menuSeq);
      const wrap = document.createElement('div'); wrap.className = 'ux-more';
      wrap.innerHTML = `<button type="button" class="btn" aria-haspopup="menu" aria-expanded="false" aria-controls="${id}">More actions <span aria-hidden="true">▾</span></button><div class="ux-menu" role="menu" id="${id}" hidden></div>`;
      const menu = wrap.querySelector('.ux-menu');
      rest.forEach((b, i) => { if (i && LAST.test(b.textContent) && !LAST.test(rest[i - 1].textContent)) menu.insertAdjacentHTML('beforeend', '<hr>'); b.setAttribute('role', 'menuitem'); b.classList.add('ux-mi'); menu.appendChild(b); });
      const firstReport = btns.find(isReport);
      box.insertBefore(wrap, firstReport || null);
      box.dataset.ux = '1';
    });
  }
  const closeMenus = except => document.querySelectorAll('.ux-more').forEach(w => { if (w === except) return; const m = w.querySelector('.ux-menu'), b = w.querySelector('[aria-haspopup]'); if (m && !m.hidden) { m.hidden = true; b.setAttribute('aria-expanded', 'false'); } });
  document.addEventListener('click', e => {
    const tg = e.target.closest('.ux-more > button[aria-haspopup]');
    if (tg) { const w = tg.parentElement, m = w.querySelector('.ux-menu'), open = m.hidden; closeMenus(w); m.hidden = !open; tg.setAttribute('aria-expanded', String(open)); if (open) { const f = m.querySelector('button,a'); if (f) f.focus(); } return; }
    if (e.target.closest('.ux-menu .ux-mi')) { closeMenus(); return; }
    if (!e.target.closest('.ux-menu')) closeMenus();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { const open = document.querySelector('.ux-menu:not([hidden])'); if (open) { closeMenus(); const b = open.parentElement.querySelector('[aria-haspopup]'); if (b) b.focus(); } }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.closest('.ux-menu')) { e.preventDefault(); const items = [...e.target.closest('.ux-menu').querySelectorAll('.ux-mi')], i = items.indexOf(e.target); const n = items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]; if (n) n.focus(); }
  });
  if (typeof render === 'function') {
    const baseRender = render;
    render = function () { const r = baseRender.apply(this, arguments); safe(() => { const c = document.getElementById('content'); if (c) collapseActions(c); }); return r; };
  }

  /* ------------------------------------------------------------------ home: the person's own work first */
  if (typeof VIEWS.dashboard === 'function') {
    const baseDash = VIEWS.dashboard;
    VIEWS.dashboard = function () {
      const html = baseDash.apply(this, arguments);
      return safe(() => {
        const t = document.createElement('template'); t.innerHTML = html;
        const f = t.content, head = f.querySelector('.page-h'); if (!head) return html;
        const panelBy = rx => [...f.querySelectorAll('.panel')].find(p => rx.test((p.querySelector('h3') || {}).textContent || ''));
        const work = panelBy(/^\s*Waiting for your action/i);
        const notices = [...f.children].filter(el => el.matches('.alert, [role="status"]') && !el.closest('.panel'));
        const foreign = panelBy(/^\s*Foreign employee documents/i);
        let at = head; const after = el => { at.after(el); at = el; };
        if (work) after(work);
        notices.forEach(n => after(n));
        if (foreign && !(can('EMP_EDIT') || can('EMP_CREATE'))) foreign.remove();
        else if (foreign) { const reg = panelBy(/^\s*Register alerts/i); if (reg) reg.after(foreign); }
        return t.innerHTML;
      }, html);
    };
  }

  /* ------------------------------------------------------------------ asset page: summary strip */
  if (typeof VIEWS['as-asset'] === 'function') {
    const baseAsset = VIEWS['as-asset'];
    VIEWS['as-asset'] = function () {
      const html = baseAsset.apply(this, arguments);
      const a = safe(() => Q.get('items', ROUTE.p.id), null); if (!a) return html;
      return safe(() => {
        const w = safe(() => warrantyState(a), { code: 'NONE', label: '—' });
        const open = safe(() => visibleTickets().filter(t => (t.assetId === a.id) && tstOf(t).isOpen).length, 0);
        const repCost = list('assetRepairs').filter(r => r.assetId === a.id && r.status === 'COMPLETED')   // same rule as the scales "repair cost, lifetime"
          .reduce((n, r) => n + (['spareParts', 'labour', 'travel', 'serviceCharge', 'other'].reduce((m, k) => m + (Number((r.costs || {})[k]) || 0), 0) || Number(r.totalCost) || 0), 0);
        const cost = (Number(a.acquisitionCost) || 0) + repCost;
        const wTone = { EXPIRED: 'red', EXPIRING: 'amber', ACTIVE: 'green' }[w.code] || '';
        const cell = (l, v, tone, go_) => `<div class="ux-fact${tone ? ' ' + tone : ''}"${go_ ? ` role="button" tabindex="0" onclick="${go_}" onkeydown="if(event.key==='Enter')this.click()"` : ''}><span>${esc(l)}</span><b>${v}</b></div>`;
        const strip = `<div class="ux-facts" aria-label="Asset summary">${[
          cell('Status', esc(Q.nm('itemStatuses', a.itemStatusId))),
          cell('Stage', esc(Q.nm('assetLifecycleStages', a.lifecycleStageId))),
          cell('Location', esc(nm('locations', a.locationId))),
          cell('Custodian', esc(safe(() => holderLabel(a), '—') || '—')),
          cell('Warranty', esc(w.code === 'NONE' ? 'None recorded' : w.label), wTone, `go('as-asset',{id:'${a.id}',tab:'warranty'})`),
          cell('Open tickets', String(open), open ? 'amber' : '', `go('as-asset',{id:'${a.id}',tab:'repairs'})`),
          cell('Cost to date', cost ? (a.currency || 'LKR') + ' ' + money(cost) : '—', '', repCost ? `go('as-asset',{id:'${a.id}',tab:'repairs'})` : '')
        ].join('')}</div>`;
        const i = html.indexOf('<div class="tabs"'); if (i < 0) return html;
        return html.slice(0, i) + strip + html.slice(i);
      }, html);
    };
  }

  /* ------------------------------------------------------------------ search: “Show all results” page */
  MODULES.push({ k: 'search', l: 'Search results', i: 'search', p: [], g: '', nav: false });
  if (typeof canSeeModule === 'function') { const baseCan = canSeeModule; canSeeModule = function (m) { if (m && m.k === 'search') return !!(typeof CU !== 'undefined' && CU); return baseCan.apply(this, arguments); }; }
  const words = q => String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (vals, ws) => { const t = vals.map(v => String(v == null ? '' : v)).join(' ').toLowerCase(); return ws.every(w => t.includes(w)); };
  function results(q) {
    const ws = words(q), out = [];
    const add = (type, rows) => { if (rows.length) out.push([type, rows]); };
    if (can('EMP_VIEW') || can('EMP360_VIEW')) add('Employees', list('employeeMasters').filter(m => safe(() => canAccessEmployee(m), false)).map(m => ({ m, e: safe(() => currentEmployment(m.id), null) }))
      .filter(x => hit([x.m.fullName, x.m.nicOriginal, x.e && x.e.employeeId, x.e && nm('locations', x.e.locationId), x.e && nm('designations', x.e.designationId)], ws))
      .map(x => ({ t: x.m.fullName, s: [x.e && x.e.employeeId, x.e && nm('designations', x.e.designationId), x.e && nm('locations', x.e.locationId)].filter(Boolean).join(' · '), go: `go('emp360',{id:'${x.m.id}'})` })));
    if (can('ASSET_REGISTER_VIEW')) add('Assets', safe(() => Q.list('items'), []).filter(i => i.categoryId === 'CAT-ASSET' && hit([i.tag, i.name, i.serialNo, i.brand, i.model, nm('assetTypes', i.typeId), nm('locations', i.locationId)], ws))
      .map(i => ({ t: [i.tag, i.name].filter(Boolean).join(' – '), s: [nm('assetTypes', i.typeId), i.serialNo ? 'S/N ' + i.serialNo : '', nm('locations', i.locationId)].filter(Boolean).join(' · '), go: `go('as-asset',{id:'${i.id}'})` })));
    add('Tickets', safe(() => visibleTickets(), []).filter(t => hit([t.ticketNo, t.title, nm('locations', t.locationId)], ws))
      .map(t => ({ t: t.ticketNo + ' ' + t.title, s: safe(() => tstOf(t).name, '') + ' · ' + nm('locations', t.locationId), go: `go('hd-ticket',{id:'${t.id}'})` })));
    const subs = list('formSubmissions').filter(s => s.status !== 'DRAFT' || s.requesterId === safe(() => CU.id, ''));
    add('Requests', subs.filter(s => hit([s.formNo, s.title, s.formKey, (s.data || {}).subject, (s.data || {}).quotes_chosenSupplier, ((s.data || {}).items || []).map(r => r.item).join(' '), /CAPEX/.test(s.formKey) ? 'capex' : '', safe(() => userName(s.requesterId), ''), nm('locations', s.locationId)], ws))
      .map(s => ({ t: (s.formNo || '') + ' ' + ((s.data || {}).subject || s.title || s.formKey || ''), s: [safe(() => userName(s.requesterId), ''), String(s.status || '').toLowerCase()].filter(Boolean).join(' · '), go: `formView('${s.id}')` }))
      .concat(safe(() => filterRecordsByScope(list('accessRequests')), []).filter(r => hit([r.requestNo, safe(() => empLabel(byId('employments', r.employmentId)), ''), nm('requestTypes', r.requestTypeId)], ws))
        .map(r => ({ t: r.requestNo + ' ' + nm('requestTypes', r.requestTypeId), s: safe(() => empLabel(byId('employments', r.employmentId)), '') + ' · ' + r.statusCode, go: `openRequest('${r.id}')` }))));
    if (window.SPAR_CAPEX) add('CAPEX', safe(() => SPAR_CAPEX.searchCapex(q), []).sort((a, b) => String(b.submittedAt || '').localeCompare(a.submittedAt || ''))
      .map(s => ({ t: (s.formNo || '') + ' ' + ((s.data || {}).subject || s.title || ''), s: [nm('departments', (s.data || {}).departmentId || s.departmentId), (s.data || {}).quotes_chosenSupplier, String(s.status || '').toLowerCase()].filter(Boolean).join(' · '), go: `formView('${s.id}')` })));
    if (safe(() => canSeeModule(MODULES.find(m => m.k === 'md-supplier')), false)) add('Vendors', list('suppliers').filter(v => hit([v.code, v.name, v.description, v.contactPerson, v.phone, v.email, v.category], ws))
      .map(v => ({ t: v.name, s: [v.code, v.status === 'INACTIVE' ? 'inactive' : '', v.contactPerson, v.phone].filter(Boolean).join(' · '), go: `go('md-supplier',{id:'${v.id}'})` })));
    add('Documents', list('libraryDocs').filter(d => d.status === 'PUBLISHED' && hit([d.docNo, d.title, d.summary, d.keywords], ws))
      .map(d => ({ t: (d.docNo ? d.docNo + ' ' : '') + d.title, s: 'Version ' + (d.version || 1), go: `docOpen('${d.id}')` })));
    if (safe(() => canSeeModule(MODULES.find(m => m.k === 'inv')), false)) add('Invoices', list('invoices').filter(v => hit([v.registerNo, v.invoiceNo, safe(() => Q.nm('suppliers', v.supplierId), '')], ws))
      .map(v => ({ t: (v.registerNo || '') + (v.invoiceNo ? ' · ' + v.invoiceNo : ''), s: nm('departments', v.departmentId) + (v.stage ? ' · ' + v.stage : ''), go: `go('inv',{id:'${v.id}'})` })));
    if (window.SPAR_REGISTRY && SPAR_REGISTRY.canView()) { const r = SPAR_REGISTRY.search(q);
      add('IT systems', r.apps.map(a => ({ t: a.name, s: nm('departments', a.ownerDepartmentId), go: `regOpenApp('${a.id}')` })).concat(r.devs.map(d => ({ t: SPAR_REGISTRY.devName(d), s: nm('locations', d.locationId), go: `go('as-asset',{id:'${d.id}'})` })))); }
    return out;
  }
  VIEWS.search = function () {
    const q = String(ROUTE.p.q || '').trim();
    const res = q.length >= 2 ? results(q) : [], total = res.reduce((n, r) => n + r[1].length, 0);
    const tab = res.some(r => r[0] === ROUTE.p.t) ? ROUTE.p.t : (res[0] || [''])[0];
    const rows = (res.find(r => r[0] === tab) || ['', []])[1];
    return pageHead('Search results', q ? `${total} result${total === 1 ? '' : 's'} for “${esc(q)}” – every word must match.` : 'Type at least two characters.') +
      `<form class="actions" style="margin-bottom:12px" onsubmit="event.preventDefault();go('search',{q:this.q.value.trim()})"><input class="inp" name="q" type="search" value="${esc(q)}" aria-label="Search everything" style="max-width:460px"><button class="btn pri">Search</button></form>
      ${res.length ? `<div class="tabs" role="tablist">${res.map(([k, r]) => `<button class="tab" role="tab" aria-selected="${k === tab}" onclick="go('search',{q:decodeURIComponent('${encodeURIComponent(q).replace(/'/g, '%27')}'),t:'${k}'})">${esc(k)} (${r.length})</button>`).join('')}</div>
      <div class="panel">${table([{ h: tab.replace(/s$/, ''), f: r => `<b>${esc(r.t)}</b>` }, { h: 'Details', f: r => esc(r.s || '') }], rows.slice(0, 500), { onRow: r => r.go })}${rows.length > 500 ? '<p class="small muted">The first 500 are shown – add a word to narrow the search.</p>' : ''}</div>`
      : q.length >= 2 ? '<div class="empty">Nothing found. Check the spelling or use fewer words.</div>' : ''}`;
  };
  if (typeof globalSearch === 'function') {
    const baseSearch = globalSearch;
    globalSearch = function (q) {
      baseSearch.apply(this, arguments);
      safe(() => {
        const box = $('#gsearchRes'), t = String(q || '').trim(); if (!box || t.length < 2) return;
        box.querySelectorAll('.ux-all').forEach(x => x.remove());
        box.insertAdjacentHTML('beforeend', `<button class="ux-all" onclick="$('#gsearchRes').classList.add('hidden');$('#gsearch').value='';go('search',{q:decodeURIComponent('${encodeURIComponent(t).replace(/'/g, '%27')}')})"><b>Show all results for “${esc(t)}”</b> <span class="small muted">a page with a tab per type</span></button>`);
        box.classList.remove('hidden');
      });
    };
  }

  /* ------------------------------------------------------------------ styles */
  const css = document.createElement('style');
  css.textContent = `.ux-more{position:relative;display:inline-block}
  .ux-menu{position:absolute;right:0;top:calc(100% + 4px);z-index:60;min-width:220px;background:var(--card,var(--bg));border:1px solid var(--line);border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:6px;display:flex;flex-direction:column;gap:2px}
  .ux-menu[hidden]{display:none}
  .ux-menu .ux-mi{display:block;width:100%;text-align:left;border:0;background:none;box-shadow:none;margin:0;padding:8px 10px;border-radius:6px;justify-content:flex-start}
  .ux-menu .ux-mi:hover,.ux-menu .ux-mi:focus-visible{background:var(--hover,rgba(127,127,127,.14))}
  .ux-menu hr{border:0;border-top:1px solid var(--line);margin:4px 2px}
  .ux-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:0 0 14px}
  .ux-fact{border:1px solid var(--line);border-radius:10px;padding:8px 12px;display:flex;flex-direction:column;gap:2px;min-width:0}
  .ux-fact span{font-size:12px;color:var(--muted)}.ux-fact b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .ux-fact[role=button]{cursor:pointer}.ux-fact[role=button]:hover{border-color:var(--green)}
  .ux-fact.red b{color:var(--red)}.ux-fact.amber b{color:var(--amber,#b26b00)}.ux-fact.green b{color:var(--green)}
  #gsearchRes .ux-all{border-top:1px solid var(--line)}
  @media (max-width:760px){#testSiteBar{bottom:calc(88px + env(safe-area-inset-bottom,0px))!important;pointer-events:none}.ux-menu{right:auto;left:0}}`;
  document.head.appendChild(css);

  window.SPAR_UX = { collapseActions, results };
})();
