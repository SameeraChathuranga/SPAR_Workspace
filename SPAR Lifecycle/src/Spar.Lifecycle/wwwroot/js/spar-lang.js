/* SPAR Lifecycle – languages (English, Sinhala, Tamil) and "Guides and documents" for the IT helpdesk.
   The menu, top bar, tab bar and sign-in page follow the chosen language everywhere; page content, dialogs and
   pop-ups are translated on the helpdesk screens only (the rest of the system stays in English).
   Loaded after spar-i18n.js and spar-i18n-dict.js. */
(function () {
  'use strict';
  const L = window.SparI18n;
  const HD_PAGES = new Set(['svc-catalogue', 'mobile-app', 'hd-guides']);
  const onHelpdesk = () => typeof ROUTE !== 'undefined' && ROUTE && (String(ROUTE.m || '').startsWith('hd-') || HD_PAGES.has(ROUTE.m));
  if (L) {
    // other screens take only the administrator's wording changes (Administration › Branding and wording)
    L.setScope(e => e.closest('#content,#modalRoot,#toasts,#printArea') ? (onHelpdesk() ? true : 'o') : true);
    L.skip('.mono,#gsearchRes,.who .meta b');
  }

  const css = document.createElement('style');
  css.textContent = `
  html.lang-si body{font-family:"Noto Sans Sinhala","Iskoola Pota","Nirmala UI","Sinhala Sangam MN","Segoe UI",system-ui,sans-serif}
  html.lang-ta body{font-family:"Noto Sans Tamil","Nirmala UI","Latha","Tamil Sangam MN","Segoe UI",system-ui,sans-serif}
  html.lang-si .btn,html.lang-ta .btn,html.lang-si .nav-i,html.lang-ta .nav-i{line-height:1.3}
  html.lang-si .badge,html.lang-ta .badge,html.lang-si .pill,html.lang-ta .pill{white-space:normal;max-width:100%}
  .lang-pick{display:inline-flex;border:1px solid var(--line-s,var(--line));border-radius:10px;overflow:hidden;background:var(--panel)}
  .lang-pick button{border:0;background:none;padding:6px 12px;cursor:pointer;font:600 13px inherit;font-family:inherit;color:var(--muted);min-height:34px}
  .lang-pick button[lang="si"]{font-family:"Noto Sans Sinhala","Iskoola Pota","Nirmala UI","Sinhala Sangam MN",sans-serif}
  .lang-pick button[lang="ta"]{font-family:"Noto Sans Tamil","Nirmala UI","Latha","Tamil Sangam MN",sans-serif}
  .lang-pick button+button{border-left:1px solid var(--line)}
  .lang-pick button[aria-pressed="true"]{background:var(--green);color:#fff}
  .lang-pick.big{display:flex}.lang-pick.big button{flex:1;min-height:46px;font-size:15px}
  .login-lang{display:flex;justify-content:flex-end;margin-bottom:14px}
  #langBtn{width:auto;padding:0 8px;gap:4px;display:inline-flex;align-items:center;font-weight:700;font-size:12px;color:var(--muted)}
  #langBtn svg{width:17px;height:17px}
  .guides{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px;margin-bottom:12px}
  .guides .panel{margin:0}.guide .pb{display:flex;gap:14px;align-items:flex-start;height:100%}
  .guide-ic{flex:none;width:46px;height:46px;border-radius:12px;background:var(--green-l);color:var(--green-d,var(--green));display:grid;place-items:center}
  .guide-ic svg{width:24px;height:24px}.guide-tx h3{margin:0 0 4px;font-size:15.5px;padding:0;border:0}.guide-tx p{margin:0 0 10px;color:var(--muted);font-size:13.5px}
  @media (max-width:760px){#langBtn{order:4}#langBtn span{display:none}}`;
  document.head.appendChild(css);
  Object.assign(IC, { globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>' });

  /* ---------------------------------------------------------------- language button and dialog */
  const picker = cls => L ? L.pickerHtml(cls) : '';
  window.sparLanguage = () => openModal('Language', `<p class="small muted" style="margin-top:0" data-no-i18n>English · සිංහල · தமிழ்</p>${picker('big')}
    <p class="small muted" style="margin-bottom:0">The menu and the IT helpdesk screens change language. Other screens stay in English.</p>`, [{ label: 'Close' }], 'narrow');
  function langButton() {
    const bell = document.getElementById('bellBtn');
    if (!L || !bell || document.getElementById('langBtn')) return;
    const b = document.createElement('button'); b.id = 'langBtn'; b.className = 'icon-btn'; b.type = 'button';
    b.setAttribute('aria-label', 'Language'); b.title = 'Language';
    b.innerHTML = ic('globe') + `<span data-no-i18n>${L.langs[L.lang].short}</span>`;
    b.onclick = () => sparLanguage();
    bell.parentElement.before(b);
  }
  const baseChrome = renderChrome;
  renderChrome = function () { baseChrome.apply(this, arguments); try { langButton(); } catch (e) { console.error(e); } };
  if (typeof CU !== 'undefined' && CU) langButton();

  const baseLogin = renderLogin;
  renderLogin = function () {
    const r = baseLogin.apply(this, arguments);
    const form = document.querySelector('#login .login-form');
    if (L && form && !form.querySelector('.login-lang')) form.insertAdjacentHTML('afterbegin', `<div class="login-lang">${picker()}</div>`);
    return r;
  };
  if (document.querySelector('#login:not(.hidden) .login-form')) renderLogin();

  /* ---------------------------------------------------------------- Helpdesk › Guides and documents */
  MODULES.push({ k: 'hd-guides', l: 'Guides and documents', i: 'file', p: [], g: 'Helpdesk', all: true });
  if (typeof sortModules === 'function') sortModules();
  const card = (icon, title, text, action, button, primary) => `<div class="panel guide"><div class="pb"><div class="guide-ic">${ic(icon)}</div><div class="guide-tx"><h3>${esc(title)}</h3><p>${esc(text)}</p>${action.startsWith('help/')
    ? `<a class="btn ${primary ? 'pri' : ''}" href="${esc(action)}" target="_blank" rel="noopener">${ic('download')}${esc(button)}</a>` : `<button class="btn" onclick="${action}">${esc(button)}</button>`}</div></div></div>`;
  const can = k => MODULES.some(m => m.k === k && canSeeModule(m));
  VIEWS['hd-guides'] = () => pageHead('Guides and documents', 'Everything you need to use the IT helpdesk – read on screen, print or save.') +
    (L && L.lang !== 'en' ? '<div class="alert info">The documents are in English.</div>' : '') +
    `<div class="guides">
      ${card('file', 'IT helpdesk – step by step', 'How to report an IT problem, what each status means, repairs and closing a ticket – in plain words.', 'help/SPAR_IT_Helpdesk_User_Journey.pdf', 'Open PDF', true)}
      ${card('file', 'SPAR user guide', 'The full guide to the system, with pictures of the screens.', 'help/SPAR_User_Guide.pdf', 'Open PDF', true)}
      ${card('file', 'Lifecycle journeys – summary', 'New employee, system access, issuing items, transfers and leaving – one short journey each.', 'help/SPAR_Lifecycle_User_Journeys.pdf', 'Open PDF', true)}
      ${can('help') ? card('info', 'Help Centre', 'Step-by-step guides for your role, and the guided tour.', "go('help')", 'Open page') : ''}
      ${can('hd-kb') ? card('check', 'Knowledge Base', 'Quick fixes and workarounds written by IT.', "go('hd-kb')", 'Open page') : ''}
      ${can('svc-catalogue') ? card('chart', 'Service catalogue', 'Everything IT can do for you and how quickly.', "go('svc-catalogue')", 'Open page') : ''}
      ${card('mobile', 'Mobile app', 'Install SPAR on Android or iPhone, with a QR code to scan from a computer.', "go('mobile-app')", 'Open page')}
      ${typeof showPrivacyNotice === 'function' ? card('lock', 'Privacy notice', 'How SPAR uses personal data, including IT tickets, and your rights under the PDPA (No. 9 of 2022).', 'showPrivacyNotice()', 'Read') : ''}
    </div>`;
})();
