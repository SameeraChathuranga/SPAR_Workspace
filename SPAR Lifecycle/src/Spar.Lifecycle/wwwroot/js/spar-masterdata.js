/* SPAR Lifecycle - Master Data menu group and Supplier Master.
   Business master files (suppliers, locations, departments, cost centres, asset types and models...) get one menu group,
   "Master Data". System lists (statuses, workflow steps, SLA rules, roles) stay in Administration > Configuration.
   The lists themselves are unchanged: same records, same edit form (openCfg) and the same server rules.
   Supplier Master pulls together what other modules know about each supplier: invoices, assets supplied, warranties,
   service jobs, contracts and contacts. Loaded after spar-invoice.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || typeof CONFIG_META === 'undefined') return;
  const safe = (fn, d) => { try { return fn(); } catch (e) { console.error('[spar-masterdata]', e); return d; } };
  const num = v => Number(v) || 0;
  const money = v => num(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const norm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const list = k => (typeof DB !== 'undefined' && DB && Array.isArray(DB[k])) ? DB[k] : [];
  const G = 'Master Data';

  /* ------------------------------------------------------------ supplier master fields (added to the existing Suppliers list) */
  safe(() => {
    const m = metaOf('suppliers'); if (!m) return; m.fields = m.fields || [];
    const add = (f, after) => { if (m.fields.some(x => x.k === f.k)) return; const i = after ? m.fields.findIndex(x => x.k === after) : -1; if (i >= 0) m.fields.splice(i + 1, 0, f); else m.fields.push(f); };
    add(S_('supplierType', 'Supplies', [{ v: 'GOODS', l: 'Goods / equipment' }, { v: 'SERVICES', l: 'Services / repairs' }, { v: 'BOTH', l: 'Goods and services' }]));
    add(T('vatNo', 'VAT / TIN number'), 'contactName');
    add(T('brNo', 'Business registration no.'), 'vatNo');
    add(T('mobile', 'Mobile'), 'phone');
    add(T('website', 'Website'), 'email');
    add(N('paymentTermsDays', 'Payment terms (days)'));
  });

  /* ------------------------------------------------------------ menu group */
  if (typeof NAV_ORDER !== 'undefined' && !NAV_ORDER.includes(G)) { const i = NAV_ORDER.indexOf('Insight'); NAV_ORDER.splice(i >= 0 ? i : NAV_ORDER.length, 0, G); }
  if (typeof IC !== 'undefined') {
    IC.masterdata = IC.masterdata || '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>';
    IC.supplier = IC.supplier || '<path d="M3 21V9l6-4v4l6-4v4l6-4v16z"/><path d="M7 17h2M11 17h2M15 17h2"/>';
  }
  // the business master files shown in the group (system lists stay in Configuration)
  const LISTS = [
    ['Organisation', ['regions', 'locationTypes', 'locations', 'departments', 'designations', 'costCentres']],
    ['Suppliers', ['suppliers', 'supplierContacts']],
    ['Assets and items', ['assetCategories', 'assetTypes', 'assetModels', 'accessoryTypes', 'consumableTypes', 'depreciationClasses', 'disposalMethods']],
    ['Applications and licences', ['applications', 'accountTypes', 'licenceTypes', 'm365LicenceTypes', 'simProviders', 'simPackages']],
    ['Finance', ['invoiceCategories', 'invoiceTaxTypes']],
    ['Documents', ['docCategories'].concat(window.SPAR_COMPLIANCE_ON ? ['complianceDocTypes'] : [])],
  ].map(([g, keys]) => [g, keys.filter(k => metaOf(k))]).filter(x => x[1].length);
  const canView = m => !!m && (hasPermission('CONFIG_VIEW') || hasPermission('CONFIG_EDIT_ALL') || canEditConfig(m));
  const PERMS = ['CONFIG_VIEW', 'CONFIG_EDIT_ALL', 'HELPDESK_MANAGE_CATALOGUE', 'ASSET_LIFECYCLE_MANAGE', 'INV_ADMIN'];
  const SUP_PERMS = PERMS.concat(['INV_VIEW_ALL', 'INV_FIN_ACK', 'INV_FIN_APPROVE', 'INV_CREATE', 'ASSET_REGISTER_VIEW', 'HELPDESK_SUPPLIER_JOBS']);
  MODULES.push(
    { k: 'md-hub', l: 'Master Data Overview', i: 'masterdata', p: PERMS, g: G },
    { k: 'md-suppliers', l: 'Supplier Master', i: 'supplier', p: SUP_PERMS, g: G },
    { k: 'md-supplier', l: 'Supplier', i: 'supplier', p: SUP_PERMS, g: G, nav: false },
    { k: 'md-list', l: 'Master file', i: 'masterdata', p: PERMS, g: G, nav: false },
  );
  if (typeof sortModules === 'function') sortModules();
  const modOk = k => safe(() => { const m = MODULES.find(x => x.k === k); return !!m && canSeeModule(m); }, false);
  const lastMod = recs => recs.map(r => r.modifiedDate || r.createdDate || '').sort().pop() || '';

  /* ------------------------------------------------------------ overview: every master file in one place */
  VIEWS['md-hub'] = function () {
    const cards = LISTS.map(([g, keys]) => {
      const items = keys.map(metaOf).filter(canView); if (!items.length) return '';
      return `<h3 style="margin:18px 0 8px">${esc(g)}</h3><div class="cards">${items.map(m => {
        const recs = list(m.key), act = recs.filter(r => (r.status || 'ACTIVE') === 'ACTIVE').length, lm = lastMod(recs);
        const go2 = m.key === 'suppliers' ? `go('md-suppliers')` : `go('md-list',{c:'${m.key}'})`;
        return `<div class="card" style="cursor:pointer" onclick="${go2}" role="button" tabindex="0" onkeydown="if(event.key==='Enter')${go2}"><div class="n">${act}</div><div class="l"><b>${esc(m.label)}</b></div><div class="small muted">${recs.length - act ? (recs.length - act) + ' inactive · ' : ''}${lm ? 'updated ' + fd(lm) : 'no records'}</div></div>`;
      }).join('')}</div>`;
    }).join('');
    return pageHead('Master Data', 'All business master files in one place. Records are switched off rather than deleted, so history stays intact. System lists such as statuses, workflow steps and SLA rules stay in Administration › Configuration.') + (cards || '<div class="empty">You do not have access to any master file.</div>');
  };

  /* ------------------------------------------------------------ one master file (same records and edit form as Configuration) */
  VIEWS['md-list'] = function () {
    const m = metaOf(ROUTE.p.c); if (!m || !canView(m)) return pageHead('Master file', '') + '<div class="alert err">This list is not available to you.</div>';
    if (m.key === 'suppliers') { setTimeout(() => go('md-suppliers'), 0); return ''; }
    const can = canEditConfig(m), recs = list(m.key).slice().sort((a, b) => (a.order || 0) - (b.order || 0) || String(a.name || '').localeCompare(String(b.name || '')));
    const f = m.fields || [];
    const cols = [...(m.noStd ? [] : [{ h: 'Code', f: r => `<span class="mono">${esc(r.code)}</span>` }, { h: 'Name', f: r => `<b>${esc(r.name)}</b>${r.description ? `<div class="small muted">${esc(r.description)}</div>` : ''}` }]),
      ...f.slice(0, 5).map(x => ({ h: x.label, f: r => cfgVal(x, r[x.k]) })), { h: 'Status', f: r => codeBadge('configStatuses', r.status) }, { h: 'Modified', f: r => `<span class="small">${fd(r.modifiedDate)} · ${esc(userName(r.modifiedBy))}</span>` }];
    return pageHead(m.label, 'Master file. ' + (can ? 'Click a record to change it.' : 'View only.'), can ? `<button class="btn pri" onclick="openCfg('${m.key}')">${ic('plus')}Add record</button>` : '', [`<button onclick="go('md-hub')">Master Data</button>`, esc(m.label)])
      + `<div class="panel">${table(cols, recs, { onRow: can ? r => `openCfg('${m.key}','${r.id}')` : null, empty: 'No records yet.' })}</div>`;
  };

  /* ------------------------------------------------------------ supplier master */
  const lkr = x => num(x.lkrTotal) || num(x.grandTotal) * (num(x.exchangeRate) > 0 ? num(x.exchangeRate) : 1);
  const OPEN_PAY = ['DEPT_REVIEW', 'BUDGET_APPROVAL', 'CLARIFICATION', 'FIN_ACK', 'DOCS_REQUESTED', 'FIN_REVIEW', 'INFO_REQUESTED', 'ON_HOLD', 'PAYMENT'];
  const fyStart = () => { const t = today(), y = +t.slice(0, 4), mth = +t.slice(5, 7); return (mth >= 4 ? y : y - 1) + '-04-01'; };
  const isAsset = i => i.categoryId === 'CAT-ASSET';
  function supplierData(s) {
    const key = norm(s.name);
    const inv = list('invoices').filter(x => x.stage !== 'CANCELLED' && (x.supplierId === s.id || (!x.supplierId && key && norm(x.supplierName) === key)));
    const assets = list('items').filter(a => isAsset(a) && a.supplierId === s.id);
    const warr = list('items').filter(a => isAsset(a) && a.warrantyProviderId === s.id);
    const jobs = safe(() => Q.list('supplierServiceJobs').filter(j => j.supplierId === s.id), []);
    const contracts = safe(() => Q.list('serviceContracts').filter(c => c.supplierId === s.id), []);
    const contacts = list('supplierContacts').filter(c => c.supplierId === s.id);
    const fy = fyStart();
    return {
      inv, assets, warr, jobs, contracts, contacts,
      invFy: inv.filter(x => String(x.invoiceDate || '') >= fy).reduce((n, x) => n + lkr(x), 0),
      open: inv.filter(x => OPEN_PAY.includes(x.stage)).reduce((n, x) => n + lkr(x), 0),
      overdue: inv.filter(x => OPEN_PAY.includes(x.stage) && x.dueDate && x.dueDate < today()).length,
      assetValue: assets.reduce((n, a) => n + num(a.acquisitionCost), 0),
      lastInv: inv.map(x => x.invoiceDate).filter(Boolean).sort().pop() || '',
      openJobs: jobs.filter(j => !j.closedDate && !/CLOSED|COMPLETE|RETURNED|CANCEL/i.test(String(j.statusId || j.status || ''))).length,
      missing: [!s.vatNo && 'VAT / TIN', !(s.phone || s.mobile) && 'phone', !s.email && 'e-mail', !s.contactName && 'contact'].filter(Boolean),
    };
  }
  // supplier names typed on invoices that are not in the master yet
  function unlisted() {
    const known = new Set(list('suppliers').map(s => norm(s.name))), g = new Map();
    list('invoices').filter(x => x.stage !== 'CANCELLED' && !x.supplierId && norm(x.supplierName) && !known.has(norm(x.supplierName))).forEach(x => {
      const k = norm(x.supplierName); if (!g.has(k)) g.set(k, { key: k, name: String(x.supplierName).trim(), vatNo: '', n: 0, total: 0 });
      const r = g.get(k); r.n++; r.total += lkr(x); if (!r.vatNo && x.supplierVatNo) r.vatNo = x.supplierVatNo;
    });
    return [...g.values()].sort((a, b) => b.total - a.total);
  }
  const supMeta = () => metaOf('suppliers');
  VIEWS['md-suppliers'] = function () {
    const m = supMeta(), can = m && canEditConfig(m), seeInv = modOk('inv-register'), seeAs = modOk('as-register');
    const st = ROUTE.p.s || 'ACTIVE';
    const all = list('suppliers').slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const rows = all.filter(s => st === 'all' || (s.status || 'ACTIVE') === st).map(s => Object.assign({ s }, supplierData(s)));
    const un = seeInv ? unlisted() : [];
    const tot = k => rows.reduce((n, r) => n + num(r[k]), 0);
    const kpi = (n, l, tone, click) => `<div class="card ${tone || ''}" ${click ? `style="cursor:pointer" onclick="${click}"` : ''}><div class="n">${n}</div><div class="l">${l}</div></div>`;
    const cols = [{ h: 'Supplier', f: r => `<b>${esc(r.s.name)}</b><div class="small muted mono">${esc(r.s.code || '')}</div>` },
      { h: 'Contact', f: r => `${esc(r.s.contactName || '—')}<div class="small muted">${esc([r.s.phone || r.s.mobile, r.s.email].filter(Boolean).join(' · '))}</div>` },
      { h: 'VAT / TIN', f: r => esc(r.s.vatNo || '—') }]
      .concat(seeAs ? [{ h: 'Assets supplied', num: 1, f: r => r.assets.length ? `${r.assets.length}<div class="small muted">LKR ${money(r.assetValue)}</div>` : '—' }] : [])
      .concat(seeInv ? [{ h: 'Invoices', num: 1, f: r => r.inv.length || '—' }, { h: 'This year (LKR)', num: 1, f: r => r.invFy ? money(r.invFy) : '—' },
        { h: 'Outstanding (LKR)', num: 1, f: r => r.open ? `<b>${money(r.open)}</b>${r.overdue ? ' ' + badge(r.overdue + ' overdue', 'red') : ''}` : '—' }, { h: 'Last invoice', f: r => r.lastInv ? fd(r.lastInv) : '—' }] : [])
      .concat([{ h: 'Service jobs open', num: 1, f: r => r.openJobs || '—' }, { h: 'Details', f: r => r.missing.length ? badge('Missing ' + r.missing.join(', '), 'amber') : badge('Complete', 'green') }, { h: 'Status', f: r => codeBadge('configStatuses', r.s.status || 'ACTIVE') }]);
    const sel = `<select class="inp" style="max-width:180px" aria-label="Status" onchange="go('md-suppliers',{s:this.value})">${[['ACTIVE', 'Active suppliers'], ['INACTIVE', 'Inactive'], ['all', 'All suppliers']].map(([v, l]) => `<option value="${v}" ${v === st ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    return pageHead('Supplier Master', 'One record per supplier, with what the other modules know about it: invoices and payments, assets supplied, warranties, service jobs, contracts and contacts.',
      can ? `<button class="btn pri" onclick="openCfg('suppliers')">${ic('plus')}Add supplier</button>` : '', [`<button onclick="go('md-hub')">Master Data</button>`, 'Supplier Master'])
      + `<div class="cards">${kpi(rows.length, st === 'all' ? 'Suppliers' : st === 'ACTIVE' ? 'Active suppliers' : 'Inactive suppliers')}${seeInv ? kpi('LKR ' + money(tot('invFy')), 'Invoiced this financial year') + kpi('LKR ' + money(tot('open')), 'Outstanding (not yet paid)', tot('open') ? 'amber' : '') : ''}${seeAs ? kpi(rows.reduce((n, r) => n + r.assets.length, 0), 'Assets supplied') : ''}${kpi(rows.filter(r => r.missing.length).length, 'Missing contact / VAT details', rows.some(r => r.missing.length) ? 'amber' : '')}${seeInv && un.length ? kpi(un.length, 'Names on invoices not in the master', 'red', "document.getElementById('mdUnlisted').scrollIntoView({behavior:'smooth'})") : ''}</div>`
      + `<div class="panel"><div class="pb" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${sel}<span class="small muted">Click a supplier to see its invoices, assets, warranties and service jobs.</span></div>${table(cols, rows, { onRow: r => `go('md-supplier',{id:'${r.s.id}'})`, empty: 'No suppliers yet.' })}</div>`
      + (un.length ? `<div class="panel" id="mdUnlisted"><h3>Supplier names on invoices that are not in the master</h3><div class="pb small muted" style="padding-bottom:0">These invoices were registered with a typed supplier name. Add the supplier to the master so its invoices, payments and assets are counted together${can ? '' : ' (ask someone who manages suppliers)'}.</div>
        ${table([{ h: 'Name on invoices', f: r => `<b>${esc(r.name)}</b>` }, { h: 'VAT / TIN on invoice', f: r => esc(r.vatNo || '—') }, { h: 'Invoices', num: 1, f: r => r.n }, { h: 'Total (LKR)', num: 1, f: r => money(r.total) },
          { h: '', f: r => can ? `<button class="btn sm pri" onclick="event.stopPropagation();mdAddSupplier('${r.key}')">Add to Supplier Master</button>` : '' }], un, { noTools: 1 })}</div>` : '');
  };
  window.mdAddSupplier = function (key) {
    const m = supMeta(); if (!m || !canEditConfig(m)) return toast('You cannot add suppliers.', 'err');
    const r = unlisted().find(x => x.key === key); if (!r) return;
    let code = norm(r.name).slice(0, 12) || 'SUPPLIER', i = 1; const base = code; while (list('suppliers').some(s => s.code === code)) code = base.slice(0, 10) + (++i);
    confirmDlg(`Add “${r.name}” to the Supplier Master (code ${code})? Its ${r.n} invoice(s) will be counted under it. You can add the contact details next.`, () => {
      const rec = stamp({ id: uid('SUP'), code, name: r.name, description: '', status: 'ACTIVE', order: (list('suppliers').length + 1) * 10, effFrom: today(), effTo: '', vatNo: r.vatNo || '' }, true);
      DB.suppliers.push(rec); audit('CONFIG_CREATED', 'suppliers', rec.id, 'Supplier added from invoice names: ' + rec.name);
      commit('Supplier added.'); setTimeout(() => openCfg('suppliers', rec.id), 300);
    }, { yes: 'Add supplier' });
  };

  VIEWS['md-supplier'] = function () {
    const s = byId('suppliers', ROUTE.p.id); if (!s) return pageHead('Supplier', '') + '<div class="alert err">Supplier not found.</div>';
    const m = supMeta(), can = m && canEditConfig(m), d = supplierData(s), seeInv = modOk('inv-register'), seeAs = modOk('as-register');
    const tab = ROUTE.p.tab || 'overview';
    const tabs = [['overview', 'Overview']].concat(seeInv ? [['invoices', `Invoices (${d.inv.length})`]] : []).concat(seeAs ? [['assets', `Assets supplied (${d.assets.length})`], ['warranty', `Warranty provider (${d.warr.length})`]] : [])
      .concat([['jobs', `Service jobs (${d.jobs.length})`], ['contracts', `Contracts (${d.contracts.length})`], ['contacts', `Contacts (${d.contacts.length})`]]);
    const TB = tabs.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${tab === k}" onclick="go('md-supplier',{id:'${s.id}',tab:'${k}'})">${l}</button>`).join('');
    const kv = (k, v) => `<dt>${esc(k)}</dt><dd>${v || '—'}</dd>`;
    const assetCols = [{ h: 'Tag', f: a => `<b>${esc(a.tag)}</b>` }, { h: 'Asset', f: a => esc(a.name || '') + `<div class="small muted">${esc([a.brand, a.model].filter(Boolean).join(' '))}</div>` }, { h: 'Serial', f: a => `<span class="mono">${esc(a.serialNo || '—')}</span>` },
      { h: 'Location', f: a => esc(nm('locations', a.locationId)) }, { h: 'Purchased', f: a => fd(a.purchaseDate) }, { h: 'Cost', num: 1, f: a => num(a.acquisitionCost) ? money(a.acquisitionCost) : '—' }, { h: 'Warranty end', f: a => a.warrantyEnd ? fd(a.warrantyEnd) + (a.warrantyEnd < today() ? ' ' + badge('expired', '') : '') : '—' }];
    let body = '';
    if (tab === 'overview') {
      const f = (m && m.fields) || [];
      body = `<div class="cards">${seeInv ? `<div class="card"><div class="n">LKR ${money(d.invFy)}</div><div class="l">Invoiced this financial year</div></div><div class="card ${d.open ? 'amber' : ''}"><div class="n">LKR ${money(d.open)}</div><div class="l">Outstanding${d.overdue ? ' · ' + d.overdue + ' overdue' : ''}</div></div>` : ''}${seeAs ? `<div class="card"><div class="n">${d.assets.length}</div><div class="l">Assets supplied · LKR ${money(d.assetValue)}</div></div><div class="card"><div class="n">${d.warr.filter(a => !a.warrantyEnd || a.warrantyEnd >= today()).length}</div><div class="l">Assets under its warranty</div></div>` : ''}<div class="card ${d.openJobs ? 'amber' : ''}"><div class="n">${d.openJobs}</div><div class="l">Open service jobs</div></div></div>
        <div class="panel"><h3>Supplier details</h3><div class="pb">${d.missing.length ? `<div class="alert warn" style="margin-top:0">Missing: ${esc(d.missing.join(', '))}.${can ? ' Use Edit supplier to complete the record.' : ''}</div>` : ''}<dl class="kv">${kv('Code', `<span class="mono">${esc(s.code || '')}</span>`)}${kv('Name', `<b>${esc(s.name)}</b>`)}${f.map(x => kv(x.label, cfgVal(x, s[x.k]))).join('')}${kv('Notes', esc(s.description || ''))}${kv('Status', codeBadge('configStatuses', s.status || 'ACTIVE'))}${kv('Last changed', `${fdt(s.modifiedDate)} by ${esc(userName(s.modifiedBy))}`)}</dl></div></div>`;
    } else if (tab === 'invoices') {
      body = `<div class="panel">${table([{ h: 'Register no.', f: x => `<b class="mono">${esc(x.registerNo)}</b>` }, { h: 'Invoice', f: x => `No. ${esc(x.invoiceNo)}<div class="small muted">${fd(x.invoiceDate)}</div>` }, { h: 'Department', f: x => esc(nm('departments', x.departmentId)) },
        { h: 'Total (LKR)', num: 1, f: x => money(lkr(x)) }, { h: 'Due', f: x => fd(x.dueDate) + (OPEN_PAY.includes(x.stage) && x.dueDate && x.dueDate < today() ? ' ' + badge('overdue', 'red') : '') }, { h: 'Stage', f: x => esc(String(x.stage || '').replace(/_/g, ' ').toLowerCase()) }],
        d.inv.slice().sort((a, b) => String(b.invoiceDate).localeCompare(a.invoiceDate)), { onRow: x => `go('inv',{id:'${x.id}'})`, empty: 'No invoices from this supplier.' })}</div>`;
    } else if (tab === 'assets') body = `<div class="panel">${table(assetCols, d.assets, { onRow: a => `go('as-asset',{id:'${a.id}'})`, empty: 'No assets in the register name this supplier.' })}</div>`;
    else if (tab === 'warranty') body = `<div class="panel">${table(assetCols, d.warr, { onRow: a => `go('as-asset',{id:'${a.id}'})`, empty: 'This supplier is not the warranty provider of any asset.' })}</div>`;
    else if (tab === 'jobs') body = `<div class="panel">${table([{ h: 'Job', f: j => `<b class="mono">${esc(j.jobNo || j.id)}</b>` }, { h: 'Asset', f: j => esc((Q.get('items', j.assetId) || {}).tag || '—') }, { h: 'Sent', f: j => fd(j.sentDate || j.createdDate) }, { h: 'Status', f: j => esc(Q.nm('supplierJobStatuses', j.statusId) || j.status || '') }],
      d.jobs.slice().sort((a, b) => String(b.createdDate).localeCompare(a.createdDate)), { empty: 'No service jobs with this supplier.' })}</div>`;
    else if (tab === 'contracts') body = `<div class="panel">${table([{ h: 'Contract', f: c => `<b>${esc(c.contractNo || c.name || c.id)}</b><div class="small muted">${esc(c.title || c.description || '')}</div>` }, { h: 'From', f: c => fd(c.startDate) }, { h: 'To', f: c => fd(c.endDate) + (c.endDate && c.endDate < today() ? ' ' + badge('ended', '') : '') }, { h: 'Value', num: 1, f: c => num(c.value || c.amount) ? money(c.value || c.amount) : '—' }],
      d.contracts, { empty: 'No contracts with this supplier.' })}</div>`;
    else if (tab === 'contacts') {
      const cm = metaOf('supplierContacts'), cc = cm && canEditConfig(cm);
      body = `<div class="panel"><div class="panel-h"><span>Contacts</span>${cc ? `<button class="btn sm pri" onclick="openCfg('supplierContacts')">${ic('plus')}Add contact</button>` : ''}</div>${table([{ h: 'Name', f: c => `<b>${esc(c.name)}</b>${c.description ? `<div class="small muted">${esc(c.description)}</div>` : ''}` }, { h: 'Phone', f: c => esc(c.phone || '—') }, { h: 'E-mail', f: c => esc(c.email || '—') }, { h: 'Status', f: c => codeBadge('configStatuses', c.status || 'ACTIVE') }],
        d.contacts, { onRow: cc ? c => `openCfg('supplierContacts','${c.id}')` : null, empty: 'No contacts recorded. The main contact is on the Overview tab.' })}</div>`;
    }
    return pageHead(s.name, esc([s.code, s.supplierType && ({ GOODS: 'Goods / equipment', SERVICES: 'Services / repairs', BOTH: 'Goods and services' })[s.supplierType]].filter(Boolean).join(' · ')),
      can ? `<button class="btn" onclick="openCfg('suppliers','${s.id}')">Edit supplier</button>` : '', [`<button onclick="go('md-hub')">Master Data</button>`, `<button onclick="go('md-suppliers')">Supplier Master</button>`, esc(s.name)])
      + `<div class="tabs" role="tablist">${TB}</div>` + body;
  };

  // search: suppliers are found from the top search too
  if (typeof globalSearch === 'function') {
    const base = globalSearch;
    globalSearch = function (q) {
      base.apply(this, arguments);
      safe(() => {
        const box = $('#gsearchRes'), t = String(q || '').trim().toLowerCase(); if (!box || t.length < 2 || !modOk('md-suppliers')) return;
        const hits = list('suppliers').filter(s => [s.name, s.code, s.vatNo, s.contactName].some(v => String(v || '').toLowerCase().includes(t))).slice(0, 5); if (!hits.length) return;
        const e = box.querySelector('.empty'); if (e) e.remove();
        box.insertAdjacentHTML('beforeend', hits.map(s => `<button onclick="$('#gsearchRes').classList.add('hidden');$('#gsearch').value='';go('md-supplier',{id:'${s.id}'})"><span class="badge" style="margin-right:6px">Supplier</span><b>${esc(s.name)}</b> <span class="small muted">${esc([s.code, s.vatNo && 'VAT ' + s.vatNo].filter(Boolean).join(' · '))}</span></button>`).join(''));
        box.classList.remove('hidden');
      });
    };
  }
})();
