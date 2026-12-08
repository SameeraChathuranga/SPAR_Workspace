/* SPAR Lifecycle – IT Systems Registry: import starting content from Excel (2026-12-06). Loaded after spar-regreports.js.
   Allowed on the LIVE site by decision of SPAR IT (2026-12-06) because it can only ADD: it never changes a value that is already
   filled in and never removes anything.
     • Applications – matched by name: a missing application is added (normal Applications record + registry profile);
       for an existing one only the empty profile fields are filled.
     • Source code – matched by repository name: added if missing, otherwise only empty fields are filled.
     • Devices – matched by asset tag in the asset register (never creates assets): only empty registry details are filled.
   Names of departments, suppliers, locations, criticalities and users must match SPAR Lifecycle; anything unknown is listed
   and left out – never created. Passwords / tokens are refused as in the screens. A preview shows every change before saving.
   Registry managers only (REGISTRY_MANAGE; the server checks every record – Security/AccessRules.cs). */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || !window.SPAR_REGISTRY) return;
  const R = window.SPAR_REGISTRY, C = window.SPAR_REGCODE || {};
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = k => (DB[k] || (DB[k] = []));
  const low = v => String(v == null ? '' : v).trim().toLowerCase();
  const str = v => String(v == null ? '' : v).trim();
  const NO_PW = /pass(word)?\s*[:=]|pwd\s*[:=]|token\s*[:=]|ghp_[A-Za-z0-9]{10,}|glpat-/i;
  const BAD_URL = C.BAD_URL || /\/\/[^/\s@]+:[^/\s@]+@|[?&](access_?token|token|private_token|password|pwd|sig)=/i;

  /* ------------------------------------------------------------------ template (same columns as the file sent to IT) */
  const APP_COLS = ['Application name *', 'Category', 'Business purpose', 'Status', 'Criticality', 'System owner department', 'Business owner (name or user name)', 'Technical owner (name or user name)',
    'Vendor / developer', 'Support contact (name, phone, e-mail)', 'Version', 'Technology', 'Hosting', 'Database (server / name)', 'Live URL', 'Test URL', 'Admin URL', 'Licence / contract end (YYYY-MM-DD)',
    'Used at', 'Locations (only if Used at = Selected locations)', 'Runs on (asset tags, comma separated)', 'Documentation link', 'Notes (never passwords)'];
  const REPO_COLS = ['Repository name *', 'Application *', 'Where the code is', 'Repository address (no user name / password / token)', 'Default branch', 'Branch structure', 'Code held by', 'Technology (comma separated)',
    'Owners (user names, comma separated)', 'Developer / vendor', 'Last release version', 'Last release date (YYYY-MM-DD)', 'Dependencies (one per line)', 'How to build (one step per line)', 'How to deploy (one step per line)', 'Release procedure (one step per line)'];
  const DEV_COLS = ['Asset tag *', 'Role', 'Operating system / version', 'Firmware', 'Management address', 'Support supplier', 'Support contact', 'End of support (YYYY-MM-DD)', 'Rack / room', 'Backup (what, how often, where)', 'Notes (never passwords)'];
  window.regImportTemplate = function () {
    const H = a => a.map(v => ({ v, s: 'head' })), title = (t, s) => [[{ v: t, s: 'title' }], [{ v: s, s: 'sub' }], []], note = t => [{ v: t, s: 'note' }];
    const lists = [['Category', R.CATS], ['Status', R.STAT], ['Hosting', R.HOST], ['Used at', R.SCOPE], ['Where the code is', C.RTYPE || []], ['Code held by', C.HOLDER || []], ['Device role', R.ROLES]].map(([n, a]) => [n, a.map(x => x[1])]);
    const max = Math.max(...lists.map(l => l[1].length)), w = n => Array.from({ length: n }, (_, i) => i ? 24 : 30);
    SparXlsx.download('IT-Systems-Registry-Template.xlsx', [
      { name: 'Read me', cols: [110], rows: [...title('IT Systems Registry – import', 'Fill in what you know; blank cells are fine.'), note('Applications: one row per system (name required). Source code: one row per repository. Devices: details for assets already in the asset register (by asset tag).'),
        note('The import only adds: existing values are never changed and nothing is removed. Unknown departments, suppliers, locations, users or asset tags are listed and left out.'), note('Never write passwords, keys or access tokens in this file.'), note('Dates: YYYY-MM-DD.')] },
      { name: 'Applications', cols: w(APP_COLS.length), freeze: 4, rows: [...title('Applications', 'One row per system'), H(APP_COLS)] },
      { name: 'Source code', cols: w(REPO_COLS.length), freeze: 4, rows: [...title('Source code', 'One row per repository / project'), H(REPO_COLS)] },
      { name: 'Devices', cols: w(DEV_COLS.length), freeze: 4, rows: [...title('Infrastructure details', 'Only for assets already in the asset register'), H(DEV_COLS)] },
      { name: 'Lists', cols: lists.map(() => 30), freeze: 4, rows: [...title('Allowed values', ''), H(lists.map(l => l[0])), ...Array.from({ length: max }, (_, i) => lists.map(l => l[1][i] || ''))] }
    ]);
  };

  /* ------------------------------------------------------------------ reading */
  const keyOf = h => low(h).replace(/\*/g, '').replace(/\s*\(.*$/, '').trim();
  function sheetRows(sheets, name, firstHeader) {
    const s = sheets.find(x => low(x.name) === low(name)); if (!s || !s.rows) return [];
    const hi = s.rows.findIndex(r => (r || []).some(v => keyOf(v) === firstHeader)); if (hi < 0) return [];
    const head = s.rows[hi].map(keyOf);
    return s.rows.slice(hi + 1).map((r, i) => { const o = { _row: hi + i + 2 }; head.forEach((h, j) => { if (h) o[h] = r[j]; }); return o; }).filter(o => Object.keys(o).some(k => k !== '_row' && str(o[k])));
  }
  const date = v => {
    if (v === '' || v == null) return '';
    if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(String(v))) { const d = new Date(Math.round((Number(v) - 25569) * 864e5)); return isNaN(d) ? '' : d.toISOString().slice(0, 10); }
    const s = str(v); if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
  };
  const byName = (k, v) => { const t = low(v); return t ? list(k).find(x => low(x.name) === t || low(x.code) === t) || null : null; };
  const userBy = v => { const t = low(v); return t ? list('users').find(u => low(u.code) === t || low(u.username) === t || low(u.name) === t) || null : null; };
  const choice = (arr, v) => { const t = low(v); if (!t) return ''; const m = arr.find(x => low(x[1]) === t || low(x[0]) === t || low(x[1]).startsWith(t)); return m ? m[0] : null; };
  const tagged = v => { const t = low(v); return t ? list('items').find(i => low(i.tag) === t) || null : null; };
  const splitList = v => String(v || '').split(/[,;\n]/).map(x => x.trim()).filter(Boolean);

  /* ------------------------------------------------------------------ plan (nothing is saved here) */
  function plan(sheets) {
    const out = { apps: [], repos: [], devs: [], problems: [] };
    const prob = (sheet, row, text) => out.problems.push(`${sheet}, row ${row}: ${text}`);
    const fill = (cur, vals) => { const f = {}; Object.entries(vals).forEach(([k, v]) => { const empty = cur[k] == null || cur[k] === '' || (Array.isArray(cur[k]) && !cur[k].length); const has = Array.isArray(v) ? v.length : v !== '' && v != null; if (has && empty) f[k] = v; }); return f; };
    const newApps = new Map();
    sheetRows(sheets, 'Applications', 'application name').forEach(r => {
      const S = 'Applications', name = str(r['application name']).replace(/\s+/g, ' '); if (!name) return prob(S, r._row, 'no application name – row left out');
      const v = {};
      const set = (field, val) => { if (val !== '' && val != null && !(Array.isArray(val) && !val.length)) v[field] = val; };
      const ch = (col, arr, field, label) => { const c = choice(arr, r[col]); if (c === null) prob(S, r._row, `${label} “${str(r[col])}” is not in the list – left out`); else set(field, c); };
      ch('category', R.CATS, 'category', 'Category'); ch('status', R.STAT, 'lifecycle', 'Status'); ch('hosting', R.HOST, 'hosting', 'Hosting'); ch('used at', R.SCOPE, 'scope', 'Used at');
      if (str(r.criticality)) { const c = byName('assetCriticalities', r.criticality); c ? set('criticalityId', c.id) : prob(S, r._row, `criticality “${str(r.criticality)}” is not known – left out`); }
      let dep = '';
      if (str(r['system owner department'])) { const d = byName('departments', r['system owner department']); d ? dep = d.id : prob(S, r._row, `department “${str(r['system owner department'])}” is not known – left out`); }
      [['business owner', 'businessOwnerUserId', 'businessOwner'], ['technical owner', 'technicalOwnerUserId', 'technicalOwner']].forEach(([col, uf, tf]) => { if (!str(r[col])) return; const u = userBy(r[col]); u ? set(uf, u.id) : set(tf, str(r[col])); });
      if (str(r['vendor / developer'])) { const s = byName('suppliers', r['vendor / developer']); s ? set('vendorSupplierId', s.id) : set('vendor', str(r['vendor / developer'])); }
      [['business purpose', 'purpose'], ['support contact', 'supportContact'], ['version', 'version'], ['technology', 'technology'], ['database', 'database'], ['live url', 'prodUrl'], ['test url', 'testUrl'], ['admin url', 'adminUrl'], ['documentation link', 'docsUrl']].forEach(([col, f]) => {
        const t = str(r[col]); if (!t) return; if (/url|link/.test(col) && BAD_URL.test(t)) return prob(S, r._row, `${col} contains a user name, password or token – left out`); set(f, t); });
      const ce = date(r['licence / contract end']); ce === null ? prob(S, r._row, `contract end “${str(r['licence / contract end'])}” is not a date – left out`) : set('contractEnd', ce);
      if (str(r.notes)) NO_PW.test(str(r.notes)) ? prob(S, r._row, 'notes contain a password or token – left out') : set('notes', str(r.notes));
      const locs = splitList(r.locations).map(n => { const l = byName('locations', n); if (!l) prob(S, r._row, `location “${n}” is not known – left out`); return l && l.id; }).filter(Boolean);
      if (locs.length) { set('locationIds', locs); if (!v.scope) set('scope', 'SELECTED'); }
      if (v.scope === 'SELECTED' && !locs.length) { prob(S, r._row, 'Used at = Selected locations but no known location given – Used at left out'); delete v.scope; }
      const srv = splitList(r['runs on']).map(t => { const a = tagged(t); if (!a) prob(S, r._row, `asset tag “${t}” is not in the asset register – left out`); return a && a.id; }).filter(Boolean);
      set('serverAssetIds', srv);
      if (newApps.has(low(name)) || out.apps.some(x => x.kind !== 'new' && low(x.name) === low(name))) return prob(S, r._row, `“${name}” is listed more than once – this row left out`);
      const app = list('applications').find(a => low(a.name) === low(name));
      if (app) {
        const cur = R.profile('APP', app.id) || {}, f = fill(cur, v), depFill = dep && !app.ownerDepartmentId ? dep : '';
        if (Object.keys(f).length || depFill) out.apps.push({ kind: cur.id ? 'fill' : 'profile', app, name, vals: f, dep: depFill, n: Object.keys(f).length + (depFill ? 1 : 0) });
      } else { const a = { _new: true, name, dep }; newApps.set(low(name), a); out.apps.push({ kind: 'new', app: a, name, vals: v, dep, n: Object.keys(v).length }); }
    });
    sheetRows(sheets, 'Source code', 'repository name').forEach(r => {
      const S = 'Source code', name = str(r['repository name']).replace(/\s+/g, ' '); if (!name) return prob(S, r._row, 'no repository name – row left out');
      const an = str(r.application), app = list('applications').find(a => low(a.name) === low(an)) || newApps.get(low(an));
      if (!app) return prob(S, r._row, `application “${an}” is not known (add it on the Applications sheet) – row left out`);
      const url = str(r['repository address']); if (url && BAD_URL.test(url)) return prob(S, r._row, 'the repository address contains a user name, password or token – row left out');
      const v = {}, set = (f, val) => { if (val !== '' && val != null && !(Array.isArray(val) && !val.length)) v[f] = val; };
      const ch = (col, arr, f, label) => { const c = choice(arr, r[col]); if (c === null) prob(S, r._row, `${label} “${str(r[col])}” is not in the list – left out`); else set(f, c); };
      ch('where the code is', C.RTYPE || [], 'repoType', 'Where the code is'); ch('code held by', C.HOLDER || [], 'holder', 'Code held by');
      set('repoUrl', url); set('defaultBranch', str(r['default branch'])); set('branchModel', str(r['branch structure'])); set('stack', splitList(r.technology)); set('lastVersion', str(r['last release version']));
      const rd = date(r['last release date']); rd === null ? prob(S, r._row, 'last release date is not a date – left out') : set('lastReleaseDate', rd);
      const owners = splitList(r.owners).map(n => { const u = userBy(n); if (!u) prob(S, r._row, `owner “${n}” is not a SPAR Lifecycle user – left out`); return u && u.id; }).filter(Boolean); set('ownerUserIds', owners);
      if (str(r['developer / vendor'])) { const s = byName('suppliers', r['developer / vendor']); s ? set('vendorSupplierId', s.id) : set('developer', str(r['developer / vendor'])); }
      [['dependencies', 'dependencies'], ['how to build', 'build'], ['how to deploy', 'deploy'], ['release procedure', 'release']].forEach(([col, f]) => { const t = str(r[col]); if (!t) return; NO_PW.test(t) ? prob(S, r._row, `${col} contains a password or token – left out`) : set(f, t); });
      const cur = list('codeRepositories').find(x => low(x.name) === low(name));
      if (cur) { const f = fill(cur, v); if (Object.keys(f).length) out.repos.push({ kind: 'fill', rec: cur, name, vals: f, n: Object.keys(f).length }); }
      else out.repos.push({ kind: 'new', name, app, vals: v, n: Object.keys(v).length });
    });
    sheetRows(sheets, 'Devices', 'asset tag').forEach(r => {
      const S = 'Devices', a = tagged(r['asset tag']); if (!a) return prob(S, r._row, `asset tag “${str(r['asset tag'])}” is not in the asset register – row left out`);
      const v = {}, set = (f, val) => { if (val !== '' && val != null) v[f] = val; };
      const role = choice(R.ROLES, r.role); role === null ? prob(S, r._row, `role “${str(r.role)}” is not in the list – left out`) : set('role', role);
      [['operating system / version', 'osVersion'], ['firmware', 'firmware'], ['management address', 'mgmtUrl'], ['support contact', 'supportContact'], ['rack / room', 'rack'], ['backup', 'backup']].forEach(([col, f]) => set(f, str(r[col])));
      if (v.mgmtUrl && BAD_URL.test(v.mgmtUrl)) { prob(S, r._row, 'management address contains a user name or password – left out'); delete v.mgmtUrl; }
      if (str(r['support supplier'])) { const s = byName('suppliers', r['support supplier']); s ? set('supportSupplierId', s.id) : prob(S, r._row, `supplier “${str(r['support supplier'])}” is not known – left out`); }
      const e = date(r['end of support']); e === null ? prob(S, r._row, 'end of support is not a date – left out') : set('endOfSupport', e);
      if (str(r.notes)) NO_PW.test(str(r.notes)) ? prob(S, r._row, 'notes contain a password or token – left out') : set('notes', str(r.notes));
      const cur = R.profile('ASSET', a.id) || {}, f = fill(cur, v);
      if (Object.keys(f).length) out.devs.push({ asset: a, vals: f, n: Object.keys(f).length, isNew: !cur.id });
    });
    return out;
  }

  /* ------------------------------------------------------------------ apply (only adds) */
  function apply(p) {
    const ids = new Map(); let fields = 0;
    p.apps.forEach(x => {
      let app = x.app;
      if (x.kind === 'new') {
        const base = x.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 20) || 'APP'; let code = base, n = 2;
        while (list('applications').some(a => a.code === code)) code = base + '_' + n++;
        app = stamp({ id: uid('APP'), code, name: x.name, description: String(x.vals.purpose || '').slice(0, 300), status: 'ACTIVE', order: list('applications').reduce((m, a) => Math.max(m, Number(a.order) || 0), 0) + 10, effFrom: today(), effTo: '',
          ownerDepartmentId: x.dep || '', provisioningDepartmentId: '', supportsLocationAccess: false, supportsMultipleAccounts: false, requiresLicence: false }, true);
        list('applications').push(app); ids.set(x.app, app);
      } else if (x.dep) { app.ownerDepartmentId = x.dep; stamp(app); }
      if (Object.keys(x.vals).length) R.saveProfile('APP', app.id, x.vals, app.name);
      fields += x.n;
    });
    p.repos.forEach(x => {
      if (x.kind === 'fill') { Object.assign(x.rec, x.vals); stamp(x.rec); }
      else { const app = ids.get(x.app) || x.app; list('codeRepositories').push(stamp(Object.assign({ id: uid('REPO'), name: x.name, applicationId: app.id, repoType: 'OTHER', holder: 'SPAR', status: 'ACTIVE', lastReviewed: today(), docIds: [], kbIds: [] }, x.vals), true)); }
      fields += x.n;
    });
    p.devs.forEach(x => { R.saveProfile('ASSET', x.asset.id, x.vals, R.devName(x.asset)); fields += x.n; });
    const sum = `${p.apps.filter(x => x.kind === 'new').length} application(s) added, ${p.apps.filter(x => x.kind !== 'new').length} completed, ${p.repos.filter(x => x.kind === 'new').length} repository(ies) added, ${p.repos.filter(x => x.kind === 'fill').length} completed, ${p.devs.length} device(s) completed – ${fields} value(s); ${p.problems.length} item(s) left out`;
    audit('REGISTRY_IMPORT', 'Registry', '', 'Import from Excel: ' + sum);
    commit('Import saved: ' + sum + '.');
  }

  window.regImport = function () {
    if (!R.can()) return toast('Only registry managers can import.', 'err');
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.xlsx';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        if (f.size > 5 * 1024 * 1024) throw new Error('The file is larger than 5 MB.');
        const sheets = await readXlsx(await f.arrayBuffer()), p = plan(sheets);
        const total = p.apps.length + p.repos.length + p.devs.length;
        const li = (rows, f_) => rows.length ? `<ul style="margin:4px 0 10px;max-height:160px;overflow:auto">${rows.map(f_).join('')}</ul>` : '<p class="small muted" style="margin:4px 0 10px">None.</p>';
        openModal('Import from Excel – check before saving', `<p class="small muted" style="margin-top:0">${esc(f.name)}. The import only adds: values already filled in are kept, nothing is removed.</p>
          <h4 style="margin:8px 0 2px">Applications (${p.apps.length})</h4>${li(p.apps, x => `<li>${x.kind === 'new' ? badge('New', 'green') : badge('Fill in')} ${esc(x.name)} <span class="small muted">${x.n} value(s)</span></li>`)}
          <h4 style="margin:8px 0 2px">Source code (${p.repos.length})</h4>${li(p.repos, x => `<li>${x.kind === 'new' ? badge('New', 'green') : badge('Fill in')} ${esc(x.name)} <span class="small muted">${x.n} value(s)</span></li>`)}
          <h4 style="margin:8px 0 2px">Devices (${p.devs.length})</h4>${li(p.devs, x => `<li>${esc(R.devName(x.asset))} <span class="small muted">${x.n} value(s)</span></li>`)}
          <h4 style="margin:8px 0 2px">Left out (${p.problems.length})</h4>${p.problems.length ? `<div class="alert warn" style="max-height:200px;overflow:auto">${p.problems.map(t => `<div>${esc(t)}</div>`).join('')}</div>` : '<p class="small muted">Nothing – every row matched.</p>'}`,
          total ? [{ label: 'Cancel' }, { label: `Save ${total} change(s)`, cls: 'pri', onClick: o => { apply(p); closeModal(o.id); render(); return false; } }] : [{ label: 'Close' }], 'wide');
      } catch (e) { console.error(e); toast('The file could not be read: ' + e.message, 'err'); }
    };
    inp.click();
  };

  /* buttons on the registry page */
  const base = VIEWS.registry;
  VIEWS.registry = function () {
    const html = base.apply(this, arguments);
    if (!R.can() || ROUTE.p.app || ROUTE.p.repo) return html;
    return html.replace(/(<div class="actions">)(<button class="btn pri" onclick="regApp\(''\)">)/, `$1<button class="btn" onclick="regImportTemplate()">Download template</button><button class="btn" onclick="regImport()">Import from Excel</button>$2`);
  };

  window.SPAR_REGIMPORT = { plan, apply, sheetRows };
})();
