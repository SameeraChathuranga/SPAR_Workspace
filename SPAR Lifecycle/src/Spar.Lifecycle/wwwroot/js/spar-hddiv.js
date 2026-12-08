/* spar-hddiv.js - one helpdesk, two divisions: IT and Maintenance (Development department).
   Every ticket belongs to a division through its ticket type (ticketTypes.division; type FM = Maintenance, others = IT).
   - People who work in one division only (permission HD_DIV_IT or HD_DIV_FM) see only that division's tickets
     (plus tickets they reported or are assigned to). The server applies the same rule (ScopeFilter).
   - People in both divisions (or neither, e.g. store managers and administrators) switch between
     "IT Helpdesk" and "Maintenance Helpdesk" on every helpdesk screen; lists, queues, dashboards, reports and job cards follow it.
   - Support groups and technicians offered on a ticket are those of its division.
   - The printed job card carries the division's title and sign-off.
   Loaded after spar-issuetypes.js and before spar-workspace.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || typeof canViewTicket !== 'function') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const X = window.SPARX || {};
  const DIVS = { IT: { l: 'IT Helpdesk', s: 'IT', i: 'laptop' }, FM: { l: 'Maintenance Helpdesk', s: 'Maintenance', i: 'settings' }, ALL: { l: 'Both (IT + Maintenance)', s: 'IT and Maintenance', i: 'grid' } };
  // the Insight screens (analytics, reports) also offer both divisions together
  const INSIGHT = new Set(['hd-analytics', 'hd-reports']);
  const HELPDESK_PERMS = /^HELPDESK_/;

  /* ------------------------------------------------------------------ data */
  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) {
      d = base(d);
      safe(() => {
        X.ensurePermission(d, 'HD_DIV_IT', 'Works in the IT helpdesk (sees IT tickets only, unless also in Maintenance)', 'Helpdesk');
        X.ensurePermission(d, 'HD_DIV_FM', 'Works in the Maintenance helpdesk (sees maintenance tickets only, unless also in IT)', 'Helpdesk');
        X.ensurePermission(d, 'HD_DIV_ALL', 'Top management: sees IT and maintenance tickets and reports', 'Helpdesk');
        d.settings.seeds = d.settings.seeds || {};
        if (!d.settings.seeds.hddiv2) {
          ['SYS_ADMIN', 'HOO'].forEach(c => X.grantPermission(d, c, 'HD_DIV_ALL'));
          // anyone at a store or head office can report an issue of either kind (supplier accounts excluded)
          d.systemRoles.filter(r => r.status === 'ACTIVE' && r.code !== 'VENDOR').forEach(r => X.grantPermission(d, r.code, 'HELPDESK_REPORT_SELF'));
          d.settings.seeds.hddiv2 = today();
        }
        if (d.settings.seeds.hddiv1) return;
        const now = new Date().toISOString();
        d.ticketTypes.forEach(t => { if (!t.division) { t.division = t.code === 'FM' ? 'FM' : 'IT'; t.modifiedDate = now; } });
        d.supportGroups.forEach(g => { if (g.division === undefined) { g.division = g.code === 'FM' || g.id === 'SG-FM' ? 'FM' : g.code === 'CX' ? '' : 'IT'; g.modifiedDate = now; } });
        // Maintenance roles: the helpdesk permissions of the matching IT role, in the Maintenance division
        const permsOf = code => { const r = d.systemRoles.find(x => x.code === code); return r ? d.rolePermissions.filter(x => x.roleId === r.id && x.status !== 'INACTIVE').map(x => String(x.permissionId).replace(/^PRM-/, '')) : []; };
        [['FM_TECH', 'Maintenance technician', 'Development department: works on store maintenance tickets', 'IT_USER'],
         ['FM_MGR', 'Maintenance manager', 'Development department: manages the maintenance helpdesk, its queue and technicians', 'IT_ADMIN']].forEach(([c, n, desc, from], i) => {
          if (!d.systemRoles.some(r => r.code === c)) d.systemRoles.push(mk('ROL', [[c, n, { order: 300 + i * 10, description: desc }]])[0]);
          permsOf(from).filter(p => HELPDESK_PERMS.test(p)).forEach(p => X.grantPermission(d, c, p));
          ['HD_DIV_FM', 'DASHBOARD_VIEW'].forEach(p => { if (d.permissions.some(x => x.code === p)) X.grantPermission(d, c, p); });
        });
        ['IT_USER', 'IT_ADMIN'].forEach(c => X.grantPermission(d, c, 'HD_DIV_IT'));
        d.settings.seeds.hddiv1 = today();
      });
      return d;
    };
  }
  safe(() => {
    const opts = [{ v: 'IT', l: 'IT' }, { v: 'FM', l: 'Maintenance' }];
    const tt = CONFIG_META.find(x => x.key === 'ticketTypes'); if (tt && !tt.fields.some(f => f.k === 'division')) tt.fields.push({ k: 'division', label: 'Helpdesk division', type: 'select', opts });
    const sg = CONFIG_META.find(x => x.key === 'supportGroups'); if (sg && !sg.fields.some(f => f.k === 'division')) sg.fields.push({ k: 'division', label: 'Helpdesk division (blank = both)', type: 'select', opts: [{ v: '', l: 'Both' }].concat(opts) });
  });

  /* ------------------------------------------------------------------ rules */
  const typeDiv = id => safe(() => { const t = Q.get('ticketTypes', id); return t.division || (t.code === 'FM' ? 'FM' : 'IT'); }, 'IT');
  const hdDiv = t => typeDiv(t && t.ticketTypeId);
  const userDivs = u => {
    u = u || (CU && CU.id);
    if (safe(() => hasPermission('DATA_ADMIN', u) || hasPermission('HD_DIV_ALL', u), false)) return ['IT', 'FM'];
    const it = safe(() => hasPermission('HD_DIV_IT', u), false), fm = safe(() => hasPermission('HD_DIV_FM', u), false);
    return it === fm ? ['IT', 'FM'] : it ? ['IT'] : ['FM'];
  };
  const KEY = () => 'spar_hddiv_' + (CU ? CU.id : '');
  const curDiv = () => { const mine = userDivs(); if (mine.length === 1) return mine[0]; let v = ''; try { v = localStorage.getItem(KEY()) || ''; } catch (e) { /* storage blocked */ } return mine.includes(v) ? v : 'IT'; };
  // Insight screens: IT, Maintenance or both together (remembered separately from the working screens; both by default)
  const KEYI = () => 'spar_hddiv_ins_' + (CU ? CU.id : '');
  const insightDiv = () => { const mine = userDivs(); if (mine.length === 1) return mine[0]; let v = ''; try { v = localStorage.getItem(KEYI()) || ''; } catch (e) { /* storage blocked */ } return ['IT', 'FM', 'ALL'].includes(v) ? v : 'ALL'; };
  const viewDiv = () => safe(() => INSIGHT.has(ROUTE.m), false) ? insightDiv() : curDiv();
  let strict = false;   // on division screens, only the selected division is listed

  const baseCanView = canViewTicket;
  canViewTicket = function (t, u) {
    if (!baseCanView.apply(this, arguments)) return false;
    const me = u || (CU && CU.id), d = hdDiv(t);
    const own = t.reporterUserId === me || t.technicianUserId === me;
    if (!own && !userDivs(me).includes(d)) return false;
    if (strict && (!u || u === (CU && CU.id))) { const v = viewDiv(); if (v !== 'ALL' && d !== v) return false; }
    return true;
  };

  const DIV_SCREENS = new Set(['hd-home', 'hd-dash', 'hd-my', 'hd-store', 'hd-region', 'hd-all', 'hd-queue', 'hd-remote', 'hd-jobcards', 'hd-analytics', 'hd-reports', 'hd-major']);
  const onDivScreen = () => DIV_SCREENS.has(ROUTE.m) || (ROUTE.m === 'ws' && ROUTE.p && ROUTE.p.g === 'Helpdesk');
  window.sparHdDiv = v => { try { localStorage.setItem(INSIGHT.has(ROUTE.m) ? KEYI() : KEY(), v); } catch (e) { /* storage blocked */ } render(); safe(() => renderNav()); };
  window.SPAR_HDDIV = { hdDiv, userDivs, curDiv, typeDiv, viewDiv: () => viewDiv(), viewLabel: () => DIVS[viewDiv()].l };

  function divBar() {
    const mine = userDivs(), cur = viewDiv(), insight = INSIGHT.has(ROUTE.m);
    const open = k => { const s = strict; strict = false; try { return Q.list('helpdeskTickets').filter(t => (k === 'ALL' || hdDiv(t) === k) && canViewTicket(t) && safe(() => tstOf(t).isOpen, false)).length; } finally { strict = s; } };
    if (mine.length === 1) return `<div class="hdd-bar one"><span class="hdd-pill on">${ic(DIVS[cur].i)}${esc(DIVS[cur].l)}</span></div>`;
    return `<div class="hdd-bar" role="tablist" aria-label="Helpdesk division">${(insight ? ['IT', 'FM', 'ALL'] : ['IT', 'FM']).map(k => { const n = open(k);
      return `<button type="button" role="tab" class="hdd-pill ${k === cur ? 'on' : ''}" aria-selected="${k === cur}" onclick="sparHdDiv('${k}')">${ic(DIVS[k].i)}${esc(DIVS[k].l)}${n ? `<span class="cnt">${n}</span>` : ''}</button>`; }).join('')}</div>`;
  }

  const baseRender = render;
  render = function () {
    const on = !!CU && onDivScreen();
    strict = on;
    let out;
    try { out = baseRender.apply(this, arguments); } finally { strict = false; }
    safe(() => {
      const c = document.getElementById('content'); if (!c) return;
      if (on && !c.querySelector('.hdd-bar')) {
        const anchor = c.querySelector('.page-h') || c.querySelector('.ws-head') || c.querySelector('.hx-hero') || c.firstElementChild;
        if (anchor) anchor.insertAdjacentHTML('afterend', divBar());
      }
      if (ROUTE.m === 'hd-ticket') {
        const t = Q.get('helpdeskTickets', ROUTE.p.id); if (!t) return;
        const d = hdDiv(t), b = c.querySelector('[onclick^="printJobSheet"]');
        if (b && d === 'FM') b.textContent = 'Print maintenance job card';
        const h = c.querySelector('.page-h h1'); if (h && !c.querySelector('.hdd-tag')) h.insertAdjacentHTML('afterend', `<span class="hdd-tag ${d}">${esc(DIVS[d].s)}</span>`);
      }
    });
    return out;
  };
  // lists rendered outside render() (e.g. the menu badges) stay unfiltered by the switch; the workspace runs inside render()

  /* ------------------------------------------------------------------ Report Issue: the parent ticket list follows the chosen category */
  if (VIEWS['hd-report']) {
    const baseReport = VIEWS['hd-report'];
    VIEWS['hd-report'] = function () {
      const html = baseReport.apply(this, arguments);
      if (!HDF) return html;
      const tpl = document.createElement('template'); tpl.innerHTML = html;
      const sel = tpl.content.querySelector('select#rpParent'); if (!sel) return html;
      const chosen = HDF.areaPicked || HDF.issuePicked || HDF.kind !== 'STORE';
      const d = typeDiv(HDF.ticketTypeId);
      [...sel.options].forEach(o => { if (!o.value) return; const t = Q.get('helpdeskTickets', o.value); if (!chosen || !t || hdDiv(t) !== d) o.remove(); });
      if (sel.options[0]) sel.options[0].textContent = chosen ? (sel.options.length > 1 ? 'None' : `No open ${DIVS[d].s.toLowerCase()} tickets`) : 'Choose the issue category first';
      const lab = tpl.content.querySelector('label[for="rpParent"]'); if (lab && chosen) lab.textContent = `Related parent ticket (${DIVS[d].s} only)`;
      return tpl.innerHTML;
    };
  }

  /* ------------------------------------------------------------------ assignment: groups and technicians of the ticket's division */
  const groupDiv = g => safe(() => Q.get('supportGroups', g).division || '', '');
  // does this person handle the issue type in this group? (no issue types ticked = every issue type of the group)
  const handles = (u, gid, sub) => Q.active('technicianAssignments', x => x.userId === u && (!gid || x.supportGroupId === gid))
    .some(x => !sub || !(x.issueTypeIds || []).length || x.issueTypeIds.includes(sub));
  const techOk = (u, d, sub) => {
    if (!userDivs(u).includes(d)) return false;
    const as = Q.active('technicianAssignments', x => x.userId === u && ['', d].includes(groupDiv(x.supportGroupId)));
    if (!as.length) return !Q.active('technicianAssignments', x => x.userId === u).some(x => groupDiv(x.supportGroupId));
    return !sub || as.some(x => !(x.issueTypeIds || []).length || x.issueTypeIds.includes(sub));
  };
  // new-ticket alerts and automatic assignment go to the group's members in the ticket's division who handle its issue type
  let CTX = null;
  if (typeof groupUsers === 'function') {
    const baseGU = groupUsers;
    groupUsers = function (gid) {
      let us = baseGU.apply(this, arguments);
      const gd = groupDiv(gid); if (gd) us = us.filter(u => userDivs(u).includes(gd));
      if (CTX && CTX.sub) { const skilled = us.filter(u => handles(u, gid, CTX.sub)); if (skilled.length) us = skilled; }
      return us;
    };
  }
  safe(() => {
    const a = ACTIONS['hd.createTicket']; if (!a || a.__div) return;
    const local = a.local;
    a.local = function (p) { CTX = { sub: p && p.subcategoryId }; try { return local.apply(this, arguments); } finally { CTX = null; } };
    a.__div = true;
  });
  if (typeof formModal === 'function') {
    const baseForm = formModal;
    formModal = function (o) {
      safe(() => {
        // the ticket on screen – or the one a list opened the window for (window.SPAR_HD_CTX, set by the work queue in spar-hdws.js)
        const tid = window.SPAR_HD_CTX || (ROUTE.m === 'hd-ticket' ? ROUTE.p.id : null), t = tid && Q.get('helpdeskTickets', tid); if (!t || !o || !Array.isArray(o.fields)) return;
        const d = hdDiv(t);
        o.fields = o.fields.map(f => {
          if (!f || !Array.isArray(f.opts)) return f;
          if (f.k === 'supportGroupId') return Object.assign({}, f, { opts: f.opts.filter(x => !x.v || ['', d].includes(groupDiv(x.v))) });
          if (f.k === 'technicianUserId') return Object.assign({}, f, { opts: f.opts.filter(x => !x.v || techOk(x.v, d, t.subcategoryId)) });
          return f;
        });
      });
      return baseForm.apply(this, arguments);
    };
  }

  /* ------------------------------------------------------------------ job card print */
  if (typeof printJobSheet === 'function' && typeof printDoc === 'function') {
    let fmPrint = null;
    const baseDoc = printDoc;
    printDoc = function (title, html) {
      if (fmPrint) {
        const t = fmPrint, line = l => `<tr><td style="border:1px solid #bbb;padding:4px;width:28%;font-size:12px"><b>${l}</b></td><td style="border:1px solid #bbb;padding:4px;height:34px"></td></tr>`;
        title = String(title).replace('Job sheet', 'Maintenance job card');
        html = String(html).replace('IT job sheet', 'Maintenance job card').replace('IT verification', 'Maintenance supervisor')
          .replace(/(<table style="width:100%;font-size:12px;margin-top:24px">)/, `<div style="font-size:12px;font-weight:bold;margin:10px 0 4px">Work record (${esc(Q.nm('ticketCategories', t.categoryId))}${t.subcategoryId ? ' › ' + esc(Q.nm('ticketSubcategories', t.subcategoryId)) : ''})</div>
            <table style="width:100%;border-collapse:collapse">${['Time in / time out', 'Fault found', 'Work done', 'Materials and spare parts used', 'Contractor / supplier (if any)', 'Store remarks'].map(line).join('')}</table>$1`);
      }
      return baseDoc.call(this, title, html);
    };
    const baseSheet = printJobSheet;
    printJobSheet = function (tid) {
      const t = Q.get('helpdeskTickets', tid);
      fmPrint = t && hdDiv(t) === 'FM' ? t : null;
      try { return baseSheet.apply(this, arguments); } finally { fmPrint = null; }
    };
  }

  const css = document.createElement('style');
  css.textContent = `.hdd-bar{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}
  .hdd-pill{display:inline-flex;align-items:center;gap:8px;padding:9px 16px;border-radius:999px;border:1.5px solid var(--line);background:var(--panel);color:inherit;font:inherit;font-weight:600;cursor:pointer}
  .hdd-pill svg{width:18px;height:18px}.hdd-pill.on{border-color:var(--green);background:var(--green-l);color:var(--green-d,var(--green))}
  .hdd-bar.one .hdd-pill{cursor:default}
  .hdd-pill .cnt{background:var(--brand-red,#E4253A);color:#fff;border-radius:9px;font-size:11px;padding:0 6px;line-height:18px}
  .hdd-tag{display:inline-block;margin:4px 0 0;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:700;background:var(--green-l);color:var(--green-d,var(--green))}
  .hdd-tag.FM{background:#FFF1D6;color:#8A5A00}`;
  document.head.appendChild(css);
})();
