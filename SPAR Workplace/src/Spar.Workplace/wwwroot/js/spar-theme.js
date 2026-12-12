/* SPAR Workplace – appearance and theme, and the large search window (loaded after spar-lang.js).
   - Search: a "Search" button in the top bar (Ctrl+K) opens a large window over a frosted background; it uses the
     existing search box and results (globalSearch), moved into the window.
   - Theme: Administration › Appearance and theme (CONFIG_EDIT_ALL) saves DB.settings.uiTheme for everyone; the look
     is applied by js/theme-core.js and styled in css/spar-theme.css. Light/dark: a person's own choice (moon button)
     wins; otherwise the administrator's choice. */
(function () {
  'use strict';
  const T = window.SparTheme; if (!T) return;
  const KEY = T.cacheKey || 'spar.theme';

  /* ---------------------------------------------------------------- the animated store scene (our own drawing)
     A till goes red, the cashier waves for help, an IT technician walks in, fixes it (sparks), the screen turns
     green and the technician leaves; customers wait in the queue. 24-second loop, CSS only (css/spar-theme.css). */
  const SCENE = `<svg viewBox="0 0 1600 320" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
    <g class="ln soft"><path d="M0 300H1600"/><path d="M120 40h120M420 30h90M1240 36h140"/><path d="M180 40v14M455 30v12M1310 36v14"/></g>
    <g class="drift"><rect class="ln soft" x="300" y="70" width="14" height="14" rx="3"/><circle class="ln soft" cx="1460" cy="90" r="6"/></g>
    <g class="drift d2"><rect class="ln soft" x="560" y="96" width="10" height="10" rx="2"/><circle class="ln soft" cx="1180" cy="70" r="4"/></g>
    <g class="ln"><path d="M60 300V140h340v160"/><path d="M60 190h340M60 245h340"/>
      <rect x="80" y="155" width="34" height="35" rx="3"/><rect x="124" y="165" width="26" height="25" rx="3"/><rect x="160" y="150" width="40" height="40" rx="3"/><rect x="214" y="160" width="30" height="30" rx="3"/><rect x="256" y="152" width="44" height="38" rx="3"/><rect x="312" y="162" width="28" height="28" rx="3"/><rect x="350" y="156" width="34" height="34" rx="3"/>
      <rect x="84" y="208" width="30" height="37" rx="3"/><rect x="126" y="214" width="44" height="31" rx="3"/><rect x="182" y="206" width="32" height="39" rx="3"/><rect x="226" y="216" width="38" height="29" rx="3"/><rect x="276" y="208" width="30" height="37" rx="3"/><rect x="318" y="212" width="42" height="33" rx="3"/></g>
    <g class="ln"><path d="M640 300V214h380v86"/><path d="M630 214h400"/><rect x="740" y="146" width="96" height="62" rx="6"/><path d="M788 208v6M760 214h56"/></g>
    <rect class="scr-ok" x="748" y="154" width="80" height="46" rx="3"/><rect class="scr-bad" x="748" y="154" width="80" height="46" rx="3"/>
    <g class="ln"><circle cx="910" cy="130" r="17"/><path d="M910 147v60M884 214c0-22 12-34 26-34s26 12 26 34"/></g>
    <g class="hands ln"><path d="M892 176l-22-34M928 176l22-34"/></g>
    <g class="stress ln"><path d="M888 100l-8-10M910 94v-12M932 100l8-10"/></g>
    <g class="breathe ln"><circle cx="1120" cy="200" r="15"/><path d="M1104 300v-62c0-14 7-22 16-22s16 8 16 22v62"/></g>
    <g class="breathe d2 ln"><circle cx="1200" cy="196" r="15"/><path d="M1184 300v-64c0-14 7-22 16-22s16 8 16 22v64"/><path class="watch" d="M1214 244l18-10"/></g>
    <g class="breathe d3 ln"><circle cx="1280" cy="204" r="14"/><path d="M1265 300v-58c0-13 7-20 15-20s15 7 15 20v58"/></g>
    <g class="tech"><g class="ln"><circle cx="1010" cy="160" r="16"/><path d="M996 150h28" /><path d="M1010 176v58"/><path d="M1010 192l26 22"/></g>
      <path class="ln leg-a" d="M1010 234l-12 66"/><path class="ln leg-b" d="M1010 234l12 66"/>
      <g class="tool ln"><path d="M1010 192l-44-8"/><path d="M962 178l-10 6 6 6"/></g></g>
    <g class="spark ln"><path d="M842 150l10-10M846 166h14M840 138l4-12"/></g>
  </svg>`;
  function syncScene() {
    const on = document.documentElement.dataset.wall === 'scene';
    let el = document.getElementById('sparScene');
    if (on && !el && document.body) { el = document.createElement('div'); el.id = 'sparScene'; el.innerHTML = SCENE; document.body.insertBefore(el, document.body.firstChild); }
    if (!on && el) el.remove();
  }
  const baseApply = T.apply; T.apply = function () { const o = baseApply.apply(this, arguments); try { syncScene(); } catch (e) { /* decoration only */ } return o; };
  syncScene();
  // SPAR Workplace's own recommended look (until an administrator saves another one)
  const CORP_DEF = { style: 'obsidian', glass: 'light', wallpaper: 'plain', mode: 'dark', radius: 'round', text: 'normal', topbar: 'compact' };
  // a device that has never signed in shows the recommended look on the sign-in page too
  try { if (!T.cached(KEY)) T.apply(CORP_DEF, KEY); } catch (e) { /* keep the default */ }

  /* ---------------------------------------------------------------- sign-in page (Store night look)
     Adds a greeting, feature chips and a "secure access" line; the form, its ids and the elements the branding
     settings change (.login-brand h1 / div > p / > p.small, .login-form > h2 / > p.muted) stay as they are. */
  const LG_ICON = {
    people: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.6c1.9.6 3.2 2.4 3.5 5.4"/></svg>',
    asset: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
    help: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5h16v11H9l-5 4z"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.4"/><path d="M12 15.5v.01"/></svg>',
    lock: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  };
  function dressLogin() {
    const el = document.getElementById('login'); if (!el || el.classList.contains('hidden')) return;
    const brand = el.querySelector('.login-brand'), form = el.querySelector('.login-form');
    if (brand && !brand.querySelector('.lg-feats') && el.querySelector('#pwForm')) {
      const txt = brand.querySelector('h1'); const box = txt && txt.parentElement;
      if (box && !box.querySelector('.lg-eye')) box.insertAdjacentHTML('afterbegin', '<span class="lg-eye">IT · Assets · Helpdesk</span>');
      if (box) box.insertAdjacentHTML('beforeend', `<ul class="lg-feats"><li>${LG_ICON.people}<span>People and system access</span></li><li>${LG_ICON.asset}<span>Assets, licences and repairs</span></li><li>${LG_ICON.help}<span>Store helpdesk and support</span></li></ul>`);
      brand.insertAdjacentHTML('beforeend', `<div class="lg-foot">${LG_ICON.lock}<span>Secure access for SPAR staff. Every sign-in is recorded.</span></div>`);
    }
    if (form && !form.querySelector('.lg-greet') && el.querySelector('#pwForm')) {
      const h = new Date().getHours();
      form.insertAdjacentHTML('afterbegin', `<div class="lg-greet">${h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'} · ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</div>`);
    }
    el.classList.add('lg-ready');
  }
  if (typeof renderLogin === 'function') {
    const baseLogin = renderLogin;
    renderLogin = function () { const r = baseLogin.apply(this, arguments); try { dressLogin(); } catch (e) { console.error(e); } return r; };
    if (document.querySelector('#login:not(.hidden) #pwForm')) dressLogin();
  }

  /* ---------------------------------------------------------------- theme */
  function applyTheme(t) {
    const o = T.apply(t, KEY); lastApplied = JSON.stringify(o);
    const own = typeof lsGet === 'function' && typeof THEME_KEY !== 'undefined' ? lsGet(THEME_KEY) : null;
    if (!own || o.style === 'obsidian') { if (o.mode === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', o.mode); }
    return o;
  }
  const saved = () => (typeof DB !== 'undefined' && DB && DB.settings && DB.settings.uiTheme) || CORP_DEF;
  // one-time switch of the whole system to the Store night look (runs when a data administrator signs in);
  // an administrator can still pick any other look afterwards in Appearance and theme
  if (typeof migrateAll === 'function') {
    const baseMigrate = migrateAll;
    migrateAll = function (d) {
      d = baseMigrate(d);
      try { d.settings.seeds = d.settings.seeds || {}; if (!d.settings.seeds.storeLook1) { d.settings.uiTheme = Object.assign({}, d.settings.uiTheme || {}, { style: 'store', wallpaper: 'scene', mode: 'dark' }); d.settings.seeds.storeLook1 = today(); }
        // 3.15: one-time move to the SPAR Workplace look (light or dark follows each device); Appearance and theme can switch back
        if (!d.settings.seeds.workplaceLook1) { d.settings.uiTheme = Object.assign({}, d.settings.uiTheme || {}, { style: 'workplace', wallpaper: 'plain', mode: 'auto', glass: 'light' }); d.settings.seeds.workplaceLook1 = today(); }
        // 3.16: one-time move to the Electric Obsidian look; Appearance and theme can switch back to SPAR Workplace
        if (!d.settings.seeds.obsidianLook1) { d.settings.uiTheme = Object.assign({}, d.settings.uiTheme || {}, { style: 'obsidian', wallpaper: 'plain', mode: 'dark', glass: 'light' }); d.settings.seeds.obsidianLook1 = today(); } } catch (e) { console.error(e); }
      return d;
    };
  }
  let previewing = false, lastApplied = '';
  // real time: other people's changes arrive every few seconds (server-adapter poll → renderNav); a new look is
  // applied at once, without reloading the page
  const baseNav = renderNav;
  renderNav = function () {
    const r = baseNav.apply(this, arguments);
    try { const now = JSON.stringify(T.norm(saved())); if (!previewing && now !== lastApplied) { lastApplied = now; applyTheme(saved()); } } catch (e) { console.error(e); }
    return r;
  };
  const baseChrome = renderChrome;
  renderChrome = function () { baseChrome.apply(this, arguments); try { if (!previewing) applyTheme(saved()); placeSearch(); } catch (e) { console.error(e); } };

  MODULES.push({ k: 'appearance', l: 'Appearance and theme', i: 'settings', p: ['CONFIG_EDIT_ALL'], g: 'Administration' });
  if (typeof sortModules === 'function') sortModules();
  VIEWS.appearance = () => pageHead('Appearance and theme', 'The look of the system for everyone. Changes show here at once as a preview; Save applies them for all users.') +
    `<div class="panel"><div class="pb" id="thBox">${T.formHtml(saved(), 'onchange="sparThemePreview()"')}
      <div class="actions" style="margin-top:14px"><button class="btn pri" onclick="sparThemeSave()">Save for everyone</button><button class="btn" onclick="sparThemeUndo()">Undo preview</button><button class="btn" onclick="sparThemeDefault()">Recommended settings</button></div>
      <p class="small muted" style="margin-bottom:0">Light or dark is the starting choice – each person can still switch with the moon button in the top bar. "Light" glass is kinder to older PCs and phones.</p></div></div>`;
  window.sparThemePreview = () => { previewing = true; const b = document.getElementById('thBox'); if (b) { const o = T.read(b); T.apply(o); const own = lsGet(THEME_KEY); if (!own) { if (o.mode === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', o.mode); } } };
  window.sparThemeUndo = () => { previewing = false; applyTheme(saved()); render(); };
  window.sparThemeDefault = () => { const b = document.getElementById('thBox'); b.querySelectorAll('input[type=radio]').forEach(r => { r.checked = CORP_DEF[r.name.slice(3)] === r.value; }); sparThemePreview(); };
  window.sparThemeSave = () => {
    const b = document.getElementById('thBox'); const o = T.read(b);
    DB.settings.uiTheme = o; previewing = false;
    audit('CONFIG_UPDATED', 'Settings', 'uiTheme', JSON.stringify(o));
    applyTheme(o); commit('Saved. Everyone sees the new look the next time a page opens.');
  };

  /* ---------------------------------------------------------------- search window */
  let overlay = null, button = null;
  function placeSearch() {
    const box = document.getElementById('searchBox'), tb = document.querySelector('.topbar');
    if (!box || !tb) return;
    if (!overlay) {
      overlay = document.createElement('div'); overlay.id = 'searchOverlay';
      overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-label', 'Search');
      overlay.innerHTML = `<div class="so-panel"><div class="so-slot"></div><div class="so-hint"><span>People, assets, tickets, SIMs, accounts and screens</span><span><kbd>Enter</kbd> opens the first result · <kbd>Esc</kbd> closes</span></div></div>`;
      document.body.appendChild(overlay);
      overlay.addEventListener('click', e => { if (e.target === overlay) closeSearch(); else if (e.target.closest('#gsearchRes button')) setTimeout(closeSearch, 0); });
    }
    if (!button) {
      button = document.createElement('button'); button.type = 'button'; button.id = 'searchOpen'; button.className = 'so-btn';
      button.setAttribute('aria-label', 'Search'); button.setAttribute('aria-haspopup', 'dialog');
      button.innerHTML = `${ic('search')}<span class="so-l">Search</span><kbd data-no-i18n>Ctrl K</kbd>`;
      button.onclick = e => { e.stopPropagation(); openSearch(); };
    }
    if (box.parentElement !== overlay.querySelector('.so-slot')) { box.before(button); overlay.querySelector('.so-slot').appendChild(box); }
    else if (!button.isConnected) { const anchor = document.getElementById('locBox') || document.getElementById('helpBtn'); if (anchor) anchor.before(button); else tb.appendChild(button); }
  }
  function openSearch() {
    if (!overlay) placeSearch(); if (!overlay) return;
    overlay.classList.add('open'); document.body.classList.add('so-on');
    const i = document.getElementById('gsearch'); if (i) { i.setAttribute('placeholder', i.getAttribute('placeholder') || 'Search'); setTimeout(() => { i.focus(); i.select(); if (i.value.trim().length >= 2) globalSearch(i.value); }, 20); }
  }
  function closeSearch() {
    if (!overlay || !overlay.classList.contains('open')) return;
    overlay.classList.remove('open'); document.body.classList.remove('so-on');
    const r = document.getElementById('gsearchRes'); if (r) r.classList.add('hidden');
    const i = document.getElementById('gsearch'); if (i) i.blur();
    if (button) button.focus({ preventScroll: true });
  }
  window.sparOpenSearch = openSearch; window.sparCloseSearch = closeSearch;
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && typeof CU !== 'undefined' && CU) { e.preventDefault(); openSearch(); return; }
    if (overlay && overlay.classList.contains('open')) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSearch(); }
      else if (e.key === 'Enter' && e.target.id === 'gsearch') { const first = document.querySelector('#gsearchRes:not(.hidden) button'); if (first) { e.preventDefault(); first.click(); closeSearch(); } }
    }
  }, true);
  const baseGo = go;
  go = function () {
    closeSearch();
    if (previewing && arguments[0] !== 'appearance') { previewing = false; applyTheme(saved()); }
    return baseGo.apply(this, arguments);
  };
  if (typeof CU !== 'undefined' && CU) { try { applyTheme(saved()); placeSearch(); } catch (e) { /* first render comes later */ } }
})();
