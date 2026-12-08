/* The installed app: connection bar and waiting items, new-version prompt, install banner, live events and the camera scanner. Loaded last. */
'use strict';
const pwaBar = () => { let b = $('#pwaBar'); if (!b) { b = document.createElement('div'); b.id = 'pwaBar'; document.body.prepend(b); } return b; };

/* ---------------------------------------------------------------- connection bar */
async function pwaDraw() {
  const O = window.SparOffline, list = O ? await O.pending() : [];
  const failed = list.filter(x => x.failed).length, waiting = list.length - failed, parts = [];
  if (O && !O.online) parts.push(`<div class="pwa-row warn" role="status"><b>${esc(tr('You are offline.'))}</b> ${esc(tr(O.enabled() ? 'Showing what was saved on this device.' : 'Connect to continue.'))}</div>`);
  else if (O && O.stale) parts.push(`<div class="pwa-row warn" role="status">${esc(tr('Showing what was saved on this device.'))}</div>`);
  if (list.length) parts.push(`<a class="pwa-row" href="#/outbox">${failed ? esc(failed + ' ' + tr('need your attention')) : esc(waiting + ' ' + tr('waiting to send'))} <u>${esc(tr('Open'))}</u></a>`);
  if (PWA.lost && O && O.online) parts.push(`<div class="pwa-row warn" role="status">${esc(tr('Reconnecting… updates may be slower until the connection returns.'))}</div>`);
  if (PWA.waiting) parts.push(`<div class="pwa-row info" role="status">${esc(tr('A new version of the app is ready.'))} <button class="btn sm" data-act="pwa-update">${esc(tr('Update'))}</button></div>`);
  const b = pwaBar(), html = parts.join(''); if (b.innerHTML !== html) b.innerHTML = html;
}
if (window.SparOffline) SparOffline.onChange(pwaDraw);
addEventListener('online', async () => { if (window.SparOffline) { await SparOffline.sync(); } if (typeof liveCheck === 'function') liveCheck(true); });
addEventListener('offline', () => { if (window.SparOffline) { SparOffline.online = false; SparOffline.changed(); } });
setInterval(() => { if (window.SparOffline && S.me && navigator.onLine) SparOffline.pending().then(l => { if (l.some(x => !x.failed)) SparOffline.sync(); }); }, 30000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && window.SparOffline && S.me) SparOffline.sync(); });

/* what is waiting to be sent */
VIEW.outbox = async () => {
  const list = window.SparOffline ? (await SparOffline.pending()).sort((a, b) => b.at - a.at) : [];
  return `<div class="page-h"><div><h1>${esc(tr('Waiting to send'))}</h1><p>${esc(tr('New tickets and replies made without a connection. They are sent automatically when the connection returns.'))}</p></div></div>
    <div class="panel">${list.length ? list.map(x => `<div class="pb" style="border-bottom:1px solid var(--line)"><b data-no-i18n>${esc(x.title)}</b><div class="small muted">${esc(x.path === 'tickets' ? tr('New ticket') : tr('Reply'))} · ${fdt(new Date(x.at).toISOString())}</div>
      ${x.failed ? `<div class="alert warn" style="margin:8px 0" data-no-i18n>${esc(x.failed)}</div>` : ''}<div class="actions" style="margin-top:6px">${x.failed ? `<button class="btn sm" data-act="ob-retry" data-id="${attr(x.id)}">${esc(tr('Try again'))}</button>` : ''}<button class="btn sm" data-act="ob-del" data-id="${attr(x.id)}">${esc(tr('Delete'))}</button></div></div>`).join('') : `<div class="empty">${esc(tr('Nothing is waiting.'))}</div>`}</div>`;
};
ACT['ob-del'] = el => confirmBox(tr('Delete'), tr('Delete this? It has not been sent.'), tr('Delete'), async () => { await SparOffline.remove(el.dataset.id); render(); }, true);
ACT['ob-retry'] = async el => { await SparOffline.retry(el.dataset.id); render(); };
// signing out removes what is saved on this device; anything unsent is mentioned first
const pwaSignout = ACT.signout;
ACT.signout = async (...a) => {
  const O = window.SparOffline, finish = async () => { if (O) await O.wipeAll(); wfWipeDrafts(); return pwaSignout(...a); };
  const n = O ? (await O.pending()).length : 0;
  if (n && navigator.onLine) await O.sync();
  const left = O ? (await O.pending()).length : 0;
  if (left) return confirmBox(tr('Sign out'), left + ' ' + tr('items have not been sent and will be lost if you sign out.'), tr('Sign out'), finish, true);
  return finish();
};
// after signing in, whatever waited goes out
const pwaLoadMe = loadMe;
loadMe = async function () { await pwaLoadMe.apply(this, arguments); liveConnect(); pwaInstallDraw(); if (window.SparOffline) { SparOffline.sync(); pwaDraw(); } };

/* ---------------------------------------------------------------- a new version: the person decides when (nothing typed is lost) */
const PWA = { waiting: null, reloading: false };
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.ready.then(reg => {
    const found = w => { if (navigator.serviceWorker.controller) { PWA.waiting = w; pwaDraw(); } };
    if (reg.waiting) found(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; if (w) w.addEventListener('statechange', () => { if (w.state === 'installed') found(w); }); });
    setInterval(() => reg.update().catch(() => { }), 3600000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => { }); });
  }).catch(() => { });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (PWA.asked && !PWA.reloading) { PWA.reloading = true; location.reload(); } });
}
ACT['pwa-update'] = () => { if (PWA.waiting) { PWA.asked = true; PWA.waiting.postMessage({ type: 'SKIP_WAITING' }); } };

/* ---------------------------------------------------------------- install banner (phones and tablets, until installed) */
const INSTALL_HIDE = 'spar.hd.installHidden';
const iosMajorMinor = () => { const m = /OS (\d+)_(\d+)/.exec(navigator.userAgent) || /Version\/(\d+)\.(\d+)/.exec(navigator.userAgent); return m ? [+m[1], +m[2]] : null; };
const iosTooOld = () => { if (!isIos()) return false; const v = iosMajorMinor(); return !!v && (v[0] < 16 || (v[0] === 16 && v[1] < 4)); };
const iosSafari = () => isIos() && /safari/i.test(navigator.userAgent) && !/crios|fxios|edgios|opios/i.test(navigator.userAgent);
function pwaInstallDraw() {
  const old = $('#pwaInstall'); if (old) old.remove();
  if (isStandalone() || !(isIos() || isAndroid()) || !window.isSecureContext) return;
  let hidden = 0; try { hidden = +localStorage.getItem(INSTALL_HIDE) || 0; } catch (e) { /* ignore */ }
  if (Date.now() - hidden < 14 * 864e5) return;
  let text, button = '';
  if (iosTooOld()) text = tr('This iPhone needs iOS 16.4 or later for the app and its notifications. Please update iOS; until then the helpdesk works in Safari without notifications.');
  else if (isIos() && !iosSafari()) text = tr('To install the app on iPhone or iPad, open this page in Safari.');
  else if (isIos()) { text = tr('Install the app: tap Share, then Add to Home Screen.'); button = `<button class="btn sm pri" data-act="install-app">${esc(tr('How'))}</button>`; }
  else { text = tr('Install the app for notifications and quick access.'); button = `<button class="btn sm pri" data-act="install-app">${esc(tr('Install App'))}</button>`; }
  const d = document.createElement('div'); d.id = 'pwaInstall'; d.setAttribute('data-no-i18n', '');
  d.innerHTML = `<img src="/icons/icon-96.png" alt="" width="36" height="36"><span>${esc(text)}</span>${button}<button class="pwa-x" data-act="pwa-install-hide" aria-label="${attr(tr('Close'))}">✕</button>`;
  document.body.appendChild(d);
}
ACT['pwa-install-hide'] = () => { try { localStorage.setItem(INSTALL_HIDE, String(Date.now())); } catch (e) { /* ignore */ } pwaInstallDraw(); };
addEventListener('appinstalled', () => { const d = $('#pwaInstall'); if (d) d.remove(); });
addEventListener('beforeinstallprompt', () => setTimeout(pwaInstallDraw, 0));

/* ---------------------------------------------------------------- live events: the server says when something changed (polling stays as the fallback) */
let LIVE_ES = null;
function liveConnect() {
  if (LIVE_ES || !S.me || !window.EventSource || document.visibilityState !== 'visible') return;
  const onTicket = S.route.parts[0] === 'ticket' ? +S.route.parts[1] : 0; LIVE_ES = new EventSource('/api/live' + (onTicket ? '?ticket=' + onTicket : '')); LIVE_ES.ticket = onTicket;
  LIVE_ES.addEventListener('open', () => { const back = PWA.lost; window.SPAR_LIVE_ON = true; PWA.lost = false; clearTimeout(PWA.lostT); pwaDraw(); if (back && typeof liveCheck === 'function') liveCheck(true); /* whatever was missed while the connection was down */ });
  LIVE_ES.addEventListener('ticket', () => { if (typeof softRefresh === 'function') softRefresh().catch(() => { }); });
  LIVE_ES.addEventListener('changed', () => { if (typeof liveCheck === 'function') liveCheck(true); });
  LIVE_ES.onerror = () => { window.SPAR_LIVE_ON = false; clearTimeout(PWA.lostT); PWA.lostT = setTimeout(() => { if (!window.SPAR_LIVE_ON) { PWA.lost = true; pwaDraw(); } }, 15000); if (LIVE_ES && LIVE_ES.readyState === EventSource.CLOSED) { LIVE_ES = null; } };
}
function liveClose() { if (LIVE_ES) { LIVE_ES.close(); LIVE_ES = null; } window.SPAR_LIVE_ON = false; }
// a hidden tab holds no connection: browsers allow only a few to one server
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') liveConnect(); else liveClose(); });
// the connection follows the ticket on screen: opening one is checked for permission on the server
addEventListener('hashchange', () => { const on = /^#\/ticket\/\d+/.test(location.hash) ? +location.hash.split('/')[2] : 0; if (LIVE_ES && (LIVE_ES.ticket || 0) !== on) { liveClose(); setTimeout(liveConnect, 50); } });
const pwaSignoutLive = ACT.signout;
ACT.signout = async (...a) => { liveClose(); return pwaSignoutLive(...a); };

/* ---------------------------------------------------------------- camera scanner: QR codes and barcodes */
const canScan = () => 'BarcodeDetector' in window && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext;
/** Opens the camera and calls done(text) once. Where the browser has no scanner (iPhone Safari) the code can be typed. */
async function scanOpen(title, done) {
  const box = `<div id="scanBox"></div><label class="f" for="scanTyped">${esc(tr('Or type it'))}</label><input class="inp" id="scanTyped" autocomplete="off">`;
  let stream = null, stopped = false;
  const stop = () => { stopped = true; if (stream) stream.getTracks().forEach(t => t.stop()); };
  modal(title, box, [{ label: tr('Cancel'), run: stop }, { label: tr('Use'), cls: 'pri', run: ov => { const v = val(ov, '#scanTyped').trim(); if (!v) return false; stop(); done(v); } }]);
  const host = $('#scanBox');
  if (!canScan()) { host.innerHTML = `<div class="alert info">${esc(tr(isIos() ? 'iPhone: point the normal Camera app at the ticket QR code and tap the link, or type the number here.' : 'This browser cannot scan with the camera. Type the number here.'))}</div>`; return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    if (stopped) { stream.getTracks().forEach(t => t.stop()); return; }
    host.innerHTML = '<video id="scanVideo" playsinline muted autoplay style="width:100%;max-height:50vh;border-radius:10px;background:#000"></video>';
    const video = $('#scanVideo'); video.srcObject = stream; await video.play();
    const det = new BarcodeDetector({ formats: (await BarcodeDetector.getSupportedFormats()).filter(f => ['qr_code', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39'].includes(f)) });
    const tick = async () => {
      if (stopped || !document.contains(video)) { stop(); return; }
      try { const r = await det.detect(video); if (r.length) { stop(); closeModal(); if (navigator.vibrate) navigator.vibrate(60); done(r[0].rawValue); return; } } catch (e) { /* the next frame */ }
      setTimeout(tick, 250);
    };
    tick();
  } catch (e) { host.innerHTML = `<div class="alert warn">${esc(tr('The camera could not be opened. Allow the camera for this site, or type the number here.'))}</div>`; }
}
/** A scanned ticket QR opens the ticket; any other code is looked up in the ticket list. */
ACT['scan-ticket'] = () => scanOpen(tr('Scan a code'), text => {
  try { const u = new URL(text); if (u.origin === location.origin && /^#\//.test(u.hash)) { location.hash = u.hash; return; } } catch (e) { /* not a link */ }
  go('#/tickets?' + qs({ view: 'all', q: text }));
});
const pwaTickets = VIEW.tickets;
VIEW.tickets = async (...a) => { const h = await pwaTickets(...a); return isPhone() ? h.replace(/(<div class="page-h[^"]*">[\s\S]*?<div class="actions[^"]*">)/, `$1<button class="btn" data-act="scan-ticket">${ic('search', 15)} ${esc(tr('Scan'))}</button>`) : h; };
// barcode fields of item requests get a scan button on devices that can scan
ACT['scan-field'] = el => { const f = document.getElementById(el.dataset.for); scanOpen(tr('Scan the barcode'), text => { if (f) { f.value = text; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true })); } }); };
new MutationObserver(() => {
  if (!canScan() || !isPhone()) return;
  $$('input[id*="barcode" i]:not([data-scan])').forEach(i => { i.dataset.scan = '1'; if (i.id !== 'scanTyped') i.insertAdjacentHTML('afterend', `<button type="button" class="btn sm" style="margin-top:4px" data-act="scan-field" data-for="${attr(i.id)}">${esc(tr('Scan'))}</button>`); });
}).observe(document.body, { childList: true, subtree: true });
/* every ticket has a QR code that opens it (print it on a job sheet or show it to a colleague) */
const pwaTicketHtml = ticketHtml;
ticketHtml = function () { return pwaTicketHtml.apply(this, arguments).replace('<button class="btn" data-act="t-print">', `<button class="btn" data-act="t-qr">QR</button>$&`); };
ACT['t-qr'] = () => { const t = TV.data.ticket; modal(t.number, `<div style="display:flex;justify-content:center;background:#fff;padding:12px;border-radius:10px">${SparQR.svg(location.origin + '/#/ticket/' + t.id, { size: 230 })}</div><p class="small muted" style="text-align:center">${esc(tr('Scan to open this ticket. Only people allowed to see it can open it.'))}</p>`, [{ label: tr('Close') }]); };

if (document.readyState !== 'loading') pwaDraw(); else addEventListener('DOMContentLoaded', pwaDraw);

/* Reset app caches (Server Manager): when the date changes, this device clears the saved app files once and reloads */
(async function pwaEpoch() {
  try {
    const st = await fetch('/api/status', { credentials: 'same-origin', headers: { 'X-Helpdesk-Request': '1' } }).then(r => r.json()), now = String(st.cacheEpoch || 0), key = 'spar.hd.cacheEpoch', was = localStorage.getItem(key);
    localStorage.setItem(key, now);
    if (was !== null && was !== now && now !== '0') { for (const k of await caches.keys()) await caches.delete(k); for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); location.reload(); }
  } catch (e) { /* offline: checked at the next opening */ }
})();
