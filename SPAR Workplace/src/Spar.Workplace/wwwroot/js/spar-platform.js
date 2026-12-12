/* =====================================================================
   SPAR Workplace – platform features
     1. Calendar selection on every date field (click anywhere in the field,
        visible calendar icon in light and dark mode)
     2. Installable app for Android and iPhone (PWA: manifest + service worker)
     3. Help Centre (role-aware guides from help/help-content.json, FAQ,
        user guide PDF, mobile install) and a first-login guided tour
     4. The same guides published in the Knowledge Base
   ===================================================================== */
'use strict';
(function () {
  /* =============================================================== 1. date fields */
  const DATE_TYPES = /^(date|datetime-local|month|week|time)$/;
  const css = document.createElement('style');
  css.textContent = `
    :root{color-scheme:light}
    @media (prefers-color-scheme:dark){:root:not([data-theme="light"]){color-scheme:dark}}
    :root[data-theme="dark"]{color-scheme:dark}
    input[type=date],input[type=datetime-local],input[type=month],input[type=week],input[type=time]{cursor:pointer;min-height:36px}
    input[type=date]::-webkit-calendar-picker-indicator,input[type=datetime-local]::-webkit-calendar-picker-indicator,input[type=month]::-webkit-calendar-picker-indicator,input[type=time]::-webkit-calendar-picker-indicator{cursor:pointer;opacity:1;padding:4px;border-radius:4px}
    input[type=date]::-webkit-calendar-picker-indicator:hover,input[type=datetime-local]::-webkit-calendar-picker-indicator:hover{background:var(--green-l)}
    .help-topic{border:1px solid var(--line);border-radius:8px;padding:12px 14px;margin-bottom:10px;background:var(--panel)}
    .help-topic h4{margin:0 0 4px;font-size:15px}.help-topic ol{margin:8px 0;padding-left:20px}.help-topic li{margin:3px 0}
    .help-topic .tips{font-size:12.5px;color:var(--muted);border-left:3px solid var(--green-m);padding-left:10px;margin-top:6px}
    .help-topic img{max-width:100%;border:1px solid var(--line);border-radius:6px;margin-top:8px}
    .tour-glow{outline:3px solid var(--brand-red)!important;outline-offset:3px;border-radius:8px;position:relative;z-index:101}
    #helpBtn{font-weight:700;font-size:16px}`;
  document.head.appendChild(css);
  // click anywhere in a date field opens the calendar (Chrome, Edge, Safari 16+, Firefox 101+)
  document.addEventListener('click', e => {
    const el = e.target;
    if (el instanceof HTMLInputElement && DATE_TYPES.test(el.type) && !el.disabled && !el.readOnly && typeof el.showPicker === 'function') {
      try { el.showPicker(); } catch (_) { /* not allowed in this context – the field still works */ }
    }
  }, true);
  // a date typed as text by older screens becomes a real date field
  const looksDate = el => el instanceof HTMLInputElement && el.type === 'text' && /(^|_|[a-z])(date|Date|expiry|Expiry|dob|effFrom|effTo|dueOn)/.test(el.name || el.id || '') && (!el.value || /^\d{4}-\d{2}-\d{2}$/.test(el.value));
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => {
    if (n.nodeType !== 1) return;
    (n.matches && n.matches('input') ? [n] : n.querySelectorAll ? n.querySelectorAll('input[type=text]') : []).forEach(i => { if (looksDate(i)) i.type = 'date'; });
  }))).observe(document.body, { childList: true, subtree: true });

  /* =============================================================== 2. installable app */
  let installEvent = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; });
  if ('serviceWorker' in navigator && window.isSecureContext) {
    const reg = () => navigator.serviceWorker.register('sw.js').catch(err => console.warn('App install support unavailable:', err));
    if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg);
  }
  const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  window.installSparApp = async function () {
    if (installEvent) { installEvent.prompt(); const r = await installEvent.userChoice; installEvent = null; if (r.outcome === 'accepted') toast('SPAR is being installed on this device.'); return; }
    if (isIos()) return openModal('Install on iPhone or iPad', '<ol><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (square with an arrow).</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open SPAR from the new icon on your home screen.</li></ol>', [{ label: 'Close' }], 'narrow');
    openModal('Install the app', `<p style="margin-top:0">In <b>Chrome</b> or <b>Edge</b>, open the browser menu (⋮) and choose <b>Install app</b> or <b>Add to home screen</b>.</p>${window.isSecureContext ? '' : '<div class="alert warn">Installing needs the secure address of the system (starting with https://). Ask IT for the https address.</div>'}`, [{ label: 'Close' }], 'narrow');
  };

  /* =============================================================== 3. Help Centre */
  let HELP = null;
  const helpReady = fetch('help/help-content.json', { cache: 'no-cache' }).then(r => r.json()).then(j => { HELP = j; return j; }).catch(() => null);
  window.__sparHelp = () => HELP;
  MODULES.push({ k: 'help', l: 'Help Centre', i: 'info', p: ['ABOUT_VIEW', 'DASHBOARD_VIEW', 'STAFF_SELF_SERVICE', 'VENDOR_PORTAL'], g: 'Help' });
  if (!NAV_ORDER.includes('Help')) NAV_ORDER.push('Help');
  sortModules();
  const canSee = t => !t.module || MODULES.some(m => m.k === t.module && canSeeModule(m));
  function topicHtml(t, open) {
    const mod = t.module && MODULES.find(m => m.k === t.module);
    return `<details class="help-topic" ${open ? 'open' : ''} id="help-${esc(t.key)}"><summary style="cursor:pointer"><b style="font-size:15px">${esc(t.title)}</b><div class="small muted">${esc(t.summary || '')}</div></summary>
      ${t.steps ? `<ol>${t.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}${t.tips ? `<div class="tips">${t.tips.map(esc).join('<br>')}</div>` : ''}
      ${t.image ? `<img src="help/${esc(t.image)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
      ${mod ? `<div style="margin-top:8px"><button class="btn sm pri" onclick="go('${mod.k}')">Open ${esc(mod.l)}</button></div>` : ''}</details>`;
  }
  VIEWS.help = function () {
    if (!HELP) { helpReady.then(() => { if (ROUTE.m === 'help') render(); }); return pageHead('Help Centre', 'Loading…'); }
    const q = String(ROUTE.p.q || '').toLowerCase();
    const match = t => !q || [t.title, t.summary, ...(t.steps || []), ...(t.tips || [])].join(' ').toLowerCase().includes(q);
    const sections = HELP.sections.map(s => ({ title: s.title, topics: s.topics.filter(t => canSee(t) && match(t)) })).filter(s => s.topics.length);
    const faq = HELP.faq.filter(f => !q || (f.q + ' ' + f.a).toLowerCase().includes(q));
    const myModules = MODULES.filter(m => m.nav !== false && canSeeModule(m) && m.k !== 'help');
    return pageHead('Help Centre', 'How to use the system – the guides below match your role.',
      `<button class="btn" onclick="startSparTour(true)">${ic('info')}Take the tour</button><a class="btn" href="help/SPAR_User_Guide.pdf" target="_blank" rel="noopener">${ic('download')}User guide (PDF)</a>`) +
      `<div class="panel"><div class="pb"><input class="inp" type="search" placeholder="Search the help, e.g. password, cashier, NIC, transfer…" value="${esc(ROUTE.p.q || '')}" onkeydown="if(event.key==='Enter')go('help',{q:this.value})" aria-label="Search help">
        <p class="small muted" style="margin-bottom:0">Signed in as <b>${esc(CU.name)}</b> · ${esc(rolesOf(CU.id).map(r => r.name).join(', ') || 'no role')} · ${esc(getCurrentUserScope().label)}. You can use ${myModules.length} areas of the system.</p></div></div>
      ${isStandalone() ? '' : `<div class="alert info"><b>Use SPAR on your phone:</b> install it like an app on Android or iPhone. <button class="btn sm" onclick="installSparApp()">Install the app</button> <button class="btn link" onclick="go('help',{q:'phone'})">How it works</button></div>`}
      ${q && !sections.length && !faq.length ? `<div class="alert warn">Nothing matches “${esc(ROUTE.p.q)}”. <button class="btn link" onclick="go('help')">Show all help</button></div>` : ''}
      ${sections.map(s => `<h2 style="font-size:17px;margin:18px 0 8px">${esc(s.title)}</h2>${s.topics.map(t => topicHtml(t, !!q)).join('')}`).join('')}
      ${faq.length ? `<h2 style="font-size:17px;margin:18px 0 8px">Frequently asked questions</h2><div class="panel"><div class="pb">${faq.map(f => `<p style="margin:0 0 10px"><b>${esc(f.q)}</b><br>${esc(f.a)}</p>`).join('')}</div></div>` : ''}
      <div class="panel"><h3>Still need help?</h3><div class="pb">${MODULES.some(m => m.k === 'hd-report' && canSeeModule(m)) ? `<button class="btn" onclick="go('hd-report')">Report an IT issue</button> ` : ''}<button class="btn" onclick="go('about')">About this system</button> <button class="btn" onclick="showPrivacyNotice&&showPrivacyNotice()">Privacy notice</button></div></div>`;
  };
  // "?" button in the top bar
  const bell = document.getElementById('bellBtn');
  if (bell && !document.getElementById('helpBtn')) {
    const b = document.createElement('button'); b.className = 'icon-btn'; b.id = 'helpBtn'; b.title = 'Help Centre'; b.setAttribute('aria-label', 'Help Centre'); b.textContent = '?';
    b.onclick = () => go('help');
    bell.parentElement.before(b);
  }

  /* ---------------------------------------------------------------- guided tour (first sign-in, and on request) */
  const TOUR = [
    { sel: null, title: 'Welcome to SPAR', text: u => `Hello ${u.name.split(' ')[0]}. This short tour shows where things are. You are signed in as <b>${esc(rolesOf(u.id).map(r => r.name).join(', ') || 'a user')}</b> for <b>${esc(getCurrentUserScope().label)}</b>.` },
    { sel: '#sidebar', title: 'The menu', text: () => 'Everything you can do is in this menu. It only shows the areas your role allows. On a phone, open it with the ☰ button.' },
    { sel: '#searchBox', title: 'Search', text: () => 'Find any person, asset, SIM, account or ticket here. Shortcut: Ctrl+K.' },
    { sel: '#bellBtn', title: 'Notifications', text: () => 'Approvals and updates for you appear here. A red number means something is waiting.' },
    { sel: '#helpBtn', title: 'Help Centre', text: () => 'Step-by-step guides for your work, the user guide (PDF) and how to install SPAR on your phone. You can repeat this tour there at any time.' },
  ];
  const tourKey = () => 'spar-tour-done-' + (CU ? CU.id : '');
  window.startSparTour = function (force) {
    if (!CU) return;
    if (!force) { try { if (localStorage.getItem(tourKey())) return; } catch (_) { return; } }
    let i = 0;
    const step = () => {
      document.querySelectorAll('.tour-glow').forEach(x => x.classList.remove('tour-glow'));
      const s = TOUR[i]; const el = s.sel && document.querySelector(s.sel);
      if (el && el.offsetParent !== null) el.classList.add('tour-glow');
      const last = i === TOUR.length - 1;
      openModal(`${s.title} (${i + 1}/${TOUR.length})`, `<p style="margin-top:0">${s.text(CU)}</p>`,
        [{ label: 'Skip tour', onClick: () => done() }].concat(i ? [{ label: 'Back', onClick: () => { i--; setTimeout(step, 0); } }] : [])
          .concat([{ label: last ? 'Finish' : 'Next', cls: 'pri', onClick: () => { if (last) done(); else { i++; setTimeout(step, 0); } } }]), 'narrow');
    };
    const done = () => { document.querySelectorAll('.tour-glow').forEach(x => x.classList.remove('tour-glow')); try { localStorage.setItem(tourKey(), new Date().toISOString()); } catch (_) { } };
    step();
  };
  // after sign-in: once the privacy notice is acknowledged, show the tour to new users
  const baseChrome = renderChrome;
  renderChrome = function () {
    baseChrome.apply(this, arguments);
    let tries = 0;
    const wait = setInterval(() => {
      if (!CU || ++tries > 120) return clearInterval(wait);
      if (document.querySelector('#modalRoot .overlay')) return; // privacy notice or another window is open
      clearInterval(wait); window.startSparTour(false);
    }, 1000);
  };

  /* =============================================================== 4. guides in the Knowledge Base */
  const baseMigrate = migrateAll;
  migrateAll = function (d) {
    d = baseMigrate(d);
    if (!HELP || !Array.isArray(d.knowledgeArticles) || !(d.knowledgeStatuses || []).some(s => s.id === 'KST-PUBLISHED')) return d;
    const cat = (d.ticketCategories || []).find(c => c.code === 'OTH');
    let n = 0;
    HELP.sections.forEach(s => s.topics.forEach(t => {
      n++;
      const id = 'KBA-GUIDE-' + t.key.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const body = { title: 'User guide: ' + t.title, categoryId: cat ? cat.id : '', symptoms: t.summary || '', environment: 'SPAR Workplace system – ' + s.title, cause: '',
        resolution: (t.steps || []).map((x, k) => (k + 1) + '. ' + x).join('\n') + ((t.tips || []).length ? '\n\nTips:\n' + t.tips.map(x => '• ' + x).join('\n') : ''), workaround: '',
        keywords: ('user guide how to help ' + t.key + ' ' + t.title).toLowerCase(), guideVersion: HELP.version };
      const a = d.knowledgeArticles.find(x => x.id === id);
      if (a) { if (a.guideVersion !== HELP.version) Object.assign(a, body, { articleVersion: (a.articleVersion || 1) + 1, modifiedBy: 'SYSTEM', modifiedDate: SEEDTS }); return; }
      d.knowledgeArticles.push(Object.assign({ id, articleNo: 'GUIDE-' + String(n).padStart(2, '0'), authorId: 'SYSTEM', reviewerId: 'SYSTEM', statusId: 'KST-PUBLISHED', publishedDate: '2026-10-10',
        articleVersion: 1, usageCount: 0, helpfulCount: 0, notHelpfulCount: 0, versions: [], applicationIds: [], assetTypeIds: [], lastComment: '', reviewDate: '2027-10-10',
        createdBy: 'SYSTEM', createdDate: SEEDTS, modifiedBy: 'SYSTEM', modifiedDate: SEEDTS }, body));
    }));
    return d;
  };
})();
