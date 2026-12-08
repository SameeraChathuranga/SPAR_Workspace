/* spar-gcimport.js - Administration › Import Jobs (GetConnectz).
   Brings jobs exported from GetConnectz (Excel .xlsx, .csv or .json) into the helpdesk as tickets, with their comments
   and photo links. Only adds: a job already imported (same GetConnectz job number) is skipped, so the same file can be
   loaded again after a fresh start. Columns and branches are matched automatically and can be corrected before importing.
   Also: download the imported jobs as Excel, and Clear Data gains the newer modules and "Imported GetConnectz jobs". */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || typeof defAction !== 'function') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const lc = s => String(s == null ? '' : s).trim().toLowerCase();
  const SRC = 'GETCONNECTZ';
  const FIELDS = [
    ['jobNo', 'Job / issue number', /job\s*(no|number|id)|issue\s*(no|number|id)|complain\s*(no|id)|ticket\s*(no|id)?|reference|^id$|^no$/i, 1],
    ['date', 'Reported date', /complain.*date|report(ed)?\s*(date|on|time)|created|raised|^date/i, 1],
    ['branch', 'Branch / department', /branch|location|store|outlet|site/i, 1],
    ['category', 'Issue category (Maintenance / IT)', /categor|department|module|maintenance\s*type/i],
    ['issueType', 'Issue type', /issue\s*type|incident\s*type|^type$|fault\s*type/i, 1],
    ['title', 'Title', /title|subject|summary/i],
    ['description', 'Description', /descr|detail|problem|issue$|complain$/i],
    ['status', 'Status', /status|state/i, 1],
    ['reporter', 'Reported by', /report(ed)?\s*by|reporter|created\s*by|raised\s*by|user\s*name|employee/i],
    ['reporterEmail', 'Reporter email', /e-?mail/i],
    ['assignee', 'Assigned to / technician', /assign|technician|supplier|handled|attended|engineer/i],
    ['completedDate', 'Completed date', /complet|closed|resolved|finish/i],
    ['comments', 'Comments / history', /comment|remark|note|history|update|log/i],
    ['attachments', 'Photos / attachments (links)', /attach|image|photo|picture|file|url|link/i],
    ['priority', 'Priority', /priority|urgen|severity/i]
  ];
  let GC = null; window.__gcState = () => GC;   // {name, headers, rows, map:{field:colIndex}, branchMap:{value:locationId}, result}
  const MAPKEY = 'spar_gc_branchmap';

  /* ------------------------------------------------------------------ helpers */
  // dates: Excel serial numbers, ISO text, or dd/mm/yyyy (day first unless the file shows month first)
  let DAY_FIRST = true;
  const toIso = v => {
    if (v == null || v === '') return '';
    if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5)).toISOString();   // Excel serial date
    const s = String(v).trim();
    const m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?/i);
    let d;
    if (m) {
      let h = +(m[4] || 0); if (m[7]) { if (/pm/i.test(m[7]) && h < 12) h += 12; if (/am/i.test(m[7]) && h === 12) h = 0; }
      const a = +m[1], b = +m[2];
      d = new Date(+m[3], (DAY_FIRST ? b : a) - 1, DAY_FIRST ? a : b, h, +(m[5] || 0), +(m[6] || 0));
    } else d = new Date(s);
    return isNaN(d) ? '' : d.toISOString();
  };
  const guessDayFirst = vals => { let dm = 0, md = 0; vals.forEach(v => { const m = String(v || '').match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-]\d{4}/); if (m) { if (+m[1] > 12) dm++; if (+m[2] > 12) md++; } }); return !(md > dm); };
  const subLabel = s => { const c = byId('ticketCategories', s.categoryId); return s.issueArea === 'FM' && c ? (c.code === 'FMG_BH' ? c.name + ' ' + s.name : c.name + '-' + s.name) : s.name; };
  function issueIndex() {
    const m = {};
    Q.active('ticketSubcategories', s => ['FM', 'IT'].includes(s.issueArea) || /^(CC|FB)_/.test(s.code)).forEach(s => { m[lc(subLabel(s))] = s; m[lc(s.name)] = m[lc(s.name)] || s; });
    return m;
  }
  const typeOf = code => Q.id('ticketTypes', code);
  function classify(row, idx) {
    const cat = lc(row.category), it = lc(row.issueType), s = idx[it];
    let type = cat === '2' ? 'FM' : cat === '7' ? 'INC' : /custom|complain/.test(cat) ? 'CC' : /feedback|suggest/.test(cat) ? 'FB' : /\bit\b|it related|information/.test(cat) ? 'INC' : /mainten|general|facilit|asset|employee care|develop/.test(cat) ? 'FM' : '';
    if (s) type = type || (s.issueArea === 'FM' ? 'FM' : s.issueArea === 'IT' ? 'INC' : /^CC_/.test(s.code) ? 'CC' : 'FB');
    if (!type) type = /^(ac|refrigeration|boh|general|boarding)/.test(it) ? 'FM' : 'INC';
    let categoryId = s ? s.categoryId : '';
    if (!categoryId) categoryId = type === 'FM' ? Q.id('ticketCategories', 'FMG_GEN') : type === 'CC' ? Q.id('ticketCategories', 'CC_ALL') : type === 'FB' ? Q.id('ticketCategories', 'FB_ALL') : Q.id('ticketCategories', 'OTH');
    return { type, typeId: typeOf(type) || typeOf('INC'), categoryId, subcategoryId: s ? s.id : '' };
  }
  const statusOf = v => { const s = lc(v); if (/^\d+$/.test(s)) return s === '2' ? 'CLOSED' : s === '1' ? 'ASSIGNED' : 'NEW';   // GetConnectz: 0 pending, 1 ongoing, 2 completed
    return/complet|close|resolv|done|finish/.test(s) ? 'CLOSED' : /ongoing|progress|assign|attend|working|hold/.test(s) ? 'ASSIGNED' : 'NEW'; };
  const userBy = (name, email) => { const e = lc(email), n = lc(name); return (e && DB.users.find(u => lc(u.email) === e || lc(u.code) === e)) || (n && DB.users.find(u => lc(u.name) === n)) || null; };
  function autoBranch(v) {
    const s = lc(v); if (!s) return '';
    const locs = DB.locations.filter(l => l.status !== 'INACTIVE');
    const hit = locs.find(l => lc(l.code) === s) || locs.find(l => lc(l.name) === s)
      || (/^ho\b|^ho-|head office/.test(s) ? locs.find(l => /head office/i.test(l.name)) : null)
      || (s.length >= 4 ? locs.find(l => lc(l.name).includes(s)) : null);
    return hit ? hit.id : '';
  }
  const splitComments = v => {
    if (v == null || v === '') return [];
    if (Array.isArray(v)) return v.map(x => typeof x === 'object' ? { text: x.comment || x.text || x.remark || x.message || JSON.stringify(x), by: x.by || x.user || x.userName || x.createdBy || '', ts: toIso(x.date || x.createdDate || x.time || x.ts) } : { text: String(x) });
    return String(v).split(/\r?\n|\s*\|\|\s*/).map(t => t.trim()).filter(Boolean).map(text => ({ text }));
  };
  const splitLinks = v => Array.isArray(v) ? v.map(x => typeof x === 'object' ? (x.url || x.path || x.link || '') : String(x)).filter(Boolean) : String(v || '').split(/[\s,;|]+/).filter(x => /^https?:\/\//i.test(x));

  /* ------------------------------------------------------------------ import action (one batch) */
  defAction('gc.import', () => ['POST', '/api/v1/import/getconnectz'], p => {
    if (!hasPermission('DATA_ADMIN') && !hasPermission('LEGACY_IMPORT')) throw new Error('Only data administrators can import jobs.');
    DAY_FIRST = p.dayFirst !== false;
    const idx = issueIndex(), have = new Set(DB.helpdeskTickets.filter(t => t.gcJobNo).map(t => t.gcJobNo));
    const out = { added: 0, skipped: 0, noBranch: 0 };
    const fallbackLoc = (DB.locations.find(l => /head office/i.test(l.name)) || DB.locations[0] || {}).id;
    (p.rows || []).forEach(r => {
      const no = String(r.jobNo || '').trim(); if (!no) { out.skipped++; return; }
      if (have.has(no)) { out.skipped++; return; }
      const loc = (p.branchMap || {})[r.branch] || autoBranch(r.branch) || fallbackLoc; if (!(p.branchMap || {})[r.branch] && !autoBranch(r.branch)) out.noBranch++;
      const c = classify(r, idx), created = toIso(r.date) || nowIso(), done = toIso(r.completedDate), st = statusOf(r.status);
      const rep = userBy(r.reporter, r.reporterEmail), tech = userBy(r.assignee, '');
      const cat = byId('ticketCategories', c.categoryId) || {};
      const pri = /high|urgent|critical|p1|p2/i.test(r.priority || '') ? 'PRI-P2' : /low|p4|p5/i.test(r.priority || '') ? 'PRI-P4' : 'PRI-P3';
      const title = String(r.title || r.issueType || 'Imported job').slice(0, 120);
      const tt = { id: uid('TKT'), ticketNo: 'GC-' + no, gcJobNo: no, importSource: SRC, ticketTypeId: c.typeId, reporterUserId: rep ? rep.id : '', reporterKind: /^ho\b|^ho-|head office/i.test(r.branch || '') ? 'SELF' : 'STORE', reporterTypeId: '',
        reporterName: r.reporter || '', locationId: loc, departmentId: '', contactNumber: '', preferredContact: '', categoryId: c.categoryId, subcategoryId: c.subcategoryId, affectedService: '', assetId: '', assetNotFound: false, assetIdentification: null,
        applicationId: '', linkedAccountIds: [], networkService: '', networkDevice: '', ispRef: '', impactId: Q.id('impacts', 'SINGLE'), urgencyId: Q.id('urgencies', 'MED'), priorityId: pri, businessImpact: '', affectedUsers: 1, serviceUnavailable: false,
        startedAt: created, title, description: String(r.description || r.title || '') + `\n\n(Imported from GetConnectz job ${no}${r.branch ? ', branch ' + r.branch : ''}${r.reporter && !rep ? ', reported by ' + r.reporter : ''}${r.assignee && !tech ? ', handled by ' + r.assignee : ''}${r.status ? ', status ' + r.status : ''})`,
        troubleshooting: '', statusId: Q.id('ticketStatuses', st) || Q.id('ticketStatuses', 'NEW'), supportGroupId: cat.defaultSupportGroupId || 'SG-SD', technicianUserId: tech ? tech.id : '', gcAssignee: r.assignee || '',
        parentTicketId: '', duplicateOfId: '', majorIncidentId: '', problemId: '', routeTypeId: '', stepsDone: [], requiresOutletConfirmation: false, requiresJobCard: false, outletConfirmationId: '', resolution: st === 'CLOSED' ? 'Completed in GetConnectz.' : '',
        reopenCount: 0, escalationLevel: 0, version: 1, legacy: true, gcAttachments: splitLinks(r.attachments), createdBy: CU.id, createdDate: created, modifiedBy: CU.id, modifiedDate: nowIso() };
      safe(() => initSla(tt));
      tt.sla = tt.sla || {}; tt.sla.warned = tt.sla.breached = tt.sla.respBreached = true;   // no alerts or escalations for history
      if (st === 'CLOSED') { tt.resolvedDate = tt.closedDate = done || created; tt.sla.resolvedAt = tt.sla.firstResponseAt = done || created; }
      DB.helpdeskTickets.push(tt); have.add(no);
      splitComments(r.comments).forEach(x => DB.ticketActivities.push({ id: uid('ACT'), ticketId: tt.id, type: 'COMMENT', text: x.text + (x.by ? ' – ' + x.by : ''), ts: x.ts || created, by: CU.id }));
      DB.ticketActivities.push({ id: uid('ACT'), ticketId: tt.id, type: 'CREATED', text: `Imported from GetConnectz (job ${no}, status ${r.status || '—'})`, ts: nowIso(), by: CU.id });
      out.added++;
    });
    if (out.added) audit('GETCONNECTZ_IMPORT', 'Import', 'getconnectz', `${out.added} job(s) imported${out.skipped ? ', ' + out.skipped + ' skipped' : ''}`);
    return out;
  }, true);

  /* ------------------------------------------------------------------ screen */
  MODULES.push({ k: 'gcimport', l: 'Import Jobs (GetConnectz)', i: 'upload', p: ['DATA_ADMIN', 'LEGACY_IMPORT'], g: 'Administration' });
  if (typeof sortModules === 'function') sortModules();
  const imported = () => DB.helpdeskTickets.filter(t => t.importSource === SRC);
  const rowsNorm = () => GC.rows.map(r => { const o = {}; FIELDS.forEach(([k]) => { const i = GC.map[k]; o[k] = i == null || i < 0 ? '' : (GC.json ? r[GC.headers[i]] : r[i]); }); return o; });

  window.gcFile = async inp => {
    const f = inp.files[0]; if (!f) return;
    try {
      let headers, rows, json = false;
      if (/\.json$/i.test(f.name)) {
        const j = JSON.parse(await f.text()); const arr = Array.isArray(j) ? j : (j.jobs || j.data || j.items || j.issues || Object.values(j).find(Array.isArray) || []);
        if (!arr.length) throw new Error('No jobs were found in this file.');
        headers = [...new Set(arr.slice(0, 200).flatMap(o => Object.keys(o)))]; rows = arr; json = true;
      } else {
        const all = /\.csv$/i.test(f.name) ? parseCsv(await f.text()) : (await readXlsx(await f.arrayBuffer()))[0].rows;
        const hi = all.findIndex(r => r.filter(x => String(x || '').trim()).length >= 3); if (hi < 0) throw new Error('No header row was found.');
        headers = all[hi].map(h => String(h || '').trim()); rows = all.slice(hi + 1).filter(r => r.some(x => String(x || '').trim()));
      }
      loadRows(f.name, headers, rows, json);
    } catch (e) { toast(e.message, 'err'); }
  };
  function loadRows(name, headers, rows, json) {
    const map = {}, used = new Set();
    // name columns first (branchName before branchId); only the job number may be an id column
    FIELDS.forEach(([k, , re]) => {
      const ok = (h, n) => !used.has(n) && re.test(h);
      let i = headers.findIndex((h, n) => ok(h, n) && (k === 'jobNo' || !/id$/i.test(h)));
      if (i < 0) i = headers.findIndex(ok);
      if (i >= 0) { map[k] = i; used.add(i); }
    });
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(MAPKEY) || '{}'); } catch (e) { /* storage blocked */ }
    GC = { name, headers, rows, json, map, branchMap: saved, result: null };
    GC.dayFirst = guessDayFirst(rowsNorm().flatMap(r => [r.date, r.completedDate]));
    render();
  }

  /* ------------------------------------------------------------------ read straight from GetConnectz (through the SPAR server) */
  const post = (url, body) => fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-SPAR-Request': '1' }, body: JSON.stringify(body || {}) });
  const getJson = async url => { const r = await fetch(url, { credentials: 'same-origin' }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* not JSON */ } if (!r.ok) throw new Error((j && j.message) || ('GetConnectz answered ' + r.status)); return j; };
  // the list of jobs inside a GetConnectz answer: the largest array of objects anywhere in it
  const biggestArray = (j, depth = 0) => { if (Array.isArray(j)) return j; if (!j || typeof j !== 'object' || depth > 3) return []; let best = []; Object.values(j).forEach(v => { const a = biggestArray(v, depth + 1); if (a.length > best.length && a.every(x => x && typeof x === 'object')) best = a; }); return best; };
  const flat = o => { const out = {}; Object.entries(o || {}).forEach(([k, v]) => { if (v && typeof v === 'object' && !Array.isArray(v)) Object.entries(v).forEach(([k2, v2]) => { if (v2 == null || typeof v2 !== 'object') out[k + '.' + k2] = v2; }); else out[k] = Array.isArray(v) ? (v.every(x => x == null || typeof x !== 'object') ? v.join(' ') : v) : v; }); return out; };
  const keyLike = (o, re) => Object.keys(o).find(k => re.test(k));
  const histText = x => { if (!x || typeof x !== 'object') return { text: String(x) }; const tk = keyLike(x, /comment|remark|note|descr|message|text|action/i); const bk = keyLike(x, /user.*name|by$|name$|createdby/i); const dk = keyLike(x, /date|time|created/i);
    const text = tk ? String(x[tk] || '') : Object.values(x).filter(v => typeof v === 'string' && v.length > 2 && !/^https?:/.test(v)).slice(0, 3).join(' · '); return { text, by: bk ? String(x[bk] || '') : '', ts: dk ? x[dk] : '' }; };
  let LIVE = null;   // what was read: {rows, at}
  let PROG = null;   // the server's progress for this user's read
  let poll = null;
  // GetConnectz field names (known from its job list), used before the automatic matching
  const GC_KEYS = { jobNo: ['refNumber', 'id'], date: ['complainDateTime'], branch: ['branchName'], category: ['deparmentId'], issueType: ['issueType'], description: ['userDescription', 'description'],
    status: ['statusType'], reporter: ['employeeName'], reporterEmail: ['email'], assignee: ['assingName'], completedDate: ['compleateDateTime', 'endDateTime'], comments: ['gcHistory'], priority: ['priorityId'] };
  const progText = p => !p || p.state === 'none' ? '' : p.state === 'running'
    ? (p.history && p.pages && p.historyDone ? `Reading job history… ${p.historyDone} of ${p.jobs}` : `Reading jobs… ${p.jobs}${p.total ? ' of about ' + p.total : ''} (page ${p.pages || 1})`)
    : p.state === 'done' ? `${p.jobs} jobs read from GetConnectz.` : p.state === 'error' ? 'Stopped: ' + p.message : 'Stopped.';
  const progPct = p => !p || !p.jobs ? 2 : p.state !== 'running' ? 100 : p.history && p.historyDone ? 50 + Math.round(p.historyDone / p.jobs * 50) : Math.round(Math.min(1, p.jobs / Math.max(p.total, p.jobs)) * (p.history ? 50 : 100));
  async function takeResult() {
    const arr = await getJson('api/import/getconnectz/result');
    const rows = (Array.isArray(arr) ? arr : []).map(o => { const f = flat(o); if (Array.isArray(o.gcHistory)) f.gcHistory = o.gcHistory.map(histText).filter(x => x.text); return f; });
    if (!rows.length) throw new Error('GetConnectz returned no jobs for this account.');
    LIVE = { rows, at: nowIso() };
    const headers = [...new Set(rows.slice(0, 300).flatMap(o => Object.keys(o)))];
    loadRows('GetConnectz (read ' + fdt(LIVE.at) + ')', headers, rows, true);
    Object.entries(GC_KEYS).forEach(([k, keys]) => { const i = keys.map(x => headers.indexOf(x)).find(x => x >= 0); if (i != null && i >= 0) GC.map[k] = i; });
    render();
  }
  async function watch() {
    clearTimeout(poll);
    try { PROG = await getJson('api/import/getconnectz/progress'); } catch (e) { PROG = { state: 'error', message: e.message }; }
    const bar = document.getElementById('gcBar'), txt = document.getElementById('gcLiveProg');
    if (bar) bar.style.width = progPct(PROG) + '%'; if (txt) txt.textContent = progText(PROG);
    const btn = document.getElementById('gcLiveGo'); if (btn) btn.disabled = PROG.state === 'running';
    if (PROG.state === 'running') { poll = setTimeout(watch, 2500); return; }
    if (PROG.state === 'done' && !LIVE) { try { await takeResult(); toast(`${PROG.jobs} jobs read from GetConnectz. Check the columns and branches, then import.`); } catch (e) { toast(e.message, 'err'); } }
    if (PROG.state === 'error') toast('Reading GetConnectz stopped: ' + PROG.message, 'err');
    if (ROUTE.m === 'gcimport') render();
  }
  window.gcLiveRead = async () => {
    const addr = document.getElementById('gcAddr').value, email = document.getElementById('gcEmail').value, pw = document.getElementById('gcPw');
    const withHist = document.getElementById('gcHist').checked, btn = document.getElementById('gcLiveGo');
    if (!email.trim() || !pw.value) return toast('Enter your GetConnectz e-mail and password.', 'warn');
    btn.disabled = true; const txt = document.getElementById('gcLiveProg'); if (txt) txt.textContent = 'Signing in to GetConnectz…';
    try {
      const r = await post('api/import/getconnectz/connect', { address: addr, email, password: pw.value, history: withHist });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.message || 'GetConnectz did not accept the sign-in.'); }
      LIVE = null; PROG = await r.json(); watch();
    } catch (e) { toast(e.message, 'err'); btn.disabled = false; if (txt) txt.textContent = ''; }
    finally { pw.value = ''; }
  };
  window.gcLiveStop = () => post('api/import/getconnectz/cancel').then(() => watch());
  window.gcLiveSave = () => { if (!LIVE) return; saveFile('GetConnectz_jobs_read_' + today() + '.json', JSON.stringify(LIVE.rows, null, 1), 'application/json'); };
  window.gcFlipDates = () => { GC.dayFirst = !GC.dayFirst; render(); };
  window.gcMap = (k, v) => { GC.map[k] = v === '' ? -1 : +v; render(); };
  window.gcBranch = (b, v) => { GC.branchMap[b] = v; try { localStorage.setItem(MAPKEY, JSON.stringify(GC.branchMap)); } catch (e) { /* storage blocked */ } };
  window.gcRun = async () => {
    const miss = FIELDS.filter(f => f[3] && !(GC.map[f[0]] >= 0)).map(f => f[1]);
    if (miss.includes('Job / issue number')) return toast('Choose the column that holds the job number.', 'err');
    const rows = rowsNorm(), bm = {}; [...new Set(rows.map(r => r.branch))].forEach(b => { bm[b] = GC.branchMap[b] || autoBranch(b); });
    const btn = document.getElementById('gcGo'); if (btn) btn.disabled = true;
    const tot = { added: 0, skipped: 0, noBranch: 0 }, size = 250;
    for (let i = 0; i < rows.length; i += size) {
      const pr = document.getElementById('gcProg'); if (pr) pr.textContent = `Importing ${Math.min(i + size, rows.length)} of ${rows.length}…`;
      const r = await exec('gc.import', { rows: rows.slice(i, i + size), branchMap: bm, dayFirst: GC.dayFirst }).catch(e => { toast(e.message, 'err'); return null; });
      if (!r) break;
      tot.added += r.added; tot.skipped += r.skipped; tot.noBranch += r.noBranch;
    }
    GC.result = tot; render(); renderNav();
    toast(`${tot.added} job(s) imported${tot.skipped ? ', ' + tot.skipped + ' already there or without a number' : ''}.`);
  };
  window.gcDownload = () => {
    const list = imported(); if (!list.length) return toast('No GetConnectz jobs have been imported yet.', 'warn');
    const acts = {}; DB.ticketActivities.forEach(a => { if (a.type === 'COMMENT') (acts[a.ticketId] = acts[a.ticketId] || []).push(a.text); });
    const head = ['Job number', 'SPAR ticket', 'Reported date', 'Branch', 'Ticket type', 'Category', 'Issue type', 'Title', 'Description', 'Status', 'Reported by', 'Assigned to', 'Completed date', 'Comments', 'Photos / attachments'];
    const rows = list.map(t => [t.gcJobNo, t.ticketNo, String(t.createdDate || '').slice(0, 16).replace('T', ' '), nm('locations', t.locationId), Q.nm('ticketTypes', t.ticketTypeId), Q.nm('ticketCategories', t.categoryId), t.subcategoryId ? subLabel(byId('ticketSubcategories', t.subcategoryId) || {}) : '',
      t.title, String(t.description || '').replace(/\n\n\(Imported from GetConnectz[\s\S]*$/, ''), safe(() => tstOf(t).name, ''), t.reporterName || userName(t.reporterUserId), t.technicianUserId ? userName(t.technicianUserId) : (t.gcAssignee || ''),
      String(t.closedDate || '').slice(0, 16).replace('T', ' '), (acts[t.id] || []).join('\n'), (t.gcAttachments || []).join(' ')]);
    saveFile('GetConnectz_jobs_' + today() + '.xlsx', buildXlsx([{ name: 'Jobs', rows: [head].concat(rows) }]));
  };

  VIEWS.gcimport = function () {
    if (!PROG) { PROG = { state: 'none' }; setTimeout(watch, 0); }
    const done = imported();
    const head = pageHead('Import jobs from GetConnectz', 'Bring jobs exported from GetConnectz into the helpdesk, with comments and photo links. Jobs already imported are skipped, so the same file can be loaded again after a fresh start.',
      `<button class="btn" onclick="gcDownload()">${ic('download')}Download imported jobs (Excel)</button>`);
    const status = `<div class="cards"><div class="card"><div class="n">${done.length}</div><div class="l">GetConnectz jobs in SPAR</div></div><div class="card"><div class="n">${done.filter(t => safe(() => tstOf(t).isOpen, false)).length}</div><div class="l">Still open</div></div><div class="card"><div class="n">${done.filter(t => SPAR_HDDIV && SPAR_HDDIV.hdDiv(t) === 'FM').length}</div><div class="l">Maintenance</div></div><div class="card"><div class="n">${done.filter(t => SPAR_HDDIV && SPAR_HDDIV.hdDiv(t) === 'IT').length}</div><div class="l">IT</div></div></div>`;
    const live = `<div class="panel"><h3>1. Get the jobs straight from GetConnectz</h3><div class="pb"><p class="small muted" style="margin-top:0">Sign in with your own GetConnectz account. SPAR reads the jobs your account can see (only reading, nothing is changed in GetConnectz). Your password is used once and is not saved.</p>
      <div class="fgrid"><div><label class="f" for="gcAddr">GetConnectz web address</label><input class="inp" id="gcAddr" value="https://live.getconnectz.com"></div>
      <div><label class="f" for="gcEmail">GetConnectz e-mail <span class="req">*</span></label><input class="inp" id="gcEmail" type="email" autocomplete="off" placeholder="e.g. name@sparsl.com"></div>
      <div><label class="f" for="gcPw">GetConnectz password <span class="req">*</span></label><input class="inp" id="gcPw" type="password" autocomplete="new-password"></div>
      <div style="align-self:end"><label class="chk"><input type="checkbox" id="gcHist" checked> Include each job’s history and comments (slower)</label></div></div>
      <div style="margin-top:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn pri" id="gcLiveGo" onclick="gcLiveRead()" ${PROG && PROG.state === 'running' ? 'disabled' : ''}>${ic('download')}Connect and read jobs</button>${PROG && PROG.state === 'running' ? '<button class="btn" onclick="gcLiveStop()">Stop</button>' : ''}${LIVE ? `<button class="btn" onclick="gcLiveSave()">${ic('download')}Save what was read (${LIVE.rows.length} jobs)</button>` : ''}<span class="small" id="gcLiveProg">${esc(progText(PROG))}</span></div>
      ${PROG && PROG.state !== 'none' ? `<div class="gc-bar"><i id="gcBar" style="width:${progPct(PROG)}%"></i></div><div class="small muted">The reading runs on the SPAR server: you can leave this page and come back. It stops by itself when finished.</div>` : ''}</div></div>`;
    const pick = `<div class="panel"><h3>Or: choose an export file</h3><div class="pb"><p class="small muted" style="margin-top:0">An Excel (.xlsx), CSV or JSON file of GetConnectz jobs, one job per row. The file stays on this computer until you import it.</p>
      <input class="inp" type="file" accept=".xlsx,.csv,.json" onchange="gcFile(this)" style="max-width:420px">${GC ? ` <span class="small">Loaded <b>${esc(GC.name)}</b>: ${GC.rows.length} rows</span>` : ''}</div></div>`;
    if (!GC) return head + status + live + pick;
    const opt = (k, cur) => `<select class="inp" onchange="gcMap('${k}',this.value)"><option value="">— not in the file —</option>${GC.headers.map((h, i) => `<option value="${i}" ${cur === i ? 'selected' : ''}>${esc(h || 'Column ' + (i + 1))}</option>`).join('')}</select>`;
    const rows = rowsNorm(), idx = issueIndex();
    const sample = rows.slice(0, 3);
    const mapHtml = `<div class="panel"><h3>2. Check the columns</h3><div class="tbl-wrap"><table class="t"><thead><tr><th>SPAR field</th><th>Column in the file</th><th>Example</th></tr></thead><tbody>${FIELDS.map(([k, l, , req]) => `<tr><td><b>${esc(l)}</b>${req ? ' <span class="req">*</span>' : ''}</td><td>${opt(k, GC.map[k] >= 0 ? GC.map[k] : null)}</td><td class="small muted">${esc(String(sample.map(s => s[k]).find(v => v !== '' && v != null) ?? '').slice(0, 80))}</td></tr>`).join('')}</tbody></table></div></div>`;
    const branches = [...new Set(rows.map(r => String(r.branch || '')))].sort();
    const locs = DB.locations.filter(l => l.status !== 'INACTIVE').sort((a, b) => String(a.name).localeCompare(b.name));
    const brHtml = `<div class="panel"><h3>3. Match the branches</h3><div class="pb small muted" style="padding-bottom:0">Each GetConnectz branch becomes a SPAR location. Your choices are remembered on this computer.</div><div class="tbl-wrap" style="max-height:340px;overflow:auto"><table class="t"><thead><tr><th>GetConnectz branch</th><th>Jobs</th><th>SPAR location</th></tr></thead><tbody>${branches.map(b => { const cur = GC.branchMap[b] || autoBranch(b);
      return `<tr><td><b>${esc(b || '(blank)')}</b></td><td>${rows.filter(r => String(r.branch || '') === b).length}</td><td><select class="inp" onchange="gcBranch(${esc(JSON.stringify(b))},this.value)"><option value="">Head office (default)</option>${locs.map(l => `<option value="${l.id}" ${cur === l.id ? 'selected' : ''}>${esc(l.name)}${l.code ? ' (' + esc(l.code) + ')' : ''}</option>`).join('')}</select></td></tr>`; }).join('')}</tbody></table></div></div>`;
    const have = new Set(done.map(t => t.gcJobNo));
    const cls = rows.map(r => classify(r, idx));
    const unknownTypes = [...new Set(rows.filter((r, i) => r.issueType && !cls[i].subcategoryId).map(r => r.issueType))];
    const newCount = rows.filter(r => String(r.jobNo || '').trim() && !have.has(String(r.jobNo).trim())).length;
    const sum = `<div class="panel"><h3>4. Import</h3><div class="pb"><ul style="margin:0 0 10px;padding-left:18px">
      <li><b>${newCount}</b> new jobs will be added${rows.length - newCount ? `; <b>${rows.length - newCount}</b> are already in SPAR or have no job number and will be skipped` : ''}.</li>
      <li>${cls.filter(c => c.type === 'FM').length} maintenance · ${cls.filter(c => c.type === 'INC').length} IT · ${cls.filter(c => c.type === 'CC').length} customer complaints · ${cls.filter(c => c.type === 'FB').length} feedback.</li>
      <li>Status: ${['NEW', 'ASSIGNED', 'CLOSED'].map(s => `${rows.filter(r => statusOf(r.status) === s).length} ${s === 'CLOSED' ? 'completed' : s === 'ASSIGNED' ? 'ongoing' : 'pending'}`).join(' · ')}.</li>
      <li>Dates are read as <b>${GC.dayFirst ? 'day/month/year' : 'month/day/year'}</b> <button class="btn sm link" onclick="gcFlipDates()">switch</button>.</li>
      ${unknownTypes.length ? `<li class="muted">${unknownTypes.length} issue type(s) are not in SPAR and go to the general category: ${esc(unknownTypes.slice(0, 8).join(', '))}${unknownTypes.length > 8 ? '…' : ''}</li>` : ''}</ul>
      <p class="small muted">Imported jobs keep their GetConnectz number (shown as GC-number), do not send alerts and do not count against response times. Completed jobs come in closed; open jobs continue in SPAR.</p>
      ${GC.result ? `<div class="alert ok">${GC.result.added} job(s) imported${GC.result.skipped ? ', ' + GC.result.skipped + ' skipped' : ''}.</div>` : `<button class="btn pri" id="gcGo" onclick="gcRun()" ${newCount ? '' : 'disabled'}>${ic('upload')}Import ${newCount} jobs</button> <span class="small muted" id="gcProg"></span>`}</div></div>`;
    return head + status + live + pick + mapHtml + brHtml + sum;
  };

  // photos and links on an imported ticket
  const baseRender = render;
  render = function () {
    const out = baseRender.apply(this, arguments);
    safe(() => {
      if (ROUTE.m !== 'hd-ticket') return;
      const t = Q.get('helpdeskTickets', ROUTE.p.id); if (!t || t.importSource !== SRC) return;
      const c = document.getElementById('content'); if (!c || c.querySelector('.gc-links')) return;
      const links = (t.gcAttachments || []).filter(u => /^https?:\/\//i.test(u));
      c.querySelector('.page-h') && c.querySelector('.page-h').insertAdjacentHTML('afterend', `<div class="alert info gc-links">Imported from GetConnectz, job <b>${esc(t.gcJobNo)}</b>.${links.length ? ' Photos and files: ' + links.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${i + 1}</a>`).join(' · ') : ''}</div>`);
    });
    return out;
  };

  /* ------------------------------------------------------------------ Clear Data: newer modules, and only the imported jobs */
  safe(() => {
    if (typeof CLEAR_SETS === 'undefined') return;
    const add = (k, l, cols) => { if (!CLEAR_SETS.some(s => s.k === k)) CLEAR_SETS.splice(CLEAR_SETS.length - 1, 0, { k, l, cols }); };
    add('gcjobs', 'Imported GetConnectz jobs only (with their comments)', []);
    add('invoices', 'Invoices, goods received and service records', ['invoices', 'grvs', 'serviceRecords']);
    add('budgets', 'Budgets', ['budgets']);
    add('crm', 'Customer complaints and feedback', ['customerFeedback']);
    add('regulated', 'Regulated equipment: licences, calibrations and repairs', ['assetLicences', 'assetCalibrations', 'assetRepairs']);
    add('gatepass', 'Gate passes and asset purchase requests', ['gatePasses', 'assetPurchaseRequests']);
    add('retailreq', '24x7 Retail user requests and contracts', ['retailRequests', 'retailContracts']);
    add('visits', 'Site visits', ['siteVisits']);
    add('forms', 'Digital form submissions and document acknowledgements', ['formSubmissions', 'docAcknowledgements']);
    add('cashier', 'Cashier shifts', ['cashierShifts']);
    add('maint', 'Maintenance plans, work orders and AMC visits', ['maintenancePlans', 'maintenanceWorkOrders', 'amcVisits']);
    const all = CLEAR_SETS.find(s => s.k === 'all');
    if (all) ['invoices', 'grvs', 'serviceRecords', 'customerFeedback', 'assetLicences', 'assetCalibrations', 'assetRepairs', 'gatePasses', 'assetPurchaseRequests', 'retailRequests', 'siteVisits', 'formSubmissions', 'cashierShifts', 'maintenancePlans', 'maintenanceWorkOrders', 'amcVisits']
      .forEach(c => { if (!all.cols.includes(c)) all.cols.push(c); });
    const a = ACTIONS['data.clear']; if (!a || a.__gc) return;
    const local = a.local;
    a.local = function (p) {
      const sets = (p && p.sets) || [];
      if (!sets.includes('gcjobs')) return local.apply(this, arguments);
      AZ.require('DATA_CLEAR');
      if (!LAST_EXPORT || Date.now() - LAST_EXPORT > 30 * 60000) throw new Error('Export a backup first (within the last 30 minutes).');
      if (String(p.confirm || '').trim().toUpperCase() !== 'CLEAR') throw new Error('Type CLEAR to confirm.');
      const ids = new Set(DB.helpdeskTickets.filter(t => t.importSource === SRC).map(t => t.id));
      const before = DB.helpdeskTickets.length + DB.ticketActivities.length;
      DB.helpdeskTickets = DB.helpdeskTickets.filter(t => !ids.has(t.id));
      DB.ticketActivities = DB.ticketActivities.filter(x => !ids.has(x.ticketId));
      const removed = before - DB.helpdeskTickets.length - DB.ticketActivities.length;
      const rest = sets.filter(s => s !== 'gcjobs');
      let r = { counts: {}, total: 0 };
      if (rest.length) r = local.call(this, Object.assign({}, p, { sets: rest }));
      audit('DATA_CLEARED', 'System', 'clear', `Imported GetConnectz jobs – ${ids.size} job(s), ${removed} record(s) removed.`);
      return { counts: Object.assign({ gcjobs: removed }, r.counts), total: r.total + removed };
    };
    a.__gc = true;
  });

  const css = document.createElement('style');
  css.textContent = `.gc-bar{height:8px;border-radius:6px;background:var(--line);overflow:hidden;margin:10px 0 6px}.gc-bar i{display:block;height:100%;background:var(--green);transition:width .4s}`;
  document.head.appendChild(css);
})();
