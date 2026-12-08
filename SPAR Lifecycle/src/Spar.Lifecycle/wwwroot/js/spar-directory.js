/* =====================================================================
   SPAR Lifecycle – Phone directory and SIM register (pro)
     • Phone Directory for every employee (permission PHONE_DIRECTORY_VIEW,
       given to all roles): company numbers of colleagues, shared lines and
       store telephones – instant search (name, number, department,
       location), filters, favourites, call / WhatsApp / e-mail, copy,
       contact cards (vCard) for phones, Excel and print. Built by the server
       (GET /api/directory, Data/PhoneDirectory.cs) because staff only hold
       their own stores' records. Business numbers only – personal numbers
       from employee profiles are never shown (PDPA).
     • SIM register: costs and analysis (provider, package, department,
       location, paid-but-unused SIMs), SIMs still held by leavers, number
       look-up with full holder history, and directory settings per SIM
       (hide, shared-line name, extension).
   ===================================================================== */
'use strict';
(function () {
  const X = window.SPARX;
  const num = v => Number(v) || 0;
  const money0 = v => num(v).toLocaleString('en-LK', { maximumFractionDigits: 0 });
  const digits = s => String(s || '').replace(/\D+/g, '');
  /** Sri Lankan number in international form without "+": 0771234567 -> 94771234567 */
  const intl = s => { const d = digits(s); return d.startsWith('0') && d.length === 10 ? '94' + d.slice(1) : d.startsWith('94') ? d : d; };
  const pretty = s => { const d = digits(s); return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : String(s || ''); };
  const FAV_KEY = 'spar_dir_fav_v1';
  const favs = () => { try { const o = JSON.parse(lsGet(FAV_KEY) || '{}'); return new Set(o[CU && CU.id] || []); } catch (e) { return new Set(); } };
  const saveFavs = set => { try { const o = JSON.parse(lsGet(FAV_KEY) || '{}'); o[CU.id] = [...set]; lsSet(FAV_KEY, JSON.stringify(o)); } catch (e) { /* storage unavailable */ } };
  const D = { data: null, loading: false, err: '' };
  window.SPAR_DIRECTORY = D;

  /* ---------------------------------------------------------------- data upgrade, module, location telephone */
  const baseMigrate = migrateAll;
  migrateAll = function (d) {
    d = baseMigrate(d);
    X.ensurePermission(d, 'PHONE_DIRECTORY_VIEW', 'See the company phone directory', 'Directory');
    d.settings.seeds = d.settings.seeds || {};
    if (!d.settings.seeds.dir1) { d.systemRoles.forEach(r => X.grantPermission(d, r.code, 'PHONE_DIRECTORY_VIEW')); d.settings.seeds.dir1 = today(); }
    return d;
  };
  (function () { const m = metaOf('locations'); if (m && !m.fields.some(f => f.k === 'phone')) m.fields.push(T('phone', 'Telephone (shown in the phone directory)'), T('email', 'E-mail (shown in the phone directory)')); })();
  IC.phone = IC.phone || '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 12l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>';
  MODULES.push({ k: 'directory', l: 'Phone Directory', i: 'phone', p: ['PHONE_DIRECTORY_VIEW'], g: 'Overview' });
  sortModules();

  const style = document.createElement('style');
  style.textContent = `.dir-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}.dir-tools>*{flex:0 1 200px;min-width:0;width:auto}.dir-tools>#dirQ{flex:1 1 100%;font-size:15px}.dir-tools>label,.dir-tools>span{flex:0 0 auto}
  .dir-az{display:flex;flex-wrap:wrap;gap:2px;margin:0 0 10px}.dir-az button{border:0;background:none;color:var(--green);font-weight:600;padding:2px 6px;border-radius:4px;cursor:pointer}.dir-az button:hover{background:var(--line)}.dir-az button[disabled]{color:var(--faint);cursor:default;background:none}
  .dir-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:10px}.dir-letter{grid-column:1/-1;font-weight:700;color:var(--muted);border-bottom:1px solid var(--line);padding:6px 2px 2px;margin-top:4px}
  .dir-card{border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:4px;min-width:0}.dir-card .nm{font-weight:600;font-size:15px;display:flex;justify-content:space-between;gap:6px}.dir-card .sub{color:var(--muted);font-size:12.5px;overflow-wrap:anywhere}
  .dir-card .no{font-family:Consolas,monospace;font-size:17px;font-weight:600;letter-spacing:.02em}.dir-card .acts{display:flex;gap:4px;flex-wrap:wrap;margin-top:4px}.dir-card .acts .btn{text-decoration:none}
  .dir-star{border:0;background:none;cursor:pointer;font-size:18px;line-height:1;color:var(--faint);padding:0}.dir-star.on{color:#E0A100}.dir-me{border-color:var(--green);box-shadow:0 0 0 1px var(--green) inset}
  @media print{.dir-tools,.dir-az,.dir-card .acts,.dir-star{display:none!important}}`;
  document.head.appendChild(style);

  async function load(force) {
    if (D.loading || (D.data && !force)) return;
    D.loading = true; D.err = '';
    try {
      const r = await fetch('api/directory', { credentials: 'same-origin', cache: 'no-store' });
      const j = await r.json().catch(() => null);
      if (!r.ok) throw new Error((j && j.message) || 'The directory could not be loaded (' + r.status + ').');
      D.data = j; D.at = Date.now();
    } catch (e) { D.err = e.message; }
    finally { D.loading = false; }
    if (ROUTE && ROUTE.m === 'directory') render();
  }
  window.dirReload = () => { D.data = null; load(true); render(); };

  /* ---------------------------------------------------------------- the directory page */
  const kindLabel = { PERSON: 'People', SHARED: 'Shared lines', LOCATION: 'Store / office telephones' };
  function myIds() { const mid = CU && byId('users', CU.id)?.employeeMasterId; return new Set(mid ? DB.employments.filter(e => e.employeeMasterId === mid).map(e => e.id) : []); }
  function cardHtml(r, fav, mine) {
    const sub1 = [r.designation, r.department].filter(Boolean).join(' · '), sub2 = [r.location, r.region].filter(Boolean).join(' · ');
    const tel = '+' + intl(r.number), wa = intl(r.number);
    const search = [r.name, r.employeeId, r.designation, r.department, r.location, r.region, r.number, digits(r.number), r.email, r.extension, r.note, r.provider].join(' ').toLowerCase();
    return `<div class="dir-card${mine ? ' dir-me' : ''}" data-s="${esc(search)}" data-loc="${esc(r.locationId)}" data-dept="${esc(r.departmentId)}" data-kind="${esc(r.kind)}" data-id="${esc(r.id)}" data-l="${esc((r.name || '?').charAt(0).toUpperCase())}">
      <div class="nm"><span>${esc(r.name || '—')}${mine ? ' <span class="badge b-green">You</span>' : ''}${r.kind !== 'PERSON' ? ` <span class="badge">${r.kind === 'SHARED' ? 'Shared line' : 'Telephone'}</span>` : ''}</span>
        <button class="dir-star${fav ? ' on' : ''}" title="Favourite" aria-label="Favourite ${esc(r.name)}" aria-pressed="${fav}" onclick="dirFav('${esc(r.id)}',this)">★</button></div>
      ${sub1 ? `<div class="sub">${esc(sub1)}</div>` : ''}${sub2 ? `<div class="sub">${esc(sub2)}</div>` : ''}
      <div class="no">${esc(pretty(r.number))}${r.extension ? ` <span class="small muted">ext. ${esc(r.extension)}</span>` : ''}</div>
      ${r.email ? `<div class="sub"><a href="mailto:${esc(r.email)}">${esc(r.email)}</a></div>` : ''}${r.note ? `<div class="sub">${esc(r.note)}</div>` : ''}
      <div class="acts"><a class="btn sm pri" href="tel:${esc(tel)}">Call</a>${r.kind !== 'LOCATION' ? `<a class="btn sm" href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
        <button class="btn sm" onclick="dirCopy('${esc(r.number)}')">Copy</button><button class="btn sm" onclick="dirVcf(['${esc(r.id)}'])" title="Save to phone contacts">Contact card</button></div></div>`;
  }
  VIEWS.directory = function () {
    if (!D.data && !D.loading && !D.err) load();
    const acts = `<button class="btn" onclick="dirReload()">Refresh</button><button class="btn" onclick="dirVcf(null)" title="Contact cards of the people shown – import them into your phone">Save shown as contacts</button><button class="btn" onclick="dirPrint()">Print</button><button class="btn" onclick="dirExcel()">${ic('download')}Excel</button>`;
    const head = pageHead('Phone directory', 'Company numbers of every colleague, shared lines and store telephones. Search by name, number, department or location – press / to search.', acts);
    if (D.err) return head + `<div class="alert err">${esc(D.err)} <button class="btn sm" onclick="dirReload()">Try again</button></div>`;
    if (!D.data) return head + '<div class="panel"><div class="pb">Loading the directory…</div></div>';
    let rows = D.data;
    const lf = typeof locFilterOn === 'function' && locFilterOn();
    if (lf) rows = rows.filter(r => r.locationId === LOCF.loc);
    const fav = favs(), mine = myIds();
    const me = rows.filter(r => r.employmentId && mine.has(r.employmentId));
    const locs = [...new Map(rows.filter(r => r.locationId).map(r => [r.locationId, r.location])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const depts = [...new Map(rows.filter(r => r.departmentId).map(r => [r.departmentId, r.department])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const count = k => rows.filter(r => r.kind === k).length;
    const letters = [...new Set(rows.map(r => (r.name || '?').charAt(0).toUpperCase()))].sort();
    let lastL = '';
    const cards = rows.map(r => { const L = (r.name || '?').charAt(0).toUpperCase(); const hdr = L !== lastL ? `<div class="dir-letter" id="dirL-${esc(L)}" data-letter="${esc(L)}">${esc(L)}</div>` : ''; lastL = L; return hdr + cardHtml(r, fav.has(r.id), r.employmentId && mine.has(r.employmentId)); }).join('');
    setTimeout(() => { dirFilter(); const q = document.getElementById('dirQ'); if (q && !('ontouchstart' in window)) q.focus(); }, 0);
    return head + (lf ? `<div class="scope-bar">Showing <b>${esc(nm('locations', LOCF.loc))}</b> only · <button class="btn link small" onclick="setLocFilter('')">Show all locations</button></div>` : '') +
      `<div class="cards">${kpi(count('PERSON'), 'Colleagues with a company number', 'good')}${kpi(count('SHARED'), 'Shared lines')}${kpi(count('LOCATION'), 'Store / office telephones')}${kpi(fav.size, 'Your favourites')}</div>` +
      (me.length ? `<div class="alert info" style="margin-bottom:10px">Your company number${me.length > 1 ? 's' : ''}: <b class="mono">${me.map(r => esc(pretty(r.number))).join(', ')}</b>. If something is wrong, ask IT to correct the SIM register.</div>` : '') +
      `<div class="panel"><div class="pb"><div class="dir-tools" role="search">
        <input class="inp" id="dirQ" type="search" placeholder="Name, number, department, location…" aria-label="Search the directory" oninput="dirFilter()">
        <select class="inp" id="dirLoc" aria-label="Location" onchange="dirFilter()"><option value="">All locations</option>${locs.map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('')}</select>
        <select class="inp" id="dirDept" aria-label="Department" onchange="dirFilter()"><option value="">All departments</option>${depts.map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('')}</select>
        <select class="inp" id="dirKind" aria-label="Type" onchange="dirFilter()"><option value="">Everyone and every line</option>${Object.entries(kindLabel).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
        <label class="chk" style="margin:0"><input type="checkbox" id="dirFavOnly" onchange="dirFilter()"> Favourites only</label>
        <span class="small muted" id="dirCount" aria-live="polite"></span></div>
        <div class="dir-az" aria-label="Jump to letter">${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(L => `<button ${letters.includes(L) ? '' : 'disabled'} onclick="dirJump('${L}')">${L}</button>`).join('')}</div>
        <div class="dir-grid" id="dirGrid">${cards || '<div class="empty">No numbers in the directory yet. IT adds them in SIM &amp; Dongles.</div>'}</div>
        <p class="small muted" style="margin:10px 0 0">Business numbers only. Numbers of company SIMs are listed while they are issued to the person; personal numbers are never shown. Updated ${fdt(new Date(D.at || Date.now()).toISOString())}.</p></div></div>`;
  };
  window.dirFilter = function () {
    const g = document.getElementById('dirGrid'); if (!g) return;
    const q = (document.getElementById('dirQ').value || '').trim().toLowerCase(), qd = digits(q);
    const loc = document.getElementById('dirLoc').value, dept = document.getElementById('dirDept').value, kind = document.getElementById('dirKind').value;
    const favOnly = document.getElementById('dirFavOnly').checked, fav = favs();
    const words = q.split(/\s+/).filter(Boolean);
    let n = 0; const seen = new Set();
    g.querySelectorAll('.dir-card').forEach(c => {
      const s = c.dataset.s;
      const okQ = !words.length || words.every(w => s.includes(w)) || (qd.length >= 3 && s.includes(qd));
      const ok = okQ && (!loc || c.dataset.loc === loc) && (!dept || c.dataset.dept === dept) && (!kind || c.dataset.kind === kind) && (!favOnly || fav.has(c.dataset.id));
      c.style.display = ok ? '' : 'none'; if (ok) { n++; seen.add(c.dataset.l); }
    });
    g.querySelectorAll('.dir-letter').forEach(h => { h.style.display = seen.has(h.dataset.letter) ? '' : 'none'; });
    const c = document.getElementById('dirCount'); if (c) c.textContent = n + ' shown';
  };
  const shownIds = () => [...document.querySelectorAll('#dirGrid .dir-card')].filter(c => c.style.display !== 'none').map(c => c.dataset.id);
  const byIdDir = id => (D.data || []).find(r => r.id === id);
  window.dirJump = L => { const el = document.getElementById('dirL-' + L); if (el && el.style.display !== 'none') el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  window.dirFav = function (id, btn) { const f = favs(); if (f.has(id)) f.delete(id); else f.add(id); saveFavs(f); if (btn) { btn.classList.toggle('on', f.has(id)); btn.setAttribute('aria-pressed', f.has(id)); } if (document.getElementById('dirFavOnly')?.checked) dirFilter(); };
  window.dirCopy = function (n) {
    const done = () => toast('Copied ' + pretty(n) + '.');
    try { navigator.clipboard.writeText(digits(n)).then(done, () => prompt('Copy the number:', digits(n))); } catch (e) { prompt('Copy the number:', digits(n)); }
  };
  const vEsc = s => String(s || '').replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n');
  function vcard(r) {
    const parts = String(r.name || '').trim().split(/\s+/), last = parts.length > 1 ? parts.pop() : '', first = parts.join(' ');
    const org = (DB.settings.orgName || 'SPAR Sri Lanka') + (r.department ? ';' + vEsc(r.department) : '');
    return ['BEGIN:VCARD', 'VERSION:3.0', `N:${vEsc(last)};${vEsc(first)};;;`, `FN:${vEsc(r.name)}`, `ORG:${org}`, r.designation ? `TITLE:${vEsc(r.designation)}` : '',
      `TEL;TYPE=${r.kind === 'LOCATION' ? 'WORK,VOICE' : 'CELL,WORK'}:+${intl(r.number)}`, r.email ? `EMAIL;TYPE=WORK:${vEsc(r.email)}` : '', r.location ? `NOTE:${vEsc(r.location + (r.extension ? ' · ext. ' + r.extension : ''))}` : '', 'END:VCARD'].filter(Boolean).join('\r\n');
  }
  window.dirVcf = function (ids) {
    const list = (ids || shownIds()).map(byIdDir).filter(Boolean);
    if (!list.length) { toast('Nothing to save.', 'warn'); return; }
    saveFile(list.length === 1 ? (list[0].name || 'contact').replace(/[^\w\- ]+/g, '').trim() + '.vcf' : 'SPAR_phone_directory_' + today() + '.vcf', list.map(vcard).join('\r\n') + '\r\n', 'text/vcard');
    AuditService.log('DIRECTORY_EXPORTED', 'System', 'directory', list.length + ' contact card(s) saved');
  };
  const rowsShown = () => shownIds().map(byIdDir).filter(Boolean);
  window.dirExcel = function () {
    exportRowsXlsx('Phone directory', rowsShown().map(r => ({ Name: r.name, 'Employee ID': r.employeeId, Designation: r.designation, Department: r.department, Location: r.location, Region: r.region, Number: pretty(r.number), Extension: r.extension, 'E-mail': r.email, Type: kindLabel[r.kind] || r.kind, Provider: r.provider, Note: r.note })));
  };
  window.dirPrint = function () {
    const rows = rowsShown(); if (!rows.length) { toast('Nothing to print.', 'warn'); return; }
    const by = new Map(); rows.forEach(r => { const k = r.location || 'Other'; if (!by.has(k)) by.set(k, []); by.get(k).push(r); });
    SparReport.run({ key: 'directory', category: 'Directory', title: 'Phone directory', fileName: 'SPAR Phone directory', kpis: [{ l: 'Entries', v: rows.length }, { l: 'Locations', v: by.size }],
      sections: [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([loc, list]) => ({ type: 'table', title: loc, cols: [{ k: 'name', l: 'Name' }, { k: 'role', l: 'Designation / department' }, { k: 'number', l: 'Number', type: 'text' }, { k: 'email', l: 'E-mail' }], rows: list.map(r => ({ name: r.name, role: [r.designation, r.department].filter(Boolean).join(' · '), number: pretty(r.number), email: r.email || '' })) })) }, 'pdf');
  };
  document.addEventListener('keydown', e => {
    if (e.key !== '/' || !ROUTE || ROUTE.m !== 'directory' || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
    const q = document.getElementById('dirQ'); if (q) { e.preventDefault(); q.focus(); }
  });

  /* ---------------------------------------------------------------- SIM register: extra tabs */
  const stg = i => Q.get('assetLifecycleStages', i.lifecycleStageId)?.code;
  const isVoice = i => ['VOICE', 'VD'].includes(Q.get('simConnectionTypes', i.typeId)?.code); // others only when "list anyway" is ticked
  const scopedSims = () => filterRecordsByScope(simItems(), i => i.locationId);
  const holderEr = i => { const a = activeAssignmentOf(i.id); return a ? byId('employments', a.employmentId) : null; };
  const leaverSims = () => scopedSims().filter(i => { const er = holderEr(i); return er && !isActiveEmployment(er); });
  const dirState = i => {
    const d = i.directory || {}, data = !isVoice(i);
    if (!simLive(i) || ['SUSPENDED', 'DISCONNECTED'].includes(stg(i))) return badge('Not listed – not live', '');
    if (d.hidden) return badge('Hidden', 'amber');
    if (data && !d.show) return badge('Not listed – data / wingle', '');
    const er = holderEr(i);
    if (er && isActiveEmployment(er)) return badge('Listed: ' + empName(er), 'green');
    if (d.label) return badge('Shared line: ' + d.label, 'green');
    return badge('Not listed – not issued', '');
  };
  const EXTRA = [['analysis', 'Costs & analysis'], ['leavers', 'Held by leavers'], ['numbers', 'Number look-up & directory']];
  const baseSims = VIEWS.sims;
  VIEWS.sims = function () {
    const tab = ROUTE.p.tab || 'all', mine = EXTRA.some(x => x[0] === tab);
    let html;
    if (mine) { const keep = ROUTE.p.tab; ROUTE.p.tab = 'all'; try { html = baseSims(); } finally { ROUTE.p.tab = keep; } } else html = baseSims();
    const i = html.indexOf('<div class="tabs" role="tablist">'); if (i < 0) return html;
    const j = html.indexOf('</div>', i);
    let tabs = html.slice(i, j); if (mine) tabs = tabs.replace(/aria-selected="true"/g, 'aria-selected="false"');
    const nl = leaverSims().length;
    tabs += EXTRA.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${tab === k}" onclick="go('sims',{tab:'${k}'})">${l}${k === 'leavers' ? ` (${nl})` : ''}</button>`).join('');
    let top = html.slice(0, i);
    if (tab === 'analysis') { const c = top.lastIndexOf('<div class="cards">'); if (c >= 0) top = top.slice(0, c); } // the analysis has its own cost cards
    const head = top + tabs + '</div>';
    const dirLink = `<div class="small" style="margin:-4px 0 8px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button class="btn sm" onclick="simRegisterExcel()">${ic('download')}Excel – SIM register (company layout)</button>${hasPermission('SIM_MANAGE') && hasPermission('EXCEL_IMPORT') ? `<button class="btn sm" onclick="go('excel',{r:'sims'})">${ic('upload')}Import from Excel</button>` : ''}${hasPermission('PHONE_DIRECTORY_VIEW') ? `<span><a href="#" onclick="go('directory');return false">Open the phone directory</a> – numbers issued to staff are listed there for everyone.</span>` : ''}</div>`;
    if (!mine) return head + dirLink + html.slice(j + 6);
    return head + dirLink + (tab === 'analysis' ? analysisTab() : tab === 'leavers' ? leaversTab() : numbersTab());
  };

  function analysisTab() {
    const live = scopedSims().filter(simLive), paying = live.filter(i => stg(i) !== 'SUSPENDED'), rent = i => num(i.monthlyRental);
    const total = paying.reduce((n, i) => n + rent(i), 0);
    const group = (key, name) => { const m = new Map(); paying.forEach(i => { const k = key(i) || ''; const x = m.get(k) || { k, n: 0, v: 0 }; x.n++; x.v += rent(i); m.set(k, x); }); return [...m.values()].sort((a, b) => b.v - a.v).map(x => Object.assign(x, { l: name(x.k) })); };
    const byProv = group(i => i.providerId, k => Q.nm('simProviders', k) || 'Provider not set');
    const byPack = group(i => i.packageId, k => Q.nm('simPackages', k) || 'Package not set');
    const byDept = group(i => holderEr(i)?.departmentId, k => k ? nm('departments', k) : 'Not issued (stock)');
    const byLoc = group(i => holderEr(i)?.locationId || i.locationId, k => nm('locations', k) || '—');
    const byType = Q.active('simConnectionTypes').map((t, n) => ({ l: t.name, v: live.filter(i => i.typeId === t.id).length, c: PAL[n % PAL.length] })).filter(x => x.v);
    const unused = paying.filter(i => !activeAssignmentOf(i.id) && rent(i) > 0 && !(i.directory && i.directory.label));
    const unusedCost = unused.reduce((n, i) => n + rent(i), 0);
    const bars = arr => barChart(arr.slice(0, 10).map((x, n) => ({ l: x.l, v: Math.round(x.v), c: PAL[n % 4] })), { title: 'Monthly rental' });
    const tbl = arr => table([{ h: 'Group', f: x => esc(x.l) }, { h: 'Connections', num: 1, f: x => x.n }, { h: 'Monthly', num: 1, f: x => money0(x.v) }, { h: 'Per year', num: 1, f: x => money0(x.v * 12) }, { h: 'Share', num: 1, f: x => total ? Math.round(x.v / total * 100) + '%' : '—' }], arr, { noTools: 1 });
    const cur = DB.settings.currency || 'LKR';
    return `<div class="cards">${kpi(money0(total), 'Monthly rental (' + cur + ')', 'good')}${kpi(money0(total * 12), 'Per year (' + cur + ')')}${kpi(paying.length ? money0(total / paying.length) : 0, 'Average per connection')}${kpi(unused.length, 'Paid but not issued', unused.length ? 'warn' : '', unused.length ? cur + ' ' + money0(unusedCost) + ' / month' : '')}</div>
      <div class="grid2"><div class="panel"><h3>Monthly rental by department</h3><div class="pb">${bars(byDept)}</div></div><div class="panel"><h3>By provider</h3><div class="pb">${bars(byProv)}</div></div></div>
      <div class="grid2"><div class="panel"><h3>By location</h3><div class="pb">${bars(byLoc)}</div></div><div class="panel"><h3>Connection types</h3><div class="pb">${donut(byType, { unit: 'connections' })}</div></div></div>
      <div class="grid2"><div class="panel"><h3>By package</h3>${tbl(byPack)}</div><div class="panel"><h3>By department</h3>${tbl(byDept)}</div></div>
      <div class="panel"><h3>Paid but not issued <span class="small muted">– rental is paid for these live SIMs but nobody holds them; issue, suspend or disconnect</span></h3>${table([{ h: 'Number', f: i => `<span class="mono">${esc(pretty(i.msisdn))}</span>` }, { h: 'Type', f: i => esc(Q.nm('simConnectionTypes', i.typeId)) }, { h: 'Package', f: i => esc(Q.nm('simPackages', i.packageId)) }, { h: 'Stock location', f: i => esc(nm('locations', i.locationId)) }, { h: 'Last returned', f: i => { const a = DB.assignments.filter(x => x.itemId === i.id && x.returnedDate).sort((x, y) => String(y.returnedDate).localeCompare(String(x.returnedDate)))[0]; return a ? fd(a.returnedDate) + ` <span class="small muted">(${daysSince(a.returnedDate)} days)</span>` : '<span class="muted">never issued</span>'; } }, { h: 'Monthly', num: 1, f: i => money0(i.monthlyRental) }], unused, { empty: 'Every paid connection is issued. ' })}</div>
      <div class="actions"><button class="btn" onclick="simAnalysisExcel()">${ic('download')}Excel – cost by holder</button></div>`;
  }
  const daysSince = d => Math.max(0, Math.round((Date.parse(today()) - Date.parse(String(d).slice(0, 10))) / 86400000));
  window.simAnalysisExcel = function () {
    exportRowsXlsx('SIM costs', scopedSims().filter(simLive).map(i => { const er = holderEr(i); return { Number: pretty(i.msisdn), Type: Q.nm('simConnectionTypes', i.typeId), Provider: Q.nm('simProviders', i.providerId), Package: Q.nm('simPackages', i.packageId), 'Monthly rental': num(i.monthlyRental), Holder: er ? empLabel(er) : '', Department: er ? nm('departments', er.departmentId) : '', Location: nm('locations', er ? er.locationId : i.locationId), Status: Q.nm('assetLifecycleStages', i.lifecycleStageId) }; }));
  };
  function leaversTab() {
    const can = hasPermission('SIM_MANAGE'), rows = leaverSims();
    return `<div class="alert ${rows.length ? 'warn' : 'ok'}">${rows.length ? `${rows.length} company SIM${rows.length > 1 ? 's are' : ' is'} still issued to people who have left or are no longer active. Take them back and disconnect or reissue them – the rental keeps running.` : 'No SIM is held by a leaver.'}</div>
      <div class="panel">${table([{ h: 'Number', f: i => `<b class="mono">${esc(pretty(i.msisdn))}</b>` }, { h: 'Holder', f: i => esc(empLabel(holderEr(i))) }, { h: 'Employment', f: i => { const er = holderEr(i); return badge(nm('employmentStatuses', er.employmentStatusId), 'red') + (er.lastWorkingDate ? `<div class="small muted">last day ${fd(er.lastWorkingDate)} (${daysSince(er.lastWorkingDate)} days ago)</div>` : ''); } }, { h: 'Issued', f: i => fd(activeAssignmentOf(i.id).issuedDate) }, { h: 'Monthly', num: 1, f: i => money0(i.monthlyRental) }, { h: '', f: i => can ? `<button class="btn sm pri" onclick="stop(event);uiSimReturn('${i.id}')">Record return</button>` : '' }], rows, { empty: 'Nothing to follow up.' })}</div>`;
  }
  function numbersTab() {
    const can = hasPermission('SIM_MANAGE'), q = digits(ROUTE.p.q || '');
    const found = q.length >= 3 ? simItems().filter(i => digits(i.msisdn).includes(q) || digits(i.iccid).includes(q) || digits(i.dataNumber).includes(q)) : [];
    const live = scopedSims().filter(simLive);
    return `<div class="panel"><h3>Who has (or had) this number?</h3><div class="pb"><form class="dir-tools" onsubmit="event.preventDefault();go('sims',{tab:'numbers',q:this.q.value})"><input class="inp mono" name="q" value="${esc(ROUTE.p.q || '')}" placeholder="Number or SIM serial, e.g. 0771234567" style="max-width:320px" aria-label="Number to look up"><button class="btn pri" type="submit">Look up</button></form>
      ${q.length >= 3 ? (found.length ? found.map(i => simHistoryHtml(i)).join('') : `<div class="empty">No SIM with a number containing ${esc(q)}.</div>`) : '<p class="small muted" style="margin:0">Searches every SIM ever recorded, including disconnected ones, and shows all holders with dates.</p>'}</div></div>
      <div class="panel"><h3>Directory listing of live connections</h3>${table([{ h: 'Number', f: i => `<b class="mono">${esc(pretty(i.msisdn))}</b>` }, { h: 'Type', f: i => esc(Q.nm('simConnectionTypes', i.typeId)) }, { h: 'In the directory', f: i => dirState(i) + ((i.directory || {}).extension ? ` <span class="small muted">ext. ${esc(i.directory.extension)}</span>` : '') }, { h: '', f: i => `<button class="btn sm" onclick="stop(event);simHistory('${i.id}')">History</button>` + (can ? ` <button class="btn sm" onclick="stop(event);simDirEdit('${i.id}')">Directory settings</button>` : '') }], live, { empty: 'No live connections.' })}</div>`;
  }
  function simHistoryHtml(i) {
    const hist = DB.assignments.filter(a => a.itemId === i.id).sort((a, b) => String(b.issuedDate).localeCompare(String(a.issuedDate)));
    return `<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin:8px 0"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><b class="mono" style="font-size:15px">${esc(pretty(i.msisdn))}</b><span>${statusBadgeQ('assetLifecycleStages', i.lifecycleStageId)} ${dirState(i)}</span></div>
      <div class="small muted">${esc(i.tag)} · ${esc(Q.nm('simConnectionTypes', i.typeId))} · ${esc(Q.nm('simProviders', i.providerId) || i.provider || '')} · ${esc(Q.nm('simPackages', i.packageId))}${i.iccid ? ' · SIM ' + esc(i.iccid) : ''}${i.activationDate ? ' · activated ' + fd(i.activationDate) : ''}${i.disconnectDate ? ' · disconnected ' + fd(i.disconnectDate) : ''}</div>
      ${table([{ h: 'Holder', f: a => esc(empLabel(byId('employments', a.employmentId))) }, { h: 'Department / location', f: a => { const er = byId('employments', a.employmentId); return er ? esc(nm('departments', er.departmentId) + ' · ' + nm('locations', er.locationId)) : '—'; } }, { h: 'Issued', f: a => fd(a.issuedDate) }, { h: 'Returned', f: a => a.state === 'ISSUED' ? badge('Holds it now', 'green') : fd(a.returnedDate) || '—' }], hist, { noTools: 1, empty: 'Never issued to anyone.' })}</div>`;
  }
  /* ---------------------------------------------------------------- SIM register in the company Excel layout
     Employee No | User Name | Department | Location | Connection Type | Mobile Number | SIM Number | Package |
     Activated Date | Deactivated Date | Status | Remarks  (+ optional Provider, Monthly rental)
     • 9-digit numbers (Excel drops the leading 0) are corrected; +94 / 94 becomes 0
     • a Voice row and a Data row for the same number become one "Voice and data" SIM
     • Employee No → the SIM is issued to that employee; no Employee No but a User Name → shared line in the directory
     • Status Suspended → suspended; Disconnected / Deactivated, or a Deactivated Date → returned and disconnected
     • an unknown package is added to the package list when the person may change it */
  const normNo = v => { let d = digits(v); if (d.startsWith('94') && d.length === 11) d = '0' + d.slice(2); if (d.length === 9) d = '0' + d; return d; };
  const typeCode = v => { const t = String(v || '').trim().toLowerCase(); if (!t) return ''; const ex = (DB.simConnectionTypes || []).find(x => x.name.toLowerCase() === t || String(x.code).toLowerCase() === t || x.id.toLowerCase() === t); if (ex) return ex.code;
    if (/voice/.test(t) && /data/.test(t)) return 'VD'; if (/wingle|dongle|router/.test(t)) return 'WINGLE'; if (/m2m|device/.test(t)) return 'M2M'; if (/data/.test(t)) return 'DATA'; if (/voice/.test(t)) return 'VOICE'; return ''; };
  const typeIdOf = code => ((DB.simConnectionTypes || []).find(x => x.code === code) || {}).id || '';
  const STATUS_LIST = ['Active', 'Suspended', 'Disconnected'];
  defAction('sim.importRow', p => ['POST', '/api/v1/sims/import'], r => {
    if (!hasPermission('SIM_MANAGE')) throw new Error('You cannot manage SIM cards.');
    const msisdn = normNo(r.msisdn); if (!/^0\d{9}$/.test(msisdn)) throw new Error('Mobile number "' + r.msisdn + '" is not a 10-digit number.');
    let code = typeCode(r.type); if (!code) throw new Error('Connection type "' + r.type + '" is not known (Voice, Data, Voice and data, Wingle / dongle).');
    const loc = findRef('locations', r.location); if (!loc) throw new Error('Location "' + r.location + '" not found.');
    const dept = r.department ? findRef('departments', r.department) : null; if (r.department && !dept) throw new Error('Department "' + r.department + '" not found.');
    let pk = r.package ? findRef('simPackages', r.package) : null;
    const pv = r.provider ? findRef('simProviders', r.provider) : null; if (r.provider && !pv) throw new Error('Provider "' + r.provider + '" not found.');
    if (r.package && !pk) {
      const perm = (typeof metaOf === 'function' && metaOf('simPackages') || {}).perm;
      if (!hasPermission('CONFIG_EDIT_ALL') && !(perm && hasPermission(perm))) throw new Error('Package "' + r.package + '" is not in the package list – add it in Configuration › SIM packages first.');
      pk = stamp({ id: uid('SPK'), code: String(r.package).slice(0, 20).toUpperCase().replace(/[^A-Z0-9]+/g, '_'), name: String(r.package).trim(), providerId: pv ? pv.id : '', monthlyRental: 0, status: 'ACTIVE' }, true);
      DB.simPackages.push(pk); AuditService.log('CONFIG_CREATED', 'simPackages', pk.id, 'Package added by SIM import: ' + pk.name);
    }
    const existing = simItems().filter(i => digits(i.msisdn) === msisdn).sort((a, b) => (simLive(b) ? 1 : 0) - (simLive(a) ? 1 : 0))[0];
    if (existing && simLive(existing)) { const cur = (Q.get('simConnectionTypes', existing.typeId) || {}).code; if ((cur === 'VOICE' && code === 'DATA') || (cur === 'DATA' && code === 'VOICE') || cur === 'VD') code = 'VD'; }
    const iccid = digits(r.iccid);
    const base = existing && simLive(existing) ? existing : null;
    const it = execLocal('sim.save', { id: base ? base.id : '', typeId: typeIdOf(code), providerId: pv ? pv.id : base ? base.providerId : '', packageId: pk ? pk.id : base ? base.packageId : '', msisdn, iccid: iccid || (base ? base.iccid : ''),
      monthlyRental: r.rental !== '' && r.rental != null ? r.rental : base ? base.monthlyRental : '', activationDate: excelDate(r.activationDate) || (base ? base.activationDate : ''), locationId: base ? base.locationId : loc.id,
      notes: [base ? base.notes : '', r.remarks].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(' · '), dataNumber: base ? base.dataNumber : '', deviceModel: base ? base.deviceModel : '', deviceSerial: base ? base.deviceSerial : '', linkedSimId: base ? base.linkedSimId : '' });
    const item = Q.get('items', it.id || (base && base.id));
    // holder: employee, or a shared line in the directory
    const er = r.empNo ? DB.employments.find(e => lc(e.employeeId) === lc(r.empNo) && isActiveEmployment(e)) : null;
    if (r.empNo && !er) throw new Error('Employee No ' + r.empNo + ' is not an active employee.');
    const status = String(r.status || 'Active').trim().toLowerCase(), deact = excelDate(r.deactivatedDate);
    const disconnect = /disconn|deactiv|terminat|closed/.test(status) || !!deact;
    const cur = activeAssignmentOf(item.id);
    if (er && !disconnect) { if (cur && cur.employmentId !== er.id) throw new Error(msisdn + ' is issued to ' + empLabel(byId('employments', cur.employmentId)) + ' – return it first.'); if (!cur) execLocal('sim.issue', { id: item.id, employmentId: er.id, issuedDate: excelDate(r.activationDate) || today(), remarks: 'Excel import' }); }
    else if (!er && r.userName) { item.directory = Object.assign({}, item.directory || {}, { label: String(r.userName).trim(), departmentId: dept ? dept.id : '' }); stamp(item); }
    if (disconnect) { const a = activeAssignmentOf(item.id); if (a) execLocal('sim.return', { id: item.id, returnConditionId: 'RTC-GOOD', date: deact || today(), remarks: 'Disconnected – Excel import' }); if (simLive(item) && stg(item) !== 'DISCONNECTED') execLocal('sim.status', { id: item.id, action: 'DISCONNECT', date: deact || today(), reason: 'Deactivated – Excel import' }); }
    else if (/suspend|inactive|block/.test(status) && stg(item) !== 'SUSPENDED') execLocal('sim.status', { id: item.id, action: 'SUSPEND', reason: 'Suspended – Excel import' });
    return item;
  }, false);
  if (typeof IMPORT_DEFS !== 'undefined') {
    IMPORT_DEFS.sims = { l: 'SIM cards and dongles', perm: 'SIM_MANAGE', textKeys: ['empNo', 'msisdn', 'iccid'],
      cols: [['Employee No', 'empNo'], ['User Name', 'userName'], ['Department', 'department'], ['Location', 'location', 1], ['Connection Type', 'type', 1], ['Mobile Number', 'msisdn', 1], ['SIM Number', 'iccid'], ['Package', 'package'],
        ['Activated Date', 'activationDate'], ['Deactivated Date', 'deactivatedDate'], ['Status', 'status'], ['Remarks', 'remarks'], ['Provider', 'provider'], ['Monthly rental', 'rental']],
      run: r => ['sim.importRow', r] };
    window.SPAR_IMPORT_LISTS = Object.assign(window.SPAR_IMPORT_LISTS || {}, {
      sims: { empNo: '@emp', department: 'departments', location: '@loc', type: 'simConnectionTypes', package: 'simPackages', status: STATUS_LIST, provider: 'simProviders', activationDate: '@date', deactivatedDate: '@date' },
    });
  }
  /** The SIM register in the same layout as the company Excel sheet (one row per service: Voice and Data). */
  window.simRegisterExcel = function () {
    const rows = [];
    scopedSims().forEach(i => {
      const a = activeAssignmentOf(i.id), er = a ? byId('employments', a.employmentId) : null, m = er ? byId('employeeMasters', er.employeeMasterId) : null, d = i.directory || {};
      const code = (Q.get('simConnectionTypes', i.typeId) || {}).code, st = stg(i);
      const status = !simLive(i) || st === 'DISCONNECTED' ? 'Disconnected' : st === 'SUSPENDED' ? 'Suspended' : 'Active';
      const base = { 'Employee No': er ? er.employeeId : '', 'User Name': m ? m.fullName : d.label || '', Department: er ? nm('departments', er.departmentId) : d.departmentId ? nm('departments', d.departmentId) : '', Location: nm('locations', er ? er.locationId : i.locationId) };
      const tail = { 'Mobile Number': i.msisdn, 'SIM Number': i.iccid || '', Package: Q.nm('simPackages', i.packageId) === '—' ? i.plan || '' : Q.nm('simPackages', i.packageId), 'Activated Date': i.activationDate || '', 'Deactivated Date': i.disconnectDate || '', Status: status, Remarks: i.notes || '', Provider: Q.nm('simProviders', i.providerId) === '—' ? i.provider || '' : Q.nm('simProviders', i.providerId), 'Monthly rental': num(i.monthlyRental) };
      (code === 'VD' ? ['Voice', 'Data'] : [code === 'VOICE' ? 'Voice' : code === 'DATA' ? 'Data' : Q.nm('simConnectionTypes', i.typeId)]).forEach(t => rows.push(Object.assign({}, base, { 'Connection Type': t }, tail)));
    });
    if (!rows.length) { toast('There is nothing to export.', 'warn'); return; }
    const cols = Object.keys(rows[0]);
    saveFile('SIM_register_' + today() + '.xlsx', buildXlsx([{ name: 'SIM register', rows: [cols].concat(rows.map(r => cols.map(c => r[c] == null ? '' : r[c]))), textCols: [cols.indexOf('Employee No'), cols.indexOf('Mobile Number'), cols.indexOf('SIM Number')] }]));
  };
  window.simHistory = id => { const i = Q.get('items', id); if (i) openModal('History of ' + pretty(i.msisdn), simHistoryHtml(i), [{ label: 'Close' }], 'wide'); };
  window.simDirEdit = function (id) {
    const i = Q.get('items', id); if (!i) return; const d = i.directory || {}, data = !isVoice(i), issued = !!activeAssignmentOf(id);
    const depts = activeList('departments');
    openModal('Directory settings – ' + pretty(i.msisdn), `<p class="small muted" style="margin-top:0">${issued ? 'This SIM is issued, so it is listed under the holder\'s name.' : 'This SIM is not issued to a person. Give it a name (e.g. “Kollupitiya store manager phone”) to list it as a shared line.'}</p>
      <label class="chk"><input type="checkbox" id="sdHidden" ${d.hidden ? 'checked' : ''}> Hide this number from the phone directory</label>
      ${data ? `<label class="chk"><input type="checkbox" id="sdShow" ${d.show ? 'checked' : ''}> List this data SIM / wingle anyway</label>` : ''}
      <div class="fgrid" style="margin-top:8px"><div><label class="f" for="sdLabel">Shared line name (when not issued)</label><input class="inp" id="sdLabel" value="${esc(d.label || '')}" maxlength="80"></div>
      <div><label class="f" for="sdDept">Department of the shared line</label><select class="inp" id="sdDept"><option value="">—</option>${depts.map(x => `<option value="${x.id}" ${x.id === d.departmentId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
      <div><label class="f" for="sdExt">Extension</label><input class="inp" id="sdExt" value="${esc(d.extension || '')}" maxlength="10"></div>
      <div class="full"><label class="f" for="sdNote">Note shown in the directory</label><input class="inp" id="sdNote" value="${esc(d.note || '')}" maxlength="120" placeholder="e.g. After-hours IT support"></div></div>`,
    [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', onClick: ov => {
      const v = { hidden: $('#sdHidden', ov).checked, show: !!($('#sdShow', ov) && $('#sdShow', ov).checked), label: $('#sdLabel', ov).value.trim(), departmentId: $('#sdDept', ov).value, extension: $('#sdExt', ov).value.trim(), note: $('#sdNote', ov).value.trim() };
      Object.keys(v).forEach(k => { if (!v[k]) delete v[k]; });
      i.directory = v; stamp(i);
      AuditService.log('SIM_DIRECTORY_UPDATED', 'Item', i.id, i.tag + ' ' + i.msisdn + ': ' + (v.hidden ? 'hidden' : v.label ? 'shared line ' + v.label : 'listed with holder'), i.locationId);
      saveDB(); D.data = null; toast('Directory settings saved.'); render();
    } }]);
  };
})();
