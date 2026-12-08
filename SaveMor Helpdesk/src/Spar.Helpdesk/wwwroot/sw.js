/* SaveMor Partner Portal - service worker (installable app).
   BUILD is replaced by tools/Publish.ps1 with a fingerprint of the files, so every package is a new version by itself.
   In a package: the app shell is served from the cache straight away and a new version waits until the person taps "Update".
   In development (BUILD 'dev'): always the newest files from the disk.
   Live data (/api/...) is never stored here. The saved copy for working offline lives in IndexedDB per person (js/outbox.js). */
const BUILD = 'dev';
const CACHE = 'savemor-hd-' + BUILD;
const SHELL = ['/', '/index.html', '/offline.html', '/css/app.css', '/css/theme.css', '/js/theme.js', '/js/outbox.js', '/js/i18n.js', '/js/i18n-savemor.js', '/js/core.js', '/js/auth.js', '/js/tickets.js', '/js/staff.js', '/js/reports.js', '/js/admin.js', '/js/qr.js', '/js/mobile.js', '/js/xlsx.js', '/js/testcases.js', '/js/manage.js', '/js/md.js', '/js/report-core.js', '/js/report-std.js', '/js/workflow.js', '/js/pwa.js',
  '/manifest.webmanifest', '/icons/icon-96.png', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-192.png', '/icons/maskable-512.png', '/icons/apple-touch-icon.png', '/icons/favicon-64.png', '/brand/savemor-logo.jpg'];
importScripts('/js/outbox.js');

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => { if (BUILD === 'dev') return self.skipWaiting(); }));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('savemor-hd-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// the page asks for this when the person taps "Update"
self.addEventListener('message', e => { if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting(); });

const isPublicPicture = p => p === '/api/brand/logo' || p === '/api/brand/icon';
const save = (req, res) => { if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return res; };
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), p = url.pathname;
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (isPublicPicture(p)) { e.respondWith(fetch(e.request).then(r => save(e.request, r)).catch(() => caches.match(e.request).then(r => r || Response.error()))); return; }
  if (p.startsWith('/api/') || p.startsWith('/health') || p.startsWith('/help/') || p.startsWith('/switch')) return; // live or private: never stored
  if (e.request.mode === 'navigate') {
    const shell = () => caches.match('/index.html').then(r => r || caches.match('/offline.html'));
    e.respondWith(BUILD === 'dev' ? fetch(e.request).catch(shell) : shell().then(r => r || fetch(e.request)));
    return;
  }
  if (BUILD === 'dev') { e.respondWith(fetch(e.request).then(r => save(e.request, r)).catch(() => caches.match(e.request).then(r => r || Response.error()))); return; }
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request)).then(r => r || fetch(e.request).then(x => save(e.request, x))));
});

/* what waited for a connection is sent even if the app is closed (Android and desktop Chrome; iPhone sends at the next opening) */
self.addEventListener('sync', e => {
  if (e.tag !== 'hd-outbox') return;
  e.waitUntil(self.SparOutbox.replay((u, o) => fetch(u, o)).then(r => {
    if (r.sent) self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => l.forEach(c => c.postMessage({ type: 'refresh' })));
    if (r.stopped === 'network' || r.stopped === 'server') throw new Error('try again later'); // the browser retries
  }));
});

/* phone notifications (Web Push): shown even when the app is closed; a tap opens the ticket */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  const jobs = [self.registration.showNotification(d.title || 'SaveMor Helpdesk', {
    body: d.body || '', icon: '/icons/icon-192.png', badge: '/icons/icon-96.png', tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || '/' }, vibrate: [120, 60, 120] })];
  if (d.badge && self.navigator && self.navigator.setAppBadge) jobs.push(self.navigator.setAppBadge(d.badge).catch(() => { }));
  // an open app refreshes at once (new ticket, reply, status change)
  jobs.push(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => list.forEach(c => c.postMessage({ type: 'refresh' }))));
  e.waitUntil(Promise.all(jobs));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin);
  if (url.origin !== self.location.origin) return;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const w = list.find(c => new URL(c.url).origin === self.location.origin);
    if (w) { w.postMessage({ type: 'open', hash: url.hash || '#/' }); return w.focus(); }
    return self.clients.openWindow(url.href);
  }));
});
