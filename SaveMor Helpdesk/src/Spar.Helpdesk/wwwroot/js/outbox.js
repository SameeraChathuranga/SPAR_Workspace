/* Working without a connection. Loaded by the page (before core.js) and by the service worker.
   - Read copy: the signed-in person's own screens (status, profile, catalogue, ticket lists, opened tickets) in IndexedDB, one person at a
     time, at most MAX_CACHE answers and MAX_AGE_DAYS old, only on phones and installed apps; wiped at sign-out and when the session ends.
     Shared computers in a browser keep nothing. The service worker never stores /api answers in its own cache.
   - Outbox: a new ticket or a reply made offline waits here and is sent when the connection returns. Each carries a clientRef, so sending
     it twice (lost answer, page and service worker both trying) still makes one ticket or message on the server.
   Actions that need a decision on the server (assign, resolve, approve...) are not queued: they ask for a connection. */
(function (root) {
  'use strict';
  const NAME = 'savemor-hd-offline', MAX_CACHE = 80, MAX_AGE_DAYS = 14;
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((ok, no) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('cache', { keyPath: 'path' }); d.createObjectStore('outbox', { keyPath: 'id' }); d.createObjectStore('meta', { keyPath: 'k' }); };
    r.onsuccess = () => ok(r.result); r.onerror = () => { dbp = null; no(r.error); };
  }));
  const tx = async (store, mode, fn) => { const d = await open(); return new Promise((ok, no) => { const t = d.transaction(store, mode), s = t.objectStore(store); let out; const q = fn(s); if (q) q.onsuccess = () => { out = q.result; }; t.oncomplete = () => ok(out); t.onerror = t.onabort = () => no(t.error); }); };
  const get = (s, k) => tx(s, 'readonly', x => x.get(k));
  const all = s => tx(s, 'readonly', x => x.getAll());
  const put = (s, v) => tx(s, 'readwrite', x => x.put(v));
  const del = (s, k) => tx(s, 'readwrite', x => x.delete(k));
  const clear = s => tx(s, 'readwrite', x => x.clear());

  /** Sends what is waiting, oldest first. Stops at a lost connection (tried again later) or an ended session. */
  async function replay(fetchFn) {
    const items = (await all('outbox')).filter(x => !x.failed).sort((a, b) => a.at - b.at);
    let sent = 0;
    for (const it of items) {
      let r;
      try { r = await fetchFn('/api/' + it.path, { method: 'POST', credentials: 'same-origin', headers: { 'X-Helpdesk-Request': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(it.body) }); }
      catch (e) { return { sent, stopped: 'network' }; }
      if (r.status === 401) return { sent, stopped: 'session' };
      if (r.ok) { await del('outbox', it.id); sent++; continue; }
      if (r.status >= 500 || r.status === 429) return { sent, stopped: 'server' };
      // the server refused it (ticket closed, field missing): a person must look at it, sending again would not help
      const j = await r.json().catch(() => null);
      it.failed = (j && j.message) || 'The helpdesk refused this (' + r.status + ').'; await put('outbox', it);
    }
    return { sent, stopped: null };
  }
  root.SparOutbox = { get, all, put, del, clear, replay };
  if (typeof document === 'undefined') return;

  /* ------------------------------------------------------------------ page side, called from api() in core.js */
  const READ = /^(status|me|catalogue|notifications|tickets(\?.*)?|tickets\/\d+|kb(\?.*)?|kb\/\d+|md\/requests(\?.*)?)$/;
  const WRITE = /^(tickets|tickets\/\d+\/messages)$/;
  const newId = () => { const a = crypto.getRandomValues(new Uint8Array(16)); return [...a].map(b => b.toString(16).padStart(2, '0')).join(''); };
  const enabled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || /iphone|ipad|ipod|android/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) || matchMedia('(max-width: 760px)').matches;
  const listeners = new Set();
  const O = {
    online: true, stale: false, enabled,
    onChange(fn) { listeners.add(fn); },
    changed() { listeners.forEach(f => { try { f(); } catch (e) { /* a banner must not break the app */ } }); },
    /** Every new ticket and message gets a reference first, so even a request whose answer was lost cannot be made twice. */
    prepare(method, path, body) { if (method === 'POST' && WRITE.test(path) && body && !body.clientRef) body.clientRef = newId(); },
    async ok(method, path, data) {
      if (!O.online || O.stale) { O.online = true; O.stale = false; O.changed(); }
      if (method !== 'GET' || !READ.test(path) || !enabled()) return;
      try {
        if (path === 'me' && data && data.user) { const m = await get('meta', 'owner'); if (m && m.id !== data.user.id) { await clear('cache'); await clear('outbox'); } await put('meta', { k: 'owner', id: data.user.id }); }
        await put('cache', { path, data, at: Date.now() });
        const rows = await all('cache');
        const old = Date.now() - MAX_AGE_DAYS * 864e5, drop = rows.filter(r => r.at < old).concat(rows.filter(r => r.at >= old).sort((a, b) => b.at - a.at).slice(MAX_CACHE));
        for (const r of drop) await del('cache', r.path);
      } catch (e) { /* storage is full or blocked: the app still works online */ }
    },
    /** The server could not be reached: answer from the saved copy, or keep the new ticket or reply. undefined = nothing can be done offline. */
    async failed(method, path, body) {
      if (O.online) { O.online = false; O.changed(); }
      if (!enabled()) return undefined;
      try {
        if (method === 'GET' && READ.test(path)) { const c = await get('cache', path); if (c) { if (!O.stale) { O.stale = true; O.changed(); } return c.data; } return undefined; }
        if (method === 'POST' && WRITE.test(path) && body && (await get('meta', 'owner'))) {
          await put('outbox', { id: body.clientRef || newId(), path, body, at: Date.now(), title: body.title || (body.body ? String(body.body).slice(0, 80) : 'Reply') });
          O.changed(); O.requestSync();
          return { queued: true, id: 0, number: '' };
        }
      } catch (e) { /* e.g. photos too large for this phone's storage */ if (method === 'POST') throw new Error('This could not be saved on the device (storage is full). Remove the photos or connect and try again.'); }
      return undefined;
    },
    async wipeCache() { try { await clear('cache'); } catch (e) { /* nothing stored */ } },
    async wipeAll() { try { await clear('cache'); await clear('outbox'); await del('meta', 'owner'); } catch (e) { /* nothing stored */ } },
    pending: async () => { try { return await all('outbox'); } catch (e) { return []; } },
    remove: async id => { await del('outbox', id); O.changed(); },
    retry: async id => { const it = await get('outbox', id); if (it) { delete it.failed; await put('outbox', it); } return O.sync(); },
    /** Android and desktop Chrome can send while the app is closed; iPhone sends the next time the app is opened. */
    async requestSync() { try { const r = await navigator.serviceWorker.ready; if (r.sync) await r.sync.register('hd-outbox'); } catch (e) { /* sent at the next opening */ } },
    _busy: false,
    async sync() {
      if (O._busy) return null; O._busy = true;
      try { const r = await replay((u, o) => fetch(u, o)); if (r.stopped === null || r.stopped === 'session') { if (!O.online) { O.online = true; } } O.changed(); return r; }
      catch (e) { return null; } finally { O._busy = false; }
    },
  };
  root.SparOffline = O;
})(typeof self !== 'undefined' ? self : window);
