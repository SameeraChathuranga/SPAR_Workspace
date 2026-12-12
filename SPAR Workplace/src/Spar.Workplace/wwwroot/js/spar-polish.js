/* SPAR Workplace – polish layer (3.15, 2026-12-08). Loaded last. Presentation only: no record, route or permission changes.
   • Long forms: a section bar at the top of any dialog with three or more sections (“1. Request  2. Quotations …”).
     Click a section to jump to it; a tick shows when its required fields are filled. Less scrolling, always know where you are.
   • Buttons: a short “working” state on the main button of a dialog while the click is being handled, so every press
     gives feedback.
   • Empty states: “Nothing found …” boxes get a quiet icon so an empty list reads as calm, not broken.
   • Tables (every list drawn by the shared table() helper): click a column heading to sort (again to reverse; numbers,
     dates and text each sort naturally), and lists of more than 50 rows are shown 50 at a time with a pager. The row
     filter, Excel export and printing still see every row.
   • Menu: on desktop the menu can be collapsed to icons only (button at the left of the top bar, remembered per device);
     hovering an icon shows its name. */
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  /* ------------------------------------------------------------------ tables: sorting and pages */
  const PAGE = 50;
  const cellVal = td => {
    const s = (td ? td.innerText || td.textContent : '').trim();
    const n = s.replace(/^(LKR|Rs\.?|USD)\s*/i, '').replace(/,/g, '');
    if (/^-?\d+(\.\d+)?\s*(%|h|days?|min)?$/i.test(n)) return { t: 0, v: parseFloat(n) };
    const d = /^\d{1,2} [A-Z][a-z]{2} \d{4}/.test(s) || /^\d{4}-\d{2}-\d{2}/.test(s) ? Date.parse(s.replace(/,/g, '')) : NaN;
    if (!isNaN(d)) return { t: 1, v: d };
    return { t: 2, v: s.toLowerCase() };
  };
  function repage(tbl, page) {
    const rows = [...tbl.tBodies[0].rows], vis = rows.filter(r => r.style.display !== 'none');
    let bar = tbl.parentElement.nextElementSibling; if (!(bar && bar.classList.contains('pl-pager'))) bar = null;
    if (vis.length <= PAGE) { rows.forEach(r => r.classList.remove('pl-off')); if (bar) bar.remove(); return; }
    const pages = Math.ceil(vis.length / PAGE); page = Math.max(0, Math.min(pages - 1, page || 0)); tbl.dataset.plPage = page;
    rows.forEach(r => r.classList.add('pl-off')); vis.slice(page * PAGE, page * PAGE + PAGE).forEach(r => r.classList.remove('pl-off'));
    if (!bar) { bar = document.createElement('div'); bar.className = 'pl-pager'; tbl.parentElement.after(bar); }
    bar.innerHTML = `<span class="small muted">${page * PAGE + 1}–${Math.min(vis.length, page * PAGE + PAGE)} of ${vis.length}</span>
      <button type="button" class="btn sm" data-p="${page - 1}" ${page ? '' : 'disabled'} aria-label="Previous page">‹ Previous</button>
      <span class="small">Page ${page + 1} of ${pages}</span>
      <button type="button" class="btn sm" data-p="${page + 1}" ${page < pages - 1 ? '' : 'disabled'} aria-label="Next page">Next ›</button>`;
    bar.onclick = e => { const b = e.target.closest('button[data-p]'); if (b && !b.disabled) { repage(tbl, +b.dataset.p); tbl.parentElement.scrollTop = 0; } };
  }
  function sortBy(tbl, i) {
    const th = tbl.tHead.rows[0].cells[i], dir = th.getAttribute('aria-sort') === 'ascending' ? -1 : 1;
    [...tbl.tHead.rows[0].cells].forEach(c => c.removeAttribute('aria-sort'));
    th.setAttribute('aria-sort', dir === 1 ? 'ascending' : 'descending');
    const body = tbl.tBodies[0], rows = [...body.rows].map((r, k) => ({ r, k, v: cellVal(r.cells[i]) }));
    rows.sort((a, b) => a.v.t !== b.v.t ? a.v.t - b.v.t : (a.v.v < b.v.v ? -dir : a.v.v > b.v.v ? dir : a.k - b.k));
    rows.forEach(x => body.appendChild(x.r));
    repage(tbl, 0);
  }
  function tables() {
    document.querySelectorAll('#content .tbl-wrap > table.t:not([data-pl]), .modal .tbl-wrap > table.t:not([data-pl])').forEach(tbl => {
      tbl.dataset.pl = '1'; if (!tbl.tHead || !tbl.tBodies[0]) return;
      [...tbl.tHead.rows[0].cells].forEach((th, i) => {
        if (!th.textContent.trim() || th.querySelector('input,button')) return;
        th.classList.add('pl-sort'); th.tabIndex = 0; th.title = 'Sort by ' + th.textContent.trim();
        th.addEventListener('click', () => sortBy(tbl, i));
        th.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sortBy(tbl, i); } });
      });
      repage(tbl, 0);
    });
  }
  if (typeof filterTable === 'function') {
    const baseFilter = filterTable;
    filterTable = function (tid) { const r = baseFilter.apply(this, arguments); const t = document.getElementById(tid); if (t && t.dataset.pl) repage(t, 0); return r; };
  }

  /* ------------------------------------------------------------------ menu: the SPAR logo at the top (desktop, SPAR Workplace) */
  function sideLogo() {
    const sb = document.getElementById('sidebar'), lf = document.getElementById('logoFull'), lm = document.getElementById('logoMini');
    if (!sb || !lf || !lf.getAttribute('src')) return;
    let box = sb.querySelector(':scope > .pl-sblogo');
    if (!box) { box = document.createElement('a'); box.className = 'pl-sblogo'; box.href = '#'; box.setAttribute('aria-label', 'SPAR – go to Home'); box.setAttribute('onclick', "go('dashboard');return false"); box.innerHTML = '<img class="f" alt="SPAR"><img class="m" alt="">'; sb.insertBefore(box, sb.firstChild); }
    const f = box.querySelector('img.f'), m = box.querySelector('img.m');
    if (f.getAttribute('src') !== lf.getAttribute('src')) f.src = lf.getAttribute('src');
    if (lm && lm.getAttribute('src') && m.getAttribute('src') !== lm.getAttribute('src')) m.src = lm.getAttribute('src');
  }

  if (typeof renderNav === 'function') { const baseNav = renderNav; renderNav = function () { const r = baseNav.apply(this, arguments); safe(sideLogo); return r; }; }

  /* ------------------------------------------------------------------ menu: collapse to icons (desktop) */
  const NKEY = 'sparNavMini';
  const setMini = on => { document.documentElement.classList.toggle('nav-mini', on); try { localStorage.setItem(NKEY, on ? '1' : ''); } catch (e) { /* not kept */ }
    const b = document.getElementById('plNavBtn'); if (b) { b.setAttribute('aria-pressed', String(on)); b.title = on ? 'Show the full menu' : 'Collapse the menu to icons'; b.setAttribute('aria-label', b.title); } };
  window.sparNavMini = () => setMini(!document.documentElement.classList.contains('nav-mini'));
  function navButton() {
    const tb = document.querySelector('.topbar'); if (!tb || document.getElementById('plNavBtn')) return;
    const b = document.createElement('button'); b.type = 'button'; b.id = 'plNavBtn'; b.className = 'icon-btn'; b.setAttribute('onclick', 'sparNavMini()');
    b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>';
    tb.insertBefore(b, tb.firstChild);
    setMini(safe(() => localStorage.getItem(NKEY) === '1', false));
  }
  if (typeof document === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const escH = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ------------------------------------------------------------------ long forms: section bar */
  const filled = el => {
    if (el.type === 'checkbox' || el.type === 'radio') { const n = el.name; return n ? !!el.form && !!safe(() => el.closest('.fset').querySelector(`input[name="${CSS.escape(n)}"]:checked`), null) : el.checked; }
    return String(el.value || '').trim() !== '';
  };
  function sectionDone(sec) {
    const req = [...sec.querySelectorAll('input[required],select[required],textarea[required],[aria-required="true"]')].filter(e => !e.disabled && e.offsetParent !== null);
    return req.length ? req.every(filled) : null;   // null = nothing required in this section
  }
  function buildBar(body) {
    const secs = [...body.querySelectorAll('.fset')].filter(s => s.querySelector(':scope > legend') && s.offsetParent !== null);
    let bar = body.querySelector(':scope > .pl-secbar');
    if (secs.length < 3) { if (bar) bar.remove(); return; }
    if (!bar) { bar = document.createElement('nav'); bar.className = 'pl-secbar'; bar.setAttribute('aria-label', 'Sections of this form'); body.insertBefore(bar, body.firstChild); }
    bar.innerHTML = secs.map((s, i) => { const d = sectionDone(s), t = (s.querySelector(':scope > legend').textContent || '').trim();
      return `<button type="button" class="pl-chip${d === true ? ' done' : ''}" data-i="${i}" title="${escH(t)}"><span class="pl-dot" aria-hidden="true">${d === true ? '✓' : i + 1}</span><span class="pl-t">${escH(t.replace(/^[A-Z0-9]{1,3}\.\s*/, ''))}</span></button>`; }).join('');
    bar.onclick = e => { const b = e.target.closest('.pl-chip'); if (!b) return; const s = secs[+b.dataset.i]; if (!s) return;
      const top = s.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - bar.offsetHeight - 8;
      body.scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      const f = s.querySelector('input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled])'); if (f) setTimeout(() => safe(() => f.focus({ preventScroll: true })), 250); };
    // highlight the section in view
    const mark = () => { const top = body.getBoundingClientRect().top + bar.offsetHeight + 24; let cur = 0;
      secs.forEach((s, i) => { if (s.getBoundingClientRect().top <= top) cur = i; });
      bar.querySelectorAll('.pl-chip').forEach((b, i) => b.classList.toggle('cur', i === cur)); };
    body.onscroll = mark; mark();
  }
  const pending = new Set();
  const schedule = body => { pending.add(body); if (pending.size === 1) requestAnimationFrame(() => { pending.forEach(b => safe(() => buildBar(b))); pending.clear(); }); };
  const bodies = () => document.querySelectorAll('.modal .modal-b, .modal .modal-body');
  new MutationObserver(muts => {
    if (muts.some(m => m.target.closest && m.target.closest('.pl-secbar'))) return;
    bodies().forEach(b => { if (!b.dataset.plSeen) { b.dataset.plSeen = '1'; b.addEventListener('input', () => schedule(b)); b.addEventListener('change', () => schedule(b)); } schedule(b); });
  }).observe(document.body, { childList: true, subtree: true });

  /* ------------------------------------------------------------------ button feedback */
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('.modal .btn.pri, .page-h .btn.pri'); if (!b || b.classList.contains('pl-busy')) return;
    b.classList.add('pl-busy'); setTimeout(() => b.classList.remove('pl-busy'), 600);
  }, true);

  /* ------------------------------------------------------------------ SPAR portal pattern: icon tiles and the Home banner */
  const P = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const IC = {
    check: P('<path d="M20 6 9 17l-5-5"/>'), list: P('<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>'),
    inbox: P('<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>'),
    doc: P('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>'),
    box: P('<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>'), wrench: P('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>'),
    clock: P('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'), alert: P('<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>'),
    people: P('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .6 3.2 2.4 3.5 5.5"/>'),
    key: P('<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>'), money: P('<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>'),
    chart: P('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'), shield: P('<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>')
  };
  // use the platform's Lucide set (js/spar-icons.js) when it is loaded
  if (window.SPAR_IC) Object.entries({ check: 'check', list: 'list', inbox: 'inbox', doc: 'file', box: 'box', wrench: 'wrench', clock: 'clock', alert: 'alert', people: 'users', key: 'key', money: 'money', chart: 'chart', shield: 'shield' }).forEach(([k, n]) => { if (SPAR_IC[n]) IC[k] = P(SPAR_IC[n]); });
  const pick = l => {
    l = String(l || '').toLowerCase();
    if (/overdue|past|late|critical|expired|breach|attention|fault|alert/.test(l)) return ['alert', 'red'];
    if (/approv/.test(l)) return ['check', 'amber'];
    if (/task/.test(l)) return ['list', 'blue'];
    if (/ticket|incident|helpdesk|call/.test(l)) return ['inbox', 'violet'];
    if (/repair|maint|service|calibrat/.test(l)) return ['wrench', 'amber'];
    if (/warrant|licen|expir|due|ending|days|contract/.test(l)) return ['clock', 'amber'];
    if (/request|form|document|capex/.test(l)) return ['doc', 'blue'];
    if (/employee|people|staff|user|joiner|leaver|team|member/.test(l)) return ['people', 'blue'];
    if (/access|account|permission|role/.test(l)) return ['key', 'violet'];
    if (/cost|value|budget|lkr|amount|spend|invoice/.test(l)) return ['money', 'green'];
    if (/asset|item|device|stock|scale/.test(l)) return ['box', 'green'];
    if (/complete|closed|done|resolved|active/.test(l)) return ['check', 'green'];
    return ['chart', 'grey'];
  };
  // short explanations under the "My work" figures
  const SUB = [[/approv/i, 'Need your decision'], [/task/i, 'Assigned to you'], [/ticket/i, 'Reported by you, not closed'], [/request/i, 'Submitted, not finished']];
  // "What do you want to do?" – shown only for screens the person can open
  const TODO = [
    ['hd-report', 'Report an issue', 'IT or maintenance problem at your store or office', 'alert'],
    ['approvals', 'Approvals', 'Requests and forms waiting for your decision', 'check'],
    ['eforms', 'Business requests', 'CAPEX, purchases and other request forms', 'doc'],
    ['hd-my', 'My tickets', 'Follow up on the issues you reported', 'inbox'],
    ['as-register', 'Asset register', 'Find any asset, its repairs, costs and history', 'box'],
    ['directory', 'Phone directory', 'Find a colleague, extension or store contact', 'people']
  ];
  const modOk = k => safe(() => { const m = MODULES.find(x => x.k === k); return !!m && canSeeModule(m); }, false);
  const roleOf = () => safe(() => nm('designations', currentEmployment(CU.employeeMasterId).designationId), '') || '';
  function decorate() {
    if (document.documentElement.dataset.ui !== 'workplace') return;
    document.querySelectorAll('#content .cards > .card:not(.wp-ic)').forEach(c => {
      const l = c.querySelector(':scope > .l'), n = c.querySelector(':scope > .n'); if (!l || !n) return;
      const [k, tone] = pick(l.textContent); c.classList.add('wp-ic'); if (tone === 'amber' || tone === 'red') c.classList.add('wp-red');
      c.insertAdjacentHTML('afterbegin', `<span class="wp-tile ${tone}">${IC[k]}</span>`);
      if (c.closest('.ux-cards')) { const s = SUB.find(x => x[0].test(l.textContent)); if (s) l.insertAdjacentHTML('afterend', `<span class="wp-sub">${escH(s[1])}</span>`); }
    });
    // Home. "Brand colours" background: large welcome heading with role and date, pill shortcuts, "What do you want to do?".
    // Standard ("Plain"): the SPAR portal pattern – green greeting banner with figure chips, then quick-action cards.
    const h = typeof ROUTE !== 'undefined' && ROUTE.m === 'dashboard' && document.querySelector('#content > .page-h');
    if (h && !h.classList.contains('wp-welcome') && !h.classList.contains('wp-hero')) {
      const glass = document.documentElement.dataset.wall === 'brand';
      const acts = TODO.filter(a => modOk(a[0]));
      const actHtml = (cls) => `<h2 class="wp-todo-h">What do you want to do?</h2><div class="wp-todo ${cls || ''}">${acts.map(a =>
        `<button type="button" class="wp-act${a[3] === 'alert' ? ' t-red' : ''}" onclick="go('${a[0]}')"><span class="wp-ai">${IC[a[3]]}</span><span class="wp-at"><b>${escH(a[1])}</b><span>${escH(a[2])}</span></span></button>`).join('')}</div>`;
      if (!glass) {
        h.classList.add('wp-hero');
        const h1 = h.querySelector('h1'), role = roleOf(), loc = safe(() => nm('locations', currentEmployment(CU.employeeMasterId).locationId), '');
        if (h1) h1.insertAdjacentHTML('afterend', `<div class="wp-meta">${role ? `<b>${IC.people.replace('<svg', '<svg width="16" height="16"')}${escH(role)}</b><span aria-hidden="true">·</span>` : ''}${loc ? `<span>${escH(loc)}</span><span aria-hidden="true">·</span>` : ''}<span>${escH(new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</span></div>`);
        const src = [...document.querySelectorAll('#content .ux-cards > .card[onclick]')].slice(0, 3);
        if (src.length) {
          const box = document.createElement('div'); box.className = 'wp-chips';
          src.forEach(c => { const b = document.createElement('button'); b.type = 'button'; b.className = 'wp-chip'; b.setAttribute('onclick', c.getAttribute('onclick'));
            b.innerHTML = `${IC[pick(c.querySelector('.l').textContent)[0]].replace('<svg', '<svg width="16" height="16"')}<b>${escH(c.querySelector('.n').textContent)}</b>${escH(c.querySelector('.l').textContent.toLowerCase())}`; box.appendChild(b); });
          (h.firstElementChild || h).appendChild(box);
        }
        if (acts.length && !document.querySelector('#content .wp-todo')) h.insertAdjacentHTML('afterend', actHtml());
        return;
      }
      h.classList.add('wp-welcome');
      const t = h.firstElementChild, role = roleOf();
      const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
      if (t) t.querySelector('h1') && t.querySelector('h1').insertAdjacentHTML('afterend', `<div class="wp-meta">${role ? `<b>${IC.people.replace('<svg', '<svg width="18" height="18"')}${escH(role)}</b><span aria-hidden="true">·</span>` : ''}<span>${escH(date)}</span></div>`);
      const pills = document.createElement('div'); pills.className = 'wp-pills';
      acts.slice(1, 4).forEach(a => { const b = document.createElement('button'); b.type = 'button'; b.className = 'wp-pill'; b.setAttribute('onclick', `go('${a[0]}')`); b.innerHTML = IC[a[3]] + escH(a[1]); pills.appendChild(b); });
      if (acts[0]) { const b = document.createElement('button'); b.type = 'button'; b.className = 'wp-pill pri'; b.setAttribute('onclick', `go('${acts[0][0]}')`); b.innerHTML = IC[acts[0][3]] + escH(acts[0][1]); pills.appendChild(b); }
      const old = h.querySelector(':scope > .actions'); if (old) { [...old.children].reverse().forEach(x => { const b = x.matches('.btn') ? x : x.querySelector(':scope > .btn'); if (b) b.classList.add('wp-pill'); pills.insertBefore(x, pills.firstChild); }); old.remove(); }
      h.appendChild(pills);
      const cards = document.querySelector('#content .ux-cards');
      if (cards && acts.length && !document.querySelector('#content .wp-todo')) cards.insertAdjacentHTML('afterend', actHtml());
    }
  }
  let decQ = false;
  const decSoon = () => { if (decQ) return; decQ = true; requestAnimationFrame(() => { decQ = false; safe(decorate); safe(tables); safe(navButton); safe(sideLogo); safe(() => document.querySelectorAll('#sidebar .nav-i:not([title])').forEach(n => { const t = n.querySelector(':scope > span:not(.cnt)'); if (t) n.title = t.textContent.trim(); })); }); };
  new MutationObserver(decSoon).observe(document.body, { childList: true, subtree: true });
  new MutationObserver(decSoon).observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui'] });

  /* ------------------------------------------------------------------ styles */
  const css = document.createElement('style');
  css.textContent = `
  .pl-secbar{position:sticky;top:-1px;z-index:5;display:flex;box-sizing:border-box;width:0;min-width:calc(100% + 8px);gap:6px;overflow-x:auto;scrollbar-width:none;margin:-4px -4px 10px;padding:8px 4px;background:var(--panel);border-bottom:1px solid var(--line)}
  .pl-secbar::-webkit-scrollbar{display:none}
  .pl-chip{flex:none;display:inline-flex;align-items:center;gap:6px;max-width:220px;border:1px solid var(--line);background:var(--panel);color:var(--muted);border-radius:999px;padding:4px 10px 4px 4px;font:inherit;font-size:12.5px;cursor:pointer;transition:background .12s,border-color .12s,color .12s}
  .pl-chip:hover{border-color:var(--green-m,var(--green));color:var(--ink)}
  .pl-chip.cur{border-color:var(--green);color:var(--ink);background:var(--green-l)}
  .pl-chip .pl-dot{width:20px;height:20px;border-radius:50%;display:grid;place-items:center;font-size:11px;font-weight:700;background:var(--nav-h);color:var(--muted);flex:none}
  .pl-chip.done .pl-dot{background:var(--green);color:#fff}
  .pl-chip .pl-t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .btn.pl-busy{opacity:.85;cursor:progress}
  .empty{display:flex;flex-direction:column;align-items:center;gap:8px}
  .empty::before{content:"";width:40px;height:40px;border-radius:50%;background:var(--nav-h) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%238A918D' stroke-width='1.8' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='6'/%3E%3Cpath d='m20 20-4.2-4.2'/%3E%3C/svg%3E") center/20px no-repeat}`;
  document.head.appendChild(css);
})();
