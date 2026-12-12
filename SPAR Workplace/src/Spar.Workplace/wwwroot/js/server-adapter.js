/* =====================================================================
   SPAR Workplace – server adapter
   Loaded after the application script. Replaces browser storage with the
   PostgreSQL backend:
     • sign-in, sessions and passwords are checked by the server
     • every saveDB() sends only the records that changed (with versions)
     • other users' changes are pulled in every few seconds
     • backups, import, restore and reset go through the server
   The application's own business logic is unchanged.
   ===================================================================== */
'use strict';
(function () {
  const DOC = '__doc', KEYS = '__collections';
  const NEWEST = new Set(['audit', 'notifications', 'selfTestRuns']);
  const POLL_MS = 8000;
  const S = { seq: 0, snap: new Map(), keys: new Set(), ready: false, paused: 0, busy: false, again: false, timer: null, retry: null,
    state: 'idle', backups: null, maxKb: 10240, org: '', pendingRender: false, site: 'LIVE', restoreToken: null };
  window.SPAR_SERVER = S; // diagnostics only

  /* ------------------------------------------------------------- http */
  async function http(method, path, body) {
    let res;
    try {
      res = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store',
        headers: Object.assign({ Accept: 'application/json' }, method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-SPAR-Request': '1' },
          S.restoreToken && path === 'api/sync' ? { 'X-SPAR-Restore': S.restoreToken } : {}),
        body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) { const err = new Error('The server could not be reached. Check the network connection.'); err.offline = true; throw err; }
    let data = null; try { data = await res.json(); } catch (e) { /* empty body */ }
    if (res.status === 401 && S.ready) { sessionEnded((data && data.message) || 'Your session has ended. Please sign in again.'); const e = new Error('Signed out.'); e.status = 401; throw e; }
    return { status: res.status, data: data || {} };
  }
  async function api(method, path, body) {
    const r = await http(method, path, body);
    if (r.status >= 400) { const e = new Error(r.data.message || ('The server returned an error (' + r.status + ').')); e.status = r.status; e.data = r.data; throw e; }
    return r.data;
  }

  /* ------------------------------------------------------------- snapshot of what the server holds */
  function snapOf(c) { let m = S.snap.get(c); if (!m) S.snap.set(c, m = new Map()); return m; }
  function setSnap(c, id, v, j) { snapOf(c).set(id, { v, j }); }

  function loadPayload(p) {
    const d = {}; S.snap = new Map(); let keys = [];
    for (const [c, rows] of Object.entries(p.cols || {})) {
      if (c === DOC) {
        for (const [id, v, data] of rows) { setSnap(DOC, id, v, JSON.stringify(data)); if (id === KEYS) keys = data || []; else d[id] = data; }
      } else {
        d[c] = rows.map(r => r[2]);
        for (const r of rows) setSnap(c, r[0], r[1], JSON.stringify(r[2]));
      }
    }
    S.keys = new Set(keys);
    Object.keys(d).forEach(k => { if (Array.isArray(d[k])) S.keys.add(k); });
    S.keys.forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
    S.seq = p.seq || 0;
    return d;
  }

  /* Records that differ from the server copy: [collection, id, baseVersion, data|null, json] */
  function diff() {
    const out = [];
    // the application expects every collection to exist, even after an import or restore of an older file
    S.keys.forEach(k => { if (!Array.isArray(DB[k])) DB[k] = []; });
    Object.keys(DB).forEach(k => { if (Array.isArray(DB[k])) S.keys.add(k); });
    for (const c of Object.keys(DB)) {
      const val = DB[c];
      if (Array.isArray(val)) {
        const m = S.snap.get(c) || new Map(), seen = new Set();
        const list = NEWEST.has(c) ? val.slice().reverse() : val;
        for (const r of list) {
          if (!r || typeof r !== 'object' || r.id == null || r.id === '') continue;
          const id = String(r.id); if (seen.has(id)) continue; seen.add(id);
          const j = JSON.stringify(r), o = m.get(id);
          if (!o || o.j !== j) out.push([c, id, o ? o.v : 0, r, j]);
        }
        for (const [id, o] of m) if (!seen.has(id)) out.push([c, id, o.v, null, null]);
      } else if (val !== undefined) {
        const o = S.snap.get(DOC) && S.snap.get(DOC).get(c), j = JSON.stringify(val);
        if (!o || o.j !== j) out.push([DOC, c, o ? o.v : 0, val, j]);
      }
    }
    for (const [c, m] of S.snap) {
      if (c === DOC) { for (const [id, o] of m) if (id !== KEYS && !(id in DB)) out.push([DOC, id, o.v, null, null]); }
      else if (!(c in DB)) for (const [id, o] of m) out.push([c, id, o.v, null, null]);
    }
    const arr = [...S.keys].sort(), aj = JSON.stringify(arr);
    const ko = S.snap.get(DOC) && S.snap.get(DOC).get(KEYS);
    if (!ko || ko.j !== aj) out.push([DOC, KEYS, ko ? ko.v : 0, arr, aj]);
    return out;
  }

  function localFind(c, id) {
    if (c === DOC) return DB[id];
    const a = DB[c]; if (!Array.isArray(a)) return undefined;
    return a.find(r => r && String(r.id) === id);
  }
  function replaceLocal(c, id, data) {
    if (c === DOC) { if (id !== KEYS) DB[id] = data; return; }
    if (!Array.isArray(DB[c])) DB[c] = [];
    const r = DB[c].find(x => x && String(x.id) === id);
    if (r) { Object.keys(r).forEach(k => delete r[k]); Object.assign(r, data); }
    else if (NEWEST.has(c)) DB[c].unshift(data); else DB[c].push(data);
  }
  function removeLocal(c, id) {
    if (c === DOC) { delete DB[id]; return; }
    const a = DB[c]; if (!Array.isArray(a)) return;
    const i = a.findIndex(x => x && String(x.id) === id); if (i >= 0) a.splice(i, 1);
  }

  /* Changes made by other people */
  function applyRemote(list) {
    let n = 0;
    for (const [c, id, v, data] of list || []) {
      const o = S.snap.get(c) && S.snap.get(c).get(id);
      if (o && o.v >= v) continue;
      if (c === DOC && id === KEYS) { setSnap(DOC, KEYS, v, JSON.stringify(data)); (data || []).forEach(k => { if (!Array.isArray(DB[k])) DB[k] = []; }); continue; }
      const cur = localFind(c, id);
      if (o && cur !== undefined && JSON.stringify(cur) !== o.j) continue; // unsaved local edit – the next save reports the conflict
      if (data === null) { removeLocal(c, id); S.snap.get(c) && S.snap.get(c).delete(id); }
      else { replaceLocal(c, id, data); setSnap(c, id, v, JSON.stringify(data)); }
      n++;
    }
    if (n) afterRemote();
  }
  function canRender() {
    if (document.querySelector('#modalRoot .overlay')) return false;
    const a = document.activeElement;
    return !(a && a.closest && a.closest('#content') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  }
  function afterRemote() {
    _permCache = {}; _scopeCache = {};
    if (CU) { const me = byId('users', CU.id); if (!me || me.status !== 'ACTIVE') { sessionEnded('Your user account is no longer active.'); return; } CU = me; }
    try { syncCustomModules(); renderBell(); renderNav(); } catch (e) { console.error(e); }
    if (canRender()) { try { render(); } catch (e) { console.error(e); } } else S.pendingRender = true;
  }

  /* ------------------------------------------------------------- push */
  function setState(s, msg) {
    S.state = s;
    const el = document.getElementById('syncState'); if (!el) return;
    const t = { saved: 'All changes saved', saving: 'Saving…', offline: 'Not saved – retrying', idle: '' }[s] || '';
    el.textContent = t; el.className = 'sync-pill ' + s; el.title = msg || t;
  }
  function queueFlush() { clearTimeout(S.timer); S.timer = setTimeout(flush, 0); }

  async function flush() {
    if (!S.ready || S.paused) return;
    if (S.busy) { S.again = true; return; }
    const ch = diff();
    if (!ch.length) { if (S.state !== 'offline') setState('saved'); return; }
    S.busy = true; S.again = false; setState('saving');
    let reload = null;
    try {
      const r = await http('POST', 'api/sync', { baseSeq: S.seq, changes: ch.map(x => x.slice(0, 4)) });
      const d = r.data;
      if (r.status === 200 && d.status === 'ok') {
        const sent = new Map(ch.map(x => [x[0] + '\u0001' + x[1], x]));
        for (const [c, id, v, data, flag] of d.applied || []) {
          const x = sent.get(c + '\u0001' + id);
          if (flag === 'deleted' || flag === 'gone' || (flag === 'kept' && x && x[3] === null)) { S.snap.get(c) && S.snap.get(c).delete(id); continue; }
          if (data) { replaceLocal(c, id, data); setSnap(c, id, v, JSON.stringify(data)); }
          else if (x) setSnap(c, id, v, x[4]);
        }
        applyRemote(d.changes);
        S.seq = Math.max(S.seq, d.seq || 0);
        clearTimeout(S.retry); setState('saved');
      } else if (r.status === 409) {
        reload = 'Someone else changed the same records at the same moment, so your last change was not saved. The latest data is now shown – please check it and repeat your change if it is still needed.';
      } else if (r.status === 403 || r.status === 400) {
        reload = (d.message || 'The server refused the change.') + ' Your last change was not saved.';
        if (/temporary password/i.test(d.message || '')) setTimeout(() => uiSetPassword(CU.id), 300);
      } else throw new Error(d.message || 'Server error ' + r.status);
    } catch (e) {
      if (e.status === 401) return;
      setState('offline', e.message);
      clearTimeout(S.retry); S.retry = setTimeout(flush, 5000);
    } finally { S.busy = false; }
    if (reload) { await reloadAll(); toast(reload, 'err'); return; }
    if (S.again) flush();
  }

  async function poll(force) {
    if (!S.ready || S.paused || S.busy) return;
    if (!force && document.hidden) return;
    S.busy = true;
    try { const d = await api('GET', 'api/changes?since=' + S.seq); applyRemote(d.changes); S.seq = Math.max(S.seq, d.seq || 0); }
    catch (e) { /* the next tick retries */ }
    finally { S.busy = false; }
    if (S.again || S.state === 'offline') flush();
    if (S.pendingRender && canRender()) { S.pendingRender = false; try { render(); } catch (e) { console.error(e); } }
  }
  async function settle() { for (let i = 0; i < 100 && (S.busy || diff().length); i++) { if (!S.busy) await flush(); else await new Promise(r => setTimeout(r, 100)); } }

  async function reloadAll() {
    const p = await api('GET', 'api/data');
    DB = loadPayload(p);
    _permCache = {}; _scopeCache = {};
    const me = CU && byId('users', CU.id);
    if (!me) { sessionEnded('Your user account is no longer available.'); return; }
    CU = me; closeAllModals(); syncCustomModules(); renderChrome(); render(); setState('saved');
  }

  /* ------------------------------------------------------------- overrides of the application's storage layer */
  saveDB = function () {
    _permCache = {}; _scopeCache = {};
    if (DB) S.keys.forEach(k => { if (!Array.isArray(DB[k])) DB[k] = []; });
    if (S.ready && !S.paused) queueFlush();
  };
  loadDB = function () { /* data comes from the server */ };
  AppConfig.mode = () => 'LOCAL_PROTOTYPE'; // business logic runs here; the server stores and guards the records
  FileService.budgetKb = 1e12;
  FileService.maxKb = () => S.maxKb;

  /* ------------------------------------------------------------- sign-in */
  function brandHtml(title, text) {
    return `<section class="login-brand"><div class="logo-plate"><img src="${LOGO_FULL}" alt="SPAR"></div>
    <div><h1>${esc(title)}</h1><p>${esc(text)}</p></div><p class="small" style="opacity:.85">${esc(S.org || 'SPAR Sri Lanka')}</p></section>`;
  }
  renderLogin = function (msg) {
    $('#app').classList.add('hidden'); const el = $('#login'); el.classList.remove('hidden');
    el.innerHTML = brandHtml('SPAR Workplace', 'People • Assets • Services • Operations. Employees, system access, assets, service requests and approvals for every SPAR store and head office.') +
    `<section class="login-form"><h2>Welcome back!</h2><p class="muted" style="margin:0 0 12px">Sign in to SPAR Workplace with your user name (usually your employee number) and password.</p>
    ${msg ? `<div class="alert info" role="status">${esc(msg)}</div>` : ''}
    <form id="pwForm" style="max-width:380px" autocomplete="on"><label class="f" for="liUser">User name</label><input class="inp" id="liUser" autocomplete="username" required>
    <label class="f" for="liPass" style="margin-top:12px">Password</label><input class="inp" type="password" id="liPass" autocomplete="current-password" required>
    <div id="liErr" class="small" style="color:var(--red);min-height:20px;margin-top:6px" role="alert"></div>
    <button class="btn pri" style="height:40px;padding:0 22px" type="submit" id="liBtn">Sign in</button></form>
    <p class="small" style="margin-top:18px"><button type="button" class="btn link" id="liForgot">Forgot password?</button></p>
    <div id="fpBox" class="hidden" style="max-width:380px;border:1px solid var(--line);border-radius:8px;padding:12px">
      <b>Ask for a new password</b><p class="small muted" style="margin:4px 0 8px">The system administrators are notified. They check it is you and give you a new temporary password.</p>
      <label class="f" for="fpUser">User name</label><input class="inp" id="fpUser" autocomplete="username">
      <label class="f" for="fpNote" style="margin-top:8px">How to contact you (optional)</label><input class="inp" id="fpNote" maxlength="300" placeholder="e.g. extension 214 or mobile">
      <div id="fpMsg" class="small" style="min-height:20px;margin-top:6px" role="status"></div>
      <button type="button" class="btn pri" id="fpSend">Send request</button> <button type="button" class="btn" id="fpCancel">Cancel</button></div></section>`;
    $('#liForgot').onclick = () => { $('#fpBox').classList.remove('hidden'); $('#fpUser').value = $('#liUser').value; $('#fpMsg').textContent = ''; $('#fpUser').focus(); };
    $('#fpCancel').onclick = () => $('#fpBox').classList.add('hidden');
    $('#fpSend').onclick = async () => {
      const m = $('#fpMsg'), b = $('#fpSend'), u = $('#fpUser').value.trim();
      if (!u) { m.style.color = 'var(--red)'; m.textContent = 'Enter your user name (usually your employee number).'; return; }
      b.disabled = true; m.style.color = ''; m.textContent = 'Sending…';
      try { const r = await api('POST', 'api/auth/forgot', { username: u, note: $('#fpNote').value }); m.textContent = r.message; $('#fpNote').value = ''; }
      catch (err) { m.style.color = 'var(--red)'; m.textContent = err.message; }
      finally { b.disabled = false; }
    };
    $('#pwForm').addEventListener('submit', async ev => {
      ev.preventDefault(); const e = $('#liErr'), b = $('#liBtn'); e.textContent = ''; b.disabled = true;
      try { const r = await api('POST', 'api/auth/login', { username: $('#liUser').value, password: $('#liPass').value }); await startSession(r.user, r.mustChangePassword); }
      catch (err) { e.textContent = err.message; $('#liPass').value = ''; $('#liPass').focus(); }
      finally { b.disabled = false; }
    });
    setTimeout(() => { const i = $('#liUser'); if (i) i.focus(); }, 50);
  };
  /* A new application version may bring its own data upgrade (migrateAll). Run it on a copy; return the
     upgraded data only if something actually changed. */
  function upgradedCopy() {
    try {
      const before = JSON.stringify(DB);
      const up = migrateAll(JSON.parse(before));
      return JSON.stringify(up) === before ? null : up;
    } catch (e) { console.error('Data upgrade check failed', e); return null; }
  }
  async function startSession(user, mustChange) {
    const p = await api('GET', 'api/data');
    DB = loadPayload(p);
    _permCache = {}; _scopeCache = {};
    CU = byId('users', user.id);
    if (!CU) throw new Error('Your user record was not found.');
    const upgraded = upgradedCopy();
    S.ready = true;
    let upgradeNote = '';
    if (upgraded && hasPermission('DATA_ADMIN') && !mustChange) {
      DB = upgraded; _permCache = {}; _scopeCache = {}; CU = byId('users', user.id);
      audit('DATA_UPGRADED', 'System', 'schema', 'Data upgraded for the new application version'); saveDB();
      upgradeNote = 'The data was upgraded for the new version of the system.';
    } else if (upgraded) upgradeNote = 'A new version of the system is installed. A data administrator must sign in once to finish upgrading the data.';
    syncCustomModules();
    $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
    renderChrome(); go('dashboard'); setState('saved');
    if (upgradeNote) setTimeout(() => toast(upgradeNote, upgraded && hasPermission('DATA_ADMIN') ? '' : 'warn'), 600);
    window.SPAR_MUST_CHANGE = !!mustChange; // the privacy notice waits until the temporary password is changed
    if (mustChange) setTimeout(() => { toast('Please choose a new password before you continue.', 'warn'); uiSetPassword(CU.id); }, 400);
  }
  signIn = function () { /* sign-in is handled by the server */ };
  // the prototype's in-browser versions are kept for its self-tests, which run on an in-memory copy (S.paused):
  // they must never change real passwords on the server
  const localSetUserPassword = setUserPassword, localPasswordSignIn = passwordSignIn;
  passwordSignIn = async function () {
    if (S.paused) return localPasswordSignIn.apply(this, arguments);
    throw new Error('Sign-in is checked by the server.');
  };
  signOut = async function () {
    try { await settle(); } catch (e) { /* ignore */ }
    try { if (S.ready) await api('POST', 'api/auth/logout', {}); } catch (e) { /* ignore */ }
    endLocal(); renderLogin('You have signed out.');
  };
  function endLocal() { S.ready = false; S.snap = new Map(); clearTimeout(S.retry); CU = null; DB = null; try { closeAllModals(); } catch (e) { } setState('idle'); }
  function sessionEnded(msg) { if (!S.ready) return; endLocal(); renderLogin(msg); }

  setUserPassword = async function (userId, pw, mustChange) {
    if (S.paused) return localSetUserPassword.apply(this, arguments); // self-tests: stay in memory
    await settle();
    await api('POST', 'api/auth/password', { userId, password: pw, mustChange: !!mustChange });
    await poll(true);
    if (CU && userId === CU.id && window.SPAR_MUST_CHANGE) {
      window.SPAR_MUST_CHANGE = false;
      if (typeof window.sparPrivacyCheck === 'function') setTimeout(window.sparPrivacyCheck, 600);
    }
  };
  /* New user accounts and password resets: the temporary password is generated here but hashed and stored by the
     server (POST api/auth/password). Hashing in the browser needs Web Crypto, which browsers only allow over HTTPS or
     on localhost – not when the system is opened by its LAN address over HTTP. */
  const PENDING_PW = new Map(), localPrepareSecret = prepareSecret;
  prepareSecret = async function () {
    if (S.paused) return localPrepareSecret.apply(this, arguments); // self-tests run in memory
    const pw = generatePassword(), token = 'SERVER-' + Date.now().toString(36) + Math.random().toString(36).slice(2);
    PENDING_PW.set(token, pw);
    return { pw, hash: '(held by server)', salt: token, iterations: 1 };
  };
  const baseExec = exec;
  exec = async function (key, p) {
    const r = await baseExec.apply(this, arguments);
    if ((key === 'useracct.create' || key === 'useracct.reset') && p && PENDING_PW.has(p.salt)) {
      const pw = PENDING_PW.get(p.salt); PENDING_PW.delete(p.salt);
      await setUserPassword(key === 'useracct.create' ? r && r.id : p.userId, pw, true); // the server hashes it (PBKDF2)
    }
    return r;
  };
  toggleAuthMode = function () { toast('Passwords are always checked by the server. The demo user picker is not available.', 'warn'); };

  /* ------------------------------------------------------------- backups, import, restore, reset */
  async function serverBackup(label, kind) {
    S.paused++;
    try { await api('POST', 'api/backups', { label, kind: kind || 'MANUAL' }); S.backups = null; }
    finally { S.paused--; }
    queueFlush();
  }
  getBackups = function () {
    if (S.backups === null) {
      S.backups = [];
      api('GET', 'api/backups').then(list => {
        S.backups = list.map(b => ({ id: b.id, ts: /Z$/.test(b.takenAt) ? b.takenAt : b.takenAt + 'Z', by: b.takenBy, kind: b.kind, label: b.label, data: { length: b.sizeBytes } }));
        if (ROUTE.m === 'dataadmin' && canRender()) render();
      }).catch(e => toast(e.message, 'err'));
    }
    return S.backups;
  };
  makeBackup = function (silent) {
    serverBackup(silent ? 'Automatic copy before importing data' : 'Manual backup', silent ? 'PRE_CHANGE' : 'MANUAL')
      .then(() => { if (!silent) { toast('Backup stored on the server.'); render(); } })
      .catch(e => toast('The backup could not be taken: ' + e.message, 'err'));
  };
  restoreBackup = function (ts) {
    const b = (S.backups || []).find(x => x.ts === ts || String(x.id) === String(ts)); if (!b) return;
    confirmDlg('Restore the backup from ' + fdt(b.ts) + '? Current data for every user will be replaced. A copy of the current data is taken first.', async () => {
      try {
        // the server checks the backup, copies the current data and allows this one replacement (also on a live site)
        S.paused++;
        try { S.restoreToken = (await api('POST', 'api/backups/' + b.id + '/restore', {})).token; S.backups = null; }
        finally { S.paused--; }
        const r = await fetch('api/backups/' + b.id, { credentials: 'same-origin' });
        if (!r.ok) throw new Error('The backup could not be read (' + r.status + ').');
        const me = CU.id; DB = migrateAll(await r.json()); _permCache = {}; _scopeCache = {};
        S.keys.forEach(k => { if (!Array.isArray(DB[k])) DB[k] = []; });
        CU = byId('users', me);
        audit('BACKUP_RESTORED', 'System', 'backup', 'Backup ' + b.id + ' from ' + fdt(b.ts) + ' restored'); saveDB();
        await settle(); await reloadAll(); toast('Backup restored.');
      } catch (e) { toast(e.message, 'err'); }
      finally { S.restoreToken = null; }
    }, { danger: 1, yes: 'Restore backup' });
  };
  /* Live site: reset, clear and import are switched off (the server refuses them too). They work on the test site. */
  const isLive = () => S.site !== 'TEST';
  const liveOff = what => toast(what + ' is switched off on the live site. Use the test site to try it.', 'warn');
  const _resetData = resetData;
  resetData = function () {
    if (isLive()) return liveOff('Reset to sample data');
    serverBackup('Automatic copy before reset to sample data', 'PRE_CHANGE').then(() => _resetData()).catch(e => toast(e.message, 'err'));
  };
  const _openImport = openImport;
  openImport = function () { if (isLive()) return liveOff('Importing data'); return _openImport.apply(this, arguments); };
  function siteBadge() {
    if (S.site !== 'TEST' || document.getElementById('testSiteBar')) return;
    const st = document.createElement('style');
    st.textContent = '#testSiteBar{position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:9999;background:#B42318;color:#fff;font:600 12px/1 system-ui,sans-serif;padding:5px 14px;border-radius:0 0 8px 8px;letter-spacing:.04em;pointer-events:none;box-shadow:0 2px 6px rgba(0,0,0,.2)}';
    document.head.appendChild(st);
    const bar = document.createElement('div'); bar.id = 'testSiteBar'; bar.setAttribute('role', 'note');
    bar.textContent = 'TEST SITE – practice data, not the live system';
    document.body.appendChild(bar);
    if (!/^\[TEST\]/.test(document.title)) document.title = '[TEST] ' + document.title;
  }
  window.downloadServerBackup = function (id) { const a = document.createElement('a'); a.href = 'api/backups/' + id; a.download = 'SPAR_backup_' + id + '.json'; document.body.appendChild(a); a.click(); a.remove(); };

  /* Self-tests change and then restore data in memory – never send those intermediate states */
  if (typeof runSelfTests === 'function') {
    const _rst = runSelfTests;
    runSelfTests = async function () { S.paused++; try { return await _rst.apply(this, arguments); } finally { S.paused--; queueFlush(); } };
  }

  /* ------------------------------------------------------------- screens that described browser storage */
  VIEWS.dataadmin = function () {
    const bk = getBackups();
    const counts = ['employeeMasters', 'employments', 'accessRequests', 'accounts', 'items', 'assignments', 'helpdeskTickets', 'transfers', 'separations', 'files', 'audit', 'notifications'].map(k => ({ k, n: (DB[k] || []).length }));
    const log = (DB.migrationLog || []).slice().reverse();
    const live = isLive();
    return pageHead('Data administration', live ? 'Export and back up the data held on the server; restore a backup if needed.' : 'Export, import, back up and reset the data held on the test site.') +
    (live ? `<div class="alert info"><b>Live site.</b> Reset to sample data, clearing data and importing data are switched off here so live data cannot be wiped by mistake. Use the <b>test site</b> to try them. Restoring a backup replaces the data for <b>every user</b>; a copy of the current data is taken first.</div>`
      : `<div class="alert warn"><b>Test site.</b> Import, restore and reset replace the data for every user of this test site. A backup is taken automatically before each of them. The live system is not affected.</div>`) +
    `<div class="grid2"><div class="panel"><h3>${live ? 'Export' : 'Export and import'}</h3><div class="pb"><p class="muted" style="margin-top:0">The export is a JSON file with all configuration and transactional data (passwords are never included).</p><div class="actions"><button class="btn pri" onclick="exportAll()">${ic('download')}Export all data</button>${live ? '' : `<button class="btn" onclick="openImport()">${ic('upload')}Import data</button>`}</div></div></div>
    <div class="panel"><h3>Server backups</h3><div class="pb"><p class="muted" style="margin-top:0">Stored in the PostgreSQL database. An automatic backup is also taken every day, and the server writes a daily database dump (SPAR Workplace Server Manager › Backup and restore).</p><button class="btn" onclick="makeBackup()">Create backup now</button>
    ${bk.length ? table([{ h: 'Taken', f: b => fdt(b.ts) }, { h: 'Type', f: b => esc(b.kind) }, { h: 'Note', f: b => esc(b.label || '') }, { h: 'By', f: b => esc(userName(b.by)) }, { h: 'Size', num: 1, f: b => Math.round(b.data.length / 1024) + ' KB' },
      { h: '', f: b => `<button class="btn sm" onclick="downloadServerBackup(${b.id})">Download</button> <button class="btn sm" onclick="restoreBackup('${b.ts}')">Restore</button>` }], bk.slice(0, 30), { noTools: 1 }) : '<p class="small muted">No backups yet.</p>'}</div></div></div>
    <div class="grid2"><div class="panel"><h3>Server and data</h3><div class="pb"><dl class="kv"><dt>Storage</dt><dd>PostgreSQL (every change is versioned and kept in the change history)</dd><dt>Sync state</dt><dd>${esc(S.state)}</dd><dt>Change sequence</dt><dd>${S.seq}</dd>${counts.map(c => `<dt>${esc(c.k)}</dt><dd>${c.n}</dd>`).join('')}</dl></div></div>
    ${live ? '' : `<div class="panel"><h3>Reset</h3><div class="pb"><p class="muted" style="margin-top:0">Replace all data on this test site with the original sample data.</p><button class="btn dan" onclick="confirmDlg('Reset ALL data on the test site to the sample set? Everyone will lose current test data (a backup is taken first).',()=>{resetData()},{danger:1,yes:'Reset data',title:'Reset data'})">Reset to sample data</button></div></div>`}</div>
    <div class="panel"><h3>Schema migration log</h3>${table([{ h: 'Started', f: l => fdt(l.started) }, { h: 'From → to', f: l => esc(l.from) + ' → ' + esc(l.to) }, { h: 'Result', f: l => badge(l.result, l.result === 'SUCCESS' ? 'green' : 'red') }], log, { noTools: 1, empty: 'No migrations recorded.' })}</div>
    ${!live && hasPermission('DATA_CLEAR') ? `<div class="panel"><h3>Clear test or sample data</h3><div class="pb"><p style="margin-top:0">Remove sample or temporary records after exporting a backup.</p><button class="btn" onclick="go('dataclear')">Open Clear Data</button></div></div>` : ''}`;
  };
  wrapView('dataclear', h => isLive() ? pageHead('Clear data', 'Remove sample or temporary records.') +
    `<div class="alert info"><b>Switched off on the live site.</b> Clearing data (“Start fresh”) can only be done on the test site, so live data cannot be wiped by mistake. To go back to an earlier state, restore a backup in <a href="#" onclick="go('dataadmin');return false">Data administration</a>.</div>` : h);
  function wrapView(k, fn) { const base = VIEWS[k]; if (typeof base === 'function') VIEWS[k] = function () { return fn(base.apply(this, arguments)); }; }
  const stripProto = h => h
    .replace(/<div class="alert warn"><b>Prototype authentication( only)?\.<\/b>[\s\S]*?<\/div>/g, '')
    .replace(/<div class="alert info">Current mode: <b>[^<]*<\/b>\.<\/div>/g, '')
    .replace(/<button class="btn[^"]*" onclick="toggleAuthMode\(\)">[^<]*<\/button>/g, '');
  ['useraccts', 'users'].forEach(k => wrapView(k, h => stripProto(h).replace('Choose how people sign in, and manage passwords.', 'Manage passwords.') +
    ''));
  wrapView('about', h => stripProto(h)
    .replace(/<div class="alert err"><b>Not for production data\.<\/b>[\s\S]*?<\/div>/, '<div class="alert ok"><b>Server edition.</b> Data is stored in a PostgreSQL database. Sign-in, sessions and passwords are handled by the server, every write is checked against the user’s permissions and versioned, and the full change history is kept. Use HTTPS when the system is reachable from outside the server.</div>')
    .replace(/<p><b>Operating mode:<\/b>[\s\S]*?<\/p>/, '<p><b>Operating mode:</b> server edition – PostgreSQL storage with server-side sign-in, write permission checks, file validation and change history.</p>')
    .replace('Version 1.0 prototype · single HTML file · runs offline.', 'Server edition · ASP.NET Core and PostgreSQL.'));

  /* ------------------------------------------------------------- first-time setup */
  function buildSample() {
    DB = seedData(); seedTransactions(); DB = migrateToV2(DB); seedHelpdeskDemo(); DB = migrateToV3(DB); upgradeV31(DB); seedV3Demo(); seedV31Demo();
    const d = DB; CU = null; _permCache = {}; _scopeCache = {}; return d;
  }
  /* Production start: keep the standard configuration lists, remove every sample person, record and demo account,
     and create one administrator who is not linked to an employee yet. */
  function buildClean(adminName, adminCode) {
    const d = buildSample();
    const keep = new Set(CONFIG_META.map(m => m.key).concat(['migrationLog']));
    const drop = new Set(['users', 'userRoleAssignments', 'userScopeAssignments', 'storeReporters', 'technicianAssignments', 'suppliers', 'supplierContacts', 'doors', 'retailCarders']);
    Object.keys(d).forEach(k => { if (Array.isArray(d[k]) && (!keep.has(k) || drop.has(k))) d[k] = []; });
    Object.keys(d.settings.counters || {}).forEach(k => { d.settings.counters[k] = 0; });
    const ts = nowIso(), id = 'U-ADMIN';
    const role = d.systemRoles.find(r => r.code === 'SYS_ADMIN');
    d.users.push({ id, code: adminCode, name: adminName, employeeMasterId: '', supplierId: '', accountType: 'STAFF', status: 'ACTIVE', createdBy: 'SYSTEM', createdDate: ts, modifiedBy: 'SYSTEM', modifiedDate: ts });
    d.userRoleAssignments.push({ id: 'URA-ADMIN', userId: id, roleId: role.id, status: 'ACTIVE', createdBy: 'SYSTEM', createdDate: ts, modifiedBy: 'SYSTEM', modifiedDate: ts });
    d.userScopeAssignments.push({ id: 'USA-ADMIN', userId: id, scopeType: 'ALL', regionId: '', locationId: '', departmentId: '', status: 'ACTIVE', createdBy: 'SYSTEM', createdDate: ts, modifiedBy: 'SYSTEM', modifiedDate: ts });
    return d;
  }
  function adminsIn(d) {
    const keep = DB; DB = d; _permCache = {}; _scopeCache = {};
    try { return d.users.filter(u => u.status === 'ACTIVE' && permsOf(u.id).has('USER_ACCOUNTS_MANAGE')); }
    finally { DB = keep; _permCache = {}; _scopeCache = {}; }
  }
  function renderSetup() {
    $('#app').classList.add('hidden'); const el = $('#login'); el.classList.remove('hidden');
    let data = null;
    el.innerHTML = brandHtml('Set up the server', 'This server has no data yet. Choose the starting data and the first administrator.') +
    `<section class="login-form"><h2>First-time setup</h2>
    <div class="alert info">The setup key is printed in the server log when the service starts and saved in <span class="mono">App_Data\\setup-key.txt</span> on the server.</div>
    <form id="suForm" style="max-width:520px">
      <label class="f" for="suKey">Setup key</label><input class="inp mono" id="suKey" required autocomplete="off">
      <fieldset class="fset" style="margin-top:14px"><legend>Starting data</legend>
        <label class="chk"><input type="radio" name="suSrc" value="clean" checked> <span><b>Clean start</b> – standard configuration, no sample people or records (for live use)</span></label>
        <label class="chk"><input type="radio" name="suSrc" value="import"> Import an export file from the prototype (.json)</label>
        <input type="file" class="inp" id="suFile" accept=".json,application/json" style="margin:4px 0 8px">
        ${isLive() ? '<p class="small muted" style="margin:4px 0 0">Sample data is available on the test site only.</p>' : '<label class="chk"><input type="radio" name="suSrc" value="sample"> Sample data (demo employees, stores and tickets – for training only)</label>'}
      </fieldset>
      <div id="suInfo" class="small muted"></div>
      <div id="suCleanBox" class="fgrid" style="margin-top:10px"><div><label class="f" for="suName">Administrator full name</label><input class="inp" id="suName" autocomplete="name"></div>
        <div><label class="f" for="suCode">Administrator user name</label><input class="inp mono" id="suCode" autocomplete="username" placeholder="e.g. it.admin"><div class="help">Used to sign in. Letters, numbers, dot, dash.</div></div></div>
      <div id="suPickBox" class="hidden"><label class="f" for="suAdmin" style="margin-top:10px">First administrator</label><select class="inp" id="suAdmin"><option value="">Choose the data first</option></select></div>
      <div class="fgrid" style="margin-top:10px"><div><label class="f" for="suPw1">Administrator password</label><input class="inp" type="password" id="suPw1" autocomplete="new-password" required><div class="help">At least 10 characters, with letters and numbers.</div></div>
      <div><label class="f" for="suPw2">Repeat password</label><input class="inp" type="password" id="suPw2" autocomplete="new-password" required></div></div>
      <div id="suErr" class="small" style="color:var(--red);min-height:20px;margin-top:6px" role="alert"></div>
      <button class="btn pri" style="height:40px;padding:0 22px" type="submit" id="suBtn">Set up the system</button>
    </form></section>`;
    const info = $('#suInfo'), sel = $('#suAdmin'), err = $('#suErr');
    const useData = d => {
      data = d; const admins = adminsIn(d);
      info.textContent = `${d.employeeMasters.length} employees, ${d.users.length} users, ${(d.items || []).length} items, ${(d.helpdeskTickets || []).length} tickets.`;
      sel.innerHTML = admins.length ? admins.map(u => `<option value="${esc(u.id)}">${esc(u.name)} (${esc(u.code)})</option>`).join('') : '<option value="">No active user can manage user accounts in this data</option>';
    };
    const src = () => document.querySelector('input[name=suSrc]:checked').value;
    const pick = async () => {
      err.textContent = ''; data = null; sel.innerHTML = '<option value="">Choose the data first</option>'; info.textContent = '';
      $('#suCleanBox').classList.toggle('hidden', src() !== 'clean'); $('#suPickBox').classList.toggle('hidden', src() === 'clean');
      try {
        if (src() === 'clean') info.textContent = 'Roles, permissions, workflows, statuses and categories are created. Regions, locations, departments and designations start with SPAR examples – review them in Configuration.';
        else if (src() === 'sample') useData(buildSample());
        else {
          const f = $('#suFile').files[0]; if (!f) return;
          let d; try { d = JSON.parse(await f.text()); } catch (e) { throw new Error('The file is not valid JSON.'); }
          if (!d || !['SPAR-ELM-1', SCHEMA_V2, SCHEMA_V3].includes(d.__schema) || !Array.isArray(d.employeeMasters) || !Array.isArray(d.users) || !d.settings) throw new Error('This file is not a SPAR Workplace export.');
          useData(migrateAll(d));
        }
      } catch (e) { err.textContent = e.message; }
    };
    el.querySelectorAll('input[name=suSrc]').forEach(r => r.addEventListener('change', pick));
    $('#suFile').addEventListener('change', () => { el.querySelector('input[value=import]').checked = true; pick(); });
    pick();
    $('#suForm').addEventListener('submit', async ev => {
      ev.preventDefault(); err.textContent = '';
      if (src() === 'clean') {
        const name = $('#suName').value.trim(), code = $('#suCode').value.trim().toLowerCase();
        if (!name) { err.textContent = 'Enter the administrator’s full name.'; return; }
        if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(code)) { err.textContent = 'Enter a user name of 3–40 letters, numbers, dots or dashes.'; return; }
        data = buildClean(name, code);
        sel.innerHTML = '<option value="U-ADMIN" selected>' + esc(name) + '</option>';
      }
      if (!data) { err.textContent = 'Choose the starting data.'; return; }
      if (!sel.value) { err.textContent = 'Choose the first administrator.'; return; }
      if ($('#suPw1').value !== $('#suPw2').value) { err.textContent = 'The two passwords do not match.'; return; }
      const b = $('#suBtn'); b.disabled = true; b.textContent = 'Setting up…';
      try {
        data.settings.authMode = 'PASSWORD';
        data[KEYS] = Object.keys(data).filter(k => Array.isArray(data[k])).sort();
        await api('POST', 'api/setup', { setupKey: $('#suKey').value, data, adminUserId: sel.value, adminPassword: $('#suPw1').value });
        delete data[KEYS];
        const st = await api('GET', 'api/status');
        S.org = st.organisation || S.org;
        await startSession(st.user, false);
        toast('The system is set up. Create user accounts and passwords in Administration › User Accounts.');
      } catch (e) { err.textContent = e.message; b.disabled = false; b.textContent = 'Set up the system'; }
    });
  }

  /* ------------------------------------------------------------- boot */
  (async function serverBoot() {
    const th = lsGet(THEME_KEY); if (th) document.documentElement.setAttribute('data-theme', th);
    const lf = $('#logoFull'); if (lf) lf.src = LOGO_FULL; const lm = $('#logoMini'); if (lm) lm.src = LOGO_MARK;
    const fav = document.getElementById('favicon'); if (fav) fav.href = LOGO_MARK;
    _ssObs.observe(document.body, { childList: true, subtree: true });
    $('#gsearch').addEventListener('input', e => globalSearch(e.target.value));
    $('#gsearch').setAttribute('placeholder', 'Search everything – people, assets, tickets, SIMs, accounts (Ctrl+K)');
    const st = document.createElement('style');
    st.textContent = '.sync-pill{font-size:12px;color:var(--muted);white-space:nowrap}.sync-pill.saving{color:var(--blue)}.sync-pill.offline{color:var(--red);font-weight:600}@media (max-width:1100px){.sync-pill.saved{display:none}}';
    document.head.appendChild(st);
    const pill = document.createElement('span'); pill.id = 'syncState'; pill.className = 'sync-pill'; pill.setAttribute('role', 'status');
    const loc = $('#locBox'); if (loc) loc.after(pill);
    setInterval(() => poll(false), POLL_MS);
    window.addEventListener('focus', () => poll(true));
    window.addEventListener('beforeunload', e => { if (S.ready && (S.busy || S.state === 'offline' || diff().length)) { flush(); e.preventDefault(); e.returnValue = ''; } });
    try {
      const s = await api('GET', 'api/status');
      S.org = s.organisation || ''; if (s.maxUploadMB) S.maxKb = s.maxUploadMB * 1024;
      S.site = s.site === 'TEST' ? 'TEST' : 'LIVE'; siteBadge();
      if (!s.initialized) return renderSetup();
      if (!s.authenticated) return renderLogin();
      await startSession(s.user, s.mustChangePassword);
    } catch (e) {
      $('#login').classList.remove('hidden');
      const starting = e.status === 503;
      $('#login').innerHTML = `<section class="login-form"><h2>${starting ? 'The system is not available yet' : 'Cannot reach the server'}</h2><div class="alert ${starting ? 'warn' : 'err'}">${esc(e.message)}</div><p class="small muted">This page tries again automatically every 15 seconds.</p><button class="btn pri" onclick="location.reload()">Try again now</button></section>`;
      setTimeout(() => location.reload(), 15000);
    }
  })();
})();
