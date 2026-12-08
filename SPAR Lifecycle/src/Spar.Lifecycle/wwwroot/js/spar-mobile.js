/* SPAR Lifecycle – mobile app layer (loaded after spar-ui.js).
   On phones (up to 760 px wide) the system looks and works like an app: compact top bar with the page title and a
   search button, a bottom tab bar (Home, Tickets, Report, Approvals, Menu), the side menu as a full-height drawer,
   tables shown as cards, dialogs sliding up from the bottom, 16 px inputs (no zooming on iPhone) and bigger touch targets.
   Adds "Mobile app" (Help › Mobile app) with install steps and a QR code; the public page app.html does the same
   before signing in. The desktop layout is unchanged. */
(function () {
  'use strict';
  const PHONE = '(max-width: 760px)';
  const isPhone = () => matchMedia(PHONE).matches;
  const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  document.documentElement.classList.toggle('standalone', isStandalone());
  Object.assign(IC, {
    list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>', search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
    more: '<path d="M4 7h16M4 12h16M4 17h16"/>', share: '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13"/>',
    mobile: '<path d="M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2"/>', refresh: '<path d="M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0 1 14.8-3.4L23 10M1 14l4.7 4.4A9 9 0 0 0 20.5 15"/>',
  });

  const css = document.createElement('style');
  css.textContent = `
  #bnav,#mTitle,#mSearchBtn,.m-only{display:none}
  .get-app{display:flex;gap:10px;align-items:center;margin-top:18px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;text-decoration:none;color:var(--ink);background:var(--row,transparent)}
  .get-app svg{width:20px;height:20px;flex:none;color:var(--green)}.get-app:hover{border-color:var(--green)}
  html.standalone .no-standalone{display:none!important}
  .appi{max-width:980px}.appi-hero{display:flex;gap:14px;align-items:center;margin-bottom:12px}.appi-hero img{width:64px;height:64px;border-radius:16px;box-shadow:0 4px 14px rgba(0,0,0,.18);flex:none;background:#fff}
  .appi-hero h2{margin:0;font-size:20px}.appi-hero p{margin:2px 0 0;color:var(--muted)}.appi-cta{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}
  .appi-cta .btn{min-height:46px;padding:0 18px;font-size:15px}.appi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-bottom:12px}
  .appi-grid>.panel{margin:0}.appi-qr .pb{text-align:center}.appi-qr svg{max-width:100%;height:auto;border-radius:8px}
  .appi-steps{margin:0;padding-left:20px}.appi-steps li{margin:6px 0}.appi-feat{margin:0;padding-left:18px}.appi-feat li{margin:4px 0}
  @media ${PHONE}{
    html,body{-webkit-text-size-adjust:100%}
    body{overscroll-behavior-y:none}
    /* top bar: logo, page title, search, bell, account */
    .topbar{flex-wrap:wrap;height:auto;min-height:52px;padding:0 8px;gap:6px;row-gap:0}
    .topbar>*{flex:none}
    #menuBtn,#helpBtn,#syncState,#themeBtn,#logoutBtn,.topbar .app-t{display:none!important}
    #testSiteBar{top:auto!important;bottom:calc(64px + env(safe-area-inset-bottom,0px))!important;border-radius:8px 8px 0 0!important;font-size:10.5px!important;padding:3px 10px!important;opacity:.92}
    #mTitle{display:block;flex:1 1 0;min-width:0;font-weight:700;font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;order:1}
    .topbar .brandlink{order:0}
    #searchBox{display:none;order:2}#mSearchBtn{display:grid;order:3}.topbar>div:has(#bellBtn){order:5}#whoBox{order:6}
    .topbar.s-open #searchBox{display:block;position:absolute;left:8px;right:8px;top:8px;z-index:40;max-width:none}
    .topbar.s-open #searchBox input{width:100%;height:40px;font-size:16px;box-shadow:0 4px 18px rgba(0,0,0,.18)}
    .topbar.s-open .search-res{left:0;right:0;width:auto;max-height:70vh}
    #locBox:not(:empty){order:20;flex:1 1 100%;padding:0 0 6px}#locBox .ss{width:100%!important}#locBox .topfilter{display:inline!important}
    .who .meta{display:none}
    /* content: room for the tab bar */
    .content{padding:12px 12px calc(84px + env(safe-area-inset-bottom,0px))}
    .content>.page-h{margin:0 -12px 10px;padding:8px 12px 10px}
    .page-h h1{font-size:19px}.page-h p{font-size:13px}
    .page-h .actions,.page-h>div:last-child{display:flex;gap:6px;overflow-x:auto;max-width:100%;scrollbar-width:none}
    .crumbs{display:none}
    /* bottom tab bar */
    #bnav{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;position:fixed;left:0;right:0;bottom:0;z-index:45;background:var(--panel);border-top:1px solid var(--line);
      padding:4px 4px calc(4px + env(safe-area-inset-bottom,0px));box-shadow:0 -2px 12px rgba(0,0,0,.08)}
    #bnav button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:54px;border:0;background:none;color:var(--muted);font-family:inherit;font-size:11px;font-weight:600;line-height:1.1;cursor:pointer;position:relative;-webkit-tap-highlight-color:transparent}
    #bnav .bn-ic{display:grid;place-items:center;width:46px;height:28px;border-radius:14px}
    #bnav .bn-ic svg{width:22px;height:22px}
    #bnav [aria-current="page"]{color:var(--green-d,var(--green))}#bnav [aria-current="page"] .bn-ic{background:var(--green-l)}
    #bnav .bn-pri .bn-ic{width:48px;height:48px;border-radius:50%;background:var(--green);color:#fff;margin-top:-20px;box-shadow:0 4px 12px rgba(0,132,62,.4)}
    #bnav .bn-pri[aria-current="page"] .bn-ic{background:var(--green-d,var(--green))}
    #bnav .bn-cnt{position:absolute;top:2px;left:calc(50% + 6px);background:var(--brand-red,#E4253A);color:#fff;border-radius:9px;font-size:10px;padding:0 5px;line-height:16px;font-weight:700}
    #bnav .bn-l{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    /* side menu = full-height drawer */
    .sidebar{top:0!important;bottom:0;width:min(86vw,320px)!important;z-index:60!important;padding-top:env(safe-area-inset-top,0px);padding-bottom:calc(16px + env(safe-area-inset-bottom,0px))}
    #navBack{position:fixed;inset:0;background:rgba(10,16,12,.5);z-index:55;opacity:0;pointer-events:none;transition:opacity .2s}
    #navBack.on{opacity:1;pointer-events:auto}
    #sidebar .nav-i,#sidebar .nav-gh{min-height:44px}
    /* touch-friendly controls; 16 px inputs stop iPhone zooming in */
    .inp,select.inp,textarea.inp,.ss-btn,input[type=search],input[type=text],input[type=date],input[type=number],input[type=email],input[type=tel],input[type=password],select,textarea{font-size:16px}
    .inp,.ss-btn{min-height:44px}.btn{min-height:42px}.btn.sm{min-height:34px}.icon-btn{width:40px;height:40px}
    .tabs{overflow-x:auto;flex-wrap:nowrap;scrollbar-width:none}.tab{flex:none}
    /* tables become cards */
    .tbl-wrap{max-height:none!important;overflow:visible!important}
    .t-tools{position:static}
    table.t.m-cards,table.t.m-cards tbody{display:block;width:100%}
    table.t.m-cards thead{display:none}
    table.t.m-cards tr{display:block;margin:0 0 10px;border:1px solid var(--line);border-radius:12px;background:var(--panel);padding:6px 12px;box-shadow:0 1px 3px rgba(0,0,0,.05)}
    table.t.m-cards td{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:6px 0!important;border:0;border-bottom:1px dashed var(--line);text-align:right;overflow-wrap:anywhere;white-space:normal!important;max-width:none!important}
    table.t.m-cards td:last-child{border-bottom:0}
    table.t.m-cards td::before{content:attr(data-l);flex:none;max-width:42%;color:var(--muted);font-size:12px;font-weight:600;text-align:left}
    table.t.m-cards td[data-l=""]::before{content:none}table.t.m-cards td[data-l=""]{justify-content:flex-end}
    table.t.m-cards td.m-wide{display:block;text-align:left}
    table.t.m-cards td:first-child{font-weight:600}
    table.t.m-cards td .badge,table.t.m-cards td .pill{white-space:normal;text-align:center}
    table.t.m-cards td>*{max-width:100%}
    table.t.m-cards tr[onclick]:active{background:var(--row)}
    .cards{grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:8px}
    .ch-grid,.grid2,.grid3,.grid4,.fgrid{grid-template-columns:minmax(0,1fr)!important}
    .ch-grid>*,.grid2>*,.grid3>*,.grid4>*,.panel,.pb{min-width:0;max-width:100%}
    .kv{grid-template-columns:minmax(90px,40%) minmax(0,1fr)}.kv dd{overflow-wrap:anywhere}
    svg{max-width:100%}
    /* dialogs slide up from the bottom */
    .overlay{place-items:end stretch;padding:0}
    .modal,.modal.narrow,.modal.wide{width:100%!important;max-width:none;max-height:92vh;max-height:92dvh;border-radius:16px 16px 0 0;padding-bottom:env(safe-area-inset-bottom,0px);animation:mSheetUp .22s ease-out}
    .modal-f{flex-wrap:wrap}.modal-f .btn{flex:1 1 auto;justify-content:center}
    .drop{position:fixed!important;left:8px!important;right:8px!important;top:58px!important;width:auto!important;max-height:70vh}
    /* sign-in */
    .login-brand{padding:18px!important}.login-brand h1{font-size:21px!important;margin:10px 0 0}.login-brand p{display:none}.logo-plate{padding:8px 12px}.logo-plate img{height:34px}
    .login-form{padding:20px 18px 30px!important}#liBtn{width:100%;justify-content:center;min-height:46px}
    .appi-cta .btn{flex:1;justify-content:center}
  }
  @media ${PHONE} and (prefers-reduced-motion:reduce){.modal{animation:none}}
  @keyframes mSheetUp{from{transform:translateY(40px)}to{transform:none}}
  @media print{#bnav,#navBack{display:none!important}}`;
  document.head.appendChild(css);

  /* ---------------------------------------------------------------- top bar: page title and search button */
  function decorateTopbar() {
    const tb = document.querySelector('.topbar'); if (!tb) return;
    if (!document.getElementById('mTitle')) {
      const t = document.createElement('div'); t.id = 'mTitle'; t.setAttribute('aria-hidden', 'true');
      const brand = tb.querySelector('.brandlink'); if (brand) brand.after(t); else tb.prepend(t);
    }
    if (!document.getElementById('mSearchBtn') && document.getElementById('searchBox')) {
      const b = document.createElement('button'); b.id = 'mSearchBtn'; b.className = 'icon-btn'; b.type = 'button'; b.setAttribute('aria-label', 'Search'); b.innerHTML = ic('search');
      b.onclick = e => { e.stopPropagation(); tb.classList.add('s-open'); const i = document.getElementById('gsearch'); if (i) setTimeout(() => i.focus(), 20); };
      document.getElementById('searchBox').after(b);
      const i = document.getElementById('gsearch');
      if (i) i.addEventListener('blur', () => setTimeout(() => { if (!document.activeElement || !document.activeElement.closest('#searchBox')) tb.classList.remove('s-open'); }, 200));
    }
    const mod = MODULES.find(m => m.k === ROUTE.m);
    document.getElementById('mTitle').textContent = mod ? mod.l : '';
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { const tb = document.querySelector('.topbar.s-open'); if (tb) tb.classList.remove('s-open'); } });

  /* ---------------------------------------------------------------- bottom tab bar */
  const pick = keys => { for (const k of keys) { const m = MODULES.find(x => x.k === k); if (m && canSeeModule(m)) return m; } return null; };
  function tabItems() {
    const items = [];
    const home = pick(['dashboard']) || MODULES.find(m => m.nav !== false && canSeeModule(m));
    if (home) items.push({ k: home.k, l: 'Home', i: 'home' });
    const tk = pick(['hd-queue', 'hd-store', 'hd-my', 'hd-all']);
    if (tk) items.push({ k: tk.k, l: tk.k === 'hd-queue' ? 'IT queue' : 'Tickets', i: 'list' });
    const rep = pick(['hd-report']);
    if (rep) items.push({ k: rep.k, l: 'Report', i: 'plus', pri: true });
    // approvals: access approvals plus requests and forms waiting for me (an approver through a position may only have Digital Forms)
    let forms = 0; try { forms = window.SPAR_REQVIS ? window.SPAR_REQVIS.inboxRows().length : window.SPAR_DOCS ? window.SPAR_DOCS.myTasks().length : 0; } catch (e) { }
    const ap = pick(['approvals']) || (forms ? pick(['eforms']) : null);
    if (ap) items.push({ k: ap.k, l: 'Approvals', i: 'check', cnt: (ap.k === 'approvals' && typeof myPendingApprovals === 'function' ? myPendingApprovals().length : 0) + forms });
    for (const [k, l, i] of [['myprofile', 'Profile', 'user'], ['help', 'Help', 'info']]) { if (items.length >= 4) break; const m = pick([k]); if (m && !items.some(x => x.k === k)) items.push({ k, l, i }); }
    return items.slice(0, 4);
  }
  function renderBottomNav() {
    if (!CU) { const old = document.getElementById('bnav'); if (old) old.remove(); return; }
    let nav = document.getElementById('bnav');
    if (!nav) { nav = document.createElement('nav'); nav.id = 'bnav'; nav.setAttribute('aria-label', 'App navigation'); document.body.appendChild(nav); }
    const items = tabItems(), onTab = items.some(x => x.k === ROUTE.m);
    nav.innerHTML = items.map(x => `<button type="button" class="${x.pri ? 'bn-pri' : ''}" onclick="go('${x.k}')" ${ROUTE.m === x.k ? 'aria-current="page"' : ''}><span class="bn-ic">${ic(x.i)}</span>${x.cnt ? `<span class="bn-cnt">${x.cnt > 99 ? '99+' : x.cnt}</span>` : ''}<span class="bn-l">${esc(x.l)}</span></button>`).join('')
      + `<button type="button" onclick="sparMenu()" ${onTab ? '' : 'aria-current="page"'}><span class="bn-ic">${ic('more')}</span><span class="bn-l">Menu</span></button>`;
  }
  // drawer with a dimmed backdrop
  let back = null;
  function syncBack() {
    const sb = document.getElementById('sidebar'); if (!sb) return;
    if (!back) { back = document.createElement('div'); back.id = 'navBack'; back.onclick = () => sb.classList.remove('open'); document.body.appendChild(back); }
    back.classList.toggle('on', isPhone() && sb.classList.contains('open'));
  }
  window.sparMenu = () => { const sb = document.getElementById('sidebar'); if (sb) { sb.classList.toggle('open'); syncBack(); } };
  const sbEl = document.getElementById('sidebar');
  if (sbEl) new MutationObserver(syncBack).observe(sbEl, { attributes: true, attributeFilter: ['class'] });

  const baseNav = renderNav;
  renderNav = function () { baseNav.apply(this, arguments); try { decorateTopbar(); renderBottomNav(); } catch (e) { console.error(e); } };
  const baseBell = renderBell;
  renderBell = function () { baseBell.apply(this, arguments); try { renderBottomNav(); } catch (e) { /* not signed in yet */ } };

  /* ---------------------------------------------------------------- tables become cards on phones */
  function cardify(root) {
    (root || document).querySelectorAll('table.t:not(.m-cards)').forEach(t => {
      const head = t.tHead && t.tHead.rows[0]; if (!head) return;
      const labels = [...head.cells].map(c => (c.textContent || '').replace(/\s+/g, ' ').trim());
      t.classList.add('m-cards');
      label(t, labels);
    });
    (root || document).querySelectorAll('table.t.m-cards').forEach(t => { const head = t.tHead && t.tHead.rows[0]; if (head) label(t, [...head.cells].map(c => (c.textContent || '').replace(/\s+/g, ' ').trim())); });
  }
  function label(t, labels) {
    [...t.tBodies].forEach(b => [...b.rows].forEach(r => {
      if (r.dataset.ml) return; r.dataset.ml = '1';
      let col = 0;
      [...r.cells].forEach(c => { const span = c.colSpan || 1; if (span > 1 || r.cells.length === 1) { c.classList.add('m-wide'); c.dataset.l = ''; } else if (!c.hasAttribute('data-l')) c.dataset.l = labels[col] || ''; col += span; });
    }));
  }
  let pending = false;
  // runs as a microtask right after the screen is built, before it is painted (no flash of the wide table)
  const schedule = () => { if (pending) return; pending = true; queueMicrotask(() => { pending = false; try { cardify(document.getElementById('content')); cardify(document.getElementById('modalRoot')); } catch (e) { console.error(e); } }); };
  ['content', 'modalRoot'].forEach(id => { const el = document.getElementById(id); if (el) new MutationObserver(schedule).observe(el, { childList: true, subtree: true }); });

  /* ---------------------------------------------------------------- Mobile app page (Help › Mobile app) and install */
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });
  window.addEventListener('appinstalled', () => { installEvt = null; toast('SPAR is installed. Open it from the icon on your home screen.'); });
  const appLink = () => new URL('app.html', location.href).href;
  const IOS_SHARE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#0A84FF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px" aria-label="Share"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13"/></svg>';
  window.sparAppInstallHtml = function () {
    const sa = isStandalone(), phone = isPhone() || isIos() || /android/i.test(navigator.userAgent);
    const qr = `<div class="panel appi-qr"><h3>On a computer? Scan with your phone</h3><div class="pb">${window.SparQR ? SparQR.svg(appLink(), { size: 190 }) : ''}
        <div class="small muted" style="word-break:break-all;margin-top:6px;font-family:Consolas,monospace">${esc(appLink())}</div><p class="small" style="margin-bottom:0">Point the phone's camera at the code and tap the link that appears.</p></div></div>`;
    const android = `<div class="panel"><h3>Android – Chrome</h3><div class="pb"><ol class="appi-steps"><li>Open the link in <b>Chrome</b>.</li><li>Tap <b>Install the app</b> – or Chrome's menu <b>⋮</b> › <b>Install app</b> (or <b>Add to Home screen</b>).</li><li>Tap <b>Install</b>. The SPAR icon appears on your home screen.</li></ol></div></div>`;
    const iphone = `<div class="panel"><h3>iPhone / iPad – Safari</h3><div class="pb"><ol class="appi-steps"><li>Open the link in <b>Safari</b>.</li><li>Tap the <b>Share</b> button ${IOS_SHARE} (bottom of the screen).</li><li>Scroll down, tap <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol></div></div>`;
    const platform = isIos() ? iphone + android : android + iphone;
    return `<div class="appi"><div class="appi-hero"><img src="icons/icon-192.png" alt=""><div><h2>SPAR app</h2><p>Lifecycle, assets and IT helpdesk · iPhone and Android · free · no app store needed</p></div></div>
      ${sa ? '<div class="alert ok">✓ You are using the installed app.</div>' : `<div class="appi-cta"><button class="btn pri" onclick="sparInstallApp()">${ic('download')} Install the app</button><button class="btn" onclick="sparShareApp()">${ic('share')} Send the link</button></div>
        ${window.isSecureContext ? '' : '<div class="alert warn"><b>Note:</b> this address is not secure (it does not start with https://). iPhone can still add SPAR to the home screen; Android adds a shortcut that opens in Chrome. For the full app on Android, SPAR IT publishes the system on a secure https address.</div>'}`}
      <div class="appi-grid">${phone ? platform + qr : qr + platform}</div>
      <div class="panel"><h3>What you get</h3><div class="pb"><ul class="appi-feat"><li>Opens full screen from its own icon</li><li>Report an IT issue with a photo from the camera, follow tickets, approve requests</li>
        <li>The same data and permissions as on the computer – live, nothing is stored on the phone</li><li>Always up to date: it updates itself</li></ul></div></div></div>`;
  };
  window.sparInstallApp = async () => {
    if (installEvt) { installEvt.prompt(); const r = await installEvt.userChoice; installEvt = null; if (r.outcome === 'accepted') toast('Installing the SPAR app…'); return; }
    if (isIos()) return openModal('Install on iPhone / iPad', `<ol class="appi-steps" style="margin:0"><li>This page must be open in <b>Safari</b>.</li><li>Tap the <b>Share</b> button ${IOS_SHARE}.</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol>`, [{ label: 'Close' }], 'narrow');
    openModal('Install the app', `<ol class="appi-steps" style="margin:0"><li>Open the browser menu <b>⋮</b> (Chrome) or <b>…</b> (Edge).</li><li>Choose <b>Install app</b> or <b>Add to Home screen</b>.</li></ol>`, [{ label: 'Close' }], 'narrow');
  };
  window.sparShareApp = async () => {
    const url = appLink();
    if (navigator.share) { try { await navigator.share({ title: 'SPAR app', text: 'Install the SPAR app on your phone:', url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(url); toast('Link copied – paste it into WhatsApp, SMS or e-mail.'); return; } catch (e) { /* show it instead */ }
    openModal('Send the link', `<p style="margin-top:0">Copy this link and send it:</p><input class="inp" readonly value="${esc(url)}" onfocus="this.select()">`, [{ label: 'Close' }], 'narrow');
  };
  window.installSparApp = () => go('mobile-app'); // the Help Centre's "Install the app" button
  MODULES.push({ k: 'mobile-app', l: 'Mobile app', i: 'mobile', p: [], g: 'Help', all: true });
  if (typeof sortModules === 'function') sortModules();
  VIEWS['mobile-app'] = () => pageHead('Mobile app', 'Use SPAR on your phone like an app – install it, or send the link to your team.') + sparAppInstallHtml();

  /* ---------------------------------------------------------------- sign-in page: "Get the mobile app" */
  const baseLogin = renderLogin;
  renderLogin = function () {
    const r = baseLogin.apply(this, arguments);
    const form = document.querySelector('#login .login-form');
    if (form && !form.querySelector('.get-app') && document.getElementById('pwForm')) form.insertAdjacentHTML('beforeend', `<a class="get-app no-standalone" href="app.html">${ic('mobile')}<span><b>Get the mobile app</b><br><span class="small muted">iPhone and Android – free, no app store needed</span></span></a>`);
    const nav = document.getElementById('bnav'); if (nav) nav.remove();
    return r;
  };
  if (document.querySelector('#login:not(.hidden) #pwForm')) renderLogin();

  /* ---------------------------------------------------------------- back in the app after a while: fresh screen */
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
    if (CU && isStandalone() && hiddenAt && Date.now() - hiddenAt > 120000 && !document.querySelector('.overlay') && !(document.activeElement && document.activeElement.matches('input,textarea,select'))) { try { render(); } catch (e) { /* ignore */ } }
  });
  if (CU) { try { decorateTopbar(); renderBottomNav(); } catch (e) { /* first render comes later */ } }
})();

/* ---------------------------------------------------------------- phone notifications (Web Push)
   Every in-app notification is also sent to the devices where the person turned notifications on (My profile, the bell
   list, or the prompt on phones). Android / computers: Chrome, Edge, Firefox. iPhone: iOS 16.4 or later, from the app
   added to the Home Screen. Needs the secure (https://) address – a plain http:// address on the network cannot do it. */
(function () {
  'use strict';
  const ASKED = 'spar.pushAsked';
  const http = async (method, path, body) => {
    const r = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store', headers: Object.assign({ Accept: 'application/json' }, method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-SPAR-Request': '1' }), body: body === undefined ? undefined : JSON.stringify(body) });
    let d = {}; try { d = await r.json(); } catch (e) { /* empty */ }
    if (!r.ok) throw new Error(d.message || ('The server returned an error (' + r.status + ').'));
    return d;
  };
  const ua = navigator.userAgent;
  const ios = () => /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const phone = () => ios() || /android/i.test(ua) || matchMedia('(max-width: 760px)').matches;
  const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
  const b64u = s => { const p = (s + '===='.slice((s.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(p), c => c.charCodeAt(0)); };
  function deviceName() {
    const os = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android phone' : /windows/i.test(ua) ? 'Windows PC' : /mac os/i.test(ua) ? 'Mac' : 'Device';
    const br = /edg\//i.test(ua) ? 'Edge' : /samsungbrowser/i.test(ua) ? 'Samsung Internet' : /firefox|fxios/i.test(ua) ? 'Firefox' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'browser';
    return os + ' - ' + br + (standalone() ? ' (app)' : '');
  }
  async function sub() { if (!supported()) return null; const reg = await navigator.serviceWorker.ready; return reg.pushManager.getSubscription(); }
  async function state() {
    if (!window.isSecureContext) return 'insecure';
    if (ios() && !standalone() && !('PushManager' in window)) return 'needs-app';
    if (!supported()) return 'unsupported';
    if (Notification.permission === 'denied') return 'blocked';
    const s = await sub().catch(() => null);
    return s && Notification.permission === 'granted' ? 'on' : 'off';
  }
  async function save(s) { const j = s.toJSON(); await http('POST', 'api/push/subscribe', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, device: deviceName() }); }
  async function turnOn() {
    if (ios() && !standalone()) throw new Error('On iPhone: tap Share, then Add to Home Screen, open SPAR from the new icon and turn notifications on there.');
    if (!supported()) throw new Error(window.isSecureContext ? 'This browser cannot show notifications. Use Chrome, Edge, Firefox or Safari (iPhone).' : 'Notifications need the secure address of the system (https://). Ask IT for it.');
    if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in the browser or phone settings (Site settings > Notifications), then try again.');
    const reg = await navigator.serviceWorker.ready, key = (await http('GET', 'api/push/key')).publicKey;
    let s = await reg.pushManager.getSubscription();
    if (s && s.options && s.options.applicationServerKey) { const a = new Uint8Array(s.options.applicationServerKey), b = b64u(key); if (a.length !== b.length || a.some((x, i) => x !== b[i])) { await s.unsubscribe(); s = null; } }
    if (!s) s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) });
    await save(s);
  }
  async function turnOff() { const s = await sub(); if (s) { await http('POST', 'api/push/unsubscribe', { endpoint: s.endpoint }).catch(() => { }); await s.unsubscribe().catch(() => { }); } }
  const TEXT = {
    on: 'Notifications are on for this device. You get approvals, requests and ticket updates even when the app is closed.',
    off: 'Turn on notifications to get approvals, requests and ticket updates on this device, even when the app is closed.',
    blocked: 'Notifications are blocked for this site. Allow them in the browser or phone settings (Site settings > Notifications), then reload.',
    'needs-app': 'On iPhone, notifications work in the installed app: tap Share, then Add to Home Screen, and open SPAR from the new icon (iOS 16.4 or later).',
    insecure: 'Notifications need the secure address of the system (https://). This address (http://) cannot send them to phones - ask IT for the secure address.',
    unsupported: 'This browser cannot show notifications. Use Chrome, Edge, Firefox, or Safari on iPhone.',
  };
  const markAsked = () => { try { localStorage.setItem(ASKED, String(Date.now())); } catch (e) { /* ignore */ } };
  window.sparPushOn = async btn => { if (btn) btn.disabled = true; try { await turnOn(); markAsked(); toast('Notifications are on for this device.'); closeAllModals(); refreshPanel(); } catch (e) { toast(e.message, 'err'); } finally { if (btn) btn.disabled = false; } };
  window.sparPushOff = async () => { await turnOff(); toast('Notifications are off for this device.'); refreshPanel(); };
  window.sparPushTest = async () => { try { await http('POST', 'api/push/test', {}); toast('Test sent - it should arrive in a few seconds.'); } catch (e) { toast(e.message, 'err'); } };
  window.sparPushLater = () => { markAsked(); closeAllModals(); };
  function panelHtml(st) {
    return `<div class="panel" id="pushPanel"><h3>Phone notifications</h3><div class="pb"><p style="margin-top:0">${esc(TEXT[st] || TEXT.off)}</p><div style="display:flex;gap:8px;flex-wrap:wrap">${st === 'on'
      ? '<button class="btn" onclick="sparPushTest()">Send a test</button><button class="btn" onclick="sparPushOff()">Turn off on this device</button>'
      : st === 'off' ? '<button class="btn pri" onclick="sparPushOn(this)">Turn on notifications</button>' : st === 'needs-app' && MODULES.some(m => m.k === 'mobile-app') ? `<button class="btn" onclick="go('mobile-app')">How to add to the Home Screen</button>` : ''}</div></div></div>`;
  }
  async function refreshPanel() { const p = document.getElementById('pushPanel') || document.getElementById('pushBox'); if (p) p.outerHTML = panelHtml(await state()); }
  // My profile: the panel for this device
  if (typeof VIEWS !== 'undefined' && VIEWS.myprofile) { const base = VIEWS.myprofile; VIEWS.myprofile = function () { setTimeout(refreshPanel, 0); return base.apply(this, arguments) + '<div id="pushBox"></div>'; }; }
  // the bell list offers it too
  if (typeof toggleNotif === 'function') {
    const baseNotif = toggleNotif;
    toggleNotif = function () { baseNotif.apply(this, arguments); const d = document.getElementById('notifDrop'); if (!d || d.classList.contains('hidden')) return;
      state().then(st => { if (st === 'off' && !d.querySelector('.push-hint')) d.insertAdjacentHTML('afterbegin', '<div class="ni push-hint" style="cursor:pointer;background:var(--brand-l,#fdecee)" onclick="sparPushOn()"><b>Get these on your phone</b><div class="small">Tap to turn on notifications for this device.</div></div>'); }); };
  }
  // the unread count on the app icon (where the phone supports it)
  if (typeof renderBell === 'function') { const baseBell2 = renderBell; renderBell = function () { baseBell2.apply(this, arguments); try { const n = DB.notifications.filter(x => x.userId === CU.id && !x.read).length; if (navigator.setAppBadge) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => { }); } catch (e) { /* not signed in */ } }; }
  // after signing in: link this device to the person, open the screen of a tapped notification, and ask on phones once a week
  let linkedFor = null;
  function openTarget(raw) { try { const t = JSON.parse(decodeURIComponent(raw)); if (t && t.m && MODULES.some(m => m.k === t.m && canSeeModule(m))) go(t.m, t.p || {}); else if (typeof toggleNotif === 'function') toggleNotif(); } catch (e) { /* ignore */ } }
  function afterSignIn() {
    if (!CU || linkedFor === CU.id) return; linkedFor = CU.id;
    const m = location.hash.match(/^#go=(.+)$/); if (m) { history.replaceState(null, '', location.pathname); setTimeout(() => openTarget(m[1]), 300); }
    setTimeout(async () => {
      try {
        const st = await state();
        if (st === 'on') { const s = await sub(); if (s) await save(s); return; }
        let last = 0; try { last = +localStorage.getItem(ASKED) || 0; } catch (e) { /* ignore */ }
        if (!phone() || Date.now() - last < 7 * 864e5 || window.SPAR_MUST_CHANGE || document.querySelector('.modal-bg:not(.hidden), .overlay')) return;
        if (st === 'off' || st === 'needs-app') openModal('Turn on notifications', `<p style="margin-top:0">${esc(st === 'off' ? 'Get a message on this phone for approvals, requests and ticket updates - even when the app is closed.' : TEXT['needs-app'])}</p>`,
          st === 'off' ? [{ label: 'Later', onClick: () => window.sparPushLater() }, { label: 'Turn on', cls: 'pri', onClick: () => window.sparPushOn() }] : [{ label: 'OK', onClick: () => window.sparPushLater() }]);
      } catch (e) { /* notifications are optional on this device */ }
    }, 2500);
  }
  if (typeof renderChrome === 'function') { const baseChrome = renderChrome; renderChrome = function () { const r = baseChrome.apply(this, arguments); try { afterSignIn(); } catch (e) { /* ignore */ } return r; }; }
  // signing out: this device stops getting the person's notifications
  if (typeof signOut === 'function') { const baseOut = signOut; signOut = async function () { try { const s = await sub(); if (s) await http('POST', 'api/push/unsubscribe', { endpoint: s.endpoint }); } catch (e) { /* signed out anyway */ } linkedFor = null; return baseOut.apply(this, arguments); }; }
  // a new IT ticket whose support group has no technicians yet must still reach somebody: everyone who may assign tickets
  if (typeof NotificationService !== 'undefined' && typeof usersWithPerm === 'function') {
    const baseSend = NotificationService.send;
    NotificationService.send = (code, vars, users, link) => {
      let u = (users || []).filter(Boolean);
      if (code === 'HD_NEW' && !u.length) { try { u = usersWithPerm('HELPDESK_ASSIGN').map(x => x.id); } catch (e) { /* keep empty */ } }
      return baseSend(code, vars, u, link);
    };
  }
  // a notification tapped while the app is open
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { const m = e.data && e.data.type === 'open' && /^#go=(.+)$/.exec(e.data.hash || ''); if (m && CU) openTarget(m[1]); });
})();