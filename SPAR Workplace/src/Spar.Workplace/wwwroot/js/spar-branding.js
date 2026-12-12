/* SPAR Workplace – Administration › Branding and wording (CONFIG_EDIT_ALL).
   Everything people read can be changed for everyone without a new version:
   - sign-in page: heading, text, form heading and hint; the browser-tab title; the top-bar title; the organisation name
   - pictures: the logo (top bar and sign-in page), the small icon (narrow menu and browser tab) and a sign-in picture
   - wording and labels: any text on any screen – menu names, buttons, field names – in English, Sinhala and Tamil
   Kept in the settings document (DB.settings.branding and DB.settings.uiTexts). The sign-in page reads it from the
   public api/brand before anyone signs in; pictures come from api/brand/img/<kind>. Loaded after spar-theme.js. */
(function () {
  'use strict';
  const DEFAULT_TITLE = document.title;
  const DEF = {
    pageTitle: DEFAULT_TITLE, appTitle: 'SPAR Workplace',
    signInTitle: 'SPAR Workplace',
    signInText: 'People • Assets • Services • Operations. Employees, system access, assets, service requests and approvals for every SPAR store and head office.',
    formTitle: 'Welcome back!', formText: 'Sign in to SPAR Workplace with your user name (usually your employee number) and password.',
  };
  // picture rules: largest size kept (bigger pictures are scaled down in the browser) and the stored format
  const PICS = {
    logo: { label: 'Logo', where: 'Top bar and sign-in page', w: 800, h: 240, type: 'image/png' },
    icon: { label: 'Small icon', where: 'Narrow menu and browser tab', w: 256, h: 256, type: 'image/png' },
    picture: { label: 'Sign-in picture', where: 'Behind the heading on the sign-in page', w: 1920, h: 1200, type: 'image/jpeg' },
  };
  let BR = null; // last public branding from api/brand
  // product name SPAR Workplace (3.15): wording saved under an earlier product name is shown with the new one, and is
  // rewritten in the settings document the first time a data administrator signs in (migrateAll below)
  const OLD = [['SPAR Central – Enterprise Lifecycle, Asset & Service Management Platform', 'SPAR Workplace – People • Assets • Services • Operations'],
    ['Enterprise Lifecycle, Asset & Service Management Platform', 'People • Assets • Services • Operations'],
    ['SPAR Sri Lanka – Employee Lifecycle, Asset and Helpdesk Management', 'SPAR Workplace – People • Assets • Services • Operations'],
    ['Lifecycle, Asset and Helpdesk', 'SPAR Workplace'], ['Lifecycle, asset and helpdesk management', 'SPAR Workplace'],
    ['SPAR Lifecycle', 'SPAR Workplace'], ['SPAR Central', 'SPAR Workplace']];
  const renameOld = o => { if (o) Object.keys(o).forEach(k => { if (typeof o[k] === 'string') OLD.forEach(([a, b]) => { o[k] = o[k].split(a).join(b); }); }); return o; };
  if (typeof migrateAll === 'function') {
    const baseMigrate = migrateAll;
    migrateAll = function (d) {
      d = baseMigrate(d);
      try { d.settings.seeds = d.settings.seeds || {}; if (!d.settings.seeds.workplaceName1) { renameOld(d.settings.branding); d.settings.seeds.workplaceName1 = today(); } } catch (e) { console.error(e); }
      return d;
    };
  }

  const css = document.createElement('style');
  css.textContent = `
  #login.has-pic .login-brand{background-image:linear-gradient(160deg,rgba(0,40,20,.72),rgba(0,0,0,.45)),var(--login-pic);background-size:cover;background-position:center}
  .br-pics{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}
  .br-pic{border:1px solid var(--line);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px}
  .br-pic .prev{height:110px;border-radius:8px;background:repeating-conic-gradient(var(--line) 0% 25%,transparent 0% 50%) 50%/16px 16px;display:grid;place-items:center;overflow:hidden}
  .br-pic .prev img{max-width:100%;max-height:100%;object-fit:contain}
  .br-pic .prev.cover img{width:100%;height:100%;object-fit:cover}
  .br-pic b{font-size:14px}.br-pic .small{margin:0}
  .br-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:4px 16px}
  .br-grid .full{grid-column:1/-1}`;
  document.head.appendChild(css);

  /* ---------------------------------------------------------------- applying the branding */
  const img = kind => BR && BR[kind] ? `api/brand/img/${kind}?v=${BR[kind]}` : null;
  function applyPictures() {
    const logo = img('logo') || LOGO_FULL, icon = img('icon') || LOGO_MARK;
    const lf = document.getElementById('logoFull'); if (lf && lf.getAttribute('src') !== logo) lf.src = logo;
    const lm = document.getElementById('logoMini'); if (lm && lm.getAttribute('src') !== icon) lm.src = icon;
    const fav = document.getElementById('favicon'); if (fav && fav.getAttribute('href') !== icon) fav.href = icon;
    document.querySelectorAll('#login .logo-plate img').forEach(i => { if (i.getAttribute('src') !== logo) i.src = logo; });
    const login = document.getElementById('login'), pic = img('picture');
    if (login) { login.classList.toggle('has-pic', !!pic); if (pic) login.style.setProperty('--login-pic', `url("${pic}")`); else login.style.removeProperty('--login-pic'); }
  }
  function applyTexts() {
    const b = BR || {};
    document.title = (document.getElementById('testSiteBar') ? '[TEST] ' : '') + String(b.pageTitle || DEFAULT_TITLE).replace(/^\[TEST\]\s*/, '');   // the test site keeps its [TEST] prefix
    const at = document.querySelector('.topbar .app-t'); if (at && b.appTitle !== undefined) at.textContent = b.appTitle || DEF.appTitle;
  }
  function applyLogin() {
    const el = document.getElementById('login'); if (!el || el.classList.contains('hidden') || !BR) return;
    const set = (sel, v) => { const n = el.querySelector(sel); if (n && v) n.textContent = v; };
    // only the sign-in form (not first-time setup or "cannot reach the server")
    if (el.querySelector('#pwForm')) {
      set('.login-brand h1', BR.signInTitle); set('.login-brand div > p', BR.signInText);
      set('.login-form > h2', BR.formTitle); set('.login-form > p.muted', BR.formText);
    }
    set('.login-brand > p.small', BR.organisation);
    applyPictures();
  }
  function applyWording(items) {
    if (!window.SparI18n || !SparI18n.setOverrides) return;
    const changed = SparI18n.setOverrides(items || []);
    // a removed change only goes away when the screen is drawn again
    if (changed && typeof CU !== 'undefined' && CU && !document.querySelector('#modalRoot .overlay') && !(document.activeElement && document.activeElement.matches('input,textarea,select'))) {
      try { render(); } catch (e) { console.error(e); }
    }
  }
  async function loadBrand() {
    try {
      const r = await fetch('api/brand', { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) return;
      BR = await r.json();
      // the top-bar title is kept with the other texts (settings document) – read after sign-in
      const s = settings(); if (s && s.branding) BR.appTitle = s.branding.appTitle || '';
      renameOld(BR);
      applyWording(BR.texts); applyTexts(); applyPictures(); applyLogin();
    } catch (e) { /* the standard look stays */ }
  }

  // after sign-in: another administrator's change arrives with the regular data refresh (renderNav)
  const settings = () => (typeof DB !== 'undefined' && DB && DB.settings) || null;
  const pic = v => (v ? v.length + ':' + v.slice(-24) : '');
  function signature() {
    const s = settings(); if (!s) return '';
    const b = s.branding || {};
    return JSON.stringify([s.orgName, b.pageTitle, b.appTitle, b.signInTitle, b.signInText, b.formTitle, b.formText, pic(b.logo), pic(b.icon), pic(b.picture), s.uiTexts || []]);
  }
  let lastSig = null, reload = null;
  const baseNav = renderNav;
  renderNav = function () {
    const r = baseNav.apply(this, arguments);
    try {
      const sig = signature();
      if (sig && sig !== lastSig) { const first = lastSig === null; lastSig = sig; clearTimeout(reload); reload = setTimeout(loadBrand, first ? 0 : 1500); }
    } catch (e) { console.error(e); }
    return r;
  };
  const baseChrome = renderChrome;
  renderChrome = function () { const r = baseChrome.apply(this, arguments); try { applyTexts(); applyPictures(); } catch (e) { console.error(e); } return r; };
  const baseLogin = renderLogin;
  renderLogin = function () { const r = baseLogin.apply(this, arguments); try { applyLogin(); } catch (e) { console.error(e); } return r; };
  loadBrand();

  /* ---------------------------------------------------------------- Administration › Branding and wording */
  MODULES.push({ k: 'branding', l: 'Branding and wording', i: 'settings', p: ['CONFIG_EDIT_ALL'], g: 'Administration' });
  if (typeof sortModules === 'function') sortModules();

  let DRAFT = null; // { b: branding, texts: [], org } while the page is open
  function draft() {
    if (!DRAFT) { const s = settings() || {}; DRAFT = { b: Object.assign({}, s.branding || {}), texts: (s.uiTexts || []).map(x => Object.assign({}, x)), org: s.orgName || '' }; }
    return DRAFT;
  }
  const field = (k, label, hint, area) => {
    const v = draft().b[k] || '';
    return `<div class="${area ? 'full' : ''}"><label class="f" for="br_${k}">${esc(label)}</label>${area
      ? `<textarea class="inp" id="br_${k}" rows="2" placeholder="${esc(DEF[k] || '')}">${esc(v)}</textarea>`
      : `<input class="inp" id="br_${k}" value="${esc(v)}" placeholder="${esc(DEF[k] || '')}">`}${hint ? `<div class="small muted">${esc(hint)}</div>` : ''}</div>`;
  };
  function picCard(kind) {
    const p = PICS[kind], d = draft().b[kind];
    const src = d || img(kind) || (kind === 'logo' ? LOGO_FULL : kind === 'icon' ? LOGO_MARK : '');
    return `<div class="br-pic"><b>${esc(p.label)}</b><p class="small muted">${esc(p.where)}</p>
      <div class="prev ${kind === 'picture' ? 'cover' : ''}">${src ? `<img src="${esc(src)}" alt="">` : '<span class="small muted">No picture – the standard green background</span>'}</div>
      <input class="inp" type="file" accept="image/png,image/jpeg,image/webp" onchange="sparBrandPic('${kind}',this)" aria-label="Choose the ${esc(p.label.toLowerCase())}">
      <button type="button" class="btn sm" onclick="sparBrandPic('${kind}',null)">${kind === 'picture' ? 'No picture' : 'Use the standard SPAR picture'}</button></div>`;
  }
  function textsTable() {
    const t = draft().texts;
    if (!t.length) return '<p class="muted">No changes yet – every screen uses the standard wording.</p>';
    return `<div class="tbl-wrap"><table class="t"><thead><tr><th>Text on the screen</th><th>English</th><th>සිංහල</th><th>தமிழ்</th><th></th></tr></thead><tbody>${t.map((x, i) =>
      `<tr><td data-no-i18n>${esc(x.from)}</td><td data-no-i18n>${esc(x.en || '')}</td><td data-no-i18n>${esc(x.si || '')}</td><td data-no-i18n>${esc(x.ta || '')}</td>
        <td style="white-space:nowrap"><button class="btn sm" onclick="sparBrandText(${i})">Edit</button> <button class="btn sm" onclick="sparBrandTextDel(${i})">Remove</button></td></tr>`).join('')}</tbody></table></div>`;
  }
  VIEWS.branding = () => {
    const d = draft();
    return pageHead('Branding and wording', 'Names, texts, pictures and any wording on the screens – for everyone. Empty fields keep the standard text. Nothing changes until you click Save.',
      `<button class="btn pri" onclick="sparBrandSave()">Save for everyone</button><button class="btn" onclick="sparBrandReset()">Undo changes</button>`) + `
      <div class="panel"><h3>Sign-in page, browser tab and top bar</h3><div class="pb"><div class="br-grid" data-no-i18n>
        <div class="full"><label class="f" for="br_org">Organisation name</label><input class="inp" id="br_org" value="${esc(d.org)}" placeholder="SPAR Sri Lanka"><div class="small muted">Sign-in page, printed documents and the phone directory.</div></div>
        ${field('signInTitle', 'Sign-in heading')}${field('formTitle', 'Sign-in form heading')}
        ${field('signInText', 'Sign-in text', '', true)}${field('formText', 'Sign-in hint', '', true)}
        ${field('pageTitle', 'Browser tab title')}${field('appTitle', 'Top bar title')}
      </div></div></div>
      <div class="panel"><h3>Pictures</h3><div class="pb"><p class="small muted" style="margin-top:0">PNG, JPEG or WebP. Big pictures are made smaller automatically. Printed forms keep the standard SPAR logo.</p>
        <div class="br-pics">${Object.keys(PICS).map(picCard).join('')}</div></div></div>
      <div class="panel"><h3 style="display:flex;justify-content:space-between;align-items:center;gap:8px">Wording and labels <button class="btn sm" onclick="sparBrandText(-1)">Add a change</button></h3><div class="pb">
        <p class="small muted" style="margin-top:0">Change any text on any screen – menu names, buttons, field names such as "Employee number". Type the text exactly as it is shown in English, then the new wording. Leave a language empty to keep its standard wording.</p>
        ${textsTable()}</div></div>`;
  };
  const keep = () => { const d = draft(); ['signInTitle', 'formTitle', 'signInText', 'formText', 'pageTitle', 'appTitle'].forEach(k => { const e = document.getElementById('br_' + k); if (e) d.b[k] = e.value.trim(); }); const o = document.getElementById('br_org'); if (o) d.org = o.value.trim(); };
  const redraw = () => { keep(); render(); };

  /** Reads a picture, scales it down in the browser and keeps it as a data: URL in the draft. */
  window.sparBrandPic = (kind, input) => {
    const p = PICS[kind];
    if (!input) { keep(); draft().b[kind] = ''; render(); return; }
    const file = input.files && input.files[0]; if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { toast('Choose a PNG, JPEG or WebP picture.', 'err'); input.value = ''; return; }
    if (file.size > 15 * 1024 * 1024) { toast('The picture is too big (more than 15 MB).', 'err'); input.value = ''; return; }
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      URL.revokeObjectURL(url);
      const k = Math.min(1, p.w / im.naturalWidth, p.h / im.naturalHeight);
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
      const g = c.getContext('2d'); if (p.type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
      g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height);
      const data = c.toDataURL(p.type, 0.82);
      if (data.length > 1_900_000) { toast('The picture is still too big after scaling. Choose a simpler or smaller picture.', 'err'); return; }
      keep(); draft().b[kind] = data; render();
    };
    im.onerror = () => { URL.revokeObjectURL(url); toast('This picture cannot be read.', 'err'); };
    im.src = url;
  };
  window.sparBrandText = i => {
    keep();
    const t = draft().texts, x = i >= 0 ? t[i] : { from: '', en: '', si: '', ta: '' };
    const inp = (k, l, ph) => `<label class="f" for="bt_${k}">${esc(l)}</label><input class="inp" id="bt_${k}" value="${esc(x[k] || '')}" placeholder="${esc(ph || '')}" data-no-i18n>`;
    openModal(i >= 0 ? 'Change the wording' : 'Add a wording change', `<div data-no-i18n>${inp('from', 'Text on the screen (in English, exactly as shown)', 'e.g. Access Requests')}
      ${inp('en', 'New English wording', 'leave empty to keep the English')}${inp('si', 'සිංහල', '')}${inp('ta', 'தமிழ்', '')}</div>`,
    [{ label: 'Cancel' }, { label: 'OK', cls: 'pri', onClick: o => {
      const n = { from: o.querySelector('#bt_from').value.trim(), en: o.querySelector('#bt_en').value.trim(), si: o.querySelector('#bt_si').value.trim(), ta: o.querySelector('#bt_ta').value.trim() };
      if (!n.from) throw new Error('Type the text as it is shown on the screen.');
      if (!n.en && !n.si && !n.ta) throw new Error('Type the new wording in at least one language.');
      const rest = t.filter((y, j) => j !== i && y.from.trim().toLowerCase() !== n.from.toLowerCase());
      draft().texts = rest.concat([n]); setTimeout(render, 0);
    } }]);
  };
  window.sparBrandTextDel = i => { keep(); draft().texts.splice(i, 1); render(); };
  window.sparBrandReset = () => { DRAFT = null; render(); };
  window.sparBrandSave = () => {
    keep();
    const d = draft(), s = settings(); if (!s) return;
    const b = {};
    for (const k of ['pageTitle', 'appTitle', 'signInTitle', 'signInText', 'formTitle', 'formText']) if (d.b[k]) b[k] = String(d.b[k]).slice(0, 300);
    for (const k of Object.keys(PICS)) if (d.b[k]) b[k] = d.b[k];
    s.branding = b;
    s.uiTexts = d.texts.map(x => ({ from: x.from.slice(0, 300), en: (x.en || '').slice(0, 300), si: (x.si || '').slice(0, 300), ta: (x.ta || '').slice(0, 300) }));
    if (d.org) s.orgName = d.org.slice(0, 150);
    audit('CONFIG_UPDATED', 'Settings', 'branding', `Branding and wording: ${Object.keys(b).join(', ') || 'standard'}; ${s.uiTexts.length} wording change(s)`);
    DRAFT = null;
    commit('Saved. Everyone sees the new branding within a few seconds.');
  };
  // leaving the page throws the unsaved draft away
  const baseGo = go;
  go = function () { if (arguments[0] !== 'branding') DRAFT = null; return baseGo.apply(this, arguments); };
})();
