/* =====================================================================
   SPAR Workplace – retail supermarket extensions
     1. Staff compliance documents – health / food-handler certificates,
        police reports, training (fire safety, food hygiene, cash handling…)
        per department / designation, with expiry alerts per store
     2. Cashier accountability – till float issue, shift close with cash
        count, variance against the POS report, manager sign-off, recovery
        tracking, repeated-shortage report; final clearance is blocked while
        a cashier has open shifts or unresolved shortages
   Server-side write rules: Security/AccessRules.cs (complianceDocs, cashierShifts).
   ===================================================================== */
'use strict';
(function () {
  const X = window.SPARX;
  const P = { CV: 'COMPLIANCE_VIEW', CM: 'COMPLIANCE_MANAGE', CA: 'COMPLIANCE_ADMIN', KV: 'CASH_VIEW', KM: 'CASH_SHIFT_MANAGE', KS: 'CASH_SIGNOFF' };
  const list = k => (DB[k] || (DB[k] = []));
  const money = v => (Number(v) || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const DENOMS = [5000, 2000, 1000, 500, 100, 50, 20, 10];

  /* ---------------------------------------------------------------- data upgrade */
  const baseMigrate = migrateAll;
  migrateAll = function (d) {
    d = baseMigrate(d);
    [[P.CV, 'View staff compliance documents'], [P.CM, 'Record staff compliance documents'], [P.CA, 'Configure compliance document types']].forEach(([c, n]) => X.ensurePermission(d, c, n, 'Compliance'));
    [[P.KV, 'View cashier shifts'], [P.KM, 'Open and close cashier shifts'], [P.KS, 'Sign off cashier shifts and cash variances']].forEach(([c, n]) => X.ensurePermission(d, c, n, 'Cash'));
    const grants = {
      [P.CV]: ['HR_REG', 'OPS_MGR', 'STORE_MGR', 'STORE_ADMIN', 'REG_MGR', 'HOO', 'SYS_ADMIN'], [P.CM]: ['HR_REG', 'STORE_MGR', 'STORE_ADMIN', 'SYS_ADMIN'], [P.CA]: ['HR_REG', 'SYS_ADMIN'],
      [P.KV]: ['STORE_MGR', 'STORE_ADMIN', 'OPS_MGR', 'REG_MGR', 'HOO', 'SYS_ADMIN'], [P.KM]: ['STORE_MGR', 'STORE_ADMIN', 'SYS_ADMIN'], [P.KS]: ['STORE_MGR', 'SYS_ADMIN'],
    };
    Object.entries(grants).forEach(([perm, roles]) => roles.forEach(r => X.grantPermission(d, r, perm)));
    ['complianceDocTypes', 'complianceDocs', 'tills', 'cashierShifts'].forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
    if (!d.complianceDocTypes.length) d.complianceDocTypes.push(...mk('CDT', [
      ['HEALTH_CERT', 'Health certificate (food handler)', { mandatory: true, validityMonths: 12, warnDays: 30, requiresFile: true, appliesToDepartments: 'OPS,LOG', appliesToDesignations: '' }],
      ['POLICE_REPORT', 'Police clearance report', { mandatory: true, validityMonths: 0, warnDays: 0, requiresFile: true, appliesToDepartments: '', appliesToDesignations: '' }],
      ['FIRE_SAFETY', 'Fire safety training', { mandatory: true, validityMonths: 24, warnDays: 30, requiresFile: false, appliesToDepartments: 'OPS,LOG', appliesToDesignations: '' }],
      ['FOOD_HYGIENE', 'Food hygiene and safety training', { mandatory: true, validityMonths: 12, warnDays: 30, requiresFile: false, appliesToDepartments: 'OPS', appliesToDesignations: '' }],
      ['CASH_HANDLING', 'Cash handling training', { mandatory: true, validityMonths: 0, warnDays: 0, requiresFile: false, appliesToDepartments: '', appliesToDesignations: 'CSH,SUP,AM,SM' }],
      ['FIRST_AID', 'First aid certificate', { mandatory: false, validityMonths: 24, warnDays: 30, requiresFile: true, appliesToDepartments: '', appliesToDesignations: '' }],
      ['DRIVING_LICENCE', 'Driving licence', { mandatory: true, validityMonths: 0, warnDays: 30, requiresFile: true, appliesToDepartments: '', appliesToDesignations: 'DRV' }],
    ]));
    return d;
  };
  CONFIG_META.push(
    {key:'complianceDocTypes',label:'Compliance document types',g:'Compliance',perm:'COMPLIANCE_ADMIN',fields:[B('mandatory','Required for the employees it applies to'),N('validityMonths','Valid for (months; 0 = enter the expiry date)'),N('warnDays','Warn before expiry (days)'),B('requiresFile','A copy of the document must be attached'),T('appliesToDepartments','Departments (codes, comma; blank = all)'),T('appliesToDesignations','Designations (codes, comma; blank = all)')]},
    {key:'tills',label:'Tills and cash points',g:'Cash',perm:'CASH_SIGNOFF',fields:[R('locationId','Location','locations',{req:1}),T('posTerminal','POS terminal / asset tag'),N('defaultFloat','Default opening float (LKR)'),N('varianceTolerance','Variance tolerance (LKR)')]}
  );
  const NAV = ['Store operations'];
  if (!NAV_ORDER.includes(NAV[0])) NAV_ORDER.splice(NAV_ORDER.indexOf('Access') + 1, 0, NAV[0]);
  /* Compliance documents (police report, first aid certificate …) are managed in the HR system (request of 2026-12-04): SPAR Workplace
     no longer shows, checks or warns about them. Records already kept (complianceDocs) are not deleted and remain in the privacy
     (data subject) exports; set this to true to show the screen again. */
  const COMPLIANCE_IN_LIFECYCLE = false;
  window.SPAR_COMPLIANCE_ON = COMPLIANCE_IN_LIFECYCLE;
  if (COMPLIANCE_IN_LIFECYCLE) MODULES.push({ k: 'compliance', l: 'Compliance Documents', i: 'check', p: [P.CV, P.CM], g: 'People' });
  MODULES.push({ k: 'cashier', l: 'Cashier Shifts', i: 'box', p: [P.KV, P.KM, P.KS], g: 'Store operations' });
  sortModules();

  /* =============================================================== 1. COMPLIANCE */
  const inList = (csv, code) => !String(csv || '').trim() || String(csv).split(',').map(s => s.trim().toUpperCase()).includes(String(code || '').toUpperCase());
  function typesFor(er) {
    const dep = (byId('departments', er.departmentId) || {}).code, des = (byId('designations', er.designationId) || {}).code;
    return activeList('complianceDocTypes', t => inList(t.appliesToDepartments, dep) && inList(t.appliesToDesignations, des));
  }
  const docOf = (masterId, typeId) => list('complianceDocs').filter(d => d.employeeMasterId === masterId && d.docTypeId === typeId && d.status === 'ACTIVE').sort((a, b) => String(b.issueDate).localeCompare(String(a.issueDate)))[0];
  function stateOf(type, doc) {
    if (!doc) return type.mandatory ? 'MISSING' : 'NONE';
    if (!doc.expiryDate) return 'VALID';
    if (doc.expiryDate < today()) return 'EXPIRED';
    if (doc.expiryDate <= addDays(today(), Number(type.warnDays) || 30)) return 'EXPIRING';
    return 'VALID';
  }
  function complianceRows(locId) {
    return scopedEmployments(true).filter(er => !locId || er.locationId === locId).map(er => {
      const types = typesFor(er);
      const cells = types.map(t => { const doc = docOf(er.employeeMasterId, t.id); return { t, doc, s: stateOf(t, doc) }; });
      return { er, m: byId('employeeMasters', er.employeeMasterId), cells, problems: cells.filter(c => ['MISSING', 'EXPIRED', 'EXPIRING'].includes(c.s)).length };
    }).filter(r => r.m);
  }
  function chip(c, er) {
    const map = { VALID: ['green', '✓ ' + (c.doc && c.doc.expiryDate ? 'to ' + fd(c.doc.expiryDate) : 'held')], EXPIRING: ['amber', '! expires ' + fd(c.doc && c.doc.expiryDate)], EXPIRED: ['red', '✗ expired ' + fd(c.doc && c.doc.expiryDate)], MISSING: ['red', '✗ missing'], NONE: ['', '— none'] };
    const [tone, text] = map[c.s];
    return `<button class="badge ${tone ? 'b-' + tone : ''}" style="cursor:pointer;border:0" title="${esc(c.t.name)}" onclick="event.stopPropagation();compRecord('${er.id}','${c.t.id}')">${esc(text)}</button>`;
  }
  VIEWS.compliance = function () {
    const locs = activeList('locations', l => canAccessLocation(l.id)), loc = ROUTE.p.loc || '', only = !!ROUTE.p.issues;
    const all = complianceRows(loc), rows = only ? all.filter(r => r.problems) : all;
    const cnt = s => all.reduce((n, r) => n + r.cells.filter(c => c.s === s).length, 0);
    const types = activeList('complianceDocTypes');
    const card = (n, l, tone) => `<div class="card ${tone}" style="cursor:default"><div class="n">${n}</div><div class="l">${l}</div></div>`;
    return pageHead('Compliance documents', 'Health and food-handler certificates, police reports and training records for every employee who needs them. Document types and who they apply to are set in Configuration › Compliance document types.') + scopeNote() +
      `<div class="cards">${card(all.filter(r => !r.problems).length + ' / ' + all.length, 'Employees fully compliant', 'good')}${card(cnt('MISSING'), 'Required documents missing', cnt('MISSING') ? 'bad' : 'good')}${card(cnt('EXPIRED'), 'Expired', cnt('EXPIRED') ? 'bad' : 'good')}${card(cnt('EXPIRING'), 'Expiring soon', cnt('EXPIRING') ? 'warn' : 'good')}</div>
      <div class="panel"><div class="t-tools"><select class="inp" style="max-width:260px" aria-label="Location" onchange="go('compliance',{loc:this.value,issues:${only ? 1 : 0}})"><option value="">All my locations</option>${locs.map(l => `<option value="${l.id}" ${l.id === loc ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>
      <label class="chk"><input type="checkbox" ${only ? 'checked' : ''} onchange="go('compliance',{loc:'${loc}',issues:this.checked?1:0})"> Only employees with problems</label></div>
      ${table([
        { h: 'Employee', f: r => `<b>${esc(r.er.employeeId)}</b> ${esc(r.m.fullName)}<div class="small muted">${esc(nm('designations', r.er.designationId))}</div>` },
        { h: 'Location', f: r => esc(nm('locations', r.er.locationId)) },
      ].concat(types.map(t => ({ h: t.name, f: r => { const c = r.cells.find(x => x.t.id === t.id); return c ? chip(c, r.er) : '<span class="small muted">n/a</span>'; } }))), rows, { empty: 'No employees in this view.', onRow: r => `go('emp360',{id:'${r.m.id}'})` })}</div>`;
  };
  window.compRecord = function (employmentId, typeId) {
    const er = byId('employments', employmentId), t = byId('complianceDocTypes', typeId); if (!er || !t) return;
    const m = byId('employeeMasters', er.employeeMasterId), cur = docOf(m.id, t.id), can = hasPermission(P.CM);
    const hist = list('complianceDocs').filter(d => d.employeeMasterId === m.id && d.docTypeId === t.id).sort((a, b) => String(b.issueDate).localeCompare(String(a.issueDate)));
    const months = Number(t.validityMonths) || 0;
    const body = `<p style="margin-top:0"><b>${esc(m.fullName)}</b> (${esc(er.employeeId)}, ${esc(nm('locations', er.locationId))}) – <b>${esc(t.name)}</b>${t.mandatory ? ' ' + badge('Required', 'amber') : ''}${months ? ` · valid for ${months} months` : ''}</p>
      ${hist.length ? `<div class="panel"><h3>Documents on record</h3>${table([{ h: 'Number', f: d => esc(d.docNumber || '—') }, { h: 'Issued', f: d => fd(d.issueDate) }, { h: 'Expires', f: d => fd(d.expiryDate) }, { h: 'Verified', f: d => d.verified ? badge('Original seen', 'green') : '—' }, { h: 'Copy', f: d => d.fileId ? `<a href="${esc(FileService.url(d.fileId))}" target="_blank" rel="noopener">Open</a>` : '—' }, { h: 'Status', f: d => d.status === 'ACTIVE' ? badge('Current', 'green') : badge('Replaced', '') }], hist, { noTools: 1 })}</div>` : ''}
      ${can ? `<div class="fset"><legend>Record ${cur ? 'a new / renewed' : 'the'} document</legend><div class="fgrid">
        <div><label class="f" for="cdNo">Document / certificate number</label><input class="inp" id="cdNo"></div>
        <div><label class="f" for="cdBy">Issued by (clinic, police station, trainer…)</label><input class="inp" id="cdBy"></div>
        <div><label class="f" for="cdIss">Issue date <span class="req">*</span></label><input class="inp" type="date" id="cdIss" value="${today()}"></div>
        <div><label class="f" for="cdExp">Expiry date${months || t.code === 'DRIVING_LICENCE' ? ' <span class="req">*</span>' : ''}</label><input class="inp" type="date" id="cdExp" value="${months ? addMonths(today(), months) : ''}"></div>
        <div class="full"><label class="f" for="cdFile">Copy of the document (photo or PDF)${t.requiresFile ? ' <span class="req">*</span>' : ''}</label><input class="inp" type="file" id="cdFile" accept="image/*,application/pdf"></div>
        <div class="full"><label class="chk"><input type="checkbox" id="cdVer"> I have seen the original document</label></div>
        <div class="full"><label class="f" for="cdNotes">Notes</label><textarea class="inp" id="cdNotes"></textarea></div></div></div>` : ''}`;
    const ov = openModal('Compliance document', body, can ? [{ label: 'Cancel' }, { label: 'Save document', cls: 'pri', onClick: o => { saveDoc(o, er, m, t); return false; } }] : [{ label: 'Close' }], 'wide');
    const iss = $('#cdIss', ov), exp = $('#cdExp', ov);
    if (iss && months) iss.addEventListener('change', () => { if (iss.value) exp.value = addMonths(iss.value, months); });
  };
  // valid for n months: the day before the same date n months later (UTC throughout, like the application's today())
  function addMonths(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }
  async function saveDoc(ov, er, m, t) {
    try {
      const v = { docNumber: $('#cdNo', ov).value.trim(), issuedBy: $('#cdBy', ov).value.trim(), issueDate: $('#cdIss', ov).value, expiryDate: $('#cdExp', ov).value, verified: $('#cdVer', ov).checked, notes: $('#cdNotes', ov).value.trim() };
      const f = $('#cdFile', ov).files;
      if (!v.issueDate) throw new Error('Enter the issue date.');
      if (v.issueDate > today()) throw new Error('The issue date cannot be in the future.');
      if ((Number(t.validityMonths) || t.code === 'DRIVING_LICENCE') && !v.expiryDate) throw new Error('Enter the expiry date.');
      if (v.expiryDate && v.expiryDate < v.issueDate) throw new Error('The expiry date is before the issue date.');
      if (t.requiresFile && !f.length) throw new Error('Attach a copy of the document.');
      let fileId = '';
      if (f.length) { const prepared = await FileService.prepare(f, 'ATC-OTHER'); fileId = FileService.storeLocal(prepared[0]); }
      list('complianceDocs').filter(d => d.employeeMasterId === m.id && d.docTypeId === t.id && d.status === 'ACTIVE').forEach(d => { d.status = 'SUPERSEDED'; stamp(d); });
      const doc = stamp(Object.assign({ id: uid('CDO'), employeeMasterId: m.id, employmentId: er.id, locationId: er.locationId, docTypeId: t.id, fileId, status: 'ACTIVE' }, v, v.verified ? { verifiedBy: CU.id, verifiedDate: nowIso() } : {}), true);
      list('complianceDocs').push(doc);
      audit('COMPLIANCE_DOC_RECORDED', 'ComplianceDoc', doc.id, `${er.employeeId} ${m.fullName} – ${t.name}${v.expiryDate ? ' (expires ' + v.expiryDate + ')' : ''}`, er.locationId);
      closeModal(ov.id); commit('Document recorded.');
    } catch (e) { toast(e.message, 'err'); }
  }
  function complianceSummary() {
    const rows = complianceRows('');
    const n = s => rows.reduce((k, r) => k + r.cells.filter(c => c.s === s).length, 0);
    return { missing: n('MISSING'), expired: n('EXPIRED'), expiring: n('EXPIRING') };
  }

  /* =============================================================== 2. CASHIER SHIFTS */
  const shifts = () => list('cashierShifts').filter(s => canAccessLocation(s.locationId));
  const tillOf = s => byId('tills', s.tillId) || {};
  const tolerance = s => Number(tillOf(s).varianceTolerance) || 100;
  const cashierName = s => { const er = byId('employments', s.employmentId); return er ? er.employeeId + ' ' + empName(er) : '—'; };
  const shiftTone = { OPEN: 'blue', CLOSED: 'amber', SIGNED_OFF: 'green' };
  const shiftLabel = { OPEN: 'Open', CLOSED: 'Awaiting sign-off', SIGNED_OFF: 'Signed off' };
  const varBadge = s => s.variance == null ? '—' : Math.abs(s.variance) < 0.005 ? badge('Balanced', 'green') : badge((s.variance < 0 ? 'Short ' : 'Over ') + money(Math.abs(s.variance)), Math.abs(s.variance) > tolerance(s) ? 'red' : 'amber');

  VIEWS.cashier = function () {
    const t = ROUTE.p.t || 'open', loc = ROUTE.p.loc || '';
    const all = shifts().filter(s => !loc || s.locationId === loc);
    const locs = activeList('locations', l => canAccessLocation(l.id) && l.isOperational);
    const tabs = [['open', 'Open shifts', all.filter(s => s.status === 'OPEN').length], ['signoff', 'Awaiting sign-off', all.filter(s => s.status === 'CLOSED').length], ['history', 'History', 0], ['recovery', 'Recoveries', all.filter(s => s.recoveryStatus === 'OPEN').length], ['variances', 'Cashier variances', 0]];
    const head = pageHead('Cashier shifts', 'Till floats, cash counts and variances against the POS report, with store manager sign-off. Tills are set up in Configuration › Tills and cash points.',
      hasPermission(P.KM) ? `<button class="btn pri" onclick="cashOpen()">${ic('plus')}Open a shift</button>` : '') + scopeNote() +
      `<div class="t-tools" style="border:0;padding:0 0 10px"><select class="inp" style="max-width:260px" aria-label="Location" onchange="go('cashier',{t:'${t}',loc:this.value})"><option value="">All my stores</option>${locs.map(l => `<option value="${l.id}" ${l.id === loc ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>` +
      `<div class="tabs" role="tablist">${tabs.map(([k, l, n]) => `<button class="tab" role="tab" aria-selected="${k === t}" onclick="go('cashier',{t:'${k}',loc:'${loc}'})">${l}${n ? ` <span class="badge b-amber">${n}</span>` : ''}</button>`).join('')}</div>`;
    const cols = [
      { h: 'Shift', f: s => `<b>${esc(s.shiftNo)}</b><div class="small muted">${esc(tillOf(s).name || '')}</div>` },
      { h: 'Store', f: s => esc(nm('locations', s.locationId)) },
      { h: 'Cashier', f: s => esc(cashierName(s)) + (s.posUsername ? `<div class="small muted mono">${esc(s.posUsername)}</div>` : '') },
      { h: 'Opened', f: s => fdt(s.openedAt) },
      { h: 'Float (LKR)', num: 1, f: s => money(s.openingFloat) },
    ];
    if (t === 'open') {
      if (!tillsAny()) return head + `<div class="alert warn">No tills are set up yet. Add them in <button class="btn link" onclick="go('config',{c:'tills'})">Configuration › Tills and cash points</button>.</div>`;
      return head + `<div class="panel">${table(cols.concat([{ h: 'Open for', f: s => { const h = (Date.now() - new Date(s.openedAt)) / 36e5; return h > 14 ? badge(Math.floor(h) + ' h', 'red') : Math.floor(h) + ' h'; } }, { h: '', f: s => hasPermission(P.KM) ? `<button class="btn sm pri" onclick="event.stopPropagation();cashClose('${s.id}')">Close and count</button>` : '' }]), all.filter(s => s.status === 'OPEN'), { empty: 'No open shifts.', onRow: s => `cashView('${s.id}')` })}</div>`;
    }
    if (t === 'signoff') return head + `<div class="panel">${table(cols.concat([{ h: 'Closed', f: s => fdt(s.closedAt) }, { h: 'Variance', f: s => varBadge(s) }, { h: '', f: s => hasPermission(P.KS) ? `<button class="btn sm pri" onclick="event.stopPropagation();cashSignOff('${s.id}')">Sign off</button>` : '' }]), all.filter(s => s.status === 'CLOSED'), { empty: 'Nothing is waiting for sign-off.', onRow: s => `cashView('${s.id}')` })}</div>`;
    if (t === 'recovery') return head + `<div class="panel">${table(cols.concat([{ h: 'Variance', f: s => varBadge(s) }, { h: 'Decision', f: s => esc(outcomeName(s.outcome)) + (s.recoveryAmount ? ' – LKR ' + money(s.recoveryAmount) : '') }, { h: '', f: s => hasPermission(P.KS) ? `<button class="btn sm" onclick="event.stopPropagation();cashResolve('${s.id}')">Mark resolved</button>` : '' }]), all.filter(s => s.recoveryStatus === 'OPEN'), { empty: 'No open recoveries.', onRow: s => `cashView('${s.id}')` })}</div>`;
    if (t === 'variances') return head + variancesTab(all);
    return head + `<div class="panel">${table(cols.concat([{ h: 'Status', f: s => badge(shiftLabel[s.status], shiftTone[s.status]) }, { h: 'Variance', f: s => varBadge(s) }]), all.slice().sort((a, b) => String(b.openedAt).localeCompare(String(a.openedAt))), { empty: 'No shifts yet.', onRow: s => `cashView('${s.id}')` })}</div>`;
  };
  const tillsAny = () => activeList('tills', x => canAccessLocation(x.locationId)).length > 0;
  const OUTCOMES = [['ACCEPTED', 'Balanced / within tolerance – accepted'], ['WRITE_OFF', 'Variance accepted and written off'], ['RECOVER', 'Shortage to be recovered from the cashier'], ['INVESTIGATE', 'Under investigation']];
  const outcomeName = c => (OUTCOMES.find(o => o[0] === c) || ['', c || '—'])[1];

  function variancesTab(all) {
    const since = addDays(today(), -90), d30 = addDays(today(), -30);
    const by = {};
    all.filter(s => s.status !== 'OPEN' && s.variance != null && String(s.openedAt).slice(0, 10) >= since).forEach(s => {
      const r = by[s.employmentId] || (by[s.employmentId] = { s, n: 0, short: 0, over: 0, beyond: 0, recent: 0 });
      r.n++; if (s.variance < 0) r.short += -s.variance; else r.over += s.variance;
      if (Math.abs(s.variance) > tolerance(s)) { r.beyond++; if (s.variance < 0 && String(s.openedAt).slice(0, 10) >= d30) r.recent++; }
    });
    const rows = Object.values(by).sort((a, b) => b.short - a.short);
    return `<p class="muted">Last 90 days. “Repeated shortages” = three or more shortages beyond tolerance in the last 30 days.</p><div class="panel">${table([
      { h: 'Cashier', f: r => esc(cashierName(r.s)) + (r.recent >= 3 ? ' ' + badge('Repeated shortages', 'red') : '') },
      { h: 'Store', f: r => esc(nm('locations', r.s.locationId)) }, { h: 'Shifts', num: 1, f: r => r.n },
      { h: 'Total short (LKR)', num: 1, f: r => money(r.short) }, { h: 'Total over (LKR)', num: 1, f: r => money(r.over) }, { h: 'Beyond tolerance', num: 1, f: r => r.beyond },
    ], rows, { empty: 'No closed shifts in the last 90 days.' })}</div>`;
  }

  window.cashOpen = function () {
    if (!hasPermission(P.KM)) return toast('You cannot open shifts.', 'err');
    const locs = activeList('locations', l => canAccessLocation(l.id) && l.isOperational && activeList('tills', x => x.locationId === l.id).length);
    if (!locs.length) return toast('No tills are set up for your stores yet (Configuration › Tills and cash points).', 'warn');
    const ov = openModal('Open a cashier shift', `<div class="fgrid">
      <div><label class="f" for="csL">Store <span class="req">*</span></label><select class="inp" id="csL">${locs.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></div>
      <div><label class="f" for="csT">Till <span class="req">*</span></label><select class="inp" id="csT"></select></div>
      <div><label class="f" for="csC">Cashier <span class="req">*</span></label><select class="inp" id="csC"></select></div>
      <div><label class="f" for="csP">POS login</label><input class="inp mono" id="csP" readonly></div>
      <div><label class="f" for="csF">Opening float (LKR) <span class="req">*</span></label><input class="inp" type="number" min="0" step="0.01" id="csF"></div>
      <div class="full"><label class="f" for="csN">Notes</label><input class="inp" id="csN"></div></div>
      <p class="small muted">Count the float together with the cashier before handing it over.</p>`,
      [{ label: 'Cancel' }, { label: 'Open shift', cls: 'pri', onClick: o => {
        const locationId = $('#csL', o).value, tillId = $('#csT', o).value, employmentId = $('#csC', o).value, fl = Number($('#csF', o).value);
        if (!tillId) throw new Error('Choose a till that is not already open.');
        if (!employmentId) throw new Error('Choose the cashier.');
        if (!(fl >= 0) || $('#csF', o).value === '') throw new Error('Enter the opening float.');
        if (list('cashierShifts').some(s => s.status === 'OPEN' && s.tillId === tillId)) throw new Error('This till already has an open shift.');
        if (list('cashierShifts').some(s => s.status === 'OPEN' && s.employmentId === employmentId)) throw new Error('This cashier already has an open shift.');
        const acc = posAccount(employmentId);
        const s = stamp({ id: uid('CSH'), shiftNo: nextNo('CSHIFT', 'SHIFT', 5), locationId, tillId, employmentId, posAccountId: acc ? acc.id : '', posUsername: acc ? acc.username : '', openedAt: nowIso(), openedBy: CU.id, openingFloat: fl, notes: $('#csN', o).value.trim(), status: 'OPEN' }, true);
        list('cashierShifts').push(s);
        audit('CASH_SHIFT_OPENED', 'CashierShift', s.id, `${s.shiftNo} ${tillOf(s).name} – ${cashierName(s)}, float LKR ${money(fl)}`, locationId);
        commit(`Shift ${s.shiftNo} opened.`);
      } }]);
    const fill = () => {
      const l = $('#csL', ov).value;
      const tills = activeList('tills', x => x.locationId === l && !list('cashierShifts').some(s => s.status === 'OPEN' && s.tillId === x.id));
      $('#csT', ov).innerHTML = tills.map(x => `<option value="${x.id}" data-float="${Number(x.defaultFloat) || 0}">${esc(x.name)}${x.posTerminal ? ' (' + esc(x.posTerminal) + ')' : ''}</option>`).join('') || '<option value="">All tills at this store are open</option>';
      const emps = DB.employments.filter(e => e.locationId === l && isActiveEmployment(e) && !list('cashierShifts').some(s => s.status === 'OPEN' && s.employmentId === e.id));
      emps.sort((a, b) => (posAccount(b.id) ? 1 : 0) - (posAccount(a.id) ? 1 : 0) || empName(a).localeCompare(empName(b)));
      $('#csC', ov).innerHTML = '<option value="">Select…</option>' + emps.map(e => `<option value="${e.id}">${esc(e.employeeId + ' ' + empName(e))}${posAccount(e.id) ? '' : ' – no POS login'}</option>`).join('');
      setFloat(); setPos();
    };
    const setFloat = () => { const o = $('#csT', ov).selectedOptions[0]; $('#csF', ov).value = o && o.dataset.float ? o.dataset.float : ''; };
    const setPos = () => { const a = posAccount($('#csC', ov).value); $('#csP', ov).value = a ? a.username : ''; };
    $('#csL', ov).addEventListener('change', fill); $('#csT', ov).addEventListener('change', setFloat); $('#csC', ov).addEventListener('change', setPos);
    fill();
  };
  function posAccount(employmentId) {
    const pos = byCode('accountTypes', 'POS_LOGIN'), active = byCode('accountStatuses', 'ACTIVE');
    return employmentId ? DB.accounts.find(a => a.employmentId === employmentId && (!pos || a.accountTypeId === pos.id) && (!active || a.accountStatusId === active.id)) : null;
  }

  window.cashClose = function (id) {
    const s = list('cashierShifts').find(x => x.id === id); if (!s || s.status !== 'OPEN') return;
    const tol = tolerance(s);
    const ov = openModal('Close shift ' + s.shiftNo, `<p style="margin-top:0"><b>${esc(cashierName(s))}</b> · ${esc(tillOf(s).name || '')} · opened ${fdt(s.openedAt)} · float LKR ${money(s.openingFloat)}</p>
      <div class="grid2"><div class="fset"><legend>Cash counted in the drawer</legend><div class="fgrid">${DENOMS.map(d => `<div><label class="f" for="cd${d}">LKR ${d.toLocaleString()} notes / coins (count)</label><input class="inp" type="number" min="0" step="1" id="cd${d}" data-den="${d}"></div>`).join('')}
        <div><label class="f" for="cdCoins">Other coins (amount, LKR)</label><input class="inp" type="number" min="0" step="0.01" id="cdCoins"></div></div></div>
      <div><div class="fset"><legend>From the POS report</legend>
        <label class="f" for="cxSales">Cash sales <span class="req">*</span></label><input class="inp" type="number" min="0" step="0.01" id="cxSales">
        <label class="f" for="cxDrops" style="margin-top:8px">Cash pickups / safe drops during the shift</label><input class="inp" type="number" min="0" step="0.01" id="cxDrops" value="0">
        <label class="f" for="cxCard" style="margin-top:8px">Card and other payments (for the record)</label><input class="inp" type="number" min="0" step="0.01" id="cxCard"></div>
        <dl class="kv" style="font-size:14px"><dt>Expected in drawer</dt><dd id="cxExp">—</dd><dt>Counted</dt><dd id="cxCnt">—</dd><dt>Variance</dt><dd id="cxVar">—</dd></dl>
        <div class="help">Tolerance for this till: LKR ${money(tol)}. A larger variance needs an explanation.</div>
        <label class="f" for="cxWhy" style="margin-top:8px">Explanation of the variance</label><textarea class="inp" id="cxWhy"></textarea></div></div>`,
      [{ label: 'Cancel' }, { label: 'Close shift', cls: 'pri', onClick: o => {
        const c = calc(o);
        if ($('#cxSales', o).value === '') throw new Error('Enter the cash sales from the POS report.');
        if (Math.abs(c.variance) > tol && !$('#cxWhy', o).value.trim()) throw new Error(`The drawer is ${c.variance < 0 ? 'short' : 'over'} by LKR ${money(Math.abs(c.variance))}, beyond the tolerance of LKR ${money(tol)}. Explain the variance.`);
        Object.assign(s, { status: 'CLOSED', closedAt: nowIso(), closedBy: CU.id, denominations: c.den, countedCash: c.counted, cashSales: c.sales, pickups: c.drops, cardSales: Number($('#cxCard', o).value) || 0, expectedCash: c.expected, variance: c.variance, varianceReason: $('#cxWhy', o).value.trim() }); stamp(s);
        audit('CASH_SHIFT_CLOSED', 'CashierShift', s.id, `${s.shiftNo} counted LKR ${money(c.counted)}, expected LKR ${money(c.expected)}, variance LKR ${money(c.variance)}`, s.locationId);
        if (Math.abs(c.variance) > tol) X.notifyUsers(DB.users.filter(u => u.status === 'ACTIVE' && hasPermission(P.KS, u.id) && canAccessLocation(s.locationId, u.id)).map(u => u.id), 'Cash variance: ' + s.shiftNo, `${cashierName(s)} at ${nm('locations', s.locationId)}: ${c.variance < 0 ? 'short' : 'over'} LKR ${money(Math.abs(c.variance))}. Please sign off the shift.`, { m: 'cashier', p: { t: 'signoff' } }, 'CASH_VARIANCE');
        commit(`Shift ${s.shiftNo} closed – ${Math.abs(c.variance) < 0.005 ? 'balanced' : (c.variance < 0 ? 'short' : 'over') + ' LKR ' + money(Math.abs(c.variance))}.`);
      } }], 'wide');
    const upd = () => { const c = calc(ov); $('#cxExp', ov).textContent = 'LKR ' + money(c.expected); $('#cxCnt', ov).textContent = 'LKR ' + money(c.counted); const el = $('#cxVar', ov); el.textContent = Math.abs(c.variance) < 0.005 ? 'Balanced' : (c.variance < 0 ? 'Short ' : 'Over ') + 'LKR ' + money(Math.abs(c.variance)); el.style.color = Math.abs(c.variance) > tol ? 'var(--red)' : Math.abs(c.variance) < 0.005 ? 'var(--green)' : 'var(--amber)'; el.style.fontWeight = '700'; };
    ov.addEventListener('input', upd); upd();
    function calc(o) {
      const den = {}; let counted = 0;
      DENOMS.forEach(d => { const n = Math.max(0, Math.floor(Number($('#cd' + d, o).value) || 0)); if (n) den[d] = n; counted += n * d; });
      const coins = Math.max(0, Number($('#cdCoins', o).value) || 0); if (coins) den.coins = coins; counted += coins;
      const sales = Number($('#cxSales', o).value) || 0, drops = Number($('#cxDrops', o).value) || 0;
      const expected = (Number(s.openingFloat) || 0) + sales - drops;
      return { den, counted: Math.round(counted * 100) / 100, sales, drops, expected: Math.round(expected * 100) / 100, variance: Math.round((counted - expected) * 100) / 100 };
    }
  };

  window.cashSignOff = function (id) {
    const s = list('cashierShifts').find(x => x.id === id); if (!s || s.status !== 'CLOSED') return;
    if (!hasPermission(P.KS)) return toast('Only a store manager can sign off.', 'err');
    const er = byId('employments', s.employmentId);
    if (er && DB.users.some(u => u.id === CU.id && u.employeeMasterId === er.employeeMasterId)) return toast('You cannot sign off your own cashier shift.', 'err');
    const tol = tolerance(s), beyond = Math.abs(s.variance) > tol;
    openModal('Sign off shift ' + s.shiftNo, shiftDetails(s) + `<div class="fgrid" style="margin-top:12px">
      <div class="full"><label class="f" for="soO">Decision <span class="req">*</span></label><select class="inp" id="soO">${OUTCOMES.filter(o => beyond ? o[0] !== 'ACCEPTED' : true).map(o => `<option value="${o[0]}">${o[1]}</option>`).join('')}</select></div>
      <div><label class="f" for="soA">Amount to recover (LKR)</label><input class="inp" type="number" min="0" step="0.01" id="soA" value="${s.variance < 0 ? Math.abs(s.variance).toFixed(2) : '0'}"></div>
      <div class="full"><label class="f" for="soC">Comment${beyond ? ' <span class="req">*</span>' : ''}</label><textarea class="inp" id="soC"></textarea></div></div>`,
      [{ label: 'Cancel' }, { label: 'Sign off', cls: 'pri', onClick: o => {
        const outcome = $('#soO', o).value, comment = $('#soC', o).value.trim(), amt = Number($('#soA', o).value) || 0;
        if (beyond && !comment) throw new Error('Add a comment for a variance beyond tolerance.');
        if (outcome === 'RECOVER' && !(amt > 0)) throw new Error('Enter the amount to recover.');
        Object.assign(s, { status: 'SIGNED_OFF', signedOffBy: CU.id, signedOffAt: nowIso(), outcome, signOffComment: comment, recoveryAmount: outcome === 'RECOVER' ? amt : 0, recoveryStatus: ['RECOVER', 'INVESTIGATE'].includes(outcome) ? 'OPEN' : '' }); stamp(s);
        audit('CASH_SHIFT_SIGNED_OFF', 'CashierShift', s.id, `${s.shiftNo} – ${outcomeName(outcome)}${comment ? ': ' + comment : ''}`, s.locationId);
        commit(`Shift ${s.shiftNo} signed off.`);
      } }], 'wide');
  };
  window.cashResolve = function (id) {
    const s = list('cashierShifts').find(x => x.id === id); if (!s || s.recoveryStatus !== 'OPEN') return;
    confirmDlg(`Mark the ${s.outcome === 'RECOVER' ? 'recovery of LKR ' + money(s.recoveryAmount) : 'investigation'} for shift <b>${esc(s.shiftNo)}</b> (${esc(cashierName(s))}) as resolved?`, note => {
      Object.assign(s, { recoveryStatus: 'RESOLVED', resolvedBy: CU.id, resolvedAt: nowIso(), resolutionNote: note }); stamp(s);
      audit('CASH_RECOVERY_RESOLVED', 'CashierShift', s.id, s.shiftNo + ' – ' + note, s.locationId);
      commit('Marked as resolved.');
    }, { reason: 'How was it resolved?', yes: 'Mark resolved' });
  };
  function shiftDetails(s) {
    const den = s.denominations || {};
    return `<dl class="kv"><dt>Cashier</dt><dd>${esc(cashierName(s))}${s.posUsername ? ` (POS <span class="mono">${esc(s.posUsername)}</span>)` : ''}</dd><dt>Store / till</dt><dd>${esc(nm('locations', s.locationId))} · ${esc(tillOf(s).name || '')}</dd>
      <dt>Opened</dt><dd>${fdt(s.openedAt)} by ${esc(userName(s.openedBy))}</dd><dt>Opening float</dt><dd>LKR ${money(s.openingFloat)}</dd>
      ${s.closedAt ? `<dt>Closed</dt><dd>${fdt(s.closedAt)} by ${esc(userName(s.closedBy))}</dd><dt>Cash sales (POS)</dt><dd>LKR ${money(s.cashSales)}</dd><dt>Pickups / safe drops</dt><dd>LKR ${money(s.pickups)}</dd>
      <dt>Expected in drawer</dt><dd>LKR ${money(s.expectedCash)}</dd><dt>Counted</dt><dd>LKR ${money(s.countedCash)} <span class="small muted">(${Object.entries(den).map(([k, v]) => k === 'coins' ? 'coins ' + money(v) : v + ' × ' + Number(k).toLocaleString()).join(', ') || '—'})</span></dd>
      <dt>Variance</dt><dd>${varBadge(s)} <span class="small muted">tolerance LKR ${money(tolerance(s))}</span></dd>${s.varianceReason ? `<dt>Explanation</dt><dd>${esc(s.varianceReason)}</dd>` : ''}` : ''}
      ${s.signedOffAt ? `<dt>Signed off</dt><dd>${fdt(s.signedOffAt)} by ${esc(userName(s.signedOffBy))} – ${esc(outcomeName(s.outcome))}${s.signOffComment ? ': ' + esc(s.signOffComment) : ''}</dd>` : ''}
      ${s.recoveryStatus ? `<dt>Recovery</dt><dd>${badge(s.recoveryStatus === 'OPEN' ? 'Open' : 'Resolved', s.recoveryStatus === 'OPEN' ? 'red' : 'green')}${s.recoveryAmount ? ' LKR ' + money(s.recoveryAmount) : ''}${s.resolutionNote ? ' – ' + esc(s.resolutionNote) : ''}</dd>` : ''}</dl>`;
  }
  window.cashView = function (id) { const s = list('cashierShifts').find(x => x.id === id); if (s) openModal('Shift ' + s.shiftNo, shiftDetails(s), [{ label: 'Close' }], 'wide'); };

  /* final clearance is blocked while cash is outstanding */
  const baseFinalise = finaliseClearance;
  finaliseClearance = function (s) {
    const open = list('cashierShifts').filter(x => x.employmentId === s.employmentId && (x.status !== 'SIGNED_OFF' || x.recoveryStatus === 'OPEN'));
    if (open.length) throw new Error(`Final clearance is blocked: ${open.length} cashier shift(s) are open, awaiting sign-off or have an unresolved shortage (${open.map(x => x.shiftNo).join(', ')}). Resolve them in Cashier Shifts first.`);
    return baseFinalise.apply(this, arguments);
  };

  /* =============================================================== Employee 360 and dashboard */
  const baseEmp360 = VIEWS.emp360;
  VIEWS.emp360 = function () {
    let html = baseEmp360.apply(this, arguments);
    const m = ROUTE.p.id && byId('employeeMasters', ROUTE.p.id); if (!m) return html;
    const er = currentEmployment(m.id);
    if (COMPLIANCE_IN_LIFECYCLE && er && hasPermission(P.CV)) {
      const cells = typesFor(er).map(t => { const doc = docOf(m.id, t.id); return { t, doc, s: stateOf(t, doc) }; });
      html += `<div class="panel"><h3>Compliance documents</h3>${cells.length ? `<div class="pb" style="display:flex;flex-wrap:wrap;gap:8px">${cells.map(c => `<span><span class="small muted">${esc(c.t.name)}:</span> ${chip(c, er)}</span>`).join('')}</div>` : '<div class="pb small muted">No document types apply to this employee.</div>'}</div>`;
    }
    if (er && hasPermission(P.KV)) {
      const mine = list('cashierShifts').filter(s => DB.employments.some(e => e.employeeMasterId === m.id && e.id === s.employmentId));
      if (mine.length) {
        const short = mine.filter(s => s.variance < 0).reduce((n, s) => n - s.variance, 0), openRec = mine.filter(s => s.recoveryStatus === 'OPEN');
        html += `<div class="panel"><h3>Cashier shifts</h3><div class="pb">${mine.length} shift(s) · total shortages LKR ${money(short)}${openRec.length ? ' · ' + badge(openRec.length + ' open recovery', 'red') : ''} · <button class="btn link" onclick="go('cashier',{t:'history'})">Open Cashier Shifts</button></div></div>`;
      }
    }
    return html;
  };
  const baseDash = VIEWS.dashboard;
  VIEWS.dashboard = function () {
    let html = baseDash.apply(this, arguments);
    const alerts = [];
    if (COMPLIANCE_IN_LIFECYCLE && hasPermission(P.CV)) {
      const c = complianceSummary();
      if (c.missing || c.expired || c.expiring) alerts.push(`<div class="alert ${c.missing || c.expired ? 'err' : 'warn'}"><b>Compliance documents:</b> ${c.missing} missing, ${c.expired} expired, ${c.expiring} expiring soon at your stores. <button class="btn link" onclick="go('compliance',{issues:1})">Review</button></div>`);
    }
    if (hasPermission(P.KV)) {
      const sh = shifts(), waiting = sh.filter(s => s.status === 'CLOSED').length, stale = sh.filter(s => s.status === 'OPEN' && (Date.now() - new Date(s.openedAt)) / 36e5 > 14).length, rec = sh.filter(s => s.recoveryStatus === 'OPEN').length;
      if (waiting || stale || rec) alerts.push(`<div class="alert warn"><b>Cashier shifts:</b> ${waiting} awaiting sign-off, ${stale} open for more than 14 hours, ${rec} unresolved recoveries. <button class="btn link" onclick="go('cashier',{t:'${waiting ? 'signoff' : stale ? 'open' : 'recovery'}'})">Open</button></div>`);
    }
    if (!alerts.length) return html;
    const box = document.createElement('div'); box.innerHTML = html;
    let anchor = box.querySelector('.page-h');
    if (anchor && anchor.nextElementSibling && anchor.nextElementSibling.classList.contains('scope-bar')) anchor = anchor.nextElementSibling;
    const holder = document.createElement('div'); holder.innerHTML = alerts.join('');
    if (anchor) anchor.after(...holder.childNodes); else box.prepend(...holder.childNodes);
    return box.innerHTML;
  };
})();
