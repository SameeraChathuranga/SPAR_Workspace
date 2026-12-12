/* SPAR Workplace – service worker (installable app).
   Data (/api/…) is never cached: it always comes live from the server, so nothing personal is kept on the phone.
   The app shell (page, scripts, icons, help) is fetched from the network first and only served from the cache
   when the device is offline – the page then shows "Cannot reach the server" and retries by itself. */
const CACHE = 'spar-shell-v118';
const SHELL = ['index.html', 'help/release-notes.json', 'img/spar-logo-print.jpg', 'fonts/InterVariable.woff2', 'js/server-adapter.js', 'js/spar-extensions.js', 'js/spar-pdpa.js', 'js/spar-retail.js', 'js/spar-people.js', 'js/spar-platform.js', 'js/spar-workflow.js', 'js/spar-itsm.js', 'js/spar-forms.js', 'js/spar-docs.js', 'js/spar-formfields.js', 'js/spar-formdesign.js', 'js/spar-invoice.js', 'js/spar-budget.js', 'js/spar-profile.js', 'js/spar-reports.js', 'js/spar-xlsx.js', 'js/spar-report-core.js', 'js/spar-report-std.js', 'js/spar-insight.js', 'js/spar-masterdata.js', 'js/spar-scales.js', 'js/spar-posusers.js', 'js/spar-hdx.js', 'js/spar-facility.js', 'js/spar-crm.js', 'js/spar-issuetypes.js', 'js/spar-hddiv.js', 'js/spar-userperms.js', 'js/spar-permgroups.js', 'js/spar-gcimport.js', 'js/spar-registers-xl.js', 'js/spar-agentws.js', 'js/spar-storeops.js', 'js/spar-execdash.js', 'js/spar-positions.js', 'js/spar-reqtypes.js', 'js/spar-reqwf.js', 'js/spar-reqvis.js', 'js/spar-fielderr.js', 'js/spar-workspace.js', 'js/spar-about.js', 'js/spar-testpack.js', 'js/spar-registry.js', 'js/spar-regcode.js', 'js/spar-regreports.js', 'js/spar-regimport.js', 'js/spar-ux.js', 'js/spar-links.js', 'js/spar-home.js', 'js/spar-record.js', 'js/spar-lists.js', 'js/spar-signin.js', 'js/spar-hdws.js', 'js/spar-capex.js', 'js/spar-icons.js', 'js/spar-polish.js', 'js/spar-wphome.js', 'js/spar-net.js', 'js/spar-obsidian.js',
  'js/spar-directory.js', 'js/spar-assetdash.js', 'js/spar-network.js', 'js/spar-elvdesign.js', 'js/spar-locfilter.js', 'js/spar-ui.js', 'js/spar-qr.js', 'js/spar-mobile.js', 'js/spar-i18n.js', 'js/spar-i18n-dict.js', 'js/spar-lang.js', 'js/spar-theme.js', 'js/spar-branding.js', 'js/theme-core.js', 'css/spar-theme.css', 'css/spar-obsidian.css',
  'app.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'help/help-content.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.includes('/api/') || url.pathname.includes('/forms/')) return; // live data and signed-in-only forms are never cached
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});

/* phone notifications (Web Push): shown even when the app is closed; a tap opens the screen of the notification */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  const jobs = [self.registration.showNotification(d.title || 'SPAR', {
    body: d.body || '', icon: 'icons/icon-192.png', tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || 'index.html' }, vibrate: [120, 60, 120] })];
  if (d.badge && self.navigator && self.navigator.setAppBadge) jobs.push(self.navigator.setAppBadge(d.badge).catch(() => { }));
  e.waitUntil(Promise.all(jobs));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || 'index.html', self.registration.scope);
  if (url.origin !== self.location.origin) return;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const w = list.find(c => c.url.startsWith(self.registration.scope));
    if (w) { w.postMessage({ type: 'open', hash: url.hash }); return w.focus(); }
    return self.clients.openWindow(url.href);
  }));
});