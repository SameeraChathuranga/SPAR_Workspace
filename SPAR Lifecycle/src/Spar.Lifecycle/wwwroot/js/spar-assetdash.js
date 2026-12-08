/* =====================================================================
   SPAR Lifecycle – IT Asset Dashboard
     One-click answers to "how many … do we have?":
       • Count anything – type e.g. "laptop", "printer kollupitiya",
         "hp in repair" and see the number at once, with a breakdown
       • Equipment counter – one tile per asset type (in use / in stock /
         in repair), click for the list
       • Matrix – asset type (or category, brand, model) × location (or
         status); every number opens the assets behind it
       • Status, location, age, warranty and model charts; fleet value
       • Attention lists: warranty expiring, replacement due, data gaps
     Uses the asset register the person may see and the top-bar location
     filter. Every list can be exported to Excel.
   ===================================================================== */
'use strict';
(function () {
  const num = v => Number(v) || 0;
  const money0 = v => num(v).toLocaleString('en-LK', { maximumFractionDigits: 0 });
  MODULES.splice(Math.max(0, MODULES.findIndex(m => m.k === 'as-register')), 0, { k: 'as-dash', l: 'IT Asset Dashboard', i: 'chart', p: ['ASSET_REGISTER_VIEW'], g: 'Asset management', v2: 1 });
  sortModules();

  const GROUPS = [['USE', 'In use', 'green', ['ASSIGNED']], ['STOCK', 'In stock', 'blue', ['IN_STOCK', 'RESERVED']], ['REPAIR', 'Under repair', 'amber', ['REPAIR']], ['SUPPLIER', 'With supplier', 'amber', ['WITH_SUPPLIER']],
    ['TRANSIT', 'In transit', '', ['IN_TRANSIT']], ['ORDER', 'On order / receiving', '', ['NOT_IN_SERVICE']], ['LOST', 'Lost / stolen', 'red', ['LOST']], ['DISPOSAL', 'Awaiting disposal', 'red', ['AWAITING_DISPOSAL']], ['GONE', 'Disposed / retired', '', ['DISPOSED', 'RETIRED']]];
  const ACTIVE = new Set(['USE', 'STOCK', 'REPAIR', 'SUPPLIER', 'TRANSIT', 'ORDER', 'DISPOSAL']); // still owned and on the books
  const groupOf = a => {
    const st = Q.get('assetLifecycleStages', a.lifecycleStageId), s = String((st && st.itemStatusId) || a.itemStatusId || '').replace(/^IST-/, '');
    const g = GROUPS.find(x => x[3].includes(s)); if (g) return g[0];
    return activeAssignmentOf(a.id) ? 'USE' : 'STOCK';
  };
  const gName = k => (GROUPS.find(x => x[0] === k) || [k, k])[1];
  const typeName = a => nm('assetTypes', a.typeId) || 'Type not set';
  const catOf = a => Q.get('assetTypes', a.typeId)?.assetCategoryId || '';
  const brandOf = a => (a.brand || a.manufacturer || '').trim() || 'Brand not set';
  const modelOf = a => [a.brand || a.manufacturer, a.model].filter(Boolean).join(' ').trim() || Q.nm('assetModels', a.assetModelId) || a.makeModel || 'Model not set';
  const holderOf = a => { const x = activeAssignmentOf(a.id); return x ? byId('employments', x.employmentId) : null; };
  const startDate = a => String(a.purchaseDate || a.receivedDate || a.createdDate || '').slice(0, 10);
  const ageYears = a => { const d = startDate(a); return d ? (Date.parse(today()) - Date.parse(d)) / (365.25 * 86400000) : null; };
  const AGE = [['<1', 'Under 1 year', 0, 1], ['1-3', '1–3 years', 1, 3], ['3-5', '3–5 years', 3, 5], ['5+', 'Over 5 years', 5, 999], ['?', 'Age unknown', -1, -1]];
  const ageBucket = a => { const y = ageYears(a); if (y == null || isNaN(y)) return '?'; return (AGE.find(b => b[2] >= 0 && y >= b[2] && y < b[3]) || AGE[3])[0]; };
  const replacementDue = a => { if (a.replacementDueDate) return a.replacementDueDate <= addDays(today(), 90); const life = num(a.usefulLifeMonths) || num(Q.get('assetModels', a.assetModelId)?.usefulLifeMonths); const y = ageYears(a); return !!(life && y != null && y * 12 >= life - 3); };
  const gaps = a => [!a.serialNo && 'serial number', !startDate(a) && 'purchase date', !a.locationId && 'location', !(a.model || a.assetModelId || a.makeModel) && 'model', !num(a.acquisitionCost) && 'cost'].filter(Boolean);
  const searchText = a => { const er = holderOf(a); return [a.tag, a.name, typeName(a), nm('assetCategories', catOf(a)), a.brand, a.manufacturer, a.model, a.makeModel, a.serialNo, nm('locations', a.locationId), er ? empName(er) : '', gName(groupOf(a)), Q.nm('assetLifecycleStages', a.lifecycleStageId), a.condition].join(' ').toLowerCase(); };

  /** Assets matching a drill-down filter object. */
  function assetsFor(f) {
    let rows = assetList();
    if (f.grp || f.grps) { const set = new Set(f.grps || [f.grp]); rows = rows.filter(a => set.has(groupOf(a))); }
    else if (!f.all) rows = rows.filter(a => ACTIVE.has(groupOf(a)));
    if (f.type) rows = rows.filter(a => a.typeId === f.type);
    if (f.cat) rows = rows.filter(a => catOf(a) === f.cat);
    if (f.brand) rows = rows.filter(a => brandOf(a) === f.brand);
    if (f.model) rows = rows.filter(a => modelOf(a) === f.model);
    if (f.loc) rows = rows.filter(a => a.locationId === f.loc);
    if (f.age) rows = rows.filter(a => ageBucket(a) === f.age);
    if (f.warr) rows = rows.filter(a => warrantyState(a).code === f.warr);
    if (f.repl) rows = rows.filter(replacementDue);
    if (f.gaps) rows = rows.filter(a => gaps(a).length);
    if (f.q) { const w = String(f.q).toLowerCase().split(/\s+/).filter(Boolean); rows = rows.filter(a => { const s = searchText(a); return w.every(x => s.includes(x)); }); }
    return rows;
  }
  const dAttr = f => `data-f="${esc(JSON.stringify(f))}" onclick="event.preventDefault();asDrill(this.dataset.f)"`;
  const tile = (n, l, f, tone, sub) => `<button class="card ${tone || ''}" ${dAttr(f)} title="Show these assets"><div class="n">${n}</div><div class="l">${l}</div>${sub ? `<div class="small muted">${sub}</div>` : ''}</button>`;
  const DIMS = { type: ['Asset type', a => a.typeId || '', k => nm('assetTypes', k) || 'Type not set'], cat: ['Category', a => catOf(a), k => nm('assetCategories', k) || 'Category not set'], brand: ['Brand', brandOf, k => k], model: ['Model', modelOf, k => k],
    loc: ['Location', a => a.locationId || '', k => nm('locations', k) || 'Location not set'], grp: ['Status', a => groupOf(a), gName], age: ['Age', ageBucket, k => (AGE.find(b => b[0] === k) || [k, k])[1]] };

  VIEWS['as-dash'] = function () {
    const all = assetList(), fleet = all.filter(a => ACTIVE.has(groupOf(a)));
    const cnt = g => fleet.filter(a => groupOf(a) === g).length;
    const warnDays = DB.settings.warrantyWarnDays || 60;
    const wExp = fleet.filter(a => warrantyState(a).code === 'EXPIRING').length, wOut = fleet.filter(a => warrantyState(a).code === 'EXPIRED').length;
    const repl = fleet.filter(replacementDue), gapRows = fleet.filter(a => gaps(a).length);
    const value = fleet.reduce((n, a) => n + num(a.acquisitionCost), 0), ages = fleet.map(ageYears).filter(y => y != null && !isNaN(y));
    const avgAge = ages.length ? (ages.reduce((n, y) => n + y, 0) / ages.length).toFixed(1) : '—';
    const rows = DIMS[ROUTE.p.rows] ? ROUTE.p.rows : 'type', cols = DIMS[ROUTE.p.cols] && ROUTE.p.cols !== rows ? ROUTE.p.cols : (rows === 'loc' ? 'grp' : 'loc');
    const head = pageHead('IT asset dashboard', 'How many of everything, where it is and what needs attention – click any number to see the assets behind it.',
      `<button class="btn" onclick="asDashExcel()">${ic('download')}Excel – counts</button><button class="btn" onclick="go('as-register')">Open asset register</button>`);

    // equipment counter: one tile per asset type
    const types = new Map(); fleet.forEach(a => { const k = a.typeId || ''; const x = types.get(k) || { k, n: 0, use: 0, stock: 0, rep: 0 }; x.n++; const g = groupOf(a); if (g === 'USE') x.use++; else if (g === 'STOCK') x.stock++; else if (g === 'REPAIR' || g === 'SUPPLIER') x.rep++; types.set(k, x); });
    const typeTiles = [...types.values()].sort((a, b) => b.n - a.n).map(x => tile(x.n, esc(nm('assetTypes', x.k) || 'Type not set'), { type: x.k }, '', `${x.use} in use · ${x.stock} in stock${x.rep ? ` · <span style="color:var(--amber)">${x.rep} repair</span>` : ''}`)).join('');

    // matrix
    const rk = DIMS[rows][1], ck = DIMS[cols][1], rn = DIMS[rows][2], cn = DIMS[cols][2];
    const base = cols === 'grp' || rows === 'grp' ? all.filter(a => groupOf(a) !== 'GONE') : fleet;
    const rKeys = [...new Set(base.map(rk))], cKeys = [...new Set(base.map(ck))];
    const cell = new Map(); base.forEach(a => { const k = rk(a) + '\u0001' + ck(a); cell.set(k, (cell.get(k) || 0) + 1); });
    const rTot = k => base.filter(a => rk(a) === k).length, cTot = k => base.filter(a => ck(a) === k).length;
    rKeys.sort((a, b) => rTot(b) - rTot(a)); cKeys.sort((a, b) => rows === 'grp' || cols === 'grp' ? 0 : cTot(b) - cTot(a));
    if (cols === 'grp') cKeys.sort((a, b) => GROUPS.findIndex(g => g[0] === a) - GROUPS.findIndex(g => g[0] === b));
    const fOf = (dim, k) => dim === 'grp' ? { grp: k, all: k === 'GONE' } : { [dim]: k };
    const shownCols = cKeys.slice(0, 14);
    const matrix = !base.length ? '<div class="empty">No assets in your view.</div>' : `<div class="tbl-wrap"><table class="t"><thead><tr><th>${esc(DIMS[rows][0])}</th>${shownCols.map(c => `<th class="num" style="white-space:normal;min-width:70px">${esc(cn(c))}</th>`).join('')}${cKeys.length > shownCols.length ? '<th class="num">Other</th>' : ''}<th class="num">Total</th></tr></thead><tbody>
      ${rKeys.map(r => { const other = cKeys.slice(14).reduce((n, c) => n + (cell.get(r + '\u0001' + c) || 0), 0); return `<tr><td><b>${esc(rn(r))}</b></td>${shownCols.map(c => { const n = cell.get(r + '\u0001' + c) || 0; return `<td class="num">${n ? `<a href="#" ${dAttr(Object.assign(fOf(rows, r), fOf(cols, c)))}>${n}</a>` : '<span class="muted">·</span>'}</td>`; }).join('')}${cKeys.length > shownCols.length ? `<td class="num">${other || '<span class="muted">·</span>'}</td>` : ''}<td class="num"><a href="#" ${dAttr(fOf(rows, r))}><b>${rTot(r)}</b></a></td></tr>`; }).join('')}
      <tr><td><b>Total</b></td>${shownCols.map(c => `<td class="num"><a href="#" ${dAttr(fOf(cols, c))}><b>${cTot(c)}</b></a></td>`).join('')}${cKeys.length > shownCols.length ? `<td class="num"><b>${cKeys.slice(14).reduce((n, c) => n + cTot(c), 0)}</b></td>` : ''}<td class="num"><b>${base.length}</b></td></tr></tbody></table></div>`;
    const dimSel = (id, cur, other) => `<select class="inp" id="${id}" style="max-width:180px" onchange="go('as-dash',{rows:document.getElementById('adRows').value,cols:document.getElementById('adCols').value})">${Object.entries(DIMS).filter(([k]) => k !== other || k === cur).map(([k, d]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${d[0]}</option>`).join('')}</select>`;

    // charts
    const byLoc = DIMS.loc; const locData = [...new Set(fleet.map(byLoc[1]))].map(k => ({ l: byLoc[2](k), v: fleet.filter(a => byLoc[1](a) === k).length })).sort((a, b) => b.v - a.v).slice(0, 12);
    const stData = GROUPS.map((g, i) => ({ l: g[1], v: all.filter(a => groupOf(a) === g[0]).length, c: { green: 'var(--green)', blue: 'var(--blue)', amber: 'var(--amber)', red: 'var(--red)' }[g[2]] || PAL[(i + 4) % PAL.length] })).filter(x => x.v);
    const ageData = AGE.map(b => ({ l: b[1], v: fleet.filter(a => ageBucket(a) === b[0]).length })).filter(x => x.v);
    const wData = [['ACTIVE', 'In warranty', 'var(--green)'], ['EXPIRING', 'Expiring within ' + warnDays + ' days', 'var(--amber)'], ['EXPIRED', 'Out of warranty', 'var(--red)'], ['NONE', 'No warranty recorded', 'var(--faint)']].map(([k, l, c]) => ({ l, v: fleet.filter(a => warrantyState(a).code === k).length, c })).filter(x => x.v);
    const models = new Map(); fleet.forEach(a => { const k = modelOf(a); models.set(k, (models.get(k) || 0) + 1); });
    const modelData = [...models.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([l, v]) => ({ l, v }));
    const soon = fleet.filter(a => warrantyState(a).code === 'EXPIRING').sort((a, b) => warrantyState(a).end.localeCompare(warrantyState(b).end)).slice(0, 8);
    const cur = DB.settings.currency || 'LKR';

    return head + `<div class="panel"><div class="pb"><label class="f" for="adQ" style="margin-top:0">Count anything</label>
        <div class="dir-tools" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input class="inp" id="adQ" type="search" style="flex:1 1 320px;font-size:15px" placeholder="e.g. laptop · printer kollupitiya · hp in repair · POS terminal" oninput="asCount()" onkeydown="if(event.key==='Enter')asDrill(JSON.stringify({q:this.value}))" aria-describedby="adRes">
        <button class="btn pri" onclick="asDrill(JSON.stringify({q:document.getElementById('adQ').value}))">Show them</button></div>
        <div id="adRes" class="small" style="margin-top:8px;min-height:20px" aria-live="polite"><span class="muted">Type a word – asset type, brand, model, location, person or status – and the count appears here.</span></div></div></div>
      <div class="cards">${tile(fleet.length, 'Active assets', {}, 'good', cur + ' ' + money0(value))}${tile(cnt('USE'), 'In use', { grp: 'USE' })}${tile(cnt('STOCK'), 'In stock', { grp: 'STOCK' })}${tile(cnt('REPAIR') + cnt('SUPPLIER'), 'Under repair / with supplier', { grps: ['REPAIR', 'SUPPLIER'] }, cnt('REPAIR') + cnt('SUPPLIER') ? 'warn' : '', cnt('SUPPLIER') ? cnt('SUPPLIER') + ' with supplier' : '')}${tile(cnt('TRANSIT'), 'In transit', { grp: 'TRANSIT' })}${tile(all.filter(a => groupOf(a) === 'LOST').length, 'Lost / stolen', { grp: 'LOST', all: 1 }, all.some(a => groupOf(a) === 'LOST') ? 'bad' : '')}</div>
      <div class="cards">${tile(wExp, 'Warranty expiring (' + warnDays + ' days)', { warr: 'EXPIRING' }, wExp ? 'warn' : '')}${tile(wOut, 'Out of warranty', { warr: 'EXPIRED' }, wOut ? 'bad' : '')}${tile(repl.length, 'Replacement due (3 months)', { repl: 1 }, repl.length ? 'warn' : '')}${tile(avgAge, 'Average age (years)', {})}${tile(gapRows.length, 'Records with missing details', { gaps: 1 }, gapRows.length ? 'warn' : '')}${tile(cnt('DISPOSAL'), 'Awaiting disposal', { grp: 'DISPOSAL' })}</div>
      <div class="panel"><h3>Equipment counter <span class="small muted">– active assets by type; click a tile for the list</span></h3><div class="pb"><div class="cards" style="margin-bottom:0">${typeTiles || '<div class="empty">No assets in your view.</div>'}</div></div></div>
      <div class="panel"><h3 style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">How many – ${dimSel('adRows', rows, cols)} by ${dimSel('adCols', cols, rows)}</h3>${matrix}</div>
      <div class="grid2"><div class="panel"><h3>Status</h3><div class="pb">${donut(stData, { unit: 'assets', title: 'Assets by status' })}</div></div><div class="panel"><h3>By location</h3><div class="pb">${barChart(locData, { title: 'Active assets by location' })}</div></div></div>
      <div class="grid2"><div class="panel"><h3>Age</h3><div class="pb">${barChart(ageData, { title: 'Active assets by age' })}</div></div><div class="panel"><h3>Warranty</h3><div class="pb">${donut(wData, { unit: 'assets', title: 'Warranty status' })}</div></div></div>
      <div class="grid2"><div class="panel"><h3>Top models</h3><div class="pb">${barChart(modelData, { title: 'Most common models' })}</div></div>
        <div class="panel"><h3>Warranty ending soon</h3>${table([{ h: 'Asset', f: a => `<b>${esc(a.tag)}</b> ${esc(a.name)}` }, { h: 'Location', f: a => esc(nm('locations', a.locationId)) }, { h: 'Ends', f: a => fd(warrantyState(a).end) }], soon, { noTools: 1, onRow: a => `go('as-asset',{id:'${a.id}'})`, empty: 'No warranty ends in the next ' + warnDays + ' days.' })}</div></div>`;
  };

  window.asCount = function () {
    const el = document.getElementById('adRes'), q = (document.getElementById('adQ').value || '').trim(); if (!el) return;
    if (q.length < 2) { el.innerHTML = '<span class="muted">Type a word – asset type, brand, model, location, person or status – and the count appears here.</span>'; return; }
    const rows = assetsFor({ q, all: 1 }), fleet = rows.filter(a => ACTIVE.has(groupOf(a)));
    const by = (fn, name) => { const m = new Map(); fleet.forEach(a => { const k = fn(a); m.set(k, (m.get(k) || 0) + 1); }); return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${esc(name(k))} <b>${n}</b>`).join(' · '); };
    el.innerHTML = `<div style="font-size:15px"><b style="font-size:22px;color:var(--green)">${fleet.length}</b> active asset${fleet.length === 1 ? '' : 's'} match “${esc(q)}”${rows.length > fleet.length ? ` <span class="muted">(+${rows.length - fleet.length} disposed / lost)</span>` : ''} · <a href="#" onclick="asDrill(JSON.stringify({q:document.getElementById('adQ').value}));return false">show them</a></div>` +
      (fleet.length ? `<div class="muted" style="margin-top:4px">Status: ${by(groupOf, gName)}</div><div class="muted">Where: ${by(a => a.locationId || '', k => nm('locations', k) || 'not set')}</div><div class="muted">Type: ${by(a => a.typeId || '', k => nm('assetTypes', k) || 'not set')}</div>` : '');
  };

  function describe(f) {
    const p = [];
    if (f.grp) p.push(gName(f.grp)); if (f.grps) p.push(f.grps.map(gName).join(' / ')); if (f.type) p.push(nm('assetTypes', f.type) || 'Type not set'); if (f.cat) p.push(nm('assetCategories', f.cat)); if (f.brand) p.push(f.brand); if (f.model) p.push(f.model);
    if (f.loc) p.push('at ' + (nm('locations', f.loc) || 'location not set')); if (f.age) p.push((AGE.find(b => b[0] === f.age) || [0, f.age])[1]); if (f.warr) p.push({ EXPIRING: 'warranty expiring', EXPIRED: 'out of warranty', ACTIVE: 'in warranty', NONE: 'no warranty' }[f.warr]);
    if (f.repl) p.push('replacement due'); if (f.gaps) p.push('missing details'); if (f.q) p.push('matching “' + f.q + '”');
    return p.length ? p.join(' · ') : 'All active assets';
  }
  window.asDrill = function (json) {
    let f = {}; try { f = typeof json === 'string' ? JSON.parse(json) : json || {}; } catch (e) { f = {}; }
    if (f.q !== undefined && !String(f.q).trim()) { toast('Type what to count first.', 'warn'); return; }
    const rows = assetsFor(f);
    window._asDrillRows = rows;
    openModal(rows.length + ' – ' + describe(f), table([{ h: 'Tag', f: a => `<b>${esc(a.tag)}</b>` }, { h: 'Asset', f: a => esc(a.name) + `<div class="small muted">${esc(typeName(a))}</div>` }, { h: 'Brand / model', f: a => esc(modelOf(a)) }, { h: 'Serial', f: a => `<span class="mono">${esc(a.serialNo || '—')}</span>` },
      { h: 'Location', f: a => esc(nm('locations', a.locationId)) }, { h: 'Holder', f: a => { const er = holderOf(a); return er ? esc(empName(er)) : '<span class="muted">—</span>'; } }, { h: 'Status', f: a => badge(gName(groupOf(a)), (GROUPS.find(g => g[0] === groupOf(a)) || [])[2] || '') + `<div class="small muted">${esc(Q.nm('assetLifecycleStages', a.lifecycleStageId))}</div>` },
      { h: 'Warranty', f: a => { const w = warrantyState(a); return badge(w.code === 'NONE' ? 'none' : w.code === 'ACTIVE' ? 'to ' + fd(w.end) : w.label, { ACTIVE: 'green', EXPIRING: 'amber', EXPIRED: 'red' }[w.code] || ''); } }, ...(f.gaps ? [{ h: 'Missing', f: a => esc(gaps(a).join(', ')) }] : [])],
      rows, { onRow: a => `go('as-asset',{id:'${a.id}'})`, empty: 'No assets match.' }),
    [{ label: 'Close' }, { label: 'Excel', onClick: () => { asRowsExcel(describe(f)); return false; } }], 'wide');
  };
  function asRowsExcel(title) {
    exportRowsXlsx('Assets', (window._asDrillRows || []).map(a => { const er = holderOf(a), w = warrantyState(a); return { Tag: a.tag, Asset: a.name, Type: typeName(a), Category: nm('assetCategories', catOf(a)), Brand: a.brand || a.manufacturer || '', Model: a.model || '', Serial: a.serialNo || '', Location: nm('locations', a.locationId), Holder: er ? empLabel(er) : '', Status: gName(groupOf(a)), Stage: Q.nm('assetLifecycleStages', a.lifecycleStageId), Purchased: startDate(a), 'Age (years)': ageYears(a) == null ? '' : Math.round(ageYears(a) * 10) / 10, Warranty: w.label, Cost: num(a.acquisitionCost), Selection: title }; }));
  }
  window.asDashExcel = function () {
    const fleet = assetList().filter(a => ACTIVE.has(groupOf(a)));
    const m = new Map(); fleet.forEach(a => { const k = (a.typeId || '') + '\u0001' + (a.locationId || ''); const x = m.get(k) || { Type: typeName(a), Location: nm('locations', a.locationId) || '', Total: 0 }; x.Total++; const g = gName(groupOf(a)); x[g] = (x[g] || 0) + 1; m.set(k, x); });
    const cols = GROUPS.filter(g => ACTIVE.has(g[0])).map(g => g[1]);
    exportRowsXlsx('Asset counts', [...m.values()].sort((a, b) => a.Type.localeCompare(b.Type) || a.Location.localeCompare(b.Location)).map(x => Object.assign({ Type: x.Type, Location: x.Location }, Object.fromEntries(cols.map(c => [c, x[c] || 0])), { Total: x.Total })));
  };

  // the main dashboard gets a shortcut for people who see assets
  const baseDash = VIEWS.dashboard;
  VIEWS.dashboard = function () {
    const html = baseDash();
    if (!hasPermission('ASSET_REGISTER_VIEW')) return html;
    const fleet = safeQ(() => assetList().filter(a => ACTIVE.has(groupOf(a))), []);
    const link = `<div class="panel"><div class="pb" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><b>IT assets:</b> ${fleet.length} active · ${fleet.filter(a => groupOf(a) === 'USE').length} in use · ${fleet.filter(a => groupOf(a) === 'STOCK').length} in stock · ${fleet.filter(a => ['REPAIR', 'SUPPLIER'].includes(groupOf(a))).length} in repair <button class="btn sm pri" onclick="go('as-dash')">Open IT asset dashboard</button></div></div>`;
    const i = html.indexOf('<div class="cards">'); return i < 0 ? html + link : html.slice(0, i) + link + html.slice(i);
  };
})();
