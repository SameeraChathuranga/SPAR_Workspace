/* SPAR Workplace – UX step 2: a web address for every screen and record (2026-12-06). Loaded after spar-ux.js.
   • Every screen writes its address into the browser: #/<screen>?id=…&tab=…  (e.g. #/hd-ticket?id=TKT-…, #/as-asset?id=…&tab=repairs)
     so the browser's Back / Forward buttons work, a page can be reloaded, bookmarked and its address copied from the address bar.
   • Opening an address (new tab, bookmark, link in an e-mail or chat) opens that screen – after sign-in if needed. The screen
     still checks the person's access and the server still filters the data, so a link never shows more than they may see.
   • Ctrl+Click / Cmd+Click / middle-click on a menu entry, tile, breadcrumb, button or table row that opens a screen opens it in
     a new tab. Right-click shows “Open in new tab” and “Copy link” (Shift+right-click keeps the browser's own menu).
   • Search words (q) are not written into the address, so names or NIC numbers typed into a search do not end up in the
     browser history. Pop-up windows (dialogs) are not part of the address. */
(function () {
  'use strict';
  if (typeof go !== 'function' || typeof MODULES === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const SKIP = new Set(['q']);

  /* ------------------------------------------------------------------ address <-> route */
  function hrefOf(m, p) {
    const qs = new URLSearchParams();
    Object.entries(p || {}).forEach(([k, v]) => { if (SKIP.has(k) || v == null || v === '' || typeof v === 'object' || typeof v === 'function') return; qs.set(k, String(v)); });
    const s = qs.toString();
    return '#/' + encodeURIComponent(m) + (s ? '?' + s : '');
  }
  const urlOf = (m, p) => location.href.split('#')[0] + hrefOf(m, p);
  function parse(hash) {
    const h = String(hash || '');
    if (!h.startsWith('#/')) return null;
    const [path, qs] = h.slice(2).split('?');
    const m = decodeURIComponent(path || ''); if (!m || !MODULES.some(x => x.k === m)) return null;
    const p = {}; new URLSearchParams(qs || '').forEach((v, k) => { if (!SKIP.has(k)) p[k] = v; });
    return { m, p };
  }
  const same = (a, b) => a && b && a.m === b.m && hrefOf(a.m, a.p) === hrefOf(b.m, b.p);

  /* ------------------------------------------------------------------ keep the address in step with the screen */
  let PENDING = parse(location.hash);   // the address the page was opened with – used after sign-in
  let fromPop = false;
  const titleOf = () => { if (ROUTE.m === 'dashboard') return 'Home'; const h = document.querySelector('#content .page-h h1, #content .ws-t h1'); return h ? h.textContent.trim() : safe(() => MODULES.find(x => x.k === ROUTE.m).l, ''); };
  function setTitle() {
    const t = titleOf(), test = document.getElementById('testSiteBar') ? '[TEST] ' : '';
    if (t) document.title = test + t + ' · SPAR Workplace';
  }
  const baseGo = go;
  go = function (m, p) {
    // first screen after sign-in (or after opening a link): go to the address the page was opened with
    if (PENDING && typeof CU !== 'undefined' && CU) {
      const t = PENDING; PENDING = null;
      const mod = MODULES.find(x => x.k === t.m);
      if (mod && safe(() => canSeeModule(mod), false) && (m === 'dashboard' || fromPop)) { m = t.m; p = t.p; }
    }
    const before = { m: ROUTE.m, p: Object.assign({}, ROUTE.p) };
    const r = baseGo.call(this, m, p);
    safe(() => {
      const now = { m: ROUTE.m, p: ROUTE.p };
      const href = hrefOf(now.m, now.p);
      if (location.hash === href || /^#go=/.test(location.hash)) { /* nothing to do – a phone notification link (#go=) is opened by spar-mobile.js */ }
      else if (fromPop || same(before, now) || !parse(location.hash)) history.replaceState(null, '', href);
      else history.pushState(null, '', href);
      setTitle();
    });
    return r;
  };
  window.addEventListener('popstate', () => {
    const t = parse(location.hash);
    if (t && (typeof CU === 'undefined' || !CU)) { PENDING = t; return; }   // address changed on the sign-in page: open it after sign-in
    if (!t || typeof CU === 'undefined' || !CU) return;
    if (same(t, ROUTE)) return;
    fromPop = true;
    try { go(t.m, t.p); } finally { fromPop = false; }
    // a screen that refused to leave (e.g. unsaved diagram) keeps its own address
    if (!same(t, ROUTE)) history.replaceState(null, '', hrefOf(ROUTE.m, ROUTE.p));
  });
  // the branding loader sets the general title a moment after start-up – put the page's own name back (one tab per record)
  safe(() => {
    const tEl = document.querySelector('title');
    if (tEl) new MutationObserver(() => { if (typeof CU !== 'undefined' && CU && !/ · SPAR Workplace$/.test(document.title) && document.querySelector('#content .page-h h1, #content .ws-t h1')) setTitle(); }).observe(tEl, { childList: true, characterData: true, subtree: true });
  });
  // the logo link becomes a real link too
  safe(() => { const a = document.querySelector('a.brandlink'); if (a) a.setAttribute('href', '#/dashboard'); });

  /* ------------------------------------------------------------------ which screen does an element open? */
  const KV = /([A-Za-z_$][\w$]*|"[^"]*"|'[^']*')\s*:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?|true|false)/g;
  function parseObj(src) {
    const body = src.trim().replace(/^\{|\}$/g, '').trim(); if (!body) return {};
    const out = {}; let used = 0, mt; KV.lastIndex = 0;
    while ((mt = KV.exec(body))) { const k = mt[1].replace(/^["']|["']$/g, ''); let v = mt[2]; if (/^["']/.test(v)) v = v.slice(1, -1).replace(/\\(.)/g, '$1'); out[k] = v; used += mt[0].length; }
    const rest = body.replace(KV, '').replace(/[\s,]/g, '');   // anything that is not a plain literal (e.g. this.value) → no link
    return rest ? null : out;
  }
  function routeOf(el) {
    for (let n = el, i = 0; n && n !== document.body && i < 6; n = n.parentElement, i++) {
      if (n.matches && n.matches('input,select,textarea,[contenteditable="true"]')) return null;
      if (n.tagName === 'A' && n.getAttribute('href') && !n.getAttribute('href').startsWith('#')) return null;   // real outside links keep the browser's behaviour
      const oc = n.getAttribute && n.getAttribute('onclick');
      if (!oc) continue;
      let mt = oc.match(/(?:^|[;\s(])go\(\s*'([\w-]+)'\s*(?:,\s*(\{[^}]*\}))?\s*\)/);
      if (mt) { const p = mt[2] ? parseObj(mt[2]) : {}; return p ? { m: mt[1], p } : null; }
      if (/sparWs\(this\.dataset\.g\)/.test(oc) && n.dataset.g) return { m: 'ws', p: { g: n.dataset.g } };
      mt = oc.match(/regOpenApp\('([^']+)'\)/); if (mt) return { m: 'registry', p: { app: mt[1] } };
      return null;   // opens a dialog or does something else – no address
    }
    return null;
  }
  const visible = r => { const mod = r && MODULES.find(x => x.k === r.m); return !!mod && safe(() => canSeeModule(mod), false); };

  /* ------------------------------------------------------------------ Ctrl+Click, middle-click, right-click */
  function openNew(r) { const w = window.open(urlOf(r.m, r.p), '_blank'); if (w) w.opener = null; }
  document.addEventListener('click', e => {
    if (!(e.ctrlKey || e.metaKey || e.shiftKey) || e.button !== 0) return;
    const r = routeOf(e.target); if (!r || !visible(r)) return;
    e.preventDefault(); e.stopImmediatePropagation(); openNew(r);
  }, true);
  document.addEventListener('auxclick', e => {
    if (e.button !== 1) return;
    const r = routeOf(e.target); if (!r || !visible(r)) return;
    e.preventDefault(); e.stopImmediatePropagation(); openNew(r);
  }, true);
  document.addEventListener('mousedown', e => { if (e.button === 1 && routeOf(e.target)) e.preventDefault(); }, true);   // no auto-scroll cursor

  let menu = null, menuRoute = null;
  function closeMenu() { if (menu) { menu.remove(); menu = null; menuRoute = null; } }
  function copy(text) {
    const done = () => toast('Link copied.');
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(done, () => fallback());
    fallback();
    function fallback() { const t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); done(); } catch (er) { toast('Copy the address from the browser bar instead.', 'warn'); } t.remove(); }
  }
  document.addEventListener('contextmenu', e => {
    closeMenu();
    if (e.shiftKey) return;
    const r = routeOf(e.target); if (!r || !visible(r)) return;
    e.preventDefault();
    menuRoute = r;
    menu = document.createElement('div'); menu.className = 'lk-menu'; menu.setAttribute('role', 'menu');
    menu.innerHTML = `<button type="button" role="menuitem" data-a="tab">Open in new tab</button><button type="button" role="menuitem" data-a="win">Open in new window</button><button type="button" role="menuitem" data-a="copy">Copy link</button><div class="lk-hint">Shift + right-click for the browser menu</div>`;
    document.body.appendChild(menu);
    const w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = Math.max(4, Math.min(e.clientX, innerWidth - w - 4)) + 'px';
    menu.style.top = Math.max(4, Math.min(e.clientY, innerHeight - h - 4)) + 'px';
    menu.querySelector('button').focus();
  });
  document.addEventListener('click', e => {
    if (!menu) return;
    const b = e.target.closest('.lk-menu button');
    if (b && menuRoute) {
      const r = menuRoute, url = urlOf(r.m, r.p);
      if (b.dataset.a === 'tab') openNew(r);
      else if (b.dataset.a === 'win') { const w = window.open(url, '_blank', 'noopener,width=1200,height=800'); if (w) w.opener = null; }
      else copy(url);
    }
    closeMenu();
  });
  document.addEventListener('keydown', e => {
    if (!menu) return;
    if (e.key === 'Escape') { closeMenu(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const items = [...menu.querySelectorAll('button')], i = items.indexOf(document.activeElement); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
  });
  window.addEventListener('scroll', closeMenu, true); window.addEventListener('resize', closeMenu); window.addEventListener('blur', closeMenu);

  const css = document.createElement('style');
  css.textContent = `.lk-menu{position:fixed;z-index:10000;min-width:200px;background:var(--card,var(--bg,#fff));color:var(--ink,inherit);border:1px solid var(--line);border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.3);padding:6px;display:flex;flex-direction:column}
  .lk-menu button{all:unset;cursor:pointer;padding:8px 10px;border-radius:6px;font-size:14px}
  .lk-menu button:hover,.lk-menu button:focus-visible{background:var(--hover,rgba(127,127,127,.15))}
  .lk-menu .lk-hint{font-size:11px;color:var(--muted);padding:6px 10px 2px;border-top:1px solid var(--line);margin-top:4px}`;
  document.head.appendChild(css);

  window.SPAR_LINKS = { hrefOf, urlOf, parse, routeOf };
})();
