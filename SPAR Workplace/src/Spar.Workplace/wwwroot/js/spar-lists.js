/* SPAR Workplace – UX step 5: lists, saved views, printing and keyboard (2026-12-06). Loaded after spar-record.js.
   Presentation only – screens, permissions and records are unchanged.
   • Access requests list: a “Waiting for” column – the approval step and role it waits for and for how many days
     (amber after 2 days, red after 5). Digital forms lists already show “Waiting for”; the days are added there (spar-docs.js).
   • Saved views on list screens (ticket queues, registers, requests, invoices …): “Save this view” keeps the current tab and
     filters under a name on the person's own profile (so it follows them to other devices); the views show as buttons above
     the list. A view is just the screen's address (step 2), so it never shows more than the person may see.
   • Printing (job sheets, assignment notes and every other print that uses the shared print window): the high-resolution SPAR
     logo, a “Generated … by …” line and “Page x of y” on every page – the same standard as the reports.
   • Keyboard: arrow keys, Home and End move between tabs in a tab bar; Enter or Space opens the tab. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = k => (typeof DB !== 'undefined' && DB && DB[k]) || [];
  const daysSince = iso => iso ? Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 864e5)) : 0;
  const dayBadge = n => badge(n === 0 ? 'today' : n + (n === 1 ? ' day' : ' days'), n > 5 ? 'red' : n > 2 ? 'amber' : '');

  /* ------------------------------------------------------------------ access requests: “Waiting for” */
  function waitingCell(req) {
    const wi = list('workflowInstances').find(w => w.state === 'PENDING' && (w.id === req.workflowInstanceId || (w.entityType === 'ACCESS_REQUEST' && w.entityId === req.id)));
    if (wi && wi.steps && wi.steps[wi.currentIndex]) {
      const st = wi.steps[wi.currentIndex], prev = wi.steps[wi.currentIndex - 1];
      const since = (prev && prev.actedDate) || wi.createdDate;
      return `<span class="small">${esc(st.name)}${st.roleId ? ' · ' + esc(nm('systemRoles', st.roleId)) : ''}</span> ${dayBadge(daysSince(since))}`;
    }
    if (req.statusCode === 'PENDING_IT' || req.statusCode === 'IN_PROGRESS') return `<span class="small">IT provisioning</span> ${dayBadge(daysSince(req.modifiedDate || req.requestedDate))}`;
    return '<span class="muted">—</span>';
  }
  if (typeof VIEWS.requests === 'function') {
    const baseReq = VIEWS.requests;
    VIEWS.requests = function () {
      const html = baseReq.apply(this, arguments);
      return safe(() => {
        const t = document.createElement('template'); t.innerHTML = html;
        const tbl = t.content.querySelector('table.t'); if (!tbl) return html;
        const head = tbl.querySelector('thead tr'), ths = [...head.children], at = ths.findIndex(th => /^Status$/i.test(th.textContent.trim()));
        const th = document.createElement('th'); th.textContent = 'Waiting for';
        if (at >= 0) ths[at].after(th); else head.appendChild(th);
        tbl.querySelectorAll('tbody tr').forEach(tr => {
          const id = ((tr.getAttribute('onclick') || '').match(/openRequest\('([^']+)'\)/) || [])[1];
          const req = id && list('accessRequests').find(r => r.id === id);
          const td = document.createElement('td'); td.innerHTML = req ? waitingCell(req) : '';
          const cells = [...tr.children]; if (at >= 0 && cells[at]) cells[at].after(td); else tr.appendChild(td);
        });
        return t.innerHTML;
      }, html);
    };
  }

  /* ------------------------------------------------------------------ saved views */
  const LISTS = new Set(['hd-queue', 'hd-all', 'hd-store', 'hd-my', 'hd-region', 'as-register', 'as-repairs', 'as-transfers', 'as-warranty', 'employees', 'employments', 'requests', 'approvals', 'eforms', 'inv-register', 'inv', 'registry', 'reg-dash', 'separations', 'transfers', 'accounts', 'licences', 'crm', 'req-reports']);
  const profile = () => list('userProfiles').find(p => p.userId === CU.id);
  const clean = p => { const o = {}; Object.entries(p || {}).forEach(([k, v]) => { if (k !== 'q' && k !== 'id' && v != null && v !== '' && typeof v !== 'object') o[k] = String(v); }); return o; };
  const views = m => (safe(() => profile().views, []) || []).filter(v => v && v.m === m);
  const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
  function saveViews(next, msg) {
    let p = profile();
    if (!p) { p = stamp({ id: 'UPR-' + CU.id, userId: CU.id }, true); list('userProfiles').push(p); }
    p.views = next; stamp(p); commit(msg); render();
  }
  window.uxSaveView = function () {
    const p = clean(ROUTE.p), all = safe(() => profile().views, []) || [];
    if (all.filter(v => v.m === ROUTE.m).length >= 10) return toast('Up to 10 views per screen – remove one first.', 'warn');
    const tabLabel = safe(() => document.querySelector('#content .tab[aria-selected="true"]').textContent.replace(/\s*\(\d+\)\s*$/, '').trim(), '');
    openModal('Save this view', `<p class="small muted" style="margin-top:0">Keeps this screen's current tab and filters. It appears as a button above the list, on all your devices.</p>
      <label class="f" for="uxVName">Name <span class="req">*</span></label><input class="inp" id="uxVName" maxlength="40" value="${esc(tabLabel || '')}" placeholder="e.g. Unassigned – my stores">`, [{ label: 'Cancel' }, {
      label: 'Save view', cls: 'pri', onClick: o => {
        const n = $('#uxVName', o).value.trim().replace(/\s+/g, ' ');
        if (n.length < 2) throw new Error('Enter a name for the view.');
        if (all.some(v => v.m === ROUTE.m && v.n.toLowerCase() === n.toLowerCase())) throw new Error('A view with this name already exists for this screen.');
        closeModal(o.id); saveViews(all.concat([{ m: ROUTE.m, p, n }]), `View “${n}” saved.`); return false;
      } }]);
    setTimeout(() => { const i = document.getElementById('uxVName'); if (i) { i.focus(); i.select(); } }, 40);
  };
  window.uxDeleteView = function (i) {
    const all = safe(() => profile().views, []) || [], mine = all.filter(v => v.m === ROUTE.m), v = mine[i]; if (!v) return;
    saveViews(all.filter(x => x !== v), `View “${v.n}” removed.`);
  };
  function viewBar() {
    if (!CU || !LISTS.has(ROUTE.m) || ROUTE.p.id || ROUTE.p.app || ROUTE.p.repo) return;
    const c = document.getElementById('content'), head = c && c.querySelector('.page-h'); if (!head || c.querySelector('.ux-views')) return;
    const mine = views(ROUTE.m), cur = clean(ROUTE.p);
    const bar = document.createElement('div'); bar.className = 'ux-views'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Saved views');
    bar.innerHTML = (mine.length ? '<span class="small muted">My views:</span>' : '') + mine.map((v, i) => `<span class="ux-view${same(v.p, cur) ? ' on' : ''}"><button type="button" onclick="${esc(`go('${v.m}',${JSON.stringify(v.p)})`)}" ${same(v.p, cur) ? 'aria-current="true"' : ''}>${esc(v.n)}</button><button type="button" class="ux-vx" aria-label="Remove view ${esc(v.n)}" title="Remove view" onclick="uxDeleteView(${i})">×</button></span>`).join('') +
      (mine.some(v => same(v.p, cur)) ? '' : `<button type="button" class="btn sm link ux-vsave" onclick="uxSaveView()">+ Save this view</button>`);
    head.after(bar);
  }

  /* ------------------------------------------------------------------ printing: one standard for the shared print window */
  const HI = () => new URL('img/spar-logo-print.jpg', location.href).href;
  if (typeof printDoc === 'function') {
    const basePrint = printDoc;
    printDoc = function (title, html) {
      const by = safe(() => CU.name, ''), when = safe(() => fdt(nowIso()), new Date().toLocaleString());
      let h = String(html || '');
      if (typeof LOGO_FULL === 'string' && LOGO_FULL) h = h.split(LOGO_FULL).join(HI());
      h += `<div class="ux-printfoot" style="margin-top:18px;border-top:1px solid #bbb;padding-top:6px;font-size:10.5px;color:#555;display:flex;justify-content:space-between;gap:12px"><span>Generated ${esc(when)}${by ? ' by ' + esc(by) : ''}</span><span>SPAR Workplace · ${esc(safe(() => DB.settings.orgName, 'SPAR Sri Lanka'))}</span></div>`;
      let st = document.getElementById('uxPrintPage');
      if (!st) { st = document.createElement('style'); st.id = 'uxPrintPage'; }
      const note = (title + ' · generated ' + when).replace(/["\\]/g, '');
      st.textContent = `@media print{@page{margin:12mm 12mm 16mm;@bottom-left{content:"${note}";font:9px sans-serif;color:#666}@bottom-right{content:"Page " counter(page) " of " counter(pages);font:9px sans-serif;color:#666}}}`;
      document.head.appendChild(st);
      return basePrint.call(this, title, h);
    };
    window.addEventListener('afterprint', () => { const st = document.getElementById('uxPrintPage'); if (st) st.remove(); });
  }

  /* ------------------------------------------------------------------ keyboard: arrow keys in tab bars */
  document.addEventListener('keydown', e => {
    const tab = e.target.closest && e.target.closest('[role="tablist"] .tab, [role="tablist"] [role="tab"]'); if (!tab) return;
    const tabs = [...tab.closest('[role="tablist"]').querySelectorAll('.tab, [role="tab"]')].filter(t => t.offsetParent);
    const i = tabs.indexOf(tab); let n = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') n = 0; else if (e.key === 'End') n = tabs.length - 1;
    if (n < 0) return;
    e.preventDefault(); tabs[n].focus(); tabs[n].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  // the selected tab is the one reached with Tab; the others with the arrow keys
  function rovingTabs() {
    document.querySelectorAll('#content [role="tablist"]').forEach(tl => {
      const tabs = [...tl.querySelectorAll('.tab, [role="tab"]')]; if (!tabs.length) return;
      const sel = tabs.find(t => t.getAttribute('aria-selected') === 'true') || tabs[0];
      tabs.forEach(t => t.setAttribute('tabindex', t === sel ? '0' : '-1'));
    });
  }

  if (typeof render === 'function') {
    const baseRender = render;
    render = function () { const r = baseRender.apply(this, arguments); safe(viewBar); safe(rovingTabs); return r; };
  }

  const css = document.createElement('style');
  css.textContent = `.ux-views{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:-4px 0 12px}
  .ux-view{display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:16px;overflow:hidden}
  .ux-view button{all:unset;cursor:pointer;padding:5px 10px;font-size:13px}
  .ux-view .ux-vx{padding:5px 8px;color:var(--muted);border-left:1px solid var(--line)}
  .ux-view button:hover,.ux-view button:focus-visible{background:var(--hover,rgba(127,127,127,.14))}
  .ux-view.on{border-color:var(--green);background:color-mix(in srgb,var(--green) 12%,transparent)}
  .ux-vsave{font-size:13px}
  tr.click:focus-visible{outline:2px solid var(--green);outline-offset:-2px}
  .tab:focus-visible{outline:2px solid var(--green);outline-offset:2px}`;
  document.head.appendChild(css);

  window.SPAR_LISTS = { waitingCell, views };
})();
