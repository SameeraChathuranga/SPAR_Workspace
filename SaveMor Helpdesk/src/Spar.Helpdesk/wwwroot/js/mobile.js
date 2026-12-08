/* SaveMor Partner Portal – mobile app layer.
   Installable app (manifest + service worker), bottom tab bar and "More" sheet on phones, the "Get the app" page
   (also public at #/app, with a QR code for computers), share link, and smaller photo uploads from phone cameras.
   Loaded after the other scripts; it wraps shell() and readFiles() from core.js. */
'use strict';
Object.assign(ICONS, {
  home: 'M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5', list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01', book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5',
  more: 'M5 12h.01M12 12h.01M19 12h.01', chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2', table: 'M3 4h18v16H3zM3 10h18M3 15h18M9 4v16', users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  store: 'M3 9l1.5-5h15L21 9M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM5 13v8h14v-8M10 21v-5h4v5', signal: 'M2 20h.01M7 20v-4M12 20v-8M17 20V8M22 4v16',
  phone: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2', download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  share: 'M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13', key: 'M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4',
  refresh: 'M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0 1 14.8-3.4L23 10M1 14l4.7 4.4A9 9 0 0 0 20.5 15', pdf: 'M6 2h9l5 5v15H6zM14 2v6h6M9 15h6',
  globe: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20',
});

/* ---------------------------------------------------------------- language (English, Sinhala, Tamil) */
if (window.SparI18n) SparI18n.skip('.msg .body,.mono');
const langPicker = () => window.SparI18n ? SparI18n.pickerHtml('big') : '';
ACT.lang = () => modal('Language', `<p class="small muted" style="margin-top:0" data-no-i18n>English · සිංහල · தமிழ்</p>${langPicker()}`, [{ label: 'Close' }]);

/* ---------------------------------------------------------------- guides and documents (main menu) */
VIEW.guides = () => {
  const card = (icon, title, text, href, button, blank) => `<div class="panel guide"><div class="pb"><div class="guide-ic">${ic(icon, 26)}</div><div class="guide-tx"><h3>${esc(title)}</h3><p>${esc(text)}</p>
    <a class="btn ${blank ? 'pri' : ''}" href="${attr(href)}" ${blank ? 'target="_blank" rel="noopener"' : ''}>${esc(button)}</a></div></div></div>`;
  return `<div class="page-h"><div><h1>Guides and documents</h1><p>Everything you need to use the helpdesk – read on screen, print or save.</p></div></div>
    ${window.SparI18n && SparI18n.lang !== 'en' ? '<div class="alert info">The documents are in English.</div>' : ''}
    <div class="guides">
      ${card('pdf', 'Step-by-step user journey', 'Every step from the sign-in screen to a closed ticket, in plain words with pictures of the screens.', '/help/SaveMor_Partner_Helpdesk_User_Journey.pdf', 'Open PDF', true)}
      ${card('book', 'User guide', 'How the helpdesk works for stores, SPAR IT and the vendor: signing in, reporting, following and closing tickets, reports.', '/help/SaveMor_Partner_Helpdesk_Guide.pdf', 'Open PDF', true)}
      ${S.me && S.me.isVendor ? '' : card('help', 'Self-help', 'Quick fixes for common store problems – try them before reporting.', '#/kb', 'Open page')}
      ${card('phone', 'Mobile app', 'Install the helpdesk on Android or iPhone, with a QR code to scan from a computer.', '#/app', 'Open page')}
    </div>
    <p class="small muted">Need help with the helpdesk itself? Call the SPAR IT service desk.</p>`;
};

/* ---------------------------------------------------------------- installable app */
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /android/i.test(navigator.userAgent);
const isPhone = () => isIos() || isAndroid() || matchMedia('(max-width: 760px)').matches;
document.documentElement.classList.toggle('standalone', isStandalone());
let INSTALL_EVT = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); INSTALL_EVT = e; });
addEventListener('appinstalled', () => { INSTALL_EVT = null; toast('The SaveMor Partner Portal app is installed. Open it from the icon on your home screen.'); });
if ('serviceWorker' in navigator && window.isSecureContext) {
  const reg = () => navigator.serviceWorker.register('/sw.js').catch(() => { /* the site still works without it */ });
  if (document.readyState === 'complete') reg(); else addEventListener('load', reg);
}
const APP_LINK = () => location.origin + '/#/app';
const IOS_SHARE = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#0A84FF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px" aria-label="Share"><path d="${ICONS.share}"/></svg>`;

function appInstallHtml(isPublic) {
  const sa = isStandalone(), phone = isPhone(), ios = isIos();
  const qr = `<div class="panel appi-qr"><h3>On a computer? Scan with your phone</h3><div class="pb">${SparQR.svg(APP_LINK(), { size: 190 })}
      <div class="small muted mono" style="word-break:break-all;margin-top:6px">${esc(APP_LINK())}</div><p class="small" style="margin-bottom:0">Point the phone's camera at the code and tap the link that appears.</p></div></div>`;
  const android = `<div class="panel"><h3>${ic('phone', 17)} Android – Chrome</h3><div class="pb"><ol class="appi-steps">
      <li>Open the link in <b>Chrome</b>.</li><li>Tap <b>Install the app</b> on this page – or Chrome's menu <b>⋮</b> › <b>Install app</b> (or <b>Add to Home screen</b>).</li>
      <li>Tap <b>Install</b>. The <b>SaveMor Help</b> icon appears on your home screen.</li></ol></div></div>`;
  const iphone = `<div class="panel"><h3>${ic('phone', 17)} iPhone / iPad – Safari</h3><div class="pb"><ol class="appi-steps">
      <li>Open the link in <b>Safari</b>.</li><li>Tap the <b>Share</b> button ${IOS_SHARE} (bottom of the screen).</li>
      <li>Scroll down, tap <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol></div></div>`;
  const platform = ios ? iphone + android : android + iphone;
  return `<div class="appi">
    <div class="appi-hero"><img src="/icons/icon-192.png" alt="" width="68" height="68"><div><h2>SaveMor Partner Portal app</h2><p>iPhone and Android · free · no app store needed</p></div></div>
    ${sa ? '<div class="alert ok">✓ You are using the installed app.</div>' : `
      <div class="appi-cta"><button class="btn pri big" data-act="install-app">${ic('download', 18)} Install the app</button><button class="btn big" data-act="share-app">${ic('share', 18)} Send the link</button></div>
      ${window.isSecureContext ? '' : '<div class="alert warn">This address is not secure (it does not start with https://). Phones install the full app only from the secure address – ask SPAR IT for it.</div>'}`}
    <div class="appi-grid">${phone ? platform + qr : qr + platform}</div>
    <div class="panel"><h3>What you get</h3><div class="pb"><ul class="appi-feat">
      <li>Opens full screen from its own icon, like any other app</li><li>Report a problem with a photo straight from the camera</li>
      <li>Follow your tickets, answer SPAR IT and confirm the fix</li><li>Always up to date – it updates itself, nothing to download again</li>
      <li>Secure – you sign in as usual; your own recent tickets are kept on the phone for offline use and removed when you sign out</li></ul></div></div>
    ${isPublic ? '<p style="margin-top:4px"><a class="btn" href="#/signin">Back to sign in</a></p>' : ''}</div>`;
}
VIEW.app = () => `<div class="page-h"><div><h1>Mobile app</h1><p>Install the helpdesk on your phone, or send the link to your staff.</p></div></div>${appInstallHtml(false)}`;
ACT['install-app'] = async () => {
  if (INSTALL_EVT) { INSTALL_EVT.prompt(); const r = await INSTALL_EVT.userChoice; INSTALL_EVT = null; if (r.outcome === 'accepted') toast('Installing the SaveMor Partner Portal app…'); return; }
  if (isIos()) return modal('Install on iPhone / iPad', `<ol class="appi-steps" style="margin:0"><li>This page must be open in <b>Safari</b>.</li><li>Tap the <b>Share</b> button ${IOS_SHARE}.</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol>`);
  modal('Install the app', `<ol class="appi-steps" style="margin:0"><li>Open the browser menu <b>⋮</b> (Chrome) or <b>…</b> (Edge).</li><li>Choose <b>Install app</b> or <b>Add to Home screen</b>.</li></ol>
    ${window.isSecureContext ? '' : '<div class="alert warn" style="margin-top:10px">Installing needs the secure address (https://). Ask SPAR IT for it.</div>'}`);
};
ACT['share-app'] = async () => {
  const url = APP_LINK();
  if (navigator.share) { try { await navigator.share({ title: 'SaveMor Helpdesk app', text: 'Install the SPAR SaveMor Partner Portal app on your phone:', url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); toast('Link copied – paste it into WhatsApp, SMS or e-mail.'); return; } catch (e) { /* not allowed – show it */ }
  modal('Send the link', `<p style="margin-top:0">Copy this link and send it to your staff:</p><input class="inp mono" readonly value="${attr(url)}" id="shareUrl">`);
  setTimeout(() => { const i = $('#shareUrl'); if (i) i.select(); }, 50);
};

/* ---------------------------------------------------------------- bottom tab bar and "More" sheet (phones) */
const BN_ICON = { '': 'home', new: 'plus', tickets: 'list', kb: 'book', status: 'signal', reports: 'chart', maker: 'table', users: 'users', admin: 'settings', stores: 'store', guides: 'pdf' };
const baseProfile = VIEW.profile;
VIEW.profile = (...a) => baseProfile(...a) + `<div class="panel"><h3>Language</h3><div class="pb">${langPicker()}</div></div>`;
function bottomItems() {
  const m = S.me, all = navItems();
  const main = m.isMdRole ? ['md', 'mdfiles'] : m.isIr ? ['', 'new', 'tickets', 'kb'] : m.isVendor ? ['', 'tickets', 'kb'] : ['', 'tickets', 'new', 'kb'];
  return { main: main.map(k => all.find(a => a[0] === k)).filter(Boolean), rest: all.filter(a => !main.includes(a[0])) };
}
function renderBottomNav() {
  const app = $('#app'); if (!S.me || !app) return;
  let nav = $('#bnav');
  if (!nav) { nav = document.createElement('nav'); nav.id = 'bnav'; nav.className = 'bnav'; nav.setAttribute('aria-label', 'App navigation'); app.appendChild(nav); }
  const m = S.me, cur = S.route.parts[0] || '', { main, rest } = bottomItems();
  const short = { '': m.isIr ? 'Home' : 'Dashboard', new: m.isIr ? 'Report' : 'New', tickets: m.isVendor ? 'Queue' : m.isIr ? 'Our tickets' : 'Tickets', kb: m.isIr ? 'Self-help' : 'Knowledge' };
  const moreCur = rest.some(([k]) => k === cur) || ['profile', 'app'].includes(cur);
  nav.innerHTML = main.map(([k, l]) => `<a href="#/${k}" class="${k === 'new' ? 'bn-pri' : ''}" ${cur === k || (k === 'tickets' && cur === 'ticket') ? 'aria-current="page"' : ''}><span class="bn-ic">${ic(BN_ICON[k] || 'help', 22)}</span><span class="bn-l">${esc(short[k] || l)}</span></a>`).join('')
    + `<button type="button" data-act="more" ${moreCur ? 'aria-current="page"' : ''}><span class="bn-ic">${ic('more', 22)}</span><span class="bn-l">More</span></button>`;
}
const baseShell = shell;
shell = function () { baseShell.apply(this, arguments); renderBottomNav(); };

function closeSheet() { $$('.sheet-ov').forEach(o => o.remove()); }
ACT.more = () => {
  if ($('.sheet-ov')) { closeSheet(); return; }
  const m = S.me, { rest } = bottomItems();
  const row = (inner, attrs) => `<${attrs.href ? 'a' : 'button type="button"'} class="sheet-i" ${attrs.href ? `href="${attr(attrs.href)}"` : ''} ${attrs.act ? `data-act="${attrs.act}"` : ''} ${attrs.blank ? 'target="_blank" rel="noopener"' : ''}>${inner}</${attrs.href ? 'a' : 'button'}>`;
  const ov = document.createElement('div'); ov.className = 'overlay sheet-ov';
  ov.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="More"><div class="sheet-grab"></div>
    <div class="sheet-user"><span class="avatar">${esc(initials(m.user.name))}</span><div><b>${esc(m.user.name)}</b><div class="small muted">${esc(m.user.orgName)} · ${esc(m.roleLabel)}</div></div></div>
    ${rest.length ? `<div class="sheet-grid">${rest.map(([k, l]) => row(`${ic(BN_ICON[k] || 'help', 22)}<span>${esc(l)}</span>`, { href: '#/' + k })).join('')}</div>` : ''}
    <div class="sheet-lang"><span>${ic('globe', 18)}</span>${langPicker()}</div>
    <div class="sheet-list">
      ${row(`${ic('user', 20)}<span>My profile</span>`, { href: '#/profile' })}
      ${row(`${ic('key', 20)}<span>Change password</span>`, { act: 'change-password' })}
      ${isStandalone() ? row(`${ic('refresh', 20)}<span>Refresh</span>`, { act: 'app-refresh' }) : row(`${ic('phone', 20)}<span>Get the mobile app</span>`, { href: '#/app' })}
      ${row(`${ic('pdf', 20)}<span>User guide (PDF)</span>`, { href: '/help/SaveMor_Partner_Helpdesk_Guide.pdf', blank: true })}
      ${row(`${ic('pdf', 20)}<span>Step-by-step journey (PDF)</span>`, { href: '/help/SaveMor_Partner_Helpdesk_User_Journey.pdf', blank: true })}
      ${row(`${ic('out', 20)}<span>Sign out</span>`, { act: 'signout' })}</div></div>`;
  ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('.sheet-i')) setTimeout(closeSheet, 0); });
  document.body.appendChild(ov);
};
ACT['app-refresh'] = () => location.reload();
addEventListener('hashchange', closeSheet);
// the user menu (avatar) also offers the app
const baseUserMenu = ACT['user-menu'];
ACT['user-menu'] = (...a) => {
  baseUserMenu(...a); const d = $('#userDrop');
  if (d && !d.classList.contains('hidden') && !isStandalone() && !d.querySelector('[href="#/app"]')) {
    const so = d.querySelector('[data-act="signout"]'); if (so) so.insertAdjacentHTML('beforebegin', '<a class="ni" style="display:block;color:inherit;text-decoration:none" href="#/app">Get the mobile app</a>');
  }
};
// real time: a new look or brand colours saved by an administrator reach every open screen within ~20 seconds
let LOOK = '';
setInterval(async () => {
  if (document.visibilityState !== 'visible' || /^#\/admin\/appearance/.test(location.hash)) return;
  try {
    if (!LOOK) LOOK = JSON.stringify((S.status && S.status.brand) || {}); // what this page started with
    const s = await api('GET', 'status'); const b = s.brand || {}; const now = JSON.stringify(b);
    if (now !== LOOK) { applyBrand(b); S.status.brand = b; if (S.me) S.me.brand = Object.assign(S.me.brand || {}, b); }
    LOOK = now;
  } catch (e) { /* the next check tries again */ }
}, 20000);
// back in the app after a while: show fresh data
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
  if (S.me && hiddenAt && Date.now() - hiddenAt > 60000 && !$('.overlay') && !document.activeElement.matches('input,textarea,select')) render();
});

/* ---------------------------------------------------------------- photos from phone cameras: shrink before upload */
const SHRINK_TYPES = /^image\/(jpeg|png|webp)$/;
function readOne(f, maxMb) {
  return new Promise((ok, bad) => {
    if (f.size > (maxMb || 10) * 1048576) return bad(new Error(f.name + ' is larger than ' + (maxMb || 10) + ' MB.'));
    const r = new FileReader(); r.onerror = () => bad(new Error(f.name + ' could not be read.')); r.onload = () => ok({ name: f.name, data: r.result }); r.readAsDataURL(f);
  });
}
async function shrinkImage(f) {
  const bmp = await createImageBitmap(f);
  const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  if (bmp.close) bmp.close();
  return c.toDataURL('image/jpeg', 0.85);
}
readFiles = function (input, maxMb) {
  const files = [...((input && input.files) || [])];
  return Promise.all(files.map(async f => {
    if (SHRINK_TYPES.test(f.type) && f.size > 1200000 && window.createImageBitmap) {
      try { const data = await shrinkImage(f); return { name: f.name.replace(/\.[^.]+$/, '') + '.jpg', data }; } catch (e) { /* fall back to the original file */ }
    }
    return readOne(f, maxMb);
  }));
};
