/* =====================================================================
   SPAR Lifecycle – Excel templates with drop-down lists, tree menu
     • Excel: every template (Excel Import) and every Bulk Update download
       has drop-down lists for the fields that are selections in the
       system – location, department, designation, employment type, asset
       type, supplier, SIM type / provider / package, licence types, Yes/No,
       employee IDs – taken from the current configuration (sheet "Lists").
       Only listed values can be entered, so imports no longer fail on
       misspelt names. Date columns accept dates only.
     • Menu: a tree – each group (Overview, People, Helpdesk, …) is a
       folder that opens and closes; the group of the current screen opens
       by itself; counters show on closed groups; the choice is remembered.
   ===================================================================== */
'use strict';
(function () {
  const lcs = s => String(s == null ? '' : s).trim().toLowerCase();

  /* ---------------------------------------------------------------- xlsx writer with data validation */
  // same writer as the application's buildXlsx(), plus per-sheet  validations: [{ col, list: [...] } | { col, date: true }]
  // list values are written to a "Lists" sheet and referenced from the drop-down
  const baseBuild = buildXlsx;
  buildXlsx = function (sheets) {
    if (!sheets.some(s => (s.validations && s.validations.length) || (s.textCols && s.textCols.length))) return baseBuild(sheets);
    const used = new Set();
    sheets = sheets.map((s, i) => { let n = String(s.name || ('Sheet' + (i + 1))).replace(/[\[\]\:\*\?\/\\]/g, ' ').slice(0, 31) || ('Sheet' + (i + 1)); while (used.has(n.toLowerCase())) n = n.slice(0, 28) + '_' + i; used.add(n.toLowerCase()); return Object.assign({}, s, { name: n }); });
    // collect the lists into one sheet: one column per list
    const lists = [];
    sheets.forEach(s => (s.validations || []).forEach(v => { if (v.list && v.list.length) { v.listCol = lists.length; lists.push({ title: v.title || ('List ' + (lists.length + 1)), values: v.list }); } }));
    if (lists.length) {
      const depth = Math.max(...lists.map(l => l.values.length));
      const rows = [lists.map(l => l.title)];
      for (let r = 0; r < depth; r++) rows.push(lists.map(l => l.values[r] == null ? '' : l.values[r]));
      sheets.push({ name: 'Lists', rows, note: true });
    }
    const listRef = v => `Lists!$${colName(v.listCol)}$2:$${colName(v.listCol)}$${lists[v.listCol].values.length + 1}`;
    const MAXROW = 2000;
    const dvXml = s => {
      const dv = (s.validations || []).filter(v => v.date || (v.list && v.list.length));
      if (!dv.length) return '';
      return `<dataValidations count="${dv.length}">${dv.map(v => {
        const ref = `${colName(v.col)}2:${colName(v.col)}${MAXROW}`, head = xmlEsc(String((s.rows[0] || [])[v.col] || '').slice(0, 32));
        if (v.date) return `<dataValidation type="date" operator="greaterThan" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="Date expected" error="Enter a date, e.g. 15/10/2026." promptTitle="${head}" prompt="Enter a date" sqref="${ref}"><formula1>1</formula1></dataValidation>`;
        return `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorStyle="stop" errorTitle="Choose from the list" error="Pick a value from the drop-down list. The list comes from the system configuration." promptTitle="${head}" prompt="Choose from the list" sqref="${ref}"><formula1>${listRef(v)}</formula1></dataValidation>`;
      }).join('')}</dataValidations>`;
    };
    const sheetXml = s => {
      const widths = []; s.rows.forEach(r => r.forEach((v, ci) => { widths[ci] = Math.min(60, Math.max(widths[ci] || 8, String(v == null ? '' : v).length + 2)); }));
      (s.validations || []).forEach(v => { if (v.list) widths[v.col] = Math.min(45, Math.max(widths[v.col] || 8, ...v.list.map(x => String(x).length + 3))); });
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w || 10}" customWidth="1"${(s.textCols || []).includes(i) ? ' style="2"' : ''}/>`).join('')}</cols>` : ''}<sheetData>${s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => { const ref = colName(ci) + (ri + 1), st = ri === 0 ? ' s="1"' : ''; if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${st}><v>${v}</v></c>`; if (typeof v === 'boolean') return `<c r="${ref}" t="b"${st}><v>${v ? 1 : 0}</v></c>`; return `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`; }).join('')}</row>`).join('')}</sheetData>${s.rows.length > 1 && s.rows[0].length && !s.note ? `<autoFilter ref="A1:${colName(s.rows[0].length - 1)}${s.rows.length}"/>` : ''}${dvXml(s)}</worksheet>`;
    };
    const files = [
      { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
      { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: 'xl/styles.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF00843E"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>` }
    ].concat(sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })));
    return zipStore(files);
  };

  /* ---------------------------------------------------------------- where each selection field takes its values from */
  const names = col => [...new Set((DB[col] || []).filter(r => !r.status || r.status === 'ACTIVE').map(r => r.name).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  /** Runs fn with the person's full access – the top-bar location filter must not shorten the template lists. */
  const fullScope = fn => { const keep = typeof LOCF !== 'undefined' ? LOCF : null; try { if (keep) { LOCF = null; _scopeCache = {}; } return fn(); } finally { if (keep) { LOCF = keep; _scopeCache = {}; } } };
  const myLocations = () => fullScope(() => activeList('locations').filter(l => canAccessLocation(l.id)).map(l => l.name).sort((a, b) => a.localeCompare(b)));
  const myStores = () => fullScope(() => (typeof retailStores === 'function' ? retailStores() : activeList('locations').filter(l => canAccessLocation(l.id))).map(l => l.name).sort((a, b) => a.localeCompare(b)));
  const empIds = () => fullScope(() => scopedEmployments(true).map(e => e.employeeId).filter(Boolean).sort());
  const YES_NO = ['Yes', 'No'];
  const rGroups = () => (DB.retailUserGroups || []).filter(g => !g.status || g.status === 'ACTIVE').map(g => String(g.code || '')).filter(Boolean).sort();
  const SOURCES = { '@loc': myLocations, '@store': myStores, '@emp': empIds, '@rgroup': rGroups };
  const IMPORT_LISTS = {
    employees: { employmentType: 'employmentTypes', department: 'departments', designation: 'designations', location: '@loc', joinedDate: '@date' },
    assets: { type: 'assetTypes', assetClass: ['Fixed', 'Small'], location: '@loc', supplier: 'suppliers', purchaseDate: '@date', warrantyEnd: '@date' },
    sims: { type: 'simConnectionTypes', provider: 'simProviders', package: 'simPackages', location: '@loc', activationDate: '@date' },
    m365: { employeeId: '@emp', licence: 'm365LicenceTypes', status: 'm365Statuses', twofa: 'twoFaMethods', pwChanged: '@date' },
    licences: { type: 'licenceTypes', supplier: 'suppliers', autoRenew: YES_NO, purchaseDate: '@date', expiryDate: '@date' },
    retail: { empRef: '@emp', home: '@store', groupCode: '@rgroup', designation: 'designations' },
    suppliers: { onsite: YES_NO, warranty: YES_NO },
    consumables: { type: 'consumableTypes', location: '@loc' },
  };
  Object.assign(IMPORT_LISTS, window.SPAR_IMPORT_LISTS || {}); // templates of other extensions (e.g. network register)
  function listFor(src) {
    if (Array.isArray(src)) return src;
    if (typeof src === 'function') return fullScope(src);
    if (SOURCES[src]) return SOURCES[src]();
    if (typeof src === 'string' && Array.isArray(DB[src])) return names(src);
    return null;
  }
  /** Validations for a header row: map = { fieldKey: source }, cols = [[header, key], ...] */
  function validationsFor(cols, map) {
    const out = [];
    cols.forEach((c, i) => {
      const key = c[1], src = map[key] || (key === 'location' || key === 'locationId' ? '@loc' : /date$/i.test(key) ? '@date' : null);
      if (!src) return;
      if (src === '@date') { out.push({ col: i, date: true }); return; }
      const list = listFor(src); if (list && list.length) out.push({ col: i, list, title: c[0] });
    });
    return out;
  }

  downloadTemplate = function (k) {
    const d = IMPORT_DEFS[k];
    const dv = validationsFor(d.cols, IMPORT_LISTS[k] || {});
    const listed = new Set(dv.filter(v => v.list).map(v => v.col)), dated = new Set(dv.filter(v => v.date).map(v => v.col));
    const textCols = d.cols.map((c, i) => (d.textKeys || []).includes(c[1]) ? i : -1).filter(i => i >= 0); // numbers kept as text (leading 0, long SIM numbers)
    saveFile('SPAR_import_template_' + k + '.xlsx', buildXlsx([
      { name: d.l, rows: [d.cols.map(c => c[0])], validations: dv, textCols },
      { name: 'Notes', rows: [['Column', 'Required', 'How to fill it']].concat(d.cols.map((c, i) => [c[0], c[2] ? 'Yes' : 'No', listed.has(i) ? 'Choose from the drop-down list (values from the system)' : dated.has(i) ? 'Date, e.g. 15/10/2026' : ''])) }]));
  };
  // Bulk Update: fields with a configuration list (third element = collection name) get the same drop-downs
  bulkDownload = function (k) {
    const d = BULK_DEFS[k];
    const extra = { assetClass: ['Fixed', 'Small'], condition: ['New', 'Good', 'Fair', 'Poor', 'Damaged'] };
    const dv = [];
    d.fields.forEach((f, i) => {
      if (f[2] === 'date') dv.push({ col: i, date: true });
      else if (f[2] && !['number', 'master'].includes(f[2]) && Array.isArray(DB[f[2]])) { const l = names(f[2]); if (l.length) dv.push({ col: i, list: l, title: f[0] }); }
      else if (extra[f[1]]) dv.push({ col: i, list: extra[f[1]], title: f[0] });
    });
    saveFile(d.l.replace(/\s+/g, '_') + '_for_update_' + today() + '.xlsx', buildXlsx([{ name: d.l, rows: [d.fields.map(f => f[0])].concat(d.rows().map(r => d.fields.map(f => bulkVal(d, r, f)))), validations: dv }]));
  };
  // SIM type chosen from the list: match the exact name first (the import otherwise matched "Voice and data" to "Voice")
  if (typeof IMPORT_DEFS !== 'undefined' && IMPORT_DEFS.sims) {
    const simRun = IMPORT_DEFS.sims.run;
    IMPORT_DEFS.sims.run = r => { const ex = (DB.simConnectionTypes || []).find(x => lcs(x.name) === lcs(r.type)); return simRun(ex ? Object.assign({}, r, { type: ex.code }) : r); };
  }
  /* ---------------------------------------------------------------- taking over the old Excel registers (2026-10)
     Assets: optional columns for stage, condition, department, PO, finance asset number, warranty start, specification
     and notes. Locations and asset types can be loaded from Excel too (they used to be typed in one by one). */
  if (typeof IMPORT_DEFS !== 'undefined' && IMPORT_DEFS.assets) {
    const A = IMPORT_DEFS.assets, assetRun = A.run, txt = v => String(v == null ? '' : v).trim();
    A.cols = A.cols.concat([['Stage', 'stage'], ['Condition', 'condition'], ['Department', 'department'], ['PO number', 'purchaseOrder'], ['Finance asset number', 'financeNo'],
      ['Warranty start', 'warrantyStart'], ['Specification', 'specification'], ['Notes', 'notes']]);
    A.textKeys = (A.textKeys || []).concat(['tag', 'serialNo', 'invoiceNumber', 'grnNo', 'purchaseOrder', 'financeNo']);
    A.run = r => {
      const out = assetRun(r), p = out[1], f = p.fields;
      if (txt(r.stage)) { const s = findRef('assetLifecycleStages', r.stage); if (!s) throw new Error('Stage "' + r.stage + '" not found.'); p.stageId = s.id; }
      if (txt(r.department)) { const d = findRef('departments', r.department); if (!d) throw new Error('Department "' + r.department + '" not found.'); f.owningDepartmentId = d.id; }
      if (txt(r.condition)) f.condition = txt(r.condition);
      ['purchaseOrder', 'specification', 'notes'].forEach(k => { if (txt(r[k])) f[k] = txt(r[k]); });
      if (txt(r.financeNo)) f.depreciationRef = txt(r.financeNo);
      if (txt(r.warrantyStart)) f.warrantyStart = excelDate(r.warrantyStart);
      return out;
    };
    Object.assign(IMPORT_LISTS.assets, { stage: 'assetLifecycleStages', condition: ['New', 'Good', 'Fair', 'Poor', 'Damaged'], department: 'departments', warrantyStart: '@date' });

    // configuration lists: added (or, for an existing code, renamed) through the same rules and audit as the Configuration screen
    defAction('cfg.importRow', () => ['POST', '/api/v1/config/import'], p => {
      AZ.require('CONFIG_EDIT_ALL');
      const key = p.list, v = p.values, code = txt(v.code).toUpperCase().replace(/[^A-Z0-9_-]+/g, '_');
      if (!code || !txt(v.name)) throw new Error('Code and name are required.');
      if (!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code)) throw new Error('Code "' + v.code + '" is too long (max 20 letters or digits).');
      const list = DB[key] || (DB[key] = []), same = list.find(x => lc(x.code) === lc(code));
      const clash = list.find(x => x !== same && lc(x.name) === lc(v.name)); if (clash) throw new Error('The name "' + v.name + '" is already used by ' + clash.code + '.');
      const vals = Object.assign({}, v, { code, name: txt(v.name), status: 'ACTIVE' });
      if (same) { Object.keys(vals).forEach(k => { if (vals[k] !== '' && vals[k] != null) same[k] = vals[k]; }); stamp(same); audit('CONFIG_UPDATED', key, same.id, 'Excel import: ' + same.name); return same; }
      const n = stamp(Object.assign({ id: key.slice(0, 3).toUpperCase() + '-' + code, description: '', order: (list.length + 1) * 10, effFrom: today(), effTo: '' }, vals), true);
      if (list.some(x => x.id === n.id)) throw new Error('Code ' + code + ' is already used.');
      list.push(n); audit('CONFIG_CREATED', key, n.id, 'Excel import: ' + n.name); return n;
    }, false);
    const ref = (col, v, label) => { if (!txt(v)) return ''; const x = findRef(col, v); if (!x) throw new Error(label + ' "' + v + '" not found.'); return x.id; };
    IMPORT_DEFS.locations = { l: 'Locations (stores and offices)', perm: 'CONFIG_EDIT_ALL',
      cols: [['Code', 'code', 1], ['Name', 'name', 1], ['Location type', 'type', 1], ['Region', 'region'], ['Address', 'address'], ['Phone', 'phone'], ['Manager', 'manager'], ['Opened date', 'opened'], ['Operational (Yes/No)', 'operational']],
      run: r => ['cfg.importRow', { list: 'locations', values: { code: r.code, name: r.name, locationTypeId: ref('locationTypes', r.type, 'Location type'), regionId: ref('regions', r.region, 'Region'),
        address: txt(r.address), phone: txt(r.phone), managerName: txt(r.manager), openedDate: excelDate(r.opened) || '', isOperational: txt(r.operational) ? yes(r.operational) : true } }] };
    IMPORT_DEFS.assetTypes = { l: 'Asset types', perm: 'CONFIG_EDIT_ALL',
      cols: [['Code', 'code', 1], ['Name', 'name', 1], ['Category', 'category', 1], ['Has serial numbers (Yes/No)', 'serialized'], ['Holds data (Yes/No)', 'dataBearing'], ['Return when leaving (Yes/No)', 'returnRequired']],
      run: r => ['cfg.importRow', { list: 'assetTypes', values: { code: r.code, name: r.name, assetCategoryId: ref('assetCategories', r.category, 'Category'), serialized: txt(r.serialized) ? yes(r.serialized) : true,
        dataBearing: yes(r.dataBearing), returnRequired: txt(r.returnRequired) ? yes(r.returnRequired) : true, exitActionId: (findRef('exitActions', 'RETURN') || {}).id || 'EXA-RETURN' } }] };
    Object.assign(IMPORT_LISTS, { locations: { type: 'locationTypes', region: 'regions', operational: YES_NO, opened: '@date' },
      assetTypes: { category: 'assetCategories', serialized: YES_NO, dataBearing: YES_NO, returnRequired: YES_NO } });
  }
  window.SPAR_XLSX_LISTS = { validationsFor, IMPORT_LISTS };

  /* ---------------------------------------------------------------- tree menu */
  const NAV_KEY = 'spar_nav_open_v1';
  const GROUP_ICON = { 'ELV Systems': 'server', Network: 'server', Overview: 'home', People: 'users', Access: 'key', Helpdesk: 'info', 'Repair logistics': 'swap', 'Service management': 'settings', 'Issued items': 'link', Registers: 'box', 'Asset management': 'laptop', Lifecycle: 'history', Finance: 'invoice', Insight: 'chart', 'Custom registers': 'file', Administration: 'lock', 'Documents and forms': 'file', 'Digital forms': 'file' };
  const openSet = () => { try { const o = JSON.parse(lsGet(NAV_KEY) || '{}'); return o[CU && CU.id] ? new Set(o[CU.id]) : null; } catch (e) { return null; } };
  const saveOpen = set => { try { const o = JSON.parse(lsGet(NAV_KEY) || '{}'); o[CU.id] = [...set]; lsSet(NAV_KEY, JSON.stringify(o)); } catch (e) { /* storage unavailable */ } };
  const css = document.createElement('style');
  // colours come from the menu's own palette (--side-ink / --side-dim), so headings read well on the green menu in light and dark mode
  css.textContent = `#sidebar .nav-grp{margin:1px 0}#sidebar .nav-gh{display:flex;align-items:center;gap:9px;width:100%;background:none;border:0;border-radius:8px;color:var(--side-ink,#E8F3EC);font:inherit;font-size:13.5px;font-weight:600;padding:8px 10px;cursor:pointer;text-align:left}
  #sidebar .nav-gh:hover{background:var(--side-h,rgba(255,255,255,.09))}#sidebar .nav-gh:focus-visible{outline:2px solid var(--side-ink,#fff);outline-offset:1px}#sidebar .nav-gh svg{width:18px;height:18px;flex:none;color:var(--side-dim,#9FCFB2)}
  #sidebar .nav-gh .chev{margin-left:auto;transition:transform .15s;font-size:10px;color:var(--side-dim,#9FCFB2)}#sidebar .nav-grp.open>.nav-gh .chev{transform:rotate(90deg)}
  #sidebar .nav-gh .cnt{margin-left:4px}#sidebar .nav-grp.open>.nav-gh .gcnt{display:none}#sidebar .nav-grp.cur>.nav-gh svg{color:var(--side-ink,#fff)}
  #sidebar .nav-kids{display:none;margin:0 0 4px 19px;padding-left:8px;border-left:1px solid var(--side-dim,rgba(255,255,255,.3))}#sidebar .nav-grp.open>.nav-kids{display:block}
  #sidebar .nav-kids .nav-i{font-size:13px;padding-top:6px;padding-bottom:6px}#sidebar .nav-kids .nav-i svg{width:16px;height:16px}
  #sidebar .nav-tools{display:flex;justify-content:flex-end;gap:6px;padding:2px 8px 4px}#sidebar .nav-tools button{background:none;border:0;color:var(--side-dim,#9FCFB2);font-size:12px;cursor:pointer;padding:2px 4px;border-radius:4px}#sidebar .nav-tools button:hover{color:var(--side-ink,#fff);text-decoration:underline}`;
  document.head.appendChild(css);

  function treeify() {
    const sb = document.getElementById('sidebar'); if (!sb || !CU) return;
    const searching = typeof NAVQ !== 'undefined' && String(NAVQ || '').trim().length > 0;
    let saved = openSet();
    const curMod = MODULES.find(m => m.k === ROUTE.m);
    if (!saved) saved = new Set(['Overview', curMod ? curMod.g : '']);
    let grp = null, kids = null, groups = 0;
    [...sb.children].forEach(el => {
      if (el.classList.contains('nav-g')) {
        const next = el.nextElementSibling;
        if (!next || !next.classList.contains('nav-i')) { grp = null; return; } // e.g. "Nothing matches"
        const name = el.textContent.trim();
        grp = document.createElement('div'); grp.className = 'nav-grp'; grp.dataset.g = name;
        grp.innerHTML = `<button type="button" class="nav-gh" aria-expanded="false" onclick="navToggle(this.parentNode)">${ic(GROUP_ICON[name] || 'file')}<span>${esc(name)}</span><span class="cnt gcnt" hidden></span><span class="chev" aria-hidden="true">▶</span></button><div class="nav-kids" role="group" aria-label="${esc(name)}"></div>`;
        kids = grp.lastElementChild; sb.insertBefore(grp, el); el.remove(); groups++;
      } else if (grp && el.classList.contains('nav-i')) kids.appendChild(el);
    });
    sb.querySelectorAll('.nav-grp').forEach(g => {
      const cur = !!g.querySelector('.nav-i[aria-current="page"]');
      const total = [...g.querySelectorAll('.nav-kids .cnt')].reduce((n, c) => n + (parseInt(c.textContent, 10) || 0), 0);
      const gc = g.querySelector('.gcnt'); if (total) { gc.textContent = total; gc.hidden = false; }
      const open = searching || cur || saved.has(g.dataset.g);
      g.classList.toggle('open', open); g.classList.toggle('cur', cur); g.firstElementChild.setAttribute('aria-expanded', open);
    });
    if (groups > 1 && !searching && !sb.querySelector('.nav-tools')) {
      const tools = document.createElement('div'); tools.className = 'nav-tools';
      tools.innerHTML = '<button type="button" onclick="navAll(true)">Open all</button><button type="button" onclick="navAll(false)">Close all</button>';
      const top = sb.querySelector('.nav-top'); if (top) top.after(tools); else sb.prepend(tools);
    }
  }
  const remember = () => { const s = new Set([...document.querySelectorAll('#sidebar .nav-grp.open')].map(g => g.dataset.g)); saveOpen(s); };
  window.navToggle = g => { const open = !g.classList.contains('open'); g.classList.toggle('open', open); g.firstElementChild.setAttribute('aria-expanded', open); if (!(typeof NAVQ !== 'undefined' && String(NAVQ || '').trim())) remember(); };
  window.navAll = open => { document.querySelectorAll('#sidebar .nav-grp').forEach(g => { if (!open && g.classList.contains('cur')) return; g.classList.toggle('open', open); g.firstElementChild.setAttribute('aria-expanded', open); }); remember(); };
  const baseNav = renderNav;
  renderNav = function () { baseNav.apply(this, arguments); try { treeify(); } catch (e) { console.error(e); } };

  /* Notifications: a pop-up at the top centre over a blurred background (was a small box bottom right).
     Click anywhere or the cross to close; errors and warnings stay longer. */
  const popCss = document.createElement('style');
  popCss.textContent = `#toasts{position:fixed;inset:0;right:auto;bottom:auto;width:100vw;height:100vh;z-index:400;display:flex;flex-direction:column;align-items:center;gap:10px;padding:76px 14px 14px;background:rgba(20,26,23,.28);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);opacity:0;pointer-events:none;transition:opacity .2s}
  #toasts.show{opacity:1;pointer-events:auto;cursor:pointer}
  .pop-msg{width:min(520px,100%);display:flex;align-items:center;gap:12px;background:var(--panel,#fff);color:var(--ink);border-radius:12px;padding:14px 16px;box-shadow:0 12px 40px rgba(0,0,0,.28);border-top:5px solid var(--green);font-size:15px;cursor:default;animation:sparPopIn .22s ease-out}
  .pop-msg.err{border-top-color:var(--red)}.pop-msg.warn{border-top-color:#E0A100}
  .pop-ic{flex:none;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-weight:800;color:#fff;background:var(--green)}.pop-msg.err .pop-ic{background:var(--red)}.pop-msg.warn .pop-ic{background:#E0A100}
  .pop-tx{flex:1;white-space:pre-wrap;overflow-wrap:anywhere;font-weight:600}.pop-x{flex:none;border:0;background:none;font-size:16px;cursor:pointer;color:var(--muted);padding:4px 6px;border-radius:6px}.pop-x:hover{background:var(--line)}
  @keyframes sparPopIn{from{transform:translateY(-14px);opacity:0}to{transform:none;opacity:1}}@media (prefers-reduced-motion:reduce){.pop-msg{animation:none}#toasts{transition:none}}`;
  document.head.appendChild(popCss);
  let popTimer = null;
  const closePop = () => { const box = document.getElementById('toasts'); if (!box) return; box.classList.remove('show'); setTimeout(() => { if (!box.classList.contains('show')) box.innerHTML = ''; }, 250); };
  toast = function (msg, kind) {
    const box = document.getElementById('toasts'); if (!box) return;
    if (!box.dataset.pop) { box.dataset.pop = '1'; box.addEventListener('click', e => { if (e.target === box || e.target.classList.contains('pop-x')) closePop(); }); }
    const el = document.createElement('div'); el.className = 'pop-msg ' + (kind || 'ok'); el.setAttribute('role', kind === 'err' ? 'alert' : 'status');
    el.innerHTML = `<span class="pop-ic" aria-hidden="true">${kind === 'err' || kind === 'warn' ? '!' : '✓'}</span><span class="pop-tx"></span><button class="pop-x" aria-label="Close">✕</button>`;
    el.querySelector('.pop-tx').textContent = String(msg == null ? '' : msg);
    box.appendChild(el); box.classList.add('show');
    while (box.children.length > 4) box.firstElementChild.remove();
    clearTimeout(popTimer);
    popTimer = setTimeout(closePop, [...box.children].some(c => c.classList.contains('err') || c.classList.contains('warn')) ? 7000 : 3500);
  };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closePop(); });
})();
