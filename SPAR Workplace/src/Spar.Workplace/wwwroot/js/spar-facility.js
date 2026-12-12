/* SPAR Workplace - features found in the current maintenance system (GetConnectz) that SPAR Workplace did not have:
     1. Store facility maintenance, customer complaints and feedback as helpdesk ticket types, with categories and
        issue types (AC, refrigeration, back-of-house kitchen, building, power and water, fire and safety ...)
     2. Scan to report: an asset's QR label opens "Report a problem" for that asset (and the asset page gets the button)
     3. Gate passes: assets or items leaving a site - request, approval, security out / back in, overdue returns, print
     4. Asset purchase requests: request by asset type and quantity, approval, ordered, received
     5. Calendar: maintenance due, calibration and licence expiry, warranty and contract end, on-site visits,
        gate-pass returns and transfers in one month view
   Server: AccessRules (gatePasses, assetPurchaseRequests), ScopeFilter (store scope). Loaded after spar-hdx.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || typeof defAction !== 'function') return;
  const X = window.SPARX || {};
  const safe = (fn, d) => { try { return fn(); } catch (e) { console.error('[spar-facility]', e); return d; } };
  const list = k => (DB && Array.isArray(DB[k])) ? DB[k] : (DB[k] = []);
  const num = v => Number(v) || 0;
  const money = v => num(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nextNo = (prefix, width) => { const y = today().slice(0, 4), k = prefix + '-' + y; DB.settings.counters = DB.settings.counters || {}; DB.settings.counters[k] = (DB.settings.counters[k] || 0) + 1; return `${prefix}-${y}-${String(DB.settings.counters[k]).padStart(width, '0')}`; };
  const tell = (users, code, subject, body, link) => safe(() => X.notifyUsers([...new Set(users)].filter(Boolean), subject, body, link, code));
  const holders = (perm, loc) => safe(() => usersWithPerm(perm, loc).map(u => u.id), []);

  /* ================================================================ 1. permissions and helpdesk catalogue */
  const PERMS = [
    ['GATEPASS_REQUEST', 'Request gate passes for assets or items leaving a site', ['STORE_MGR', 'STORE_ADMIN', 'ASSET_OFF', 'IT_ADMIN', 'IT_USER', 'ADMIN_OFF', 'OPS_MGR', 'SYS_ADMIN']],
    ['GATEPASS_APPROVE', 'Approve gate passes', ['STORE_MGR', 'OPS_MGR', 'ASSET_OFF', 'IT_ADMIN', 'REG_MGR', 'SYS_ADMIN']],
    ['GATEPASS_SECURITY', 'Confirm items going out and coming back (security / store)', ['STORE_MGR', 'STORE_ADMIN', 'SEC_OFF', 'ADMIN_OFF', 'SYS_ADMIN']],
    ['ASSET_PR_CREATE', 'Raise asset purchase requests', ['STORE_MGR', 'ASSET_OFF', 'IT_ADMIN', 'IT_USER', 'OPS_MGR', 'ADMIN_OFF', 'HOO', 'REG_MGR', 'SYS_ADMIN']],
    ['ASSET_PR_APPROVE', 'Approve asset purchase requests', ['OPS_MGR', 'HOO', 'REG_MGR', 'FIN_MANAGER', 'SYS_ADMIN']],
    ['ASSET_PR_PROCESS', 'Order and receive approved asset purchases', ['ASSET_OFF', 'IT_ADMIN', 'SYS_ADMIN']],
  ];
  // store maintenance, customer complaints and feedback (issue names follow the current maintenance system)
  const FM = [
    ['AC', 'Air conditioning', ['Not cooling', 'Not powering on', 'Water leak', 'Making noise']],
    ['REFRIG', 'Refrigeration', ['Not cooling', 'Temperature high', 'Not powering on', 'Water leak', 'Making noise', 'Lights burnt', 'Tripping', 'Drain block', 'Vegetable misting', 'Glass broken', 'Doors not closing']],
    ['KITCHEN', 'Back-of-house kitchen and coffee shop', ['Water leak', 'Not powering on', 'Not heating', 'Gas leak', 'No hot water', 'No water', 'Drain block', 'Lights burnt', 'Exhaust not working', 'Power tripping', 'Making noise', 'Tap broken', 'Switch broken', 'Handle broken', 'Strip curtains damaged', 'Hanging boards broken', 'Oil leak', 'Bad smell', 'Coffee shop equipment']],
    ['BUILD', 'Building and premises', ['Door not closing', 'Door not opening', 'Door beading broken', 'Handles broken', 'Floor damaged', 'Tiles damaged', 'Walls damaged', 'Paint, look and feel', 'Lights burnt', 'Parking lights not working', 'Air curtain defective', 'Cladding sheet damaged', 'Cupboard damaged', 'Staff lockers damaged', 'Commode broken', 'Wash basin broken', 'Gully issues', 'Paving broken', 'Hoarding damaged']],
    ['SIGNAGE', 'Signage, flags and boards', ['Signs damaged', 'Sign board lights not working', 'Flags damaged', 'Flags, boards or signage issues']],
    ['POWER', 'Power, generator and water', ['Generator not switching on', 'Power not transferring', 'Power tripping', 'Over heating', 'No water pressure', 'Pressure pump issue', 'Water pump issue', 'Water overflow', 'Pressure hose not working', 'Treatment plant issue']],
    ['FIRE', 'Fire and safety', ['Fire panel not working', 'Fire system alarming', 'Extinguisher expired', 'Warning indicated', 'PHI concerns']],
    ['STOREEQ', 'Store equipment', ['Customer trolley broken', 'Jack trolley broken', 'Hoist not working', 'Turnstile not working', 'Stainless-steel tables damaged', 'Need service']],
  ];
  const CC = [['PRICE', 'Price difference'], ['PRODUCT', 'Quality of product'], ['FOOD', 'Quality of food'], ['SERVICE', 'Customer service'], ['STAFF', 'Staff negligence'], ['AMBIENT', 'Store ambience'], ['CCOTHER', 'Other complaint']];
  const slug = s => String(s).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24);
  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) {
      d = base(d);
      safe(() => {
        PERMS.forEach(([c, n, roles]) => { X.ensurePermission(d, c, n, 'Assets and facilities'); roles.forEach(r => X.grantPermission(d, r, c)); });
        ['gatePasses', 'assetPurchaseRequests'].forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
        d.settings.seeds = d.settings.seeds || {};
        if (!d.settings.seeds.facility1) {
          const addTT = (code, name, o) => { if (!d.ticketTypes.some(t => t.code === code)) d.ticketTypes.push(mk('TTY', [[code, name, o]])[0]); };
          addTT('FM', 'Store maintenance', { numberPrefix: 'FM', isIncident: true, reportable: true, requireReporterConfirmation: true });
          addTT('CC', 'Customer complaint', { numberPrefix: 'CC', reportable: true });
          addTT('FB', 'Feedback or suggestion', { numberPrefix: 'FB', reportable: true });
          [['FM', 'Facilities and maintenance'], ['CX', 'Customer care']].forEach(([c, n]) => { if (!d.supportGroups.some(g => g.code === c)) d.supportGroups.push(mk('SG', [[c, n]])[0]); });
          FM.forEach(([c, n, subs], i) => {
            if (!d.ticketCategories.some(x => x.code === 'FM_' + c)) d.ticketCategories.push(Object.assign(mk('TCA', [['FM_' + c, n, { requiresPhoto: true, defaultSupportGroupId: 'SG-FM', assignmentRule: 'GROUP_QUEUE', ticketTypeCodes: 'FM' }]])[0], { order: 200 + i * 10 }));
            subs.forEach((s, j) => { const code = 'FM_' + c + '_' + slug(s); if (!d.ticketSubcategories.some(x => x.code === code)) d.ticketSubcategories.push(Object.assign(mk('TSC', [[code, s, { categoryId: 'TCA-FM_' + c }]])[0], { order: (j + 1) * 10 })); });
          });
          if (!d.ticketCategories.some(x => x.code === 'CC_ALL')) d.ticketCategories.push(Object.assign(mk('TCA', [['CC_ALL', 'Customer complaint', { defaultSupportGroupId: 'SG-CX', assignmentRule: 'GROUP_QUEUE', ticketTypeCodes: 'CC' }]])[0], { order: 300 }));
          CC.forEach(([c, n], j) => { if (!d.ticketSubcategories.some(x => x.code === 'CC_' + c)) d.ticketSubcategories.push(Object.assign(mk('TSC', [['CC_' + c, n, { categoryId: 'TCA-CC_ALL' }]])[0], { order: (j + 1) * 10 })); });
          if (!d.ticketCategories.some(x => x.code === 'FB_ALL')) d.ticketCategories.push(Object.assign(mk('TCA', [['FB_ALL', 'Feedback or suggestion', { defaultSupportGroupId: 'SG-CX', assignmentRule: 'GROUP_QUEUE', ticketTypeCodes: 'FB' }]])[0], { order: 310 }));
          d.settings.seeds.facility1 = today();
        }
      });
      return d;
    };
  }

  /* ================================================================ 2. scan to report */
  const HD_P = ['HELPDESK_REPORT_STORE', 'HELPDESK_REPORT_SELF', 'HELPDESK_VIEW_OWN', 'HELPDESK_VIEW_LOCATION', 'HELPDESK_VIEW_ALL', 'ASSET_REGISTER_VIEW', 'ASSET_LIFECYCLE_MANAGE'];
  MODULES.push({ k: 'hd-scan', l: 'Scanned asset', i: 'search', p: HD_P, g: 'Helpdesk', nav: false });
  const canReport = () => hasPermission('HELPDESK_REPORT_STORE') || hasPermission('HELPDESK_REPORT_SELF');
  window.fxReportAsset = function (assetId) {
    const a = Q.get('items', assetId); if (!a) return toast('Asset not found.', 'err');
    const stores = safe(() => storeReportLocations(CU.id), []), kind = stores.includes(a.locationId) ? 'STORE' : (hasPermission('HELPDESK_REPORT_SELF') ? 'SELF' : 'STORE');
    const hw = Q.list('ticketCategories').find(c => c.code === 'HW') || {};
    HDF = { user: CU.id, kind, locationId: kind === 'STORE' ? a.locationId : '', ticketTypeId: Q.id('ticketTypes', 'INC'), categoryId: hw.id || '', assetId: a.id, assetNotFound: false, step: 2 };
    go('hd-report');
  };
  VIEWS['hd-scan'] = function () {
    const a = Q.get('items', ROUTE.p.id);
    if (!a) return pageHead('Scanned asset', '') + '<div class="alert err">This QR code does not match an asset in the register.</div>';
    const open = safe(() => visibleTickets(), []).filter(t => t.assetId === a.id && safe(() => tstOf(t).isOpen, false));
    const w = safe(() => warrantyState(a), { label: '' });
    return pageHead(a.tag + ' – ' + a.name, esc(nm('locations', a.locationId)) + ' · ' + esc(nm('assetTypes', a.typeId))) +
      `<div class="panel"><div class="pb"><dl class="kv"><dt>Brand / model</dt><dd>${esc([a.brand, a.model].filter(Boolean).join(' ') || '—')}</dd><dt>Serial</dt><dd class="mono">${esc(a.serialNo || '—')}</dd>${a.terminalNo ? `<dt>Till / terminal</dt><dd>${esc(a.terminalNo)}</dd>` : ''}<dt>Warranty</dt><dd>${esc(w.label || '—')}</dd><dt>Open tickets</dt><dd>${open.length ? open.map(t => `<a href="#" onclick="event.preventDefault();go('hd-ticket',{id:'${t.id}'})">${esc(t.ticketNo)}</a>`).join(', ') : 'None'}</dd></dl>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">${canReport() ? `<button class="btn pri" style="height:44px" onclick="fxReportAsset('${a.id}')">${ic('plus')}Report a problem with this asset</button>` : ''}${MODULES.some(m => m.k === 'as-asset' && canSeeModule(m)) ? `<button class="btn" style="height:44px" onclick="go('as-asset',{id:'${a.id}'})">Open the asset record</button>` : ''}${hasPermission('GATEPASS_REQUEST') ? `<button class="btn" style="height:44px" onclick="fxGatePass(null,['${a.id}'])">Gate pass</button>` : ''}</div></div></div>`;
  };

  /* ================================================================ 3. gate passes */
  const GP_ST = { PENDING: ['Waiting for approval', 'amber'], APPROVED: ['Approved – ready to leave', 'blue'], OUT: ['Out', 'amber'], RETURNED: ['Returned', 'green'], CLOSED: ['Closed', 'green'], REJECTED: ['Rejected', 'red'], CANCELLED: ['Cancelled', ''] };
  const GP_PURPOSE = ['Repair or service', 'Loan', 'Event or promotion', 'Transfer to another site', 'Disposal or scrap', 'Return to supplier', 'Other'];
  const gpBadge = s => badge(...(GP_ST[s] || [s]));
  const gps = () => list('gatePasses');
  const gpOverdue = g => g.status === 'OUT' && g.returnable && g.returnDate && g.returnDate < today();
  defAction('gp.create', () => ['POST', '/api/v1/gate-passes'], p => {
    AZ.require('GATEPASS_REQUEST');
    if (!p.locationId || !canAccessLocation(p.locationId)) throw new Error('Choose the site the items leave from.');
    if (!p.purpose) throw new Error('Choose the purpose.');
    const items = (p.items || []).filter(i => i.assetId || String(i.description || '').trim()).map(i => { const a = i.assetId && Q.get('items', i.assetId); return { assetId: i.assetId || '', description: a ? `${a.tag} ${a.name}` : String(i.description).trim(), serialNo: a ? a.serialNo || '' : i.serialNo || '', qty: Math.max(1, Math.round(num(i.qty) || 1)) }; });
    if (!items.length) throw new Error('Add the assets or items that leave.');
    if (!String(p.destination || '').trim()) throw new Error('Enter where the items go.');
    if (!p.startDate || p.startDate < today()) throw new Error('Choose the date the items leave (today or later).');
    const returnable = p.returnable !== false && p.returnable !== 'NO';
    if (returnable && (!p.returnDate || p.returnDate < p.startDate)) throw new Error('Enter the expected return date (on or after the leaving date).');
    const g = stamp({ id: uid('GP'), passNo: nextNo('GP', 5), locationId: p.locationId, purpose: p.purpose, returnable, items, destination: String(p.destination).trim(), supplierId: p.supplierId || '', carrier: p.carrier || '', vehicleNo: p.vehicleNo || '', startDate: p.startDate, returnDate: returnable ? p.returnDate : '', ticketId: p.ticketId || '', notes: p.notes || '', status: 'PENDING', requestedBy: CU.id, requestedAt: nowIso(), log: [{ at: nowIso(), by: CU.id, action: 'Requested' }] }, true);
    gps().push(g);
    AuditService.log('GATEPASS_REQUESTED', 'GatePass', g.id, `${g.passNo} ${items.length} item(s) to ${g.destination}`, g.locationId);
    tell(holders('GATEPASS_APPROVE', g.locationId).filter(u => u !== CU.id), 'GATEPASS', `Gate pass to approve: ${g.passNo}`, `${items.length} item(s) from ${nm('locations', g.locationId)} to ${g.destination} (${g.purpose}).`, { m: 'as-gatepass', p: { s: 'PENDING' } });
    return g;
  }, false);
  function gpStep(p, from, to, perm, what) {
    const g = gps().find(x => x.id === p.id); if (!g) throw new Error('Gate pass not found.');
    if (!from.includes(g.status)) throw new Error('This gate pass is ' + (GP_ST[g.status] || [g.status])[0].toLowerCase() + '.');
    if (perm) AZ.require(perm);
    g.status = to; (g.log = g.log || []).push({ at: nowIso(), by: CU.id, action: what, note: p.note || '' }); stamp(g);
    AuditService.log('GATEPASS_' + to, 'GatePass', g.id, `${g.passNo} ${what}${p.note ? ': ' + p.note : ''}`, g.locationId);
    return g;
  }
  defAction('gp.decide', p => ['POST', '/api/v1/gate-passes/' + p.id + '/decision'], p => {
    const g = gps().find(x => x.id === p.id); if (g && g.requestedBy === CU.id) throw new Error('You requested this gate pass, so someone else must approve it.');
    if (p.decision !== 'APPROVE' && !String(p.note || '').trim()) throw new Error('Enter the reason for rejecting.');
    const r = gpStep(p, ['PENDING'], p.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', 'GATEPASS_APPROVE', p.decision === 'APPROVE' ? 'Approved' : 'Rejected');
    r.approvedBy = CU.id; r.approvedAt = nowIso();
    tell([r.requestedBy], 'GATEPASS', `Gate pass ${p.decision === 'APPROVE' ? 'approved' : 'rejected'}: ${r.passNo}`, p.decision === 'APPROVE' ? 'Print it and give it to the person carrying the items.' : 'Reason: ' + p.note, { m: 'as-gatepass', p: {} });
    return r;
  }, false);
  defAction('gp.out', p => ['POST', '/api/v1/gate-passes/' + p.id + '/out'], p => { const g = gpStep(p, ['APPROVED'], 'OUT', 'GATEPASS_SECURITY', 'Items left the site'); g.outAt = nowIso(); g.outBy = CU.id; if (!g.returnable) { g.status = 'CLOSED'; } return g; }, false);
  defAction('gp.return', p => ['POST', '/api/v1/gate-passes/' + p.id + '/return'], p => { const g = gpStep(p, ['OUT'], 'RETURNED', 'GATEPASS_SECURITY', 'Items came back'); g.returnedAt = nowIso(); g.returnedBy = CU.id; return g; }, false);
  defAction('gp.cancel', p => ['POST', '/api/v1/gate-passes/' + p.id + '/cancel'], p => {
    const g = gps().find(x => x.id === p.id); if (!g) throw new Error('Gate pass not found.');
    if (g.requestedBy !== CU.id && !hasPermission('GATEPASS_APPROVE')) throw new Error('Only the requester or an approver can cancel it.');
    if (!String(p.note || '').trim()) throw new Error('Enter the reason.');
    return gpStep(p, ['PENDING', 'APPROVED'], 'CANCELLED', '', 'Cancelled');
  }, false);
  window.fxGatePass = function (id, assetIds) {
    if (id) return fxGatePassView(id);
    const pre = (assetIds || []).map(x => Q.get('items', x)).filter(Boolean), loc = pre[0] ? pre[0].locationId : '';
    const stores = activeList('locations').filter(l => canAccessLocation(l.id)).map(l => ({ v: l.id, l: l.name }));
    const assets = Q.list('items').filter(a => a.categoryId === 'CAT-ASSET' && canAccessLocation(a.locationId) && !(Q.get('assetLifecycleStages', a.lifecycleStageId) || {}).isFinal).sort((a, b) => String(a.tag).localeCompare(b.tag));
    const body = `<div class="fgrid">${field(S_('locationId', 'Leaving from', stores, { req: 1, val: loc }), loc)}${field(S_('purpose', 'Purpose', GP_PURPOSE.map(v => ({ v, l: v })), { req: 1 }))}
      ${field(S_('returnable', 'Coming back?', [{ v: 'YES', l: 'Yes – returnable' }, { v: 'NO', l: 'No – not returning' }], { val: 'YES' }))}${field(T('destination', 'Destination', { req: 1 }))}
      ${field(D_('startDate', 'Leaving on', { req: 1, val: today() }))}${field(D_('returnDate', 'Expected back on'))}
      ${field(S_('supplierId', 'Vendor (if any)', [{ v: '', l: '—' }].concat(Q.active('suppliers').map(s => ({ v: s.id, l: s.name })))))}${field(T('carrier', 'Carried by (name)'))}${field(T('vehicleNo', 'Vehicle number'))}${field(TA_('notes', 'Notes'))}</div>
      <div class="fset" style="margin-top:10px"><legend>Assets and items</legend><select class="inp" id="gpAssets" multiple size="5" aria-label="Assets">${assets.map(a => `<option value="${a.id}" ${pre.some(p => p.id === a.id) ? 'selected' : ''}>${esc(a.tag + ' – ' + a.name + (a.serialNo ? ' (S/N ' + a.serialNo + ')' : '') + ' · ' + nm('locations', a.locationId))}</option>`).join('')}</select>
      <div class="small muted" style="margin:4px 0 8px">Click to select several (Ctrl / Cmd + click). Items not in the asset register – one per line: “quantity | description | serial”.</div><textarea class="inp" id="gpOther" placeholder="2 | Empty gas cylinders"></textarea></div>`;
    openModal('New gate pass', body, [{ label: 'Cancel' }, { label: 'Send for approval', cls: 'pri', onClick: ov => modalRun(ov, 'gp.create', () => {
      const root = $('.modal-b', ov), v = readForm(root, [S_('locationId', '', [], { req: 1 }), S_('purpose', '', [], { req: 1 }), S_('returnable', ''), T('destination', '', { req: 1 }), D_('startDate', '', { req: 1 }), D_('returnDate', ''), S_('supplierId', ''), T('carrier', ''), T('vehicleNo', ''), TA_('notes', '')]);
      const items = [...$('#gpAssets', root).selectedOptions].map(o => ({ assetId: o.value })).concat($('#gpOther', root).value.split('\n').map(s => s.trim()).filter(Boolean).map(s => { const x = s.split('|').map(y => y.trim()); return x.length > 1 ? { qty: x[0], description: x[1], serialNo: x[2] || '' } : { qty: 1, description: x[0] }; }));
      return Object.assign(v, { returnable: v.returnable !== 'NO', items });
    }, g => `${g.passNo} sent for approval.`) }], 'wide');
  };
  window.fxGatePassView = function (id) {
    const g = gps().find(x => x.id === id); if (!g) return;
    const btns = [{ label: 'Close' }], open = (k, l, cls, extra) => btns.push({ label: l, cls, onClick: () => { setTimeout(() => extra ? confirmDlg(extra, note => run(k, { id, note, decision: 'REJECT' }, 'Done.'), { reason: 'Reason', danger: 1, yes: l }) : run(k, { id, decision: 'APPROVE' }, 'Done.'), 0); } });
    if (g.status === 'PENDING' && hasPermission('GATEPASS_APPROVE') && g.requestedBy !== CU.id) { open('gp.decide', 'Reject', 'dan', 'Reject ' + g.passNo + '?'); open('gp.decide', 'Approve', 'pri'); }
    if (g.status === 'APPROVED' && hasPermission('GATEPASS_SECURITY')) open('gp.out', 'Items have left', 'pri');
    if (g.status === 'OUT' && hasPermission('GATEPASS_SECURITY')) open('gp.return', 'Items are back', 'pri');
    if (['PENDING', 'APPROVED'].includes(g.status) && (g.requestedBy === CU.id || hasPermission('GATEPASS_APPROVE'))) open('gp.cancel', 'Cancel pass', 'dan', 'Cancel ' + g.passNo + '?');
    if (['APPROVED', 'OUT'].includes(g.status)) btns.splice(1, 0, { label: 'Print', onClick: () => { fxGatePassPrint(id); return false; } });
    openModal(g.passNo + ' – gate pass', `<div class="grid2"><dl class="kv"><dt>Status</dt><dd>${gpBadge(g.status)}${gpOverdue(g) ? ' ' + badge('return overdue', 'red') : ''}</dd><dt>From</dt><dd>${esc(nm('locations', g.locationId))}</dd><dt>To</dt><dd>${esc(g.destination)}</dd><dt>Purpose</dt><dd>${esc(g.purpose)}</dd><dt>Returnable</dt><dd>${g.returnable ? 'Yes, back by ' + fd(g.returnDate) : 'No'}</dd></dl>
      <dl class="kv"><dt>Leaving on</dt><dd>${fd(g.startDate)}</dd><dt>Vendor</dt><dd>${esc(g.supplierId ? nm('suppliers', g.supplierId) : '—')}</dd><dt>Carried by</dt><dd>${esc([g.carrier, g.vehicleNo].filter(Boolean).join(' · ') || '—')}</dd><dt>Requested</dt><dd>${esc(userName(g.requestedBy))}, ${fdt(g.requestedAt)}</dd>${g.approvedBy ? `<dt>Decided by</dt><dd>${esc(userName(g.approvedBy))}</dd>` : ''}</dl></div>
      <h4>Items</h4>${table([{ h: 'Qty', num: 1, f: i => i.qty }, { h: 'Item', f: i => esc(i.description) }, { h: 'Serial', f: i => `<span class="mono">${esc(i.serialNo || '—')}</span>` }], g.items, { noTools: 1 })}${g.notes ? `<p><b>Notes.</b> ${esc(g.notes)}</p>` : ''}
      <h4>History</h4>${table([{ h: 'When', f: x => fdt(x.at) }, { h: 'What', f: x => esc(x.action) + (x.note ? `<div class="small muted">${esc(x.note)}</div>` : '') }, { h: 'By', f: x => esc(userName(x.by)) }], (g.log || []).slice().reverse(), { noTools: 1 })}`, btns, 'wide');
  };
  window.fxGatePassPrint = function (id) {
    const g = gps().find(x => x.id === id); if (!g) return;
    const link = location.origin + location.pathname + '#go=' + encodeURIComponent(JSON.stringify({ m: 'as-gatepass', p: { id: g.id } }));
    const qr = window.SparQR ? SparQR.svg(link, { size: 120 }) : '';
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(g.passNo)}</title><style>@page{size:A5;margin:10mm}body{font:12px Arial,sans-serif;color:#000}h1{font-size:20px;margin:0}table{width:100%;border-collapse:collapse;margin-top:8px}td,th{border:1px solid #444;padding:4px 6px;text-align:left}.hd{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #c8102e;padding-bottom:6px}.kv{display:grid;grid-template-columns:32mm 1fr;gap:2px 8px;margin-top:8px}.sig{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10mm;margin-top:16mm}.sig div{border-top:1px solid #000;padding-top:2px;font-size:11px}</style></head><body>
      <div class="hd"><div><div style="color:#c8102e;font-weight:700">SPAR Sri Lanka</div><h1>GATE PASS ${esc(g.passNo)}</h1><div>${g.returnable ? 'RETURNABLE – back by ' + esc(fd(g.returnDate)) : 'NON-RETURNABLE'}</div></div><div>${qr}</div></div>
      <div class="kv"><b>From</b><span>${esc(nm('locations', g.locationId))}</span><b>To</b><span>${esc(g.destination)}</span><b>Purpose</b><span>${esc(g.purpose)}</span><b>Date out</b><span>${esc(fd(g.startDate))}</span><b>Carried by</b><span>${esc([g.carrier, g.vehicleNo, g.supplierId ? nm('suppliers', g.supplierId) : ''].filter(Boolean).join(' · ') || '—')}</span><b>Approved by</b><span>${esc(userName(g.approvedBy) || '—')}</span></div>
      <table><thead><tr><th>Qty</th><th>Item</th><th>Serial</th></tr></thead><tbody>${g.items.map(i => `<tr><td>${i.qty}</td><td>${esc(i.description)}</td><td>${esc(i.serialNo || '')}</td></tr>`).join('')}</tbody></table>
      <div class="sig"><div>Issued by</div><div>Security (out)</div><div>Security (back in)</div></div></body></html>`;
    const fr = document.createElement('iframe'); fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(fr);
    const d = fr.contentDocument; d.open(); d.write(html); d.close(); setTimeout(() => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e) { toast(e.message, 'err'); } setTimeout(() => fr.remove(), 60000); }, 250);
  };
  MODULES.push({ k: 'as-gatepass', l: 'Gate Passes', i: 'transfer', p: ['GATEPASS_REQUEST', 'GATEPASS_APPROVE', 'GATEPASS_SECURITY'], g: 'Asset management' });
  VIEWS['as-gatepass'] = function () {
    if (ROUTE.p.id) setTimeout(() => fxGatePassView(ROUTE.p.id), 50);
    const s = ROUTE.p.s || 'active', vis = gps().filter(g => canAccessLocation(g.locationId) || g.requestedBy === CU.id);
    const pick = { active: g => ['PENDING', 'APPROVED', 'OUT'].includes(g.status), PENDING: g => g.status === 'PENDING', OUT: g => g.status === 'OUT', overdue: gpOverdue, done: g => ['RETURNED', 'CLOSED', 'REJECTED', 'CANCELLED'].includes(g.status), all: () => true };
    const tabs = [['active', 'Open'], ['PENDING', 'Waiting for approval'], ['OUT', 'Out'], ['overdue', 'Return overdue'], ['done', 'Finished'], ['all', 'All']];
    const rows = vis.filter(pick[s] || pick.active).sort((a, b) => String(b.requestedAt).localeCompare(a.requestedAt));
    return pageHead('Gate passes', 'Assets and items leaving a site: request, approval, security check out and back in. Print the pass for the person carrying the items.', hasPermission('GATEPASS_REQUEST') ? `<button class="btn pri" onclick="fxGatePass()">${ic('plus')}New gate pass</button>` : '') +
      `<div class="panel"><div class="pb" style="display:flex;gap:6px;flex-wrap:wrap">${tabs.map(([k, l]) => { const n = vis.filter(pick[k]).length; return `<button class="btn sm ${k === s ? 'pri' : ''}" onclick="go('as-gatepass',{s:'${k}'})">${l} (${n})${k === 'overdue' && n ? ' ' + badge('!', 'red') : ''}</button>`; }).join('')}</div>
      ${table([{ h: 'Pass', f: g => `<b class="mono">${esc(g.passNo)}</b><div class="small muted">${fd(g.startDate)}</div>` }, { h: 'From', f: g => esc(nm('locations', g.locationId)) }, { h: 'To', f: g => esc(g.destination) + `<div class="small muted">${esc(g.purpose)}</div>` }, { h: 'Items', f: g => `<span class="small">${esc(g.items.map(i => (i.qty > 1 ? i.qty + ' × ' : '') + i.description).join(', '))}</span>` }, { h: 'Back by', f: g => g.returnable ? fd(g.returnDate) + (gpOverdue(g) ? ' ' + badge('overdue', 'red') : '') : 'Not returning' }, { h: 'Status', f: g => gpBadge(g.status) }],
        rows, { onRow: g => `fxGatePassView('${g.id}')`, empty: 'No gate passes here.' })}</div>`;
  };

  /* ================================================================ 4. asset purchase requests */
  const PR_ST = { PENDING: ['Waiting for approval', 'amber'], APPROVED: ['Approved', 'blue'], ORDERED: ['Ordered', 'blue'], RECEIVED: ['Received', 'green'], REJECTED: ['Rejected', 'red'], CANCELLED: ['Cancelled', ''] };
  const prs = () => list('assetPurchaseRequests');
  const prTotal = r => (r.items || []).reduce((n, i) => n + num(i.qty) * num(i.estUnitCost), 0);
  defAction('pr.create', () => ['POST', '/api/v1/asset-purchase-requests'], p => {
    AZ.require('ASSET_PR_CREATE');
    if (!p.locationId || !canAccessLocation(p.locationId)) throw new Error('Choose the store or department the assets are for.');
    const items = (p.items || []).filter(i => i.assetTypeId || String(i.description || '').trim()).map(i => ({ assetTypeId: i.assetTypeId || '', description: String(i.description || '').trim() || nm('assetTypes', i.assetTypeId), qty: Math.max(1, Math.round(num(i.qty) || 1)), estUnitCost: Math.max(0, num(i.estUnitCost)) }));
    if (!items.length) throw new Error('Add at least one item.');
    if (!String(p.justification || '').trim()) throw new Error('Explain why the assets are needed.');
    const r = stamp({ id: uid('APR'), reqNo: nextNo('APR', 5), locationId: p.locationId, neededBy: p.neededBy || '', items, justification: String(p.justification).trim(), status: 'PENDING', requestedBy: CU.id, requestedAt: nowIso(), log: [{ at: nowIso(), by: CU.id, action: 'Requested' }] }, true);
    prs().push(r); AuditService.log('ASSET_PR_CREATED', 'AssetPurchaseRequest', r.id, `${r.reqNo} ${items.length} line(s), est. LKR ${money(prTotal(r))}`, r.locationId);
    tell(holders('ASSET_PR_APPROVE', r.locationId).filter(u => u !== CU.id), 'ASSET_PR', `Asset purchase request: ${r.reqNo}`, `${nm('locations', r.locationId)} asks for ${items.map(i => i.qty + ' × ' + i.description).join(', ')}.`, { m: 'as-purchase', p: { s: 'PENDING' } });
    return r;
  }, false);
  function prStep(p, from, to, perm, what, extra) {
    const r = prs().find(x => x.id === p.id); if (!r) throw new Error('Request not found.');
    if (!from.includes(r.status)) throw new Error('This request is ' + (PR_ST[r.status] || [r.status])[0].toLowerCase() + '.');
    if (perm) AZ.require(perm);
    Object.assign(r, extra || {}, { status: to }); (r.log = r.log || []).push({ at: nowIso(), by: CU.id, action: what, note: p.note || '' }); stamp(r);
    AuditService.log('ASSET_PR_' + to, 'AssetPurchaseRequest', r.id, `${r.reqNo} ${what}${p.note ? ': ' + p.note : ''}`, r.locationId);
    tell([r.requestedBy], 'ASSET_PR', `Asset purchase request ${what.toLowerCase()}: ${r.reqNo}`, p.note || '', { m: 'as-purchase', p: {} });
    return r;
  }
  defAction('pr.decide', p => ['POST', '/api/v1/asset-purchase-requests/' + p.id + '/decision'], p => {
    const r = prs().find(x => x.id === p.id); if (r && r.requestedBy === CU.id) throw new Error('You raised this request, so someone else must approve it.');
    if (p.decision !== 'APPROVE' && !String(p.note || '').trim()) throw new Error('Enter the reason for rejecting.');
    return prStep(p, ['PENDING'], p.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', 'ASSET_PR_APPROVE', p.decision === 'APPROVE' ? 'Approved' : 'Rejected', { approvedBy: CU.id, approvedAt: nowIso() });
  }, false);
  defAction('pr.order', p => ['POST', '/api/v1/asset-purchase-requests/' + p.id + '/order'], p => { if (!String(p.poNumber || '').trim()) throw new Error('Enter the purchase order number.'); return prStep(p, ['APPROVED'], 'ORDERED', 'ASSET_PR_PROCESS', 'Ordered', { poNumber: String(p.poNumber).trim(), supplierId: p.supplierId || '', expectedDate: p.expectedDate || '' }); }, false);
  defAction('pr.receive', p => ['POST', '/api/v1/asset-purchase-requests/' + p.id + '/receive'], p => prStep(p, ['ORDERED'], 'RECEIVED', 'ASSET_PR_PROCESS', 'Received', { receivedDate: p.receivedDate || today() }), false);
  defAction('pr.cancel', p => ['POST', '/api/v1/asset-purchase-requests/' + p.id + '/cancel'], p => { const r = prs().find(x => x.id === p.id); if (r && r.requestedBy !== CU.id && !hasPermission('ASSET_PR_APPROVE')) throw new Error('Only the requester or an approver can cancel it.'); if (!String(p.note || '').trim()) throw new Error('Enter the reason.'); return prStep(p, ['PENDING', 'APPROVED'], 'CANCELLED', '', 'Cancelled'); }, false);
  window.fxPurchase = function () {
    const stores = activeList('locations').filter(l => canAccessLocation(l.id)).map(l => ({ v: l.id, l: l.name }));
    const types = Q.active('assetTypes').map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
    const row = () => `<tr data-line><td><select class="inp" data-k="assetTypeId"><option value="">—</option>${types}</select></td><td><input class="inp" data-k="description" placeholder="e.g. 15 kg price-computing scale"></td><td><input class="inp" type="number" min="1" value="1" data-k="qty" style="max-width:80px"></td><td><input class="inp" type="number" min="0" step="0.01" data-k="estUnitCost" style="max-width:130px"></td></tr>`;
    const ov = openModal('New asset purchase request', `<div class="fgrid">${field(S_('locationId', 'For store / department', stores, { req: 1 }))}${field(D_('neededBy', 'Needed by'))}${field(TA_('justification', 'Why is it needed?', { req: 1 }))}</div>
      <table class="tbl" style="width:100%;margin-top:10px"><thead><tr><th>Asset type</th><th>Description</th><th>Qty</th><th>Est. unit cost (LKR)</th></tr></thead><tbody id="prLines">${row()}</tbody></table><button class="btn sm" type="button" id="prAdd">Add line</button>`,
      [{ label: 'Cancel' }, { label: 'Send for approval', cls: 'pri', onClick: o => modalRun(o, 'pr.create', () => { const root = $('.modal-b', o), v = readForm(root, [S_('locationId', '', [], { req: 1 }), D_('neededBy', ''), TA_('justification', '', { req: 1 })]); v.items = $$('[data-line]', root).map(tr => Object.fromEntries([...tr.querySelectorAll('[data-k]')].map(e => [e.dataset.k, e.value]))); return v; }, r => `${r.reqNo} sent for approval.`) }], 'wide');
    $('#prAdd', ov).onclick = () => $('#prLines', ov).insertAdjacentHTML('beforeend', row());
  };
  window.fxPurchaseView = function (id) {
    const r = prs().find(x => x.id === id); if (!r) return;
    const btns = [{ label: 'Close' }];
    if (r.status === 'PENDING' && hasPermission('ASSET_PR_APPROVE') && r.requestedBy !== CU.id) btns.push({ label: 'Reject', cls: 'dan', onClick: () => { setTimeout(() => confirmDlg('Reject ' + r.reqNo + '?', note => run('pr.decide', { id, decision: 'REJECT', note }, 'Rejected.'), { reason: 'Reason', danger: 1, yes: 'Reject' }), 0); } }, { label: 'Approve', cls: 'pri', onClick: () => { setTimeout(() => run('pr.decide', { id, decision: 'APPROVE' }, 'Approved.'), 0); } });
    if (r.status === 'APPROVED' && hasPermission('ASSET_PR_PROCESS')) btns.push({ label: 'Mark ordered', cls: 'pri', onClick: () => { setTimeout(() => formModal({ title: 'Ordered – ' + r.reqNo, fields: [T('poNumber', 'Purchase order no.', { req: 1 }), S_('supplierId', 'Supplier', [{ v: '', l: '—' }].concat(Q.active('suppliers').map(s => ({ v: s.id, l: s.name })))), D_('expectedDate', 'Expected delivery')], action: 'pr.order', build: v => Object.assign(v, { id }), msg: 'Marked as ordered.' }), 0); } });
    if (r.status === 'ORDERED' && hasPermission('ASSET_PR_PROCESS')) btns.push({ label: 'Mark received', cls: 'pri', onClick: () => { setTimeout(() => formModal({ title: 'Received – ' + r.reqNo, intro: '<p class="small muted" style="margin-top:0">Then register the assets in the Asset register (Bulk add from one invoice) with the PO number.</p>', fields: [D_('receivedDate', 'Received on', { req: 1, val: today() }), TA_('note', 'Note')], action: 'pr.receive', build: v => Object.assign(v, { id }), msg: 'Marked as received.', after: () => { if (MODULES.some(m => m.k === 'as-register' && canSeeModule(m))) go('as-register'); } }), 0); } });
    if (['PENDING', 'APPROVED'].includes(r.status) && (r.requestedBy === CU.id || hasPermission('ASSET_PR_APPROVE'))) btns.push({ label: 'Cancel request', cls: 'dan', onClick: () => { setTimeout(() => confirmDlg('Cancel ' + r.reqNo + '?', note => run('pr.cancel', { id, note }, 'Cancelled.'), { reason: 'Reason', danger: 1, yes: 'Cancel request' }), 0); } });
    openModal(r.reqNo + ' – asset purchase request', `<dl class="kv"><dt>Status</dt><dd>${badge(...(PR_ST[r.status] || [r.status]))}</dd><dt>For</dt><dd>${esc(nm('locations', r.locationId))}</dd><dt>Needed by</dt><dd>${fd(r.neededBy) || '—'}</dd><dt>Requested</dt><dd>${esc(userName(r.requestedBy))}, ${fdt(r.requestedAt)}</dd><dt>Why</dt><dd>${esc(r.justification)}</dd>${r.poNumber ? `<dt>PO</dt><dd>${esc(r.poNumber)} ${r.supplierId ? '· ' + esc(nm('suppliers', r.supplierId)) : ''}${r.expectedDate ? ' · expected ' + fd(r.expectedDate) : ''}</dd>` : ''}</dl>
      ${table([{ h: 'Asset type', f: i => esc(nm('assetTypes', i.assetTypeId) || '—') }, { h: 'Description', f: i => esc(i.description) }, { h: 'Qty', num: 1, f: i => i.qty }, { h: 'Est. unit cost', num: 1, f: i => i.estUnitCost ? money(i.estUnitCost) : '—' }, { h: 'Line total', num: 1, f: i => i.estUnitCost ? money(i.qty * i.estUnitCost) : '—' }], r.items, { noTools: 1 })}<p style="text-align:right"><b>Estimated total LKR ${money(prTotal(r))}</b></p>
      <h4>History</h4>${table([{ h: 'When', f: x => fdt(x.at) }, { h: 'What', f: x => esc(x.action) + (x.note ? `<div class="small muted">${esc(x.note)}</div>` : '') }, { h: 'By', f: x => esc(userName(x.by)) }], (r.log || []).slice().reverse(), { noTools: 1 })}`, btns, 'wide');
  };
  MODULES.push({ k: 'as-purchase', l: 'Asset Purchase Requests', i: 'plus', p: ['ASSET_PR_CREATE', 'ASSET_PR_APPROVE', 'ASSET_PR_PROCESS'], g: 'Asset management' });
  VIEWS['as-purchase'] = function () {
    const s = ROUTE.p.s || 'active', vis = prs().filter(r => canAccessLocation(r.locationId) || r.requestedBy === CU.id);
    const pick = { active: r => ['PENDING', 'APPROVED', 'ORDERED'].includes(r.status), PENDING: r => r.status === 'PENDING', APPROVED: r => r.status === 'APPROVED', ORDERED: r => r.status === 'ORDERED', done: r => ['RECEIVED', 'REJECTED', 'CANCELLED'].includes(r.status), all: () => true };
    const tabs = [['active', 'Open'], ['PENDING', 'Waiting for approval'], ['APPROVED', 'Approved – to order'], ['ORDERED', 'Ordered'], ['done', 'Finished'], ['all', 'All']];
    const rows = vis.filter(pick[s] || pick.active).sort((a, b) => String(b.requestedAt).localeCompare(a.requestedAt));
    return pageHead('Asset purchase requests', 'Ask for new assets: approval, then the asset team orders and receives them.', hasPermission('ASSET_PR_CREATE') ? `<button class="btn pri" onclick="fxPurchase()">${ic('plus')}New request</button>` : '') +
      `<div class="panel"><div class="pb" style="display:flex;gap:6px;flex-wrap:wrap">${tabs.map(([k, l]) => `<button class="btn sm ${k === s ? 'pri' : ''}" onclick="go('as-purchase',{s:'${k}'})">${l} (${vis.filter(pick[k]).length})</button>`).join('')}</div>
      ${table([{ h: 'Request', f: r => `<b class="mono">${esc(r.reqNo)}</b><div class="small muted">${fd(r.requestedAt)}</div>` }, { h: 'For', f: r => esc(nm('locations', r.locationId)) }, { h: 'Items', f: r => `<span class="small">${esc(r.items.map(i => i.qty + ' × ' + i.description).join(', '))}</span>` }, { h: 'Est. total (LKR)', num: 1, f: r => money(prTotal(r)) }, { h: 'Requested by', f: r => esc(userName(r.requestedBy)) }, { h: 'Status', f: r => badge(...(PR_ST[r.status] || [r.status])) }],
        rows, { onRow: r => `fxPurchaseView('${r.id}')`, empty: 'No requests here.' })}</div>`;
  };

  /* ================================================================ 5. calendar */
  const KINDS = { MAINT: ['Maintenance due', 'var(--green)'], CAL: ['Calibration due', 'var(--blue)'], LIC: ['Licence expiry', 'var(--amber)'], WAR: ['Warranty end', 'var(--muted)'], CON: ['Contract end', 'var(--amber)'], VISIT: ['On-site visit', 'var(--green)'], GP: ['Gate pass return', 'var(--red)'], TRF: ['Transfer', 'var(--blue)'] };
  function events(from, to) {
    const ev = [], inR = d => d && d >= from && d <= to, add = (date, kind, title, loc, go2) => { if (inR(String(date || '').slice(0, 10)) && (!loc || canAccessLocation(loc))) ev.push({ date: String(date).slice(0, 10), kind, title, loc, go: go2 }); };
    safe(() => Q.list('maintenancePlans').filter(p => p.status === 'ACTIVE').forEach(p => add(p.nextDue, 'MAINT', Q.nm('maintenanceActivityTypes', p.activityTypeId) + ' – ' + (p.assetId ? (Q.get('items', p.assetId) || {}).tag : nm('assetTypes', p.assetTypeId)), p.assetId ? (Q.get('items', p.assetId) || {}).locationId : '', `go('as-maint')`)));
    safe(() => Q.list('maintenanceWorkOrders').filter(w => !(Q.get('workOrderStatuses', w.statusId) || {}).isFinal).forEach(w => add(w.dueDate || w.scheduledDate, 'MAINT', (w.woNo || 'Work order') + ' – ' + ((Q.get('items', w.assetId) || {}).tag || ''), (Q.get('items', w.assetId) || {}).locationId, `go('as-maint')`)));
    safe(() => { const last = {}; list('assetCalibrations').filter(c => c.status !== 'CANCELLED').forEach(c => { if (!last[c.assetId] || c.calDate > last[c.assetId].calDate) last[c.assetId] = c; }); Object.values(last).forEach(c => { const a = Q.get('items', c.assetId) || {}; add(c.nextDueDate, 'CAL', 'Calibration – ' + (a.tag || ''), a.locationId, `go('as-asset',{id:'${c.assetId}',tab:'compliance'})`); }); });
    safe(() => list('assetLicences').filter(l => l.status === 'ACTIVE').forEach(l => { const a = Q.get('items', l.assetId) || {}; add(l.expiryDate, 'LIC', 'Licence ' + l.licNo + ' – ' + (a.tag || ''), a.locationId, `go('as-asset',{id:'${l.assetId}',tab:'compliance'})`); }));
    safe(() => Q.list('items').filter(a => a.categoryId === 'CAT-ASSET' && a.warrantyEnd && !(Q.get('assetLifecycleStages', a.lifecycleStageId) || {}).isFinal).forEach(a => add(a.warrantyEnd, 'WAR', 'Warranty ends – ' + a.tag, a.locationId, `go('as-asset',{id:'${a.id}'})`)));
    safe(() => Q.list('serviceContracts').filter(c => c.status === 'ACTIVE').forEach(c => add(c.end, 'CON', 'Contract ends – ' + (c.name || c.contractNo), '', `go('amc')`)));
    safe(() => list('retailContracts').filter(c => c.status === 'ACTIVE').forEach(c => add(c.to, 'CON', 'POS licence contract ends – ' + c.name, '', `go('retaillic',{tab:'contracts'})`)));
    safe(() => list('siteVisits').filter(v => v.status === 'BOOKED').forEach(v => add(v.date, 'VISIT', 'Visit ' + (v.window || '') + ' – ' + (v.ticketNo || ''), v.locationId, `go('hd-ticket',{id:'${v.ticketId}'})`)));
    safe(() => gps().filter(g => g.status === 'OUT' && g.returnable).forEach(g => add(g.returnDate, 'GP', g.passNo + ' due back – ' + g.destination, g.locationId, `fxGatePassView('${g.id}')`)));
    safe(() => Q.list('transfers').filter(t => ['PENDING_APPROVAL', 'APPROVED'].includes(t.statusCode)).forEach(t => add(t.effectiveDate, 'TRF', 'Transfer ' + t.transferNo, t.toLocationId, `openTransfer('${t.id}')`)));
    return ev.sort((a, b) => a.date.localeCompare(b.date));
  }
  MODULES.push({ k: 'calendar', l: 'Calendar', i: 'calendar', p: ['ASSET_REGISTER_VIEW', 'MAINTENANCE_MANAGE', 'HELPDESK_VIEW_LOCATION', 'HELPDESK_VIEW_ALL', 'REG_EQUIP_VIEW', 'GATEPASS_REQUEST', 'WARRANTY_MANAGE'], g: 'Overview' });
  if (typeof sortModules === 'function') sortModules();
  let calOff = new Set(['WAR']);
  window.fxCalToggle = k => { if (calOff.has(k)) calOff.delete(k); else calOff.add(k); render(); };
  window.fxCalDay = d => { const ev = events(d, d).filter(e => !calOff.has(e.kind)); openModal(fd(d), ev.length ? ev.map(e => `<div style="padding:8px 0;border-bottom:1px solid var(--line);cursor:pointer" onclick="document.querySelectorAll('.overlay').forEach(o=>closeModal(o.id));${esc(e.go)}"><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${KINDS[e.kind][1]};margin-right:6px"></span><b>${esc(KINDS[e.kind][0])}</b> – ${esc(e.title)}${e.loc ? ` <span class="small muted">${esc(nm('locations', e.loc))}</span>` : ''}</div>`).join('') : '<p class="muted">Nothing on this day.</p>', [{ label: 'Close' }]); };
  VIEWS.calendar = function () {
    const m = ROUTE.p.m || today().slice(0, 7), y = +m.slice(0, 4), mo = +m.slice(5, 7);
    const first = new Date(Date.UTC(y, mo - 1, 1)), days = new Date(Date.UTC(y, mo, 0)).getUTCDate(), lead = (first.getUTCDay() + 6) % 7;
    const from = m + '-01', to = m + '-' + String(days).padStart(2, '0'), ev = events(from, to).filter(e => !calOff.has(e.kind));
    const shift = n => { const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };
    const cells = []; for (let i = 0; i < lead; i++) cells.push('<div class="fx-cd off"></div>');
    for (let d = 1; d <= days; d++) { const ds = m + '-' + String(d).padStart(2, '0'), es = ev.filter(e => e.date === ds); cells.push(`<div class="fx-cd${ds === today() ? ' now' : ''}" onclick="fxCalDay('${ds}')"><div class="dn">${d}</div>${es.slice(0, 3).map(e => `<div class="ch" style="border-left-color:${KINDS[e.kind][1]}" title="${esc(KINDS[e.kind][0] + ': ' + e.title)}">${esc(e.title)}</div>`).join('')}${es.length > 3 ? `<div class="more">+${es.length - 3} more</div>` : ''}</div>`); }
    const month = first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return pageHead('Calendar', 'Maintenance, calibration, licence and contract dates, visits, gate-pass returns and transfers for the locations you can see.') +
      `<style>.fx-cal{display:grid;grid-template-columns:repeat(7,1fr);gap:6px}.fx-cal .wd{font-size:12px;color:var(--muted);text-align:center;padding:4px 0}.fx-cd{min-height:96px;border:1px solid var(--line);border-radius:10px;padding:6px;background:var(--panel);cursor:pointer;overflow:hidden;transition:border-color .15s}.fx-cd:hover{border-color:var(--green)}.fx-cd.off{background:transparent;border-style:dashed;cursor:default}.fx-cd.now{border-color:var(--green);box-shadow:inset 0 0 0 1px var(--green)}.fx-cd .dn{font-size:12px;font-weight:700;margin-bottom:4px}.fx-cd .ch{font-size:11.5px;border-left:3px solid;padding:1px 5px;margin-bottom:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:var(--row);border-radius:3px}.fx-cd .more{font-size:11px;color:var(--muted)}.fx-lg{display:flex;flex-wrap:wrap;gap:6px}.fx-lg button{display:flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--panel);color:var(--ink);border-radius:999px;padding:4px 10px;font:inherit;font-size:12.5px;cursor:pointer}.fx-lg button.off{opacity:.45}.fx-lg i{width:10px;height:10px;border-radius:3px;display:inline-block}@media(max-width:760px){.fx-cd{min-height:58px}.fx-cd .ch{display:none}}</style>
      <div class="panel"><div class="pb" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn sm" onclick="go('calendar',{m:'${shift(-1)}'})">‹ Previous</button><b style="font-size:18px;min-width:160px;text-align:center">${esc(month)}</b><button class="btn sm" onclick="go('calendar',{m:'${shift(1)}'})">Next ›</button><button class="btn sm" onclick="go('calendar',{})">Today</button><span class="small muted" style="margin-left:auto">${ev.length} item(s)</span></div>
      <div class="pb" style="padding-top:0"><div class="fx-lg">${Object.entries(KINDS).map(([k, [l, c]]) => `<button type="button" class="${calOff.has(k) ? 'off' : ''}" onclick="fxCalToggle('${k}')"><i style="background:${c}"></i>${esc(l)}</button>`).join('')}</div></div>
      <div class="pb"><div class="fx-cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="wd">${d}</div>`).join('')}${cells.join('')}</div></div></div>`;
  };

  /* ================================================================ hooks: buttons on the asset page */
  const baseRender = render;
  render = function () {
    const out = baseRender.apply(this, arguments);
    safe(() => {
      if (ROUTE.m !== 'as-asset') return;
      const a = Q.get('items', ROUTE.p.id), head = document.querySelector('#content .page-h'); if (!a || !head || head.querySelector('.fx-btn')) return;
      let box = head.querySelector('.actions'); if (!box) { box = document.createElement('div'); box.className = 'actions'; head.appendChild(box); }
      if (hasPermission('GATEPASS_REQUEST')) box.insertAdjacentHTML('afterbegin', `<button class="btn fx-btn" onclick="fxGatePass(null,['${a.id}'])">Gate pass</button>`);
      if (canReport()) box.insertAdjacentHTML('afterbegin', `<button class="btn pri fx-btn" onclick="fxReportAsset('${a.id}')">Report a problem</button>`);
    });
    return out;
  };
  window.SPAR_FACILITY = { events, FM };
})();
