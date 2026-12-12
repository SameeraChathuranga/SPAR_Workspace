/* =====================================================================
   SPAR Workplace – service management to international practice
   (ITIL 4 practices, ISO/IEC 20000-1 service management, IAS 16)
     1. Service catalogue – what IT offers, what to expect, one-click request
     2. Change enablement – standard / normal / emergency changes, risk
        assessment, CAB votes, change calendar, freeze windows, conflicts,
        post-implementation review
     3. Service level management – SLA compliance, at-risk tickets, OLAs
        between IT teams, supplier (underpinning) contracts, multi-level
        escalation matrix, public holidays excluded from the SLA clock
     4. AMC and vendor contracts – AMC terms, preventive-maintenance visit
        schedule, renewals, vendor performance
     5. Fixed assets (IAS 16) – depreciation classes, straight-line and
        reducing balance, monthly runs with journal, impairment,
        revaluation, subsequent cost, disposal gain / loss
     6. Customer satisfaction survey after every resolved ticket and the
        continual improvement register
   Server-side rules: Security/AccessRules.cs, Notify/NotificationService.cs
   (SLA escalation levels, contract renewal reminders).
   ===================================================================== */
'use strict';
(function () {
  const X = window.SPARX;
  const list = k => (DB[k] || (DB[k] = []));
  const num = v => Number(v) || 0;
  const money = v => num(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pctTxt = (a, b) => b ? (Math.round(a * 1000 / b) / 10) + '%' : '—';
  const usersWith = perm => DB.users.filter(u => u.status === 'ACTIVE' && hasPermission(perm, u.id)).map(u => u.id);
  const tabsHtml = (mod, cur, defs, extra) => `<div class="tabs" role="tablist">${defs.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${k === cur}" onclick="go('${mod}',Object.assign({t:'${k}'},${extra || '{}'}))">${l}</button>`).join('')}</div>`;
  const card = (n, l, tone) => `<div class="card ${tone || ''}" style="cursor:default"><div class="n">${n}</div><div class="l">${l}</div></div>`;
  const ym = d => String(d || '').slice(0, 7);
  const thisMonth = () => today().slice(0, 7);
  const addMonthsYm = (p, n) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
  const localDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const hrs = (a, b) => (Date.parse(b) - Date.parse(a)) / 3.6e6;
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o.v)}" ${String(o.v) === String(cur) ? 'selected' : ''}>${esc(o.l)}</option>`).join('');
  function downloadCsv(name, rows) {
    if (!rows.length) return toast('Nothing to export.', 'warn');
    const cols = Object.keys(rows[0]), q = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const blob = new Blob(['﻿' + [cols.map(q).join(',')].concat(rows.map(r => cols.map(c => q(r[c])).join(','))).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  Object.assign(IC, {
    calendar: '<rect x="3" y="5" width="18" height="16" rx="1.5"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
    trend: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>',
    money: '<rect x="2.5" y="6" width="19" height="12" rx="1.5"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9.5v5M18 9.5v5"/>',
    grid: '<rect x="3" y="3" width="7.5" height="7.5" rx="1"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  });

  /* ---------------------------------------------------------------- permissions, lists, seed data */
  const PERMS = [
    ['SERVICE_CATALOGUE_MANAGE', 'Manage the service catalogue', 'Service management', ['IT_ADMIN', 'SYS_ADMIN']],
    ['CHANGE_VIEW', 'View changes and the change calendar', 'Service management', ['IT_ADMIN', 'IT_USER', 'SYS_ADMIN', 'HOO', 'OPS_MGR', 'REG_MGR', 'STORE_MGR']],
    ['CHANGE_REQUEST', 'Raise and implement changes', 'Service management', ['IT_ADMIN', 'IT_USER', 'SYS_ADMIN']],
    ['CHANGE_MANAGE', 'Change manager – authorise, schedule, freeze windows', 'Service management', ['IT_ADMIN', 'SYS_ADMIN']],
    ['CAB_MEMBER', 'Change Advisory Board member – vote on changes', 'Service management', ['IT_ADMIN', 'SYS_ADMIN', 'HOO', 'OPS_MGR']],
    ['IMPROVEMENT_MANAGE', 'Manage the continual improvement register', 'Service management', ['IT_ADMIN', 'SYS_ADMIN', 'HOO']],
    ['FA_VIEW', 'View fixed asset values and depreciation', 'Fixed assets', ['ASSET_OFF', 'HOO', 'SYS_ADMIN', 'FINANCE']],
    ['FA_POST', 'Post depreciation, impairments and revaluations', 'Fixed assets', ['SYS_ADMIN', 'FINANCE']],
  ];
  const COLS = ['holidays', 'slaEscalationLevels', 'olaTargets', 'slaEscalations', 'systemAlerts', 'serviceCatalogue', 'standardChanges', 'changeRequests', 'cabVotes', 'changeFreezes',
    'amcVisits', 'depreciationClasses', 'depreciationRuns', 'assetValueAdjustments', 'csatResponses', 'improvements'];
  // Sri Lanka 2026 public, bank and Poya holidays (Government calendar, with the April 2026 amendment moving the Vesak holiday to 30–31 May).
  // Add later years from the gazette in Helpdesk Configuration › Public holidays.
  const HOLIDAYS = [['2026-01-03', 'Duruthu Full Moon Poya Day', 'POYA'], ['2026-01-15', 'Tamil Thai Pongal Day', 'PUBLIC'], ['2026-02-01', 'Navam Full Moon Poya Day', 'POYA'],
    ['2026-02-04', 'National Day', 'PUBLIC'], ['2026-02-15', 'Mahasivarathri Day', 'PUBLIC'], ['2026-03-02', 'Medin Full Moon Poya Day', 'POYA'], ['2026-03-21', 'Id-Ul-Fitr (Ramazan Festival Day)', 'PUBLIC'],
    ['2026-04-01', 'Bak Full Moon Poya Day', 'POYA'], ['2026-04-03', 'Good Friday', 'PUBLIC'], ['2026-04-13', 'Day prior to Sinhala and Tamil New Year Day', 'PUBLIC'], ['2026-04-14', 'Sinhala and Tamil New Year Day', 'PUBLIC'],
    ['2026-05-01', 'May Day', 'PUBLIC'], ['2026-05-28', 'Id-Ul-Alha (Hadji Festival Day)', 'PUBLIC'], ['2026-05-30', 'Vesak Full Moon Poya Day', 'POYA'], ['2026-05-31', 'Day following Vesak Full Moon Poya Day', 'PUBLIC'],
    ['2026-06-29', 'Poson Full Moon Poya Day', 'POYA'], ['2026-07-29', 'Esala Full Moon Poya Day', 'POYA'], ['2026-08-26', "Milad-Un-Nabi (Holy Prophet's Birthday)", 'PUBLIC'], ['2026-08-27', 'Nikini Full Moon Poya Day', 'POYA'],
    ['2026-09-26', 'Binara Full Moon Poya Day', 'POYA'], ['2026-10-25', 'Vap Full Moon Poya Day', 'POYA'], ['2026-11-08', 'Deepavali Festival Day', 'PUBLIC'], ['2026-11-24', 'Il Full Moon Poya Day', 'POYA'],
    ['2026-12-23', 'Unduvap Full Moon Poya Day', 'POYA'], ['2026-12-25', 'Christmas Day', 'PUBLIC'], ['2027-02-04', 'National Day', 'PUBLIC'], ['2027-05-01', 'May Day', 'PUBLIC'], ['2027-12-25', 'Christmas Day', 'PUBLIC']];

  const baseMigrate = migrateAll;
  migrateAll = function (d) {
    d = baseMigrate(d);
    if (!d.systemRoles.some(r => r.code === 'FINANCE')) d.systemRoles.push(mk('ROL', [['FINANCE', 'Finance – fixed assets', { order: 150, description: 'Fixed asset register, depreciation (IAS 16), impairments and revaluations' }]])[0]);
    PERMS.forEach(([c, n, g, roles]) => { X.ensurePermission(d, c, n, g); roles.forEach(r => X.grantPermission(d, r, c)); });
    COLS.forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
    d.settings.seeds = d.settings.seeds || {};
    if (!d.settings.seeds.itsm1) {
      if (!d.holidays.length) d.holidays.push(...mk('HOL', HOLIDAYS.map(([dt, n, t]) => [dt, n, { date: dt, holidayType: t }])));
      if (!d.slaEscalationLevels.length) d.slaEscalationLevels.push(...mk('SEL', [
        ['RESP_L1', 'First response overdue – support group', { level: 1, target: 'RESPONSE', percent: 100, priorityId: '', notifyTechnician: true, notifyGroup: true, notifyRoleId: '' }],
        ['RES_L1', 'Resolution target reached – technician and group', { level: 1, target: 'RESOLUTION', percent: 100, priorityId: '', notifyTechnician: true, notifyGroup: true, notifyRoleId: '' }],
        ['RES_L2', 'Resolution 150% – IT Admin', { level: 2, target: 'RESOLUTION', percent: 150, priorityId: '', notifyTechnician: true, notifyGroup: false, notifyRoleId: 'ROL-IT_ADMIN' }],
        ['RES_L3', 'Resolution 200% – Head of Operations', { level: 3, target: 'RESOLUTION', percent: 200, priorityId: '', notifyTechnician: false, notifyGroup: false, notifyRoleId: 'ROL-HOO' }],
      ]));
      if (!d.olaTargets.length) d.olaTargets.push(...mk('OLA', ['SD', 'HW', 'NET', 'APP'].flatMap(g => [
        ['SG-' + g + '_P1', (d.supportGroups.find(x => x.id === 'SG-' + g) || { name: g }).name + ' – P1', { supportGroupId: 'SG-' + g, priorityId: 'PRI-P1', responseMins: 15, resolutionMins: 180, calendarId: 'CAL-STORE' }],
        ['SG-' + g + '_ANY', (d.supportGroups.find(x => x.id === 'SG-' + g) || { name: g }).name + ' – other priorities', { supportGroupId: 'SG-' + g, priorityId: '', responseMins: 60, resolutionMins: 960, calendarId: 'CAL-STORE' }],
      ])).filter(o => d.supportGroups.some(g => g.id === o.supportGroupId)));
      if (!d.serviceCatalogue.length) d.serviceCatalogue.push(...mk('SVC', [
        ['POS_FAULT', 'POS till or scanner not working', { serviceGroup: 'Store systems', summary: 'A till, barcode scanner, cash drawer or customer display is not working.', requestVia: 'TICKET', ticketTypeId: 'TTY-INC', categoryId: 'TCA-HW', subcategoryId: 'TSC-SCANNER', fulfilmentGroupId: 'SG-HW', expectation: 'Critical tills: response in 15 minutes, fixed or replaced the same day', hours: 'Store support hours 07:00–22:00, every day', approvalRequired: false }],
        ['PRINTER', 'Receipt or label printer problem', { serviceGroup: 'Store systems', summary: 'Receipt printer jams, faded print, label printer not printing.', requestVia: 'TICKET', ticketTypeId: 'TTY-INC', categoryId: 'TCA-HW', subcategoryId: 'TSC-PRINTER', fulfilmentGroupId: 'SG-HW', expectation: 'Remote help first; on-site or swap within one business day', hours: 'Store support hours', approvalRequired: false }],
        ['POS_LOGIN', 'Cannot sign in to POS or Back Office', { serviceGroup: 'Store systems', summary: 'User locked, password expired or error on sign-in.', requestVia: 'TICKET', ticketTypeId: 'TTY-INC', categoryId: 'TCA-SYS', subcategoryId: 'TSC-LOGIN', fulfilmentGroupId: 'SG-APP', expectation: 'Usually fixed remotely within 30 minutes', hours: 'Store support hours', approvalRequired: false }],
        ['NETWORK', 'Network or internet down', { serviceGroup: 'Network', summary: 'No connection to head office, card machines or the internet.', requestVia: 'TICKET', ticketTypeId: 'TTY-INC', categoryId: 'TCA-NET', subcategoryId: 'TSC-NOCONN', fulfilmentGroupId: 'SG-NET', expectation: 'Treated as critical when tills are affected; ISP is escalated by IT', hours: 'Store support hours', approvalRequired: false }],
        ['WIFI', 'Wi-Fi problem', { serviceGroup: 'Network', summary: 'Handheld scanners or back-office Wi-Fi drop out.', requestVia: 'TICKET', ticketTypeId: 'TTY-INC', categoryId: 'TCA-NET', subcategoryId: 'TSC-WIFI', fulfilmentGroupId: 'SG-NET', expectation: 'Within one business day', hours: 'Store support hours', approvalRequired: false }],
        ['SOFTWARE', 'Install or change software', { serviceGroup: 'Requests', summary: 'New software, configuration change or a report.', requestVia: 'TICKET', ticketTypeId: 'TTY-SR', categoryId: 'TCA-SWREQ', subcategoryId: 'TSC-INSTALL', fulfilmentGroupId: 'SG-APP', expectation: 'Within 3 business days after approval', hours: 'Head office hours', approvalRequired: true }],
        ['EQUIPMENT', 'New or replacement equipment', { serviceGroup: 'Requests', summary: 'A new or replacement computer, scanner, printer, phone or accessory.', requestVia: 'TICKET', ticketTypeId: 'TTY-ASR', categoryId: 'TCA-EQREQ', subcategoryId: 'TSC-REPLACE', fulfilmentGroupId: 'SG-HW', expectation: 'From stock within 3 business days; purchase needs budget approval', hours: 'Head office hours', approvalRequired: true }],
        ['ACCESS', 'New system access (POS, e-mail, Back Office)', { serviceGroup: 'Accounts and access', summary: 'Access for a new or transferred employee, or an extra system.', requestVia: 'ACCESS', ticketTypeId: '', categoryId: '', subcategoryId: '', fulfilmentGroupId: 'SG-APP', expectation: 'After approval, set up within one business day', hours: 'Head office hours', approvalRequired: true }],
        ['PM', 'Planned servicing (UPS, scales, printers)', { serviceGroup: 'Requests', summary: 'Book preventive maintenance or a supplier service visit.', requestVia: 'TICKET', ticketTypeId: 'TTY-PM', categoryId: 'TCA-MAINT', subcategoryId: 'TSC-PLANNED', fulfilmentGroupId: 'SG-HW', expectation: 'Scheduled with the store within 5 business days', hours: 'Head office hours', approvalRequired: false }],
        ['OTHER', 'Something else', { serviceGroup: 'Other', summary: 'Not sure where it fits? Describe it and the service desk will route it.', requestVia: 'TICKET', ticketTypeId: 'TTY-INC', categoryId: 'TCA-OTH', subcategoryId: 'TSC-GEN', fulfilmentGroupId: 'SG-SD', expectation: 'Triaged within 1 business hour', hours: 'Store support hours', approvalRequired: false }],
      ]));
      if (!d.standardChanges.length) d.standardChanges.push(...mk('STC', [
        ['POS_PRICE_PUSH', 'Push price file / promotion to POS', { category: 'APPLICATION', procedure: 'Export the price file from Back Office, push to stores after closing, verify on one till per store.', backoutPlan: 'Re-push the previous price file.', maxOutageMins: 0 }],
        ['PRINTER_SWAP', 'Swap a receipt printer with a tested spare', { category: 'HARDWARE', procedure: 'Swap during a quiet period, test print, update the asset register.', backoutPlan: 'Refit the original printer.', maxOutageMins: 10 }],
        ['USER_PATCH', 'Monthly Windows security updates (back-office PCs)', { category: 'SOFTWARE', procedure: 'Approved monthly patch ring after the pilot group, outside trading hours.', backoutPlan: 'Uninstall the update from Settings › Update history.', maxOutageMins: 15 }],
      ]));
      if (!d.changeFreezes.length) d.changeFreezes.push(...mk('CFZ', [
        ['AVURUDU_2027', 'Sinhala and Tamil New Year trading peak 2027', { startDate: '2027-04-01', endDate: '2027-04-16', allowEmergency: true, reason: 'Highest trading weeks – no planned changes to tills, network or pricing systems.' }],
        ['XMAS_2026', 'Christmas and year-end trading peak 2026', { startDate: '2026-12-10', endDate: '2027-01-05', allowEmergency: true, reason: 'Peak trading and year-end stock count.' }],
      ]));
      if (!d.depreciationClasses.length) d.depreciationClasses.push(...mk('DPC', [
        ['IT_EQ', 'IT equipment', { assetCategoryId: 'ACG-ITEQ', assetTypeId: '', method: 'SL', usefulLifeMonths: 48, residualPct: 0, rbRatePct: 0, capitaliseFrom: 25000, glAsset: '1520', glAccum: '1529', glExpense: '6220' }],
        ['NETWORK', 'Network equipment', { assetCategoryId: '', assetTypeId: 'ATY-ROUTER', method: 'SL', usefulLifeMonths: 60, residualPct: 0, rbRatePct: 0, capitaliseFrom: 25000, glAsset: '1520', glAccum: '1529', glExpense: '6220' }],
        ['MOBILE', 'Mobile devices', { assetCategoryId: 'ACG-MOB', assetTypeId: '', method: 'SL', usefulLifeMonths: 36, residualPct: 0, rbRatePct: 0, capitaliseFrom: 25000, glAsset: '1530', glAccum: '1539', glExpense: '6230' }],
        ['STORE_EQ', 'Store equipment (POS, scales, printers)', { assetCategoryId: 'ACG-STEQ', assetTypeId: '', method: 'SL', usefulLifeMonths: 60, residualPct: 5, rbRatePct: 0, capitaliseFrom: 25000, glAsset: '1540', glAccum: '1549', glExpense: '6240' }],
      ]));
      d.settings.seeds.itsm1 = today();
    }
    const ho = d.businessCalendars.find(c => c.code === 'HO'); if (ho && ho.observeHolidays === undefined) ho.observeHolidays = true;
    return d;
  };

  const HOL_TYPES = [{ v: 'POYA', l: 'Full Moon Poya Day' }, { v: 'PUBLIC', l: 'Public holiday' }, { v: 'BANK', l: 'Bank holiday' }, { v: 'MERCANTILE', l: 'Mercantile holiday' }, { v: 'COMPANY', l: 'Company holiday' }];
  const CHG_CATS = [{ v: 'HARDWARE', l: 'Hardware' }, { v: 'SOFTWARE', l: 'Software / operating system' }, { v: 'NETWORK', l: 'Network' }, { v: 'APPLICATION', l: 'Application (POS, Back Office…)' }, { v: 'STORE_EQ', l: 'Store equipment' }, { v: 'SECURITY', l: 'Security' }];
  CONFIG_META.push(
    {key:'holidays',label:'Public holidays (SLA clock)',g:'Helpdesk',perm:'HELPDESK_MANAGE_SLA',fields:[D_('date','Date',{req:1}),E('holidayType','Type',HOL_TYPES)]},
    {key:'slaEscalationLevels',label:'SLA escalation levels',g:'Helpdesk',perm:'HELPDESK_MANAGE_SLA',fields:[N('level','Level (1, 2, 3…)',{req:1}),E('target','Target',[{v:'RESOLUTION',l:'Resolution'},{v:'RESPONSE',l:'First response'}],{req:1}),N('percent','When this % of the target time is used',{req:1}),R('priorityId','Priority (blank = all)','priorities'),B('notifyTechnician','Notify the assigned technician'),B('notifyGroup','Notify the support group'),R('notifyRoleId','Also notify role','systemRoles')]},
    {key:'olaTargets',label:'Operational level agreements (OLA)',g:'Helpdesk',perm:'HELPDESK_MANAGE_SLA',fields:[R('supportGroupId','Support group','supportGroups',{req:1}),R('priorityId','Priority (blank = all others)','priorities'),N('responseMins','Pick-up target (business minutes)',{req:1}),N('resolutionMins','Resolve target (business minutes)',{req:1}),R('calendarId','Business hours calendar','businessCalendars',{req:1})]},
    {key:'serviceCatalogue',label:'Service catalogue',g:'Helpdesk',perm:'SERVICE_CATALOGUE_MANAGE',fields:[T('serviceGroup','Group shown to users (e.g. Store systems)',{req:1}),T('summary','What it is for',{full:1}),E('requestVia','Requested through',[{v:'TICKET',l:'Helpdesk ticket'},{v:'ACCESS',l:'Access request'}],{req:1}),R('ticketTypeId','Ticket type','ticketTypes'),R('categoryId','Issue category','ticketCategories'),R('subcategoryId','Subcategory','ticketSubcategories'),R('fulfilmentGroupId','Fulfilled by','supportGroups'),T('expectation','What to expect (service level in plain words)',{full:1}),T('hours','Support hours'),B('approvalRequired','Needs manager approval'),T('ownerName','Service owner'),T('kbArticleNo','Help article number (Knowledge Base)'),N('costLkr','Indicative cost (LKR)')]},
    {key:'standardChanges',label:'Standard (pre-approved) changes',g:'Helpdesk',perm:'CHANGE_MANAGE',fields:[E('category','Category',CHG_CATS,{req:1}),TA_('procedure','Approved procedure / work instruction',{req:1}),TA_('backoutPlan','Back-out plan',{req:1}),N('maxOutageMins','Maximum outage (minutes)')]},
    {key:'changeFreezes',label:'Change freeze windows',g:'Helpdesk',perm:'CHANGE_MANAGE',fields:[D_('startDate','From',{req:1}),D_('endDate','To',{req:1}),B('allowEmergency','Emergency changes are still allowed'),T('reason','Reason',{full:1})]},
    {key:'depreciationClasses',label:'Depreciation classes (IAS 16)',g:'Asset management',perm:'FA_POST',fields:[R('assetCategoryId','Asset category','assetCategories'),R('assetTypeId','Asset type (overrides the category)','assetTypes'),E('method','Method',[{v:'SL',l:'Straight line'},{v:'RB',l:'Reducing balance'}],{req:1}),N('usefulLifeMonths','Useful life (months)',{req:1}),N('residualPct','Residual value (% of cost)'),N('rbRatePct','Reducing balance rate (% a year)'),N('capitaliseFrom','Capitalise items costing at least (LKR)'),T('glAsset','GL account – cost'),T('glAccum','GL account – accumulated depreciation'),T('glExpense','GL account – depreciation expense')]}
  );
  (function () { const m = metaOf('businessCalendars'); if (m && !m.fields.some(f => f.k === 'observeHolidays')) m.fields = m.fields.concat([B('observeHolidays', 'Pause the SLA clock on public holidays')]); })();

  /* small editor for the lists above, used inside each module (same rules as Configuration) */
  function cfgPanel(key, cols, note) {
    const meta = metaOf(key), can = canEditConfig(meta);
    const rows = list(key).slice().sort((a, b) => (a.status === 'ACTIVE' ? 0 : 1) - (b.status === 'ACTIVE' ? 0 : 1) || num(a.order) - num(b.order) || String(a.date || a.startDate || '').localeCompare(String(b.date || b.startDate || '')));
    return `<div class="panel"><h3><span>${esc(meta.label)}</span>${can ? `<span><button class="btn sm pri" onclick="itsmCfg('${key}')">${ic('plus')}Add</button></span>` : ''}</h3>${note ? `<div class="pb" style="padding-bottom:0"><p class="small muted" style="margin:0">${note}</p></div>` : ''}
      ${table([{ h: 'Name', f: r => `<b>${esc(r.name)}</b>` }].concat(cols).concat([{ h: 'Status', f: r => badge(r.status === 'ACTIVE' ? 'Active' : 'Inactive', r.status === 'ACTIVE' ? 'green' : '') }]), rows, Object.assign({ empty: 'Nothing set up yet.', noTools: rows.length < 12 }, can ? { onRow: r => `itsmCfg('${key}','${r.id}')` } : {}))}</div>`;
  }
  window.itsmCfg = function (key, id) {
    const meta = metaOf(key), r = id ? byId(key, id) : null;
    if (!canEditConfig(meta)) return toast('You cannot change ' + meta.label + '.', 'err');
    const fields = [T('name', 'Name', { req: 1, full: 1 })].concat(meta.fields).concat([E('status', 'Status', [{ v: 'ACTIVE', l: 'Active' }, { v: 'INACTIVE', l: 'Inactive' }], { req: 1 })]);
    openModal((r ? 'Edit – ' : 'Add – ') + meta.label, formHtml(fields, r || { status: 'ACTIVE' }), [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: ov => {
        try {
          const v = readForm($('.modal-b', ov), fields);
          if (key === 'changeFreezes' && v.endDate < v.startDate) throw new Error('The end date is before the start date.');
          if (r) Object.assign(r, v, { effTo: v.status === 'ACTIVE' ? '' : (r.effTo || today()) }) && stamp(r);
          else {
            const base = String(v.date || v.name).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'ITEM';
            let code = base, i = 1; while (list(key).some(x => x.code === code)) code = base + '_' + (++i);
            list(key).push(stamp(Object.assign({ id: uid(key.slice(0, 3).toUpperCase()), code, description: '', order: (list(key).length + 1) * 10, effFrom: today(), effTo: '' }, v), true));
          }
          audit(r ? 'CONFIG_UPDATED' : 'CONFIG_CREATED', key, r ? r.id : list(key)[list(key).length - 1].id, `${meta.label}: ${v.name}`);
          closeModal(ov.id); commit('Saved.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }], 'wide');
  };

  /* ---------------------------------------------------------------- SLA clock: skip public holidays */
  const holidaySet = () => new Set(list('holidays').filter(h => h.status === 'ACTIVE').map(h => h.date));
  const baseAddBusinessMins = addBusinessMins;
  addBusinessMins = function (startIso, mins, cal) {
    if (!cal || cal.is24x7 || !cal.observeHolidays) return baseAddBusinessMins(startIso, mins, cal);
    const hol = holidaySet(), days = String(cal.workDays || '1,2,3,4,5').split(',').map(Number), sh = Number(cal.startHour || 8), eh = Number(cal.endHour || 17);
    let d = new Date(startIso), rem = mins, guard = 0;
    while (rem > 0 && guard++ < 5000) {
      if (!days.includes(d.getDay()) || hol.has(localDay(d)) || d.getHours() >= eh) { d.setDate(d.getDate() + 1); d.setHours(sh, 0, 0, 0); continue; }
      if (d.getHours() < sh) d.setHours(sh, 0, 0, 0);
      const end = new Date(d); end.setHours(eh, 0, 0, 0); const avail = (end - d) / 60000;
      if (rem <= avail) { d = new Date(d.getTime() + rem * 60000); rem = 0; } else { rem -= avail; d = end; }
    }
    return d.toISOString();
  };
  function businessMinsBetween(aIso, bIso, cal) {
    const a = new Date(aIso), b = new Date(bIso); if (!(b > a)) return 0;
    if (!cal || cal.is24x7) return (b - a) / 60000;
    const hol = cal.observeHolidays ? holidaySet() : new Set(), days = String(cal.workDays || '1,2,3,4,5').split(',').map(Number), sh = Number(cal.startHour || 8), eh = Number(cal.endHour || 17);
    let total = 0, d = new Date(a), guard = 0;
    while (d < b && guard++ < 4000) {
      if (days.includes(d.getDay()) && !hol.has(localDay(d))) {
        const s = new Date(d); s.setHours(sh, 0, 0, 0); const e = new Date(d); e.setHours(eh, 0, 0, 0);
        const from = Math.max(s, a), to = Math.min(e, b); if (to > from) total += (to - from) / 60000;
      }
      d = new Date(d); d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0);
    }
    return total;
  }

  /* ---------------------------------------------------------------- modules */
  MODULES.push(
    { k: 'svc-catalogue', l: 'Service Catalogue', i: 'grid', p: ['HELPDESK_REPORT_STORE', 'HELPDESK_REPORT_SELF', 'SERVICE_CATALOGUE_MANAGE'], g: 'Helpdesk' },
    { k: 'changes', l: 'Change Management', i: 'calendar', p: ['CHANGE_VIEW', 'CHANGE_REQUEST', 'CHANGE_MANAGE', 'CAB_MEMBER'], g: 'Service management' },
    { k: 'sla', l: 'SLA & OLA', i: 'clock', p: ['HELPDESK_VIEW_REPORTS', 'HELPDESK_MANAGE_SLA'], g: 'Service management' },
    { k: 'csat', l: 'Customer Satisfaction', i: 'star', p: ['HELPDESK_VIEW_REPORTS', 'IMPROVEMENT_MANAGE'], g: 'Service management' },
    { k: 'csi', l: 'Continual Improvement', i: 'trend', p: ['IMPROVEMENT_MANAGE', 'HELPDESK_VIEW_REPORTS'], g: 'Service management' },
    { k: 'amc', l: 'AMC & Vendor Contracts', i: 'file', p: ['WARRANTY_MANAGE', 'MAINTENANCE_MANAGE', 'FA_VIEW', 'HELPDESK_VIEW_REPORTS'], g: 'Asset management' },
    { k: 'as-deprec', l: 'Depreciation (IAS 16)', i: 'money', p: ['FA_VIEW', 'FA_POST'], g: 'Asset management' },
  );
  sortModules();

  /* =============================================================== 1. SERVICE CATALOGUE */
  VIEWS['svc-catalogue'] = function () {
    const items = activeList('serviceCatalogue'), groups = [...new Set(items.map(s => s.serviceGroup || 'Other'))];
    const canReport = hasPermission('HELPDESK_REPORT_STORE') || hasPermission('HELPDESK_REPORT_SELF');
    const head = pageHead('Service catalogue', 'Everything IT can do for you, what to expect and how quickly. Choose a service to raise the right ticket in one step.',
      hasPermission('SERVICE_CATALOGUE_MANAGE') ? `<button class="btn" onclick="go('svc-catalogue',{t:'manage'})">${ic('settings')}Manage catalogue</button>` : '');
    if (ROUTE.p.t === 'manage') return head + `<div class="actions" style="margin-bottom:8px"><button class="btn" onclick="go('svc-catalogue')">← Back to the catalogue</button></div>` +
      cfgPanel('serviceCatalogue', [{ h: 'Group', f: s => esc(s.serviceGroup || '') }, { h: 'Through', f: s => s.requestVia === 'ACCESS' ? 'Access request' : esc(nm('ticketTypes', s.ticketTypeId)) }, { h: 'Fulfilled by', f: s => esc(nm('supportGroups', s.fulfilmentGroupId)) }, { h: 'What to expect', f: s => `<span class="small">${esc(s.expectation || '')}</span>` }]);
    return head + `<div class="panel"><div class="pb"><input class="inp" type="search" placeholder="Search services – e.g. printer, Wi-Fi, password" aria-label="Search services" oninput="svcFilter(this.value)" style="max-width:420px"></div></div>` +
      groups.map(g => `<div class="svc-g"><h2 style="font-size:16px;margin:18px 0 8px">${esc(g)}</h2><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px">${items.filter(s => (s.serviceGroup || 'Other') === g).map(s => `
        <div class="panel svc-card" data-text="${esc((s.name + ' ' + (s.summary || '') + ' ' + g).toLowerCase())}" style="margin:0;display:flex;flex-direction:column"><div class="pb" style="flex:1;display:flex;flex-direction:column;gap:6px">
          <b>${esc(s.name)}</b><span class="small muted">${esc(s.summary || '')}</span>
          ${s.expectation ? `<span class="small">${ic('clock', 14)} ${esc(s.expectation)}</span>` : ''}
          <span class="small muted">${esc(s.hours || '')}${s.approvalRequired ? ' · ' + badge('Needs approval', 'amber') : ''}</span>
          <div style="margin-top:auto;padding-top:6px"><button class="btn sm pri" ${canReport || s.requestVia === 'ACCESS' ? '' : 'disabled title="Your role cannot raise tickets"'} onclick="svcRequest('${s.id}')">Request</button></div></div></div>`).join('')}</div></div>`).join('') +
      (items.length ? '' : '<div class="alert info">The catalogue is empty. An administrator can add services under Manage catalogue.</div>');
  };
  window.svcFilter = function (q) {
    q = String(q || '').toLowerCase().trim();
    $$('.svc-card').forEach(c => { c.style.display = !q || c.dataset.text.includes(q) ? '' : 'none'; });
    $$('.svc-g').forEach(g => { g.style.display = $$('.svc-card', g).some(c => c.style.display !== 'none') ? '' : 'none'; });
  };
  window.svcRequest = function (id) {
    const s = byId('serviceCatalogue', id); if (!s) return;
    if (s.requestVia === 'ACCESS') return go('requests');
    const storeLocs = storeReportLocations(CU.id);
    if (!storeLocs.length && !hasPermission('HELPDESK_REPORT_SELF')) return toast('Your role cannot raise helpdesk tickets.', 'err');
    HDF = { user: CU.id, kind: storeLocs.length ? 'STORE' : 'SELF', locationId: storeLocs[0] || '', ticketTypeId: s.ticketTypeId || Q.id('ticketTypes', 'INC'), categoryId: s.categoryId || '', subcategoryId: s.subcategoryId || '', assetNotFound: false };
    go('hd-report');
  };

  /* =============================================================== 2. CHANGE ENABLEMENT */
  const CHG_STATES = { DRAFT: ['Draft', ''], SUBMITTED: ['Waiting for authorisation', 'amber'], AUTHORISED: ['Authorised', 'blue'], SCHEDULED: ['Scheduled', 'blue'], IMPLEMENTING: ['Being implemented', 'amber'], REVIEW: ['Post-implementation review', 'amber'], CLOSED: ['Closed', 'green'], REJECTED: ['Rejected', 'red'], CANCELLED: ['Cancelled', ''] };
  const CHG_TYPES = [{ v: 'STANDARD', l: 'Standard – pre-approved, low risk' }, { v: 'NORMAL', l: 'Normal – assessed and authorised' }, { v: 'EMERGENCY', l: 'Emergency – must be done now' }];
  const RISK_Q = [
    ['r_impact', 'Who is affected?', ['One till, user or store', 'Several stores or one system', 'All stores or a company-wide system']],
    ['r_complex', 'How complex is the work?', ['Routine, done before', 'Some new steps', 'New or complex']],
    ['r_backout', 'How easy is it to undo?', ['Easy – under 15 minutes', 'Possible with effort', 'Difficult or not possible']],
    ['r_tested', 'Has it been tested?', ['Fully tested', 'Partly tested', 'Not tested']],
    ['r_outage', 'Is there an outage?', ['No outage', 'Short outage outside trading hours', 'Outage during trading hours']],
  ];
  const riskOf = v => { const s = RISK_Q.reduce((n, [k]) => n + (num(v[k]) || 1), 0); return { score: s, level: s <= 7 ? 'LOW' : s <= 11 ? 'MEDIUM' : 'HIGH' }; };
  const riskBadge = l => badge({ LOW: 'Low risk', MEDIUM: 'Medium risk', HIGH: 'High risk' }[l] || '—', { LOW: 'green', MEDIUM: 'amber', HIGH: 'red' }[l]);
  const stateBadge = s => badge((CHG_STATES[s] || [s])[0], (CHG_STATES[s] || [])[1]);
  const changes = () => list('changeRequests');
  const day = s => String(s || '').slice(0, 10);
  const overlaps = (a1, a2, b1, b2) => a1 && a2 && b1 && b2 && a1 < b2 && b1 < a2;
  function freezesHit(c) { return activeList('changeFreezes').filter(f => day(c.plannedStart) <= f.endDate && day(c.plannedEnd || c.plannedStart) >= f.startDate); }
  function conflictsOf(c) {
    return changes().filter(o => o.id !== c.id && ['AUTHORISED', 'SCHEDULED', 'IMPLEMENTING'].includes(o.state) && overlaps(c.plannedStart, c.plannedEnd, o.plannedStart, o.plannedEnd) &&
      (!(c.locationIds || []).length || !(o.locationIds || []).length || c.locationIds.some(l => o.locationIds.includes(l)) || (c.serviceIds || []).some(s => (o.serviceIds || []).includes(s))));
  }
  const votesOf = c => list('cabVotes').filter(v => v.changeId === c.id);
  function hist(c, state, comment) { (c.history = c.history || []).push({ state, by: CU.id, at: nowIso(), comment: comment || '' }); c.state = state; stamp(c); }

  VIEWS.changes = function () {
    const t = ROUTE.p.t || 'list';
    const head = pageHead('Change management', 'Every change to tills, network, systems and store equipment is assessed for risk, authorised (by the Change Advisory Board when needed), scheduled outside freeze windows and reviewed afterwards – ITIL 4 change enablement.',
      hasPermission('CHANGE_REQUEST') || hasPermission('CHANGE_MANAGE') ? `<button class="btn pri" onclick="chgEdit()">${ic('plus')}New change</button>` : '') +
      tabsHtml('changes', t, [['list', 'Changes'], ['calendar', 'Change calendar'], ['cab', 'CAB'], ['setup', 'Freeze windows & standard changes']]);
    if (t === 'calendar') return head + chgCalendar();
    if (t === 'cab') return head + chgCab();
    if (t === 'setup') return head + cfgPanel('changeFreezes', [{ h: 'From', f: f => fd(f.startDate) }, { h: 'To', f: f => fd(f.endDate) }, { h: 'Emergency', f: f => f.allowEmergency ? 'Allowed' : 'Not allowed' }, { h: 'Reason', f: f => `<span class="small">${esc(f.reason || '')}</span>` }], 'Normal and standard changes cannot be scheduled inside a freeze window (peak trading such as Avurudu and Christmas).') +
      cfgPanel('standardChanges', [{ h: 'Category', f: s => esc((CHG_CATS.find(c => c.v === s.category) || {}).l || '') }, { h: 'Max. outage', f: s => num(s.maxOutageMins) + ' min' }], 'Low-risk, repeatable changes with an approved procedure – they are authorised automatically when raised.');
    const st = ROUTE.p.st || 'OPEN';
    const rows = changes().filter(c => st === 'ALL' || (st === 'OPEN' ? !['CLOSED', 'REJECTED', 'CANCELLED'].includes(c.state) : c.state === st)).sort((a, b) => String(b.plannedStart || b.createdDate).localeCompare(String(a.plannedStart || a.createdDate)));
    const open = changes().filter(c => !['CLOSED', 'REJECTED', 'CANCELLED'].includes(c.state));
    const closed = changes().filter(c => c.state === 'CLOSED'), ok = closed.filter(c => c.outcome === 'SUCCESS').length;
    return head + `<div class="cards">${card(open.filter(c => c.state === 'SUBMITTED').length, 'Waiting for authorisation', 'warn')}${card(open.filter(c => ['AUTHORISED', 'SCHEDULED'].includes(c.state) && day(c.plannedStart) >= today() && day(c.plannedStart) <= addDays(today(), 7)).length, 'Scheduled in the next 7 days', '')}${card(open.filter(c => c.changeType === 'EMERGENCY').length, 'Open emergency changes', open.some(c => c.changeType === 'EMERGENCY') ? 'bad' : 'good')}${card(pctTxt(ok, closed.length), 'Change success rate', 'good')}</div>
      <div class="panel"><div class="t-tools"><select class="inp" style="max-width:260px" aria-label="Show" onchange="go('changes',{t:'list',st:this.value})">${opt([{ v: 'OPEN', l: 'Open changes' }, { v: 'ALL', l: 'All changes' }].concat(Object.entries(CHG_STATES).map(([k, v]) => ({ v: k, l: v[0] }))), st)}</select></div>
      ${table([{ h: 'Change', f: c => `<b>${esc(c.changeNo)}</b><div class="small muted">${esc(c.changeType === 'EMERGENCY' ? 'Emergency' : c.changeType === 'STANDARD' ? 'Standard' : 'Normal')}</div>` }, { h: 'Title', f: c => esc(c.title) }, { h: 'Risk', f: c => riskBadge(c.riskLevel) },
        { h: 'Window', f: c => `${fdt(c.plannedStart)}<div class="small muted">to ${fdt(c.plannedEnd)}</div>` }, { h: 'Where', f: c => (c.locationIds || []).length ? esc(c.locationIds.map(l => nm('locations', l)).join(', ')) : '<span class="muted">Company-wide / head office</span>' },
        { h: 'Status', f: c => stateBadge(c.state) }, { h: 'Raised by', f: c => esc(userName(c.requesterId)) }], rows, { onRow: c => `chgView('${c.id}')`, empty: 'No changes in this view.' })}</div>`;
  };
  function chgCalendar() {
    const mo = ROUTE.p.mo || thisMonth(), [y, m] = mo.split('-').map(Number);
    const first = new Date(y, m - 1, 1), startPad = (first.getDay() + 6) % 7, daysIn = new Date(y, m, 0).getDate();
    const hol = list('holidays').filter(h => h.status === 'ACTIVE'), frz = activeList('changeFreezes');
    const chs = changes().filter(c => ['SUBMITTED', 'AUTHORISED', 'SCHEDULED', 'IMPLEMENTING', 'REVIEW', 'CLOSED'].includes(c.state) && c.plannedStart);
    const cells = [];
    for (let i = 0; i < startPad; i++) cells.push('<div></div>');
    for (let dd = 1; dd <= daysIn; dd++) {
      const ds = `${mo}-${String(dd).padStart(2, '0')}`, h = hol.filter(x => x.date === ds), f = frz.filter(x => ds >= x.startDate && ds <= x.endDate);
      const cs = chs.filter(c => day(c.plannedStart) <= ds && day(c.plannedEnd || c.plannedStart) >= ds);
      cells.push(`<div style="min-height:92px;border:1px solid var(--line);border-radius:6px;padding:4px 6px;${f.length ? 'background:var(--amber-l)' : ''}${ds === today() ? ';outline:2px solid var(--green)' : ''}" title="${esc(f.map(x => 'Freeze: ' + x.name).join('\n'))}">
        <div class="small" style="display:flex;justify-content:space-between"><b>${dd}</b>${f.length ? '<span class="small" style="color:var(--amber)">freeze</span>' : ''}</div>
        ${h.map(x => `<div class="small" style="color:var(--red)">${esc(x.name)}</div>`).join('')}
        ${cs.map(c => `<button class="badge ${c.changeType === 'EMERGENCY' ? 'b-red' : c.state === 'CLOSED' ? 'b-green' : 'b-blue'}" style="display:block;border:0;cursor:pointer;margin-top:2px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left" onclick="chgView('${c.id}')" title="${esc(c.changeNo + ' ' + c.title)}">${esc(c.changeNo)} ${esc(c.title)}</button>`).join('')}</div>`);
    }
    const nav = (n, l) => `<button class="btn sm" onclick="go('changes',{t:'calendar',mo:'${addMonthsYm(mo, n)}'})">${l}</button>`;
    return `<div class="panel"><h3><span>${first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</span><span>${nav(-1, '← Previous')} <button class="btn sm" onclick="go('changes',{t:'calendar'})">This month</button> ${nav(1, 'Next →')}</span></h3>
      <div class="pb" style="overflow-x:auto"><div style="display:grid;grid-template-columns:repeat(7,minmax(96px,1fr));gap:4px;min-width:700px">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(x => `<div class="small muted" style="text-align:center">${x}</div>`).join('')}${cells.join('')}</div>
      <p class="small muted">Shaded days are change freeze windows. Public holidays are shown in red. Blue = planned, red = emergency, green = completed.</p></div></div>`;
  }
  function chgCab() {
    const rows = changes().filter(c => c.state === 'SUBMITTED');
    const me = CU.id, cab = hasPermission('CAB_MEMBER');
    if (!rows.length) return '<div class="alert info">No changes are waiting for authorisation.</div>';
    return rows.map(c => {
      const v = votesOf(c), mine = v.find(x => x.userId === me);
      return `<div class="panel"><h3><span>${esc(c.changeNo)} – ${esc(c.title)} ${riskBadge(c.riskLevel)} ${c.cabRequired ? badge('CAB review', 'amber') : badge('Change manager only', '')}</span><span><button class="btn sm" onclick="chgView('${c.id}')">Open</button></span></h3><div class="pb">
        <p class="small" style="margin-top:0">${esc(c.reason || '')}</p><p class="small muted">Window ${fdt(c.plannedStart)} – ${fdt(c.plannedEnd)} · Back-out: ${esc(c.backoutPlan || '—')}</p>
        <p class="small"><b>Votes:</b> ${v.length ? v.map(x => `${esc(userName(x.userId))}: ${x.vote === 'APPROVE' ? badge('Approve', 'green') : x.vote === 'REJECT' ? badge('Reject', 'red') : badge('Abstain', '')}${x.comment ? ' <span class="muted">“' + esc(x.comment) + '”</span>' : ''}`).join(' · ') : '<span class="muted">none yet</span>'}</p>
        ${cab ? `<div class="actions" style="justify-content:flex-start">${['APPROVE', 'REJECT', 'ABSTAIN'].map(x => `<button class="btn sm ${x === 'APPROVE' ? 'pri' : x === 'REJECT' ? 'dan' : ''}" onclick="chgVote('${c.id}','${x}')">${mine && mine.vote === x ? '✓ ' : ''}${x === 'APPROVE' ? 'Approve' : x === 'REJECT' ? 'Reject' : 'Abstain'}</button>`).join('')}</div>` : ''}</div></div>`;
    }).join('');
  }
  window.chgVote = function (id, vote) {
    const c = byId('changeRequests', id); if (!c) return;
    const ov = openModal('CAB vote – ' + c.changeNo, `<p style="margin-top:0">Your vote: <b>${vote === 'APPROVE' ? 'Approve' : vote === 'REJECT' ? 'Reject' : 'Abstain'}</b></p><label class="f" for="cabC">Comment${vote === 'REJECT' ? ' <span class="req">*</span>' : ''}</label><textarea class="inp" id="cabC"></textarea>`, [{ label: 'Cancel' }, {
      label: 'Record vote', cls: 'pri', onClick: o => {
        const comment = $('#cabC', o).value.trim(); if (vote === 'REJECT' && !comment) { toast('Say why you reject the change.', 'err'); return false; }
        const vid = 'CAB-' + c.id + '-' + CU.id, cur = byId('cabVotes', vid);
        if (cur) Object.assign(cur, { vote, comment, date: nowIso() }) && stamp(cur);
        else list('cabVotes').push(stamp({ id: vid, changeId: c.id, userId: CU.id, vote, comment, date: nowIso() }, true));
        audit('CAB_VOTE', 'ChangeRequest', c.id, `${c.changeNo}: ${vote}${comment ? ' – ' + comment : ''}`);
        X.notifyUsers(usersWith('CHANGE_MANAGE'), `CAB vote on ${c.changeNo}`, `${userName(CU.id)} voted ${vote.toLowerCase()} on ${c.changeNo} – ${c.title}.`, { m: 'changes', p: { t: 'cab' } }, 'CHG_REVIEW');
        closeModal(o.id); commit('Vote recorded.'); return false;
      }
    }]);
    return ov;
  };

  window.chgEdit = function (id) {
    const c = id ? byId('changeRequests', id) : null;
    if (c && !['DRAFT', 'SUBMITTED'].includes(c.state) && !hasPermission('CHANGE_MANAGE')) return toast('Only the change manager can edit a change after it is authorised.', 'err');
    const r = c || { changeType: 'NORMAL', category: 'APPLICATION', implementerId: CU.id, r_impact: 1, r_complex: 1, r_backout: 1, r_tested: 1, r_outage: 1 };
    const userOptsChg = DB.users.filter(u => u.status === 'ACTIVE' && (hasPermission('CHANGE_REQUEST', u.id) || hasPermission('CHANGE_MANAGE', u.id))).map(u => ({ v: u.id, l: u.name }));
    const fields = [T('title', 'Title', { req: 1, full: 1 }), S_('changeType', 'Type of change', CHG_TYPES, { req: 1, onch: 'chgTypeChanged(this)' }),
      S_('standardChangeId', 'Standard change model', activeList('standardChanges').map(s => ({ v: s.id, l: s.name })), { help: 'Required for a standard change', onch: 'chgStdChanged(this)' }),
      S_('category', 'Category', CHG_CATS, { req: 1 }), TA_('description', 'What will be changed', { req: 1 }), TA_('reason', 'Why – business justification', { req: 1 }),
      { k: 'serviceIds', label: 'Systems affected', type: 'multi', opts: activeList('applications').map(a => ({ v: a.id, l: a.name })) },
      { k: 'locationIds', label: 'Stores affected (none ticked = company-wide / head office)', type: 'multi', opts: activeList('locations').map(l => ({ v: l.id, l: l.name })) },
      DT_('plannedStart', 'Planned start', { req: 1 }), DT_('plannedEnd', 'Planned end', { req: 1 }), N('outageMins', 'Expected outage (minutes)'), S_('implementerId', 'Implemented by', userOptsChg, { req: 1 }),
      TA_('implementationPlan', 'Implementation plan', { req: 1 }), TA_('backoutPlan', 'Back-out plan', { req: 1 }), TA_('testPlan', 'Test / verification plan'), TA_('communicationPlan', 'Communication to stores and users'),
      T('linkedTickets', 'Related tickets / problems (numbers)', { full: 1 })]
      .concat(RISK_Q.map(([k, l, o]) => S_(k, 'Risk – ' + l, o.map((x, i) => ({ v: String(i + 1), l: x })), { req: 1 })));
    const ov = openModal(c ? 'Edit ' + c.changeNo : 'New change', `<div class="alert info" style="margin-top:0">Risk is calculated from the five risk questions. Normal changes with medium or high risk go to the Change Advisory Board; standard changes are authorised automatically.</div>` + formHtml(fields, r), [{ label: 'Cancel' }, {
      label: c ? 'Save' : 'Save as draft', cls: 'pri', onClick: o => {
        try {
          const v = readForm($('.modal-b', o), fields);
          if (v.plannedEnd <= v.plannedStart) throw new Error('The planned end must be after the planned start.');
          if (v.changeType === 'STANDARD' && !v.standardChangeId) throw new Error('Choose the standard change model.');
          const rk = riskOf(v);
          if (c) { Object.assign(c, v, { riskScore: rk.score, riskLevel: rk.level }); stamp(c); audit('CHANGE_UPDATED', 'ChangeRequest', c.id, c.changeNo + ' ' + c.title); }
          else {
            const n = stamp(Object.assign({ id: uid('CHG'), changeNo: hdNo('CHG'), state: 'DRAFT', requesterId: CU.id, history: [{ state: 'DRAFT', by: CU.id, at: nowIso(), comment: 'Raised' }] }, v, { riskScore: rk.score, riskLevel: rk.level }), true);
            list('changeRequests').push(n); audit('CHANGE_CREATED', 'ChangeRequest', n.id, n.changeNo + ' ' + n.title);
          }
          closeModal(o.id); commit(c ? 'Change saved.' : 'Draft saved – open it and choose Submit when ready.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }], 'wide');
    chgTypeChanged($('#f_changeType', ov));
    return ov;
  };
  window.chgTypeChanged = function (el) { const box = el && $('#f_standardChangeId', el.closest('.modal-b')); if (box) box.closest('div').style.display = el.value === 'STANDARD' ? '' : 'none'; };
  window.chgStdChanged = function (el) {
    const s = byId('standardChanges', el.value), root = el.closest('.modal-b'); if (!s) return;
    const set = (k, v) => { const f = $('#f_' + k, root); if (f && !f.value) f.value = v; };
    set('title', s.name); set('implementationPlan', s.procedure || ''); set('backoutPlan', s.backoutPlan || ''); set('outageMins', s.maxOutageMins || 0);
    const cat = $('#f_category', root); if (cat) cat.value = s.category || cat.value;
  };

  window.chgView = function (id) {
    const c = byId('changeRequests', id); if (!c) return;
    const mgr = hasPermission('CHANGE_MANAGE'), mine = c.requesterId === CU.id || c.implementerId === CU.id, req = hasPermission('CHANGE_REQUEST');
    const fz = freezesHit(c), cf = conflictsOf(c), v = votesOf(c);
    const appr = v.filter(x => x.vote === 'APPROVE').length, rej = v.filter(x => x.vote === 'REJECT').length;
    const btn = (l, fn, cls) => ({ label: l, cls: cls || '', onClick: o => { closeModal(o.id); fn(); return false; } });
    const b = [{ label: 'Close' }];
    if (c.state === 'DRAFT' && (mine || mgr)) b.push(btn('Edit', () => chgEdit(c.id)), btn('Cancel change', () => chgMove(c.id, 'CANCELLED', 'Cancel'), 'dan'), btn('Submit', () => chgSubmit(c.id), 'pri'));
    if (c.state === 'SUBMITTED' && mgr) b.push(btn('Reject', () => chgMove(c.id, 'REJECTED', 'Reject'), 'dan'), btn('Authorise', () => chgAuthorise(c.id), 'pri'));
    if (c.state === 'SUBMITTED' && mine && !mgr) b.push(btn('Withdraw', () => chgMove(c.id, 'CANCELLED', 'Withdraw'), 'dan'));
    if (c.state === 'AUTHORISED' && mgr) b.push(btn('Cancel change', () => chgMove(c.id, 'CANCELLED', 'Cancel'), 'dan'), btn('Schedule', () => chgSchedule(c.id), 'pri'));
    if (c.state === 'SCHEDULED' && (mine || mgr) && req) b.push(btn('Start implementation', () => chgMove(c.id, 'IMPLEMENTING', 'Start'), 'pri'));
    if (c.state === 'IMPLEMENTING' && (mine || mgr)) b.push(btn('Record outcome', () => chgOutcome(c.id), 'pri'));
    if (c.state === 'REVIEW' && mgr) b.push(btn('Close after review', () => chgClose(c.id), 'pri'));
    const kv = (k, val) => `<dt>${k}</dt><dd>${val}</dd>`;
    openModal(`${c.changeNo} – ${c.title}`, `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">${stateBadge(c.state)} ${riskBadge(c.riskLevel)} ${badge(c.changeType === 'EMERGENCY' ? 'Emergency' : c.changeType === 'STANDARD' ? 'Standard' : 'Normal', c.changeType === 'EMERGENCY' ? 'red' : '')} ${c.cabRequired ? badge(`CAB: ${appr} approve · ${rej} reject`, rej > appr ? 'red' : 'amber') : ''}</div>
      ${fz.length && !['CLOSED', 'CANCELLED', 'REJECTED'].includes(c.state) ? `<div class="alert ${c.changeType === 'EMERGENCY' ? 'warn' : 'err'}">Falls inside the freeze window: <b>${esc(fz.map(f => f.name).join(', '))}</b>.${c.changeType === 'EMERGENCY' ? ' Emergency changes may go ahead with the change manager’s authorisation.' : ' Move the window before it can be scheduled.'}</div>` : ''}
      ${cf.length ? `<div class="alert warn">Overlaps with ${cf.map(o => `<a href="#" onclick="event.preventDefault();chgView('${o.id}')">${esc(o.changeNo)}</a> (${esc(o.title)})`).join(', ')} at the same store or system.</div>` : ''}
      <dl class="kv">${kv('Category', esc((CHG_CATS.find(x => x.v === c.category) || {}).l || ''))}${kv('Window', fdt(c.plannedStart) + ' → ' + fdt(c.plannedEnd) + (num(c.outageMins) ? ` · outage ${num(c.outageMins)} min` : ''))}
        ${kv('Systems', esc((c.serviceIds || []).map(s => nm('applications', s)).join(', ') || '—'))}${kv('Stores', esc((c.locationIds || []).map(l => nm('locations', l)).join(', ') || 'Company-wide / head office'))}
        ${kv('Raised by', esc(userName(c.requesterId)))}${kv('Implemented by', esc(userName(c.implementerId)))}${kv('Risk score', c.riskScore + ' of 15')}${c.outcome ? kv('Outcome', esc(c.outcome) + (c.outcomeNotes ? ' – ' + esc(c.outcomeNotes) : '')) : ''}${c.reviewNotes ? kv('Review', esc(c.reviewNotes)) : ''}</dl>
      ${[['What', c.description], ['Why', c.reason], ['Implementation plan', c.implementationPlan], ['Back-out plan', c.backoutPlan], ['Test plan', c.testPlan], ['Communication', c.communicationPlan], ['Related', c.linkedTickets]].filter(x => x[1]).map(([l, t]) => `<h4 style="margin:12px 0 4px">${l}</h4><div class="small" style="white-space:pre-wrap">${esc(t)}</div>`).join('')}
      <h4 style="margin:12px 0 4px">History</h4>${table([{ h: 'When', f: h => fdt(h.at) }, { h: 'Status', f: h => stateBadge(h.state) }, { h: 'By', f: h => esc(userName(h.by)) }, { h: 'Comment', f: h => esc(h.comment || '') }], (c.history || []).slice().reverse(), { noTools: 1 })}`, b, 'wide');
  };
  function askComment(title, label, required, cb, extraHtml) {
    openModal(title, (extraHtml || '') + `<label class="f" for="chgCm">${label}${required ? ' <span class="req">*</span>' : ''}</label><textarea class="inp" id="chgCm"></textarea>`, [{ label: 'Cancel' }, {
      label: 'Confirm', cls: 'pri', onClick: o => { const v = $('#chgCm', o).value.trim(); if (required && !v) { toast('Enter a comment.', 'err'); return false; } try { cb(v, o); closeModal(o.id); } catch (e) { toast(e.message, 'err'); } return false; }
    }]);
  }
  window.chgMove = function (id, state, verb) {
    const c = byId('changeRequests', id);
    askComment(`${verb} ${c.changeNo}`, 'Comment', state === 'REJECTED' || state === 'CANCELLED', cm => {
      if (state === 'IMPLEMENTING') c.actualStart = nowIso();
      hist(c, state, cm); audit('CHANGE_' + state, 'ChangeRequest', c.id, `${c.changeNo}: ${cm || state}`);
      X.notifyUsers([c.requesterId, c.implementerId], `${c.changeNo}: ${CHG_STATES[state][0]}`, `${c.changeNo} – ${c.title} is now “${CHG_STATES[state][0]}”.${cm ? ' ' + cm : ''}`, { m: 'changes', p: {} }, 'CHG_STATUS');
      commit('Change updated.');
    });
  };
  window.chgSubmit = function (id) {
    const c = byId('changeRequests', id);
    if (c.changeType === 'STANDARD') {
      hist(c, 'SUBMITTED', 'Submitted'); hist(c, 'AUTHORISED', 'Pre-approved standard change: ' + nm('standardChanges', c.standardChangeId));
      audit('CHANGE_AUTHORISED', 'ChangeRequest', c.id, c.changeNo + ' standard change'); X.notifyUsers(usersWith('CHANGE_MANAGE'), `Standard change ${c.changeNo}`, `${c.changeNo} – ${c.title} was raised as a pre-approved standard change. Schedule it in Change management.`, { m: 'changes', p: {} }, 'CHG_REVIEW');
      return commit('Standard change authorised automatically – the change manager will schedule it.');
    }
    c.cabRequired = c.changeType === 'NORMAL' && c.riskLevel !== 'LOW';
    hist(c, 'SUBMITTED', c.changeType === 'EMERGENCY' ? 'Emergency change – needs immediate authorisation' : 'Submitted for authorisation');
    audit('CHANGE_SUBMITTED', 'ChangeRequest', c.id, c.changeNo);
    const who = usersWith('CHANGE_MANAGE').concat(c.cabRequired || c.changeType === 'EMERGENCY' ? usersWith('CAB_MEMBER') : []);
    X.notifyUsers(who, `${c.changeType === 'EMERGENCY' ? 'EMERGENCY change' : 'Change'} for review: ${c.changeNo}`, `${c.changeNo} – ${c.title} (${c.riskLevel.toLowerCase()} risk, ${fdt(c.plannedStart)}) needs ${c.cabRequired ? 'CAB review' : 'authorisation'}.`, { m: 'changes', p: { t: 'cab' } }, 'CHG_REVIEW');
    commit(c.cabRequired ? 'Submitted – the Change Advisory Board has been asked to review it.' : 'Submitted to the change manager.');
  };
  window.chgAuthorise = function (id) {
    const c = byId('changeRequests', id), v = votesOf(c), appr = v.filter(x => x.vote === 'APPROVE').length, rej = v.filter(x => x.vote === 'REJECT').length;
    const needOverride = c.cabRequired && (appr === 0 || rej >= appr);
    askComment('Authorise ' + c.changeNo, needOverride ? 'Reason for authorising against / without CAB approval' : 'Comment', needOverride, cm => {
      hist(c, 'AUTHORISED', cm || 'Authorised'); audit('CHANGE_AUTHORISED', 'ChangeRequest', c.id, `${c.changeNo}${cm ? ': ' + cm : ''}`);
      X.notifyUsers([c.requesterId, c.implementerId], `${c.changeNo} authorised`, `${c.changeNo} – ${c.title} has been authorised.`, { m: 'changes', p: {} }, 'CHG_STATUS');
      commit('Change authorised.');
    }, needOverride ? `<div class="alert warn" style="margin-top:0">The CAB has ${appr} approval(s) and ${rej} rejection(s).</div>` : '');
  };
  window.chgSchedule = function (id) {
    const c = byId('changeRequests', id), fz = freezesHit(c), cf = conflictsOf(c);
    const blocked = fz.filter(f => c.changeType !== 'EMERGENCY' || !f.allowEmergency);
    if (blocked.length) return toast(`The window is inside the freeze “${blocked[0].name}”. Edit the change to move it.`, 'err');
    askComment('Schedule ' + c.changeNo, 'Comment', false, cm => {
      hist(c, 'SCHEDULED', cm || `Scheduled ${fdt(c.plannedStart)} – ${fdt(c.plannedEnd)}`); audit('CHANGE_SCHEDULED', 'ChangeRequest', c.id, c.changeNo);
      X.notifyUsers([c.requesterId, c.implementerId], `${c.changeNo} scheduled`, `${c.changeNo} – ${c.title} is scheduled for ${fdt(c.plannedStart)}.`, { m: 'changes', p: { t: 'calendar' } }, 'CHG_STATUS');
      if (num(c.outageMins) > 0) {
        const locs = c.locationIds || [];
        const affected = DB.users.filter(u => u.status === 'ACTIVE' && hasPermission('CHANGE_VIEW', u.id) && !hasPermission('CHANGE_REQUEST', u.id) && (!locs.length || locs.some(l => canAccessLocation(l, u.id)))).map(u => u.id);
        X.notifyUsers(affected, `Planned IT work: ${c.title}`, `Planned IT work ${fdt(c.plannedStart)} – ${fdt(c.plannedEnd)} (about ${num(c.outageMins)} minutes of outage). Systems: ${(c.serviceIds || []).map(s => nm('applications', s)).join(', ') || 'see the change'}. ${c.communicationPlan || ''}`, { m: 'changes', p: { t: 'calendar' } }, 'CHG_OUTAGE');
      }
      commit('Change scheduled.');
    }, cf.length ? `<div class="alert warn" style="margin-top:0">Overlaps with ${esc(cf.map(o => o.changeNo).join(', '))}. Check they can run together.</div>` : '');
  };
  window.chgOutcome = function (id) {
    const c = byId('changeRequests', id);
    openModal('Outcome of ' + c.changeNo, `<label class="f" for="chgOut">Result <span class="req">*</span></label><select class="inp" id="chgOut">${opt([{ v: 'SUCCESS', l: 'Successful' }, { v: 'PARTIAL', l: 'Partly successful' }, { v: 'BACKED_OUT', l: 'Backed out' }, { v: 'FAILED', l: 'Failed – caused incidents' }], 'SUCCESS')}</select>
      <label class="f" for="chgOn" style="margin-top:8px">What happened <span class="req">*</span></label><textarea class="inp" id="chgOn"></textarea>`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: o => {
        const notes = $('#chgOn', o).value.trim(); if (!notes) { toast('Describe what happened.', 'err'); return false; }
        c.outcome = $('#chgOut', o).value; c.outcomeNotes = notes; c.actualEnd = nowIso(); hist(c, 'REVIEW', 'Outcome: ' + c.outcome);
        audit('CHANGE_OUTCOME', 'ChangeRequest', c.id, `${c.changeNo}: ${c.outcome}`);
        X.notifyUsers(usersWith('CHANGE_MANAGE'), `${c.changeNo} ready for review`, `${c.changeNo} – ${c.title}: ${c.outcome}. ${notes}`, { m: 'changes', p: {} }, 'CHG_REVIEW');
        closeModal(o.id); commit('Outcome recorded – the change manager will review and close it.'); return false;
      }
    }]);
  };
  window.chgClose = function (id) {
    const c = byId('changeRequests', id);
    askComment('Post-implementation review – ' + c.changeNo, 'Review notes and lessons learned', true, cm => {
      c.reviewNotes = cm; hist(c, 'CLOSED', 'Reviewed and closed'); audit('CHANGE_CLOSED', 'ChangeRequest', c.id, c.changeNo);
      commit('Change closed.');
      if (c.outcome !== 'SUCCESS') setTimeout(() => csiEdit(null, { source: 'CHANGE_REVIEW', sourceRef: c.changeNo, title: 'Lessons from ' + c.changeNo + ': ' + c.title, description: cm }), 300);
    });
  };

  /* =============================================================== 3. SERVICE LEVEL MANAGEMENT */
  const SLA_GOAL = 95;
  function slaRows(from, to) { return visibleTickets().filter(x => x.sla && x.sla.policyId && day(x.createdDate) >= from && day(x.createdDate) <= to); }
  VIEWS.sla = function () {
    const t = ROUTE.p.t || 'compliance', from = ROUTE.p.from || addMonthsYm(thisMonth(), -2) + '-01', to = ROUTE.p.to || today();
    const keep = `{from:'${from}',to:'${to}'}`;
    const head = pageHead('Service level management', 'SLA (with stores and staff), OLA (between IT teams) and underpinning contracts (with suppliers). Targets count business hours of each calendar and skip public holidays where the calendar observes them. Overdue tickets are escalated automatically by the escalation levels.') +
      tabsHtml('sla', t, [['compliance', 'SLA compliance'], ['risk', 'At risk now'], ['ola', 'OLA'], ['uc', 'Supplier contracts'], ['setup', 'Targets & escalation']], keep);
    const period = `<div class="t-tools"><label class="small muted" for="slaFrom">Tickets raised from</label><input class="inp" type="date" id="slaFrom" value="${from}" style="max-width:170px" onchange="go('sla',{t:'${t}',from:this.value,to:'${to}',by:'${ROUTE.p.by || ''}'})"><label class="small muted" for="slaTo">to</label><input class="inp" type="date" id="slaTo" value="${to}" style="max-width:170px" onchange="go('sla',{t:'${t}',from:'${from}',to:this.value,by:'${ROUTE.p.by || ''}'})">`;
    if (t === 'risk') return head + slaRisk();
    if (t === 'ola') return head + `<div class="panel">${period}</div></div>` + olaTab(from, to);
    if (t === 'uc') return head + `<div class="panel">${period}</div></div>` + ucTab(from, to);
    if (t === 'setup') return head + slaSetup();
    const R = slaRows(from, to).map(x => ({ x, res: slaInfo(x), resp: respInfo(x) }));
    const resF = R.filter(r => r.res.final), resMet = resF.filter(r => r.res.code === 'WITHIN').length, respF = R.filter(r => r.resp.final), respMet = respF.filter(r => r.resp.code === 'WITHIN').length;
    const breached = R.filter(r => r.res.code === 'BREACHED' || r.resp.code === 'BREACHED');
    const tone = (a, b) => !b ? '' : a * 100 / b >= SLA_GOAL ? 'good' : a * 100 / b >= SLA_GOAL - 10 ? 'warn' : 'bad';
    const by = ROUTE.p.by || 'priority';
    const keyOf = { priority: r => Q.nm('priorities', r.x.priorityId), group: r => nm('supportGroups', r.x.supportGroupId), store: r => nm('locations', r.x.locationId), policy: r => Q.nm('slaPolicies', r.x.sla.policyId), month: r => ym(r.x.createdDate) }[by];
    const groups = {}; R.forEach(r => (groups[keyOf(r)] = groups[keyOf(r)] || []).push(r));
    const rows = Object.entries(groups).map(([k, rs]) => {
      const rf = rs.filter(r => r.res.final), pf = rs.filter(r => r.resp.final), done = rs.filter(r => r.x.sla.resolvedAt);
      return { k, n: rs.length, resolved: rf.length, resMet: rf.filter(r => r.res.code === 'WITHIN').length, respN: pf.length, respMet: pf.filter(r => r.resp.code === 'WITHIN').length, br: rs.filter(r => r.res.code === 'BREACHED' || r.resp.code === 'BREACHED').length, avg: done.length ? done.reduce((n, r) => n + hrs(r.x.sla.start, r.x.sla.resolvedAt), 0) / done.length : null };
    }).sort((a, b) => String(a.k).localeCompare(String(b.k)));
    return head + `<div class="cards">${card(R.length, 'Tickets with an SLA')}${card(pctTxt(respMet, respF.length), 'First response within target', tone(respMet, respF.length))}${card(pctTxt(resMet, resF.length), 'Resolved within target (goal ' + SLA_GOAL + '%)', tone(resMet, resF.length))}${card(breached.length, 'Breaches', breached.length ? 'bad' : 'good')}</div>
      <div class="panel">${period}<select class="inp" style="max-width:200px" aria-label="Group by" onchange="go('sla',{t:'compliance',from:'${from}',to:'${to}',by:this.value})">${opt([{ v: 'priority', l: 'By priority' }, { v: 'group', l: 'By support group' }, { v: 'store', l: 'By store' }, { v: 'policy', l: 'By SLA policy' }, { v: 'month', l: 'By month' }], by)}</select>
        <button class="btn sm" onclick="slaExport('${from}','${to}')">${ic('download')}Export tickets</button></div>
      ${table([{ h: { priority: 'Priority', group: 'Support group', store: 'Store', policy: 'SLA policy', month: 'Month' }[by], f: r => `<b>${esc(r.k)}</b>` }, { h: 'Tickets', num: 1, f: r => r.n }, { h: 'Response met', num: 1, f: r => pctTxt(r.respMet, r.respN) },
        { h: 'Resolution met', num: 1, f: r => r.resolved ? badge(pctTxt(r.resMet, r.resolved), r.resMet * 100 / r.resolved >= SLA_GOAL ? 'green' : 'red') : '—' }, { h: 'Breaches', num: 1, f: r => r.br }, { h: 'Average time to resolve', num: 1, f: r => r.avg == null ? '—' : fmtDur(r.avg * 3.6e6) }], rows, { noTools: 1, empty: 'No tickets with an SLA in this period.' })}</div>
      <div class="panel"><h3>Breaches in the period</h3>${table([{ h: 'Ticket', f: r => `<b>${esc(r.x.ticketNo)}</b>` }, { h: 'Title', f: r => esc(r.x.title) }, { h: 'Store', f: r => esc(nm('locations', r.x.locationId)) }, { h: 'Priority', f: r => priBadge(r.x.priorityId) },
        { h: 'Missed', f: r => [r.resp.code === 'BREACHED' ? 'First response' : '', r.res.code === 'BREACHED' ? 'Resolution' : ''].filter(Boolean).join(' + ') }, { h: 'Reason', f: r => `<span class="small">${esc(r.x.sla.breachReason || '')}</span>` },
        { h: 'Escalated', f: r => esc(list('slaEscalations').filter(m => m.ticketId === r.x.id && !m.skipped).map(m => 'L' + m.level).join(', ') || '—') }], breached.map(r => r), { onRow: r => `go('hd-ticket',{id:'${r.x.id}'})`, empty: 'No breaches – well done.' })}
        ${breached.length && hasPermission('IMPROVEMENT_MANAGE') ? `<div class="pb"><button class="btn sm" onclick="csiEdit(null,{source:'SLA_BREACH',sourceRef:'${from} to ${to}',title:'Reduce SLA breaches'})">Log an improvement</button></div>` : ''}</div>`;
  };
  window.slaExport = function (from, to) {
    downloadCsv(`SLA_${from}_${to}.csv`, slaRows(from, to).map(x => { const res = slaInfo(x), resp = respInfo(x); return { Ticket: x.ticketNo, Title: x.title, Store: nm('locations', x.locationId), Priority: Q.nm('priorities', x.priorityId), 'Support group': nm('supportGroups', x.supportGroupId), Policy: Q.nm('slaPolicies', x.sla.policyId), Raised: x.createdDate, 'Response due': x.sla.firstResponseDue, 'First response': x.sla.firstResponseAt, 'Response SLA': resp.code, 'Resolution due': x.sla.resolutionDue, Resolved: x.sla.resolvedAt, 'Resolution SLA': res.code, 'Breach reason': x.sla.breachReason || '' }; }));
  };
  function slaRisk() {
    const rows = visibleTickets().filter(x => x.sla && x.sla.policyId && tstOf(x).isOpen).map(x => ({ x, i: slaInfo(x) })).filter(r => ['WARNING', 'BREACHED'].includes(r.i.code) || (r.i.remaining != null && r.i.remaining < 2 * 3.6e6)).sort((a, b) => (a.i.remaining || 0) - (b.i.remaining || 0));
    return `<div class="panel">${table([{ h: 'Ticket', f: r => `<b>${esc(r.x.ticketNo)}</b><div class="small muted">${esc(r.x.title)}</div>` }, { h: 'Store', f: r => esc(nm('locations', r.x.locationId)) }, { h: 'Priority', f: r => priBadge(r.x.priorityId) },
      { h: 'With', f: r => esc(nm('supportGroups', r.x.supportGroupId)) + `<div class="small muted">${esc(r.x.technicianUserId ? userName(r.x.technicianUserId) : 'not assigned')}</div>` }, { h: 'Status', f: r => ticketBadge(r.x) }, { h: 'SLA', f: r => slaBadge(r.x) },
      { h: 'Escalated', f: r => esc(list('slaEscalations').filter(m => m.ticketId === r.x.id && !m.skipped).map(m => 'L' + m.level).join(', ') || '—') }], rows, { onRow: r => `go('hd-ticket',{id:'${r.x.id}'})`, empty: 'No open ticket is close to or past its target.' })}</div>`;
  }
  function olaTab(from, to) {
    const tks = visibleTickets().filter(x => x.sla && day(x.createdDate) >= from && day(x.createdDate) <= to && x.sla.assignedAt);
    const targets = activeList('olaTargets');
    const rows = targets.map(o => {
      const specific = targets.filter(t2 => t2.supportGroupId === o.supportGroupId && t2.priorityId).map(t2 => t2.priorityId);
      const ts = tks.filter(x => x.supportGroupId === o.supportGroupId && (o.priorityId ? x.priorityId === o.priorityId : !specific.includes(x.priorityId)));
      const cal = byId('businessCalendars', o.calendarId);
      const pick = ts.map(x => businessMinsBetween(x.sla.assignedAt, x.sla.firstResponseAt || nowIso(), cal)), done = ts.filter(x => x.sla.resolvedAt), resv = done.map(x => businessMinsBetween(x.sla.assignedAt, x.sla.resolvedAt, cal));
      return { o, n: ts.length, pickMet: pick.filter(m => m <= num(o.responseMins)).length, done: done.length, resMet: resv.filter(m => m <= num(o.resolutionMins)).length, avg: resv.length ? resv.reduce((a, b) => a + b, 0) / resv.length : null };
    });
    return `<div class="panel">${table([{ h: 'Support group', f: r => `<b>${esc(nm('supportGroups', r.o.supportGroupId))}</b>` }, { h: 'Priority', f: r => r.o.priorityId ? priBadge(r.o.priorityId) : 'Other priorities' },
      { h: 'Targets', f: r => `pick-up ${fmtDur(num(r.o.responseMins) * 60000)} · resolve ${fmtDur(num(r.o.resolutionMins) * 60000)}<div class="small muted">${esc(nm('businessCalendars', r.o.calendarId))}</div>` }, { h: 'Tickets', num: 1, f: r => r.n },
      { h: 'Picked up in time', num: 1, f: r => pctTxt(r.pickMet, r.n) }, { h: 'Resolved in time', num: 1, f: r => r.done ? badge(pctTxt(r.resMet, r.done), r.resMet * 100 / r.done >= SLA_GOAL ? 'green' : 'red') : '—' }, { h: 'Average business time to resolve', num: 1, f: r => r.avg == null ? '—' : fmtDur(r.avg * 60000) }], rows, { noTools: 1, empty: 'No OLA targets set up – add them under Targets & escalation.' })}
      <div class="pb"><p class="small muted" style="margin:0">OLA time runs from assignment to the support group, in that group’s business hours (public holidays excluded where the calendar observes them). It is measured for the group that holds the ticket.</p></div></div>`;
  }
  function ucTab(from, to) {
    const rows = list('serviceContracts').filter(c => c.status === 'ACTIVE' && (num(c.resolutionHours) || num(c.responseHours) || num(c.pmVisitsPerYear))).map(c => {
      const assets = covered(c).map(x => x.assetId);
      const jobs = list('supplierServiceJobs').filter(j => j.supplierId === c.supplierId && assets.includes(j.assetId) && day(j.createdDate) >= from && day(j.createdDate) <= to);
      const done = jobs.filter(j => j.dispatchDate && j.returnedDate || j.completedDate);
      const turn = done.map(j => hrs(j.dispatchDate || j.createdDate, j.returnedDate || j.completedDate));
      const pm = pmState(c);
      return { c, jobs: jobs.length, done: done.length, met: num(c.resolutionHours) ? turn.filter(h => h <= num(c.resolutionHours)).length : null, avg: turn.length ? turn.reduce((a, b) => a + b, 0) / turn.length : null, pm };
    });
    return `<div class="panel">${table([{ h: 'Contract', f: r => `<b>${esc(r.c.contractNo)}</b> ${esc(r.c.name)}` }, { h: 'Supplier', f: r => esc(nm('suppliers', r.c.supplierId)) },
      { h: 'Supplier targets', f: r => [num(r.c.responseHours) ? 'respond ' + r.c.responseHours + ' h' : '', num(r.c.resolutionHours) ? 'fix ' + r.c.resolutionHours + ' h' : '', num(r.c.uptimePct) ? 'uptime ' + r.c.uptimePct + '%' : ''].filter(Boolean).join(' · ') || '—' },
      { h: 'Service jobs', num: 1, f: r => r.jobs }, { h: 'Fixed within target', num: 1, f: r => r.met == null ? '—' : r.done ? badge(pctTxt(r.met, r.done), r.met * 100 / r.done >= SLA_GOAL ? 'green' : 'red') : '—' },
      { h: 'Average turnaround', num: 1, f: r => r.avg == null ? '—' : fmtDur(r.avg * 3.6e6) }, { h: 'Preventive visits', num: 1, f: r => r.pm.planned ? `${r.pm.done} of ${r.pm.dueSoFar} due` : '—' }], rows, { noTools: 1, empty: 'No contract has supplier service levels yet – set them in AMC & Vendor Contracts › AMC terms.' })}</div>`;
  }
  function slaSetup() {
    return `<div class="alert info">SLA policies (targets per ticket type and priority) and business hours calendars are in <a href="#" onclick="event.preventDefault();go('hd-config',{c:'slaPolicies'})">Helpdesk Configuration › SLA policies</a>. Tick “Pause the SLA clock on public holidays” on a calendar to make holidays count as non-working days.</div>` +
      cfgPanel('slaEscalationLevels', [{ h: 'Level', num: 1, f: l => 'L' + l.level }, { h: 'When', f: l => `${l.percent}% of ${l.target === 'RESPONSE' ? 'first response' : 'resolution'} time` }, { h: 'Priority', f: l => l.priorityId ? priBadge(l.priorityId) : 'All' },
        { h: 'Notify', f: l => [l.notifyTechnician ? 'technician' : '', l.notifyGroup ? 'support group' : '', l.notifyRoleId ? nm('systemRoles', l.notifyRoleId) : ''].filter(Boolean).join(', ') }], 'Checked by the server every 5 minutes; each level is sent once per ticket in the system and by e-mail / SMS / WhatsApp as set in Notification Channels (event “SLA escalation”).') +
      cfgPanel('olaTargets', [{ h: 'Support group', f: o => esc(nm('supportGroups', o.supportGroupId)) }, { h: 'Priority', f: o => o.priorityId ? priBadge(o.priorityId) : 'Other' }, { h: 'Pick-up', f: o => fmtDur(num(o.responseMins) * 60000) }, { h: 'Resolve', f: o => fmtDur(num(o.resolutionMins) * 60000) }]) +
      cfgPanel('holidays', [{ h: 'Date', f: h => fd(h.date) }, { h: 'Type', f: h => esc((HOL_TYPES.find(x => x.v === h.holidayType) || {}).l || '') }], 'Sri Lanka 2026 holidays are loaded from the Government calendar (Vesak holiday as amended in April 2026). Add each new year from the gazette.');
  }

  /* =============================================================== 4. AMC AND VENDOR CONTRACTS */
  const covered = c => list('contractAssets').filter(x => x.contractId === c.id && !x.endDate);
  const AMC_TYPES = [{ v: 'COMPREHENSIVE', l: 'Comprehensive (parts and labour)' }, { v: 'NON_COMPREHENSIVE', l: 'Non-comprehensive (labour only)' }, { v: 'ON_CALL', l: 'On-call / per visit' }, { v: 'SOFTWARE', l: 'Software support and updates' }];
  function plannedVisits(c) {
    const n = num(c.pmVisitsPerYear); if (!n || !c.start || !c.end) return [];
    const s = Date.parse(c.start), e = Date.parse(c.end) + 864e5; if (!(e > s)) return [];
    const count = Math.max(1, Math.round(n * (e - s) / (365.25 * 864e5))), step = (e - s) / count;
    return Array.from({ length: count }, (_, i) => ({ no: i + 1, due: new Date(s + step * (i + 0.5)).toISOString().slice(0, 10) }));
  }
  const visitRec = (c, no) => byId('amcVisits', 'AMV-' + c.id + '-' + no);
  function pmState(c) {
    const pv = plannedVisits(c), due = pv.filter(v => v.due <= today());
    return { planned: pv.length, dueSoFar: due.length, done: pv.filter(v => visitRec(c, v.no)).length, overdue: due.filter(v => !visitRec(c, v.no)).length };
  }
  function renewalOf(c) {
    if (c.renewalStatus === 'RENEWED') return ['Renewed', 'green'];
    if (c.renewalStatus === 'NOT_RENEWING') return ['Not renewing', ''];
    const left = Math.round((Date.parse(c.end) - Date.parse(today())) / 864e5), notice = num(c.renewalNoticeDays) || 60;
    if (left < 0) return ['Expired ' + (-left) + ' days ago', 'red'];
    if (left <= notice) return ['Renew – ' + left + ' days left', 'amber'];
    return [left + ' days left', ''];
  }
  VIEWS.amc = function () {
    const t = ROUTE.p.t || 'contracts', can = hasPermission('WARRANTY_MANAGE');
    const head = pageHead('AMC and vendor contracts', 'Annual maintenance contracts and other supplier agreements: coverage, preventive-maintenance visits, supplier response and fix times, renewals and vendor performance. Reminders are sent before each contract expires.',
      can ? `<button class="btn pri" onclick="uiContract()">${ic('plus')}New contract</button>` : '') + tabsHtml('amc', t, [['contracts', 'Contracts'], ['visits', 'Preventive visits'], ['renewals', 'Renewals'], ['vendors', 'Vendor performance']]);
    const all = list('serviceContracts'), active = all.filter(c => c.status === 'ACTIVE' && c.end >= today());
    if (t === 'visits') return head + amcVisitsTab();
    if (t === 'renewals') return head + amcRenewals();
    if (t === 'vendors') return head + amcVendors();
    const due = all.filter(c => c.status === 'ACTIVE' && ['amber', 'red'].includes(renewalOf(c)[1]));
    return head + `<div class="cards">${card(active.length, 'Active contracts')}${card('LKR ' + money(active.reduce((n, c) => n + num(c.value), 0)).replace(/\.00$/, ''), 'Contract value (active)')}${card(due.length, 'Need renewal action', due.length ? 'warn' : 'good')}${card(all.reduce((n, c) => n + pmState(c).overdue, 0), 'Preventive visits overdue', all.some(c => pmState(c).overdue) ? 'bad' : 'good')}</div>
      <div class="panel">${table([{ h: 'Contract', f: c => `<b>${esc(c.contractNo)}</b> ${esc(c.name)}<div class="small muted">${esc(c.number || '')} · ${esc(c.contractType || '')}</div>` }, { h: 'Supplier', f: c => esc(nm('suppliers', c.supplierId)) },
        { h: 'Cover', f: c => esc((AMC_TYPES.find(x => x.v === c.amcType) || {}).l || '—') + `<div class="small muted">${covered(c).length} asset(s)</div>` }, { h: 'Period', f: c => `${fd(c.start)} → ${fd(c.end)}<div>${badge(...renewalOf(c))}</div>` },
        { h: 'Supplier targets', f: c => [num(c.responseHours) ? 'respond ' + c.responseHours + ' h' : '', num(c.resolutionHours) ? 'fix ' + c.resolutionHours + ' h' : ''].filter(Boolean).join(' · ') || '—' },
        { h: 'Preventive visits', f: c => { const p = pmState(c); return p.planned ? `${p.done} done of ${p.planned}${p.overdue ? ' ' + badge(p.overdue + ' overdue', 'red') : ''}` : '—'; } }, { h: 'Value (LKR)', num: 1, f: c => money(c.value) },
        { h: '', f: c => can ? `<button class="btn sm" onclick="event.stopPropagation();amcTerms('${c.id}')">AMC terms</button>` : '' }], all.slice().sort((a, b) => String(a.end).localeCompare(String(b.end))), { onRow: c => can ? `uiContract('${c.id}')` : '', empty: 'No contracts yet.' })}</div>`;
  };
  window.amcTerms = function (id) {
    const c = byId('serviceContracts', id); if (!c) return;
    const fields = [S_('amcType', 'Type of cover', AMC_TYPES, { req: 1 }), N('pmVisitsPerYear', 'Preventive visits per year'), N('responseHours', 'Supplier response time (hours)'), N('resolutionHours', 'Supplier fix time (hours)'), N('uptimePct', 'Guaranteed uptime (%)'),
      S_('billingCycle', 'Billing', [{ v: 'ANNUAL', l: 'Annual in advance' }, { v: 'HALF_YEAR', l: 'Half-yearly' }, { v: 'QUARTER', l: 'Quarterly' }, { v: 'MONTH', l: 'Monthly' }, { v: 'PER_VISIT', l: 'Per visit' }]),
      N('renewalNoticeDays', 'Remind before expiry (days)'), B('autoRenew', 'Renews automatically unless cancelled'), T('poNumber', 'Purchase order'), T('vendorContact', 'Supplier service desk (phone / e-mail)'), T('escalationContact', 'Supplier escalation contact'),
      TA_('penaltyTerms', 'Service credits / penalties'), TA_('exclusions', 'Exclusions')];
    openModal('AMC terms – ' + c.contractNo, `<p class="small muted" style="margin-top:0">${esc(c.name)} · ${esc(nm('suppliers', c.supplierId))} · ${fd(c.start)} → ${fd(c.end)}. Supplier, dates, value and covered assets are edited with “Details”.</p>` + formHtml(fields, Object.assign({ renewalNoticeDays: 60, amcType: 'COMPREHENSIVE' }, c)), [{ label: 'Cancel' }, { label: 'Details…', onClick: o => { closeModal(o.id); uiContract(c.id); return false; } }, {
      label: 'Save', cls: 'pri', onClick: o => { try { Object.assign(c, readForm($('.modal-b', o), fields)); stamp(c); audit('CONTRACT_TERMS_UPDATED', 'ServiceContract', c.id, c.contractNo); closeModal(o.id); commit('AMC terms saved.'); } catch (e) { toast(e.message, 'err'); } return false; }
    }], 'wide');
  };
  function amcVisitsTab() {
    const rows = [];
    list('serviceContracts').filter(c => c.status === 'ACTIVE').forEach(c => plannedVisits(c).forEach(v => { const r = visitRec(c, v.no); if (r || v.due <= addDays(today(), 90)) rows.push({ c, v, r }); }));
    rows.sort((a, b) => (a.r ? 1 : 0) - (b.r ? 1 : 0) || a.v.due.localeCompare(b.v.due));
    const can = hasPermission('WARRANTY_MANAGE') || hasPermission('MAINTENANCE_MANAGE');
    return `<div class="panel">${table([{ h: 'Contract', f: x => `<b>${esc(x.c.contractNo)}</b> ${esc(x.c.name)}<div class="small muted">${esc(nm('suppliers', x.c.supplierId))}</div>` }, { h: 'Visit', num: 1, f: x => x.v.no + ' of ' + plannedVisits(x.c).length },
      { h: 'Due', f: x => fd(x.v.due) }, { h: 'Status', f: x => x.r ? badge('Done ' + fd(x.r.visitDate), x.r.visitDate <= addDays(x.v.due, 15) ? 'green' : 'amber') : x.v.due < today() ? badge('Overdue', 'red') : badge('Planned', 'blue') },
      { h: 'Engineer / findings', f: x => x.r ? `${esc(x.r.engineer)}<div class="small muted">${esc(x.r.findings || '')}</div>` : '' },
      { h: '', f: x => can ? `<button class="btn sm ${x.r ? '' : 'pri'}" onclick="event.stopPropagation();amcVisit('${x.c.id}',${x.v.no},'${x.v.due}')">${x.r ? 'Edit' : 'Record visit'}</button>` : '' }], rows, { empty: 'No preventive visits due in the next 90 days. Set “Preventive visits per year” in the AMC terms.' })}</div>`;
  }
  window.amcVisit = function (cid, no, due) {
    const c = byId('serviceContracts', cid), r = visitRec(c, no);
    const fields = [D_('visitDate', 'Visit date', { req: 1, val: today() }), T('engineer', 'Supplier engineer', { req: 1 }), T('jobRef', 'Supplier job / report number'),
      { k: 'assetIds', label: 'Assets serviced', type: 'multi', opts: covered(c).map(x => { const a = Q.get('items', x.assetId); return { v: x.assetId, l: a ? a.tag + ' ' + a.name : x.assetId }; }) },
      TA_('findings', 'Findings and work done', { req: 1 }), T('partsReplaced', 'Parts replaced', { full: 1 }), TA_('followUp', 'Follow-up needed')];
    openModal(`Preventive visit ${no} – ${c.contractNo}`, `<p class="small muted" style="margin-top:0">Due ${fd(due)}</p>` + formHtml(fields, r || { assetIds: covered(c).map(x => x.assetId) }) + `<div><label class="f" for="amvFile">Service report (photo or PDF)</label><input class="inp" type="file" id="amvFile" accept="image/*,application/pdf"></div>`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: async o => {
        try {
          const v = readForm($('.modal-b', o), fields); if (v.visitDate > today()) throw new Error('The visit date cannot be in the future.');
          const f = $('#amvFile', o).files; let fileId = r ? r.fileId || '' : '';
          if (f.length) { const prepared = await FileService.prepare(f, 'ATC-OTHER'); fileId = FileService.storeLocal(prepared[0]); }
          if (r) { Object.assign(r, v, { fileId }); stamp(r); }
          else list('amcVisits').push(stamp(Object.assign({ id: 'AMV-' + c.id + '-' + no, contractId: c.id, visitNo: no, dueDate: due, supplierId: c.supplierId, fileId }, v), true));
          audit('AMC_VISIT_RECORDED', 'ServiceContract', c.id, `${c.contractNo} visit ${no} on ${v.visitDate} by ${v.engineer}`);
          closeModal(o.id); commit('Visit recorded.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }], 'wide');
  };
  function amcRenewals() {
    const rows = list('serviceContracts').filter(c => c.status === 'ACTIVE' && !['RENEWED', 'NOT_RENEWING'].includes(c.renewalStatus) && c.end <= addDays(today(), Math.max(120, num(c.renewalNoticeDays))));
    const can = hasPermission('WARRANTY_MANAGE');
    return `<div class="panel">${table([{ h: 'Contract', f: c => `<b>${esc(c.contractNo)}</b> ${esc(c.name)}` }, { h: 'Supplier', f: c => esc(nm('suppliers', c.supplierId)) }, { h: 'Ends', f: c => fd(c.end) + ' ' + badge(...renewalOf(c)) },
      { h: 'Value (LKR)', num: 1, f: c => money(c.value) }, { h: 'Auto-renews', f: c => c.autoRenew ? 'Yes' : 'No' },
      { h: '', f: c => can ? `<button class="btn sm pri" onclick="amcRenew('${c.id}')">Renew</button> <button class="btn sm" onclick="amcNoRenew('${c.id}')">Will not renew</button>` : '' }], rows, { empty: 'No contract needs a renewal decision in the next 120 days.' })}</div>`;
  }
  window.amcRenew = function (id) {
    const c = byId('serviceContracts', id), ns = addDays(c.end, 1), ne = addDays(new Date(Date.UTC(+ns.slice(0, 4) + 1, +ns.slice(5, 7) - 1, +ns.slice(8, 10))).toISOString().slice(0, 10), -1);
    const fields = [T('number', 'New contract number', { req: 1, val: c.number }), D_('start', 'Start', { req: 1, val: ns }), D_('end', 'End', { req: 1, val: ne }), N('value', 'Value (LKR)', { req: 1, val: c.value }), T('poNumber', 'Purchase order')];
    openModal('Renew ' + c.contractNo, formHtml(fields, {}), [{ label: 'Cancel' }, {
      label: 'Renew', cls: 'pri', onClick: o => {
        try {
          const v = readForm($('.modal-b', o), fields); if (v.end <= v.start) throw new Error('The end must be after the start.');
          const copy = JSON.parse(JSON.stringify(c)); ['id', 'contractNo', 'renewalStatus', 'renewedToId', 'createdBy', 'createdDate', 'modifiedBy', 'modifiedDate', 'version'].forEach(k => delete copy[k]);
          const n = stamp(Object.assign(copy, v, { id: uid('CON'), contractNo: hdNo('CON'), name: c.name.replace(/\b20\d\d\b/, v.start.slice(0, 4)), status: 'ACTIVE', renewedFromId: c.id }), true);
          list('serviceContracts').push(n);
          covered(c).forEach(x => { list('contractAssets').push(stamp({ id: uid('CAS'), contractId: n.id, assetId: x.assetId, startDate: v.start, endDate: '' }, true)); const a = Q.get('items', x.assetId); if (a) { a.serviceContractId = n.id; stamp(a); } });
          Object.assign(c, { renewalStatus: 'RENEWED', renewedToId: n.id }); stamp(c);
          audit('CONTRACT_RENEWED', 'ServiceContract', c.id, `${c.contractNo} renewed as ${n.contractNo} (${v.start} – ${v.end})`);
          closeModal(o.id); commit(`Renewed as ${n.contractNo}. Covered assets were carried over.`);
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }]);
  };
  window.amcNoRenew = function (id) {
    const c = byId('serviceContracts', id);
    askComment('Do not renew ' + c.contractNo, 'Reason (e.g. replaced by another supplier, assets retired)', true, cm => { Object.assign(c, { renewalStatus: 'NOT_RENEWING', renewalNote: cm }); stamp(c); audit('CONTRACT_NOT_RENEWED', 'ServiceContract', c.id, `${c.contractNo}: ${cm}`); commit('Saved.'); });
  };
  function amcVendors() {
    const since = addDays(today(), -365);
    const rows = activeList('suppliers').map(s => {
      const cs = list('serviceContracts').filter(c => c.supplierId === s.id && c.status === 'ACTIVE');
      const jobs = list('supplierServiceJobs').filter(j => j.supplierId === s.id && day(j.createdDate) >= since);
      const done = jobs.filter(j => (j.dispatchDate && j.returnedDate) || j.completedDate), turn = done.map(j => hrs(j.dispatchDate || j.createdDate, j.returnedDate || j.completedDate));
      const target = Math.max(0, ...cs.map(c => num(c.resolutionHours))), met = target ? turn.filter(h => h <= target).length : null;
      const pm = cs.reduce((a, c) => { const p = pmState(c); return { due: a.due + p.dueSoFar, done: a.done + Math.min(p.done, p.dueSoFar) }; }, { due: 0, done: 0 });
      const scores = [met != null && done.length ? met / done.length : null, pm.due ? pm.done / pm.due : null].filter(x => x != null);
      const score = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length * 100 : null;
      return { s, cs, value: cs.reduce((n, c) => n + num(c.value), 0), jobs: jobs.length, done: done.length, met, avg: turn.length ? turn.reduce((a, b) => a + b, 0) / turn.length : null, pm, score };
    }).filter(r => r.cs.length || r.jobs);
    return `<div class="panel">${table([{ h: 'Supplier', f: r => `<b>${esc(r.s.name)}</b>` }, { h: 'Active contracts', num: 1, f: r => r.cs.length }, { h: 'Contract value (LKR)', num: 1, f: r => money(r.value) },
      { h: 'Service jobs (12 months)', num: 1, f: r => r.jobs }, { h: 'Fixed within target', num: 1, f: r => r.met == null || !r.done ? '—' : pctTxt(r.met, r.done) }, { h: 'Average turnaround', num: 1, f: r => r.avg == null ? '—' : fmtDur(r.avg * 3.6e6) },
      { h: 'Preventive visits on record', num: 1, f: r => r.pm.due ? pctTxt(r.pm.done, r.pm.due) : '—' }, { h: 'Score', f: r => r.score == null ? '—' : badge(Math.round(r.score) + ' / 100', r.score >= 90 ? 'green' : r.score >= 70 ? 'amber' : 'red') }], rows, { empty: 'No supplier contracts or service jobs yet.' })}
      <div class="pb"><p class="small muted" style="margin:0">Score = average of “fixed within the contract fix time” and “preventive visits carried out”. Use it in the annual supplier review before renewing.</p></div></div>`;
  }

  /* =============================================================== 5. FIXED ASSETS – IAS 16 */
  const faAssets = () => list('items').filter(i => i.categoryId === 'CAT-ASSET');
  function classOf(a) {
    const t = byId('assetTypes', a.typeId), cs = activeList('depreciationClasses');
    return cs.find(c => c.assetTypeId && c.assetTypeId === a.typeId) || cs.find(c => !c.assetTypeId && t && c.assetCategoryId === t.assetCategoryId) || cs.find(c => !c.assetTypeId && !c.assetCategoryId) || null;
  }
  function faParams(a) {
    const c = classOf(a) || {}, cost = num(a.totalCost) || num(a.acquisitionCost) || num(a.value);
    const start = a.depStartDate || a.receivedDate || a.purchaseDate || '', life = num(a.usefulLifeMonths) || num(c.usefulLifeMonths);
    const residual = a.residualValue !== undefined && a.residualValue !== '' ? num(a.residualValue) : cost * num(c.residualPct) / 100;
    const method = a.depMethod || c.method || 'SL', rate = num(a.rbRatePct) || num(c.rbRatePct) || (life ? 2400 / life : 0);
    const disp = a.disposalDate || (list('disposalActions').find(x => x.assetId === a.id) || {}).actionDate || '';
    const capital = cost > 0 && !!start && !a.notCapitalised && cost >= num(c.capitaliseFrom);
    return { c, cost, start, life, residual, method, rate, disp, capital };
  }
  function postedMap() { const m = {}; list('depreciationRuns').filter(r => r.status === 'POSTED').forEach(r => { const x = m[r.period] = {}; (r.lines || []).forEach(l => { x[l.assetId] = num(l.amount); }); }); return m; }
  const lastPosted = () => list('depreciationRuns').filter(r => r.status === 'POSTED').map(r => r.period).sort().pop() || '';
  function applyAdj(o, x) { const v = num(x.amount); if (x.type === 'IMPAIRMENT') { o.imp += v; o.nbv -= v; } else if (x.type === 'IMPAIRMENT_REVERSAL') { o.imp -= v; o.nbv += v; } else if (x.type === 'REVALUATION') { o.reval += v; o.nbv += v; } else if (x.type === 'ADDITION') { o.cost += v; o.nbv += v; } }
  /** Carrying amount at the end of month `upto` (YYYY-MM). Posted months use the posted figure; later months are
      recalculated from the current estimates, so a change of useful life or residual value is prospective (IAS 8). */
  // used by the asset page's Costs tab (spar-record.js): carrying amount of one asset as at the end of this month
  window.SPAR_FA = { value: (a, at) => faValue(a, at || thisMonth(), postedMap()), canSee: () => hasPermission('FA_VIEW') || hasPermission('FA_POST') };
  function faValue(a, upto, PL) {
    const p = faParams(a), out = { p, cost: p.cost, acc: 0, imp: 0, reval: 0, nbv: p.cost, months: 0, periodDep: 0, ended: false };
    if (!p.capital) return out;
    let m = ym(p.start); if (DB.settings.faConvention === 'NEXT_MONTH') m = addMonthsYm(m, 1);
    const stop = p.disp ? ym(p.disp) : null, adj = list('assetValueAdjustments').filter(x => x.assetId === a.id && x.status === 'POSTED').sort((x, y) => String(x.date).localeCompare(String(y.date)));
    adj.filter(x => ym(x.date) < m).forEach(x => applyAdj(out, x));
    let guard = 0;
    while (m <= upto && guard++ < 1200) {
      if (stop && m >= stop) { out.ended = true; break; }
      const posted = PL[m] && PL[m][a.id];
      let dep;
      if (posted !== undefined) dep = posted;
      else if (p.method === 'RB') dep = Math.max(0, Math.min(out.nbv - p.residual, out.nbv * p.rate / 1200));
      else { const rem = p.life - out.months; dep = rem > 0 ? Math.max(0, (out.nbv - p.residual) / rem) : 0; }
      dep = Math.round(dep * 100) / 100;
      out.acc += dep; out.nbv -= dep; out.months++; if (m === upto) out.periodDep = dep;
      adj.filter(x => ym(x.date) === m).forEach(x => applyAdj(out, x));
      m = addMonthsYm(m, 1);
    }
    out.acc = Math.round(out.acc * 100) / 100; out.nbv = Math.round(out.nbv * 100) / 100;
    return out;
  }
  const faStatus = (a, v) => v.p.disp && ym(v.p.disp) <= ROUTE.p.at ? badge('Disposed', '') : !v.p.capital ? badge('Not capitalised', '') : v.nbv <= v.p.residual + 0.01 ? badge('Fully depreciated', 'amber') : badge('In use', 'green');
  VIEWS['as-deprec'] = function () {
    const t = ROUTE.p.t || 'register', post = hasPermission('FA_POST');
    const head = pageHead('Fixed assets – depreciation (IAS 16)', 'Cost model: cost less accumulated depreciation and impairment. Depreciation starts when an asset is available for use and stops when it is disposed of; posted months are locked and changes in estimates apply from the next month.') +
      tabsHtml('as-deprec', t, [['register', 'Fixed asset register'], ['runs', 'Monthly depreciation'], ['adjust', 'Impairment & revaluation'], ['disposals', 'Disposals – gain / loss'], ['setup', 'Classes & policy']]);
    if (t === 'runs') return head + faRuns(post);
    if (t === 'adjust') return head + faAdjust(post);
    if (t === 'disposals') return head + faDisposals();
    if (t === 'setup') return head + `<div class="alert info">Convention: depreciation is charged from <b>${DB.settings.faConvention === 'NEXT_MONTH' ? 'the month after' : 'the month in which'}</b> the asset is available for use, and not from the month of disposal. The class is matched by asset type first, then by asset category. Items costing less than the class threshold are expensed and not shown in the register.</div>` +
      cfgPanel('depreciationClasses', [{ h: 'Applies to', f: c => esc(c.assetTypeId ? nm('assetTypes', c.assetTypeId) : c.assetCategoryId ? nm('assetCategories', c.assetCategoryId) : 'All other assets') }, { h: 'Method', f: c => c.method === 'RB' ? `Reducing balance ${num(c.rbRatePct) || '–'}%` : 'Straight line' },
        { h: 'Life', num: 1, f: c => c.usefulLifeMonths + ' months' }, { h: 'Residual', num: 1, f: c => num(c.residualPct) + '%' }, { h: 'Capitalise from', num: 1, f: c => money(c.capitaliseFrom) }, { h: 'GL (cost / acc. dep. / expense)', f: c => `<span class="mono small">${esc([c.glAsset, c.glAccum, c.glExpense].join(' / '))}</span>` }]);
    const at = ROUTE.p.at || lastPosted() || thisMonth(); ROUTE.p.at = at;
    const PL = postedMap(), all = ROUTE.p.all === '1';
    const rows = faAssets().map(a => ({ a, v: faValue(a, at, PL) })).filter(r => all || r.v.p.capital);
    const tot = k => rows.filter(r => r.v.p.capital).reduce((n, r) => n + r.v[k], 0);
    return head + `<div class="cards">${card(money(tot('cost')), 'Cost (LKR)')}${card(money(tot('acc')), 'Accumulated depreciation')}${card(money(tot('imp')), 'Impairment')}${card(money(tot('nbv')), 'Carrying amount (NBV) at ' + at, 'good')}</div>
      <div class="panel"><div class="t-tools"><label class="small muted" for="faAt">As at end of</label><input class="inp" type="month" id="faAt" value="${at}" style="max-width:170px" onchange="go('as-deprec',{t:'register',at:this.value,all:'${all ? 1 : 0}'})">
        <label class="chk"><input type="checkbox" ${all ? 'checked' : ''} onchange="go('as-deprec',{t:'register',at:'${at}',all:this.checked?'1':'0'})"> Include items below the capitalisation threshold</label>
        <button class="btn sm" onclick="faExport('${at}')">${ic('download')}Export register</button></div>
      ${table([{ h: 'Asset', f: r => `<b>${esc(r.a.tag)}</b> ${esc(r.a.name)}<div class="small muted">${esc(nm('locations', r.a.locationId))}</div>` }, { h: 'Class', f: r => esc(r.v.p.c ? r.v.p.c.name : '— no class —') },
        { h: 'Available for use', f: r => fd(r.v.p.start) }, { h: 'Method / life', f: r => r.v.p.method === 'RB' ? `RB ${Math.round(r.v.p.rate * 10) / 10}%` : `SL ${r.v.p.life} m` }, { h: 'Cost', num: 1, f: r => money(r.v.cost) },
        { h: 'Acc. depreciation', num: 1, f: r => money(r.v.acc) }, { h: 'Impairment', num: 1, f: r => r.v.imp ? money(r.v.imp) : '—' }, { h: 'NBV', num: 1, f: r => `<b>${money(r.v.nbv)}</b>` }, { h: 'Charge for ' + at, num: 1, f: r => money(r.v.periodDep) }, { h: 'Status', f: r => faStatus(r.a, r.v) }],
        rows, { onRow: r => `faAsset('${r.a.id}')`, empty: 'No assets with a cost and an available-for-use date. Open an asset and fill in its IAS 16 data.' })}</div>`;
  };
  window.faExport = function (at) {
    const PL = postedMap();
    downloadCsv(`Fixed_asset_register_${at}.csv`, faAssets().map(a => ({ a, v: faValue(a, at, PL) })).filter(r => r.v.p.capital).map(({ a, v }) => ({ Tag: a.tag, Asset: a.name, Serial: a.serialNo || '', Location: nm('locations', a.locationId), 'Cost centre': a.costCentre || '', Class: v.p.c ? v.p.c.name : '', 'Available for use': v.p.start, Method: v.p.method, 'Life (months)': v.p.life, 'Residual value': v.p.residual.toFixed(2), Cost: v.cost.toFixed(2), 'Accumulated depreciation': v.acc.toFixed(2), Impairment: v.imp.toFixed(2), Revaluation: v.reval.toFixed(2), NBV: v.nbv.toFixed(2), ['Charge ' + at]: v.periodDep.toFixed(2) })));
  };
  window.faAsset = function (id) {
    const a = Q.get('items', id); if (!a) return;
    const PL = postedMap(), now = ROUTE.p.at || thisMonth(), v = faValue(a, now, PL), post = hasPermission('FA_POST');
    const sched = []; if (v.p.capital) { let m = ym(v.p.start); for (let i = 0; i < 400 && sched.length < 600; i++) { const x = faValue(a, m, PL); sched.push({ m, dep: x.periodDep, acc: x.acc, nbv: x.nbv, posted: !!(PL[m] && PL[m][a.id] !== undefined) }); if (x.ended || (x.nbv <= v.p.residual + 0.01 && m >= now) || m >= addMonthsYm(now, 24)) break; m = addMonthsYm(m, 1); } }
    const fields = [N('acquisitionCost', 'Cost (purchase price + import duty + non-refundable taxes + delivery and installation)', { req: 1 }), D_('depStartDate', 'Available for use from (blank = received date)'), N('usefulLifeMonths', 'Useful life (months; blank = class)'),
      N('residualValue', 'Residual value (LKR; blank = class %)'), S_('depMethod', 'Method (blank = class)', [{ v: 'SL', l: 'Straight line' }, { v: 'RB', l: 'Reducing balance' }]), N('rbRatePct', 'Reducing balance rate % (blank = class)'), T('costCentre', 'Cost centre'), B('notCapitalised', 'Expensed – do not capitalise')];
    openModal(`${a.tag} – ${a.name}`, `<dl class="kv"><dt>Class</dt><dd>${esc(v.p.c ? v.p.c.name : 'No class matches – set one up under Classes & policy')}</dd><dt>Cost</dt><dd>${money(v.cost)}</dd><dt>Accumulated depreciation</dt><dd>${money(v.acc)}</dd><dt>Carrying amount ${now}</dt><dd><b>${money(v.nbv)}</b></dd></dl>
      ${post ? `<div class="fset"><legend>IAS 16 data</legend>${formHtml(fields, Object.assign({}, a, { acquisitionCost: num(a.acquisitionCost) || num(a.value) || '' }))}<p class="small muted">After a month is posted, a new life, residual value or method applies from the next month (change in accounting estimate).</p></div>` : ''}
      <h4 style="margin:12px 0 4px">Depreciation schedule</h4>${table([{ h: 'Month', f: s => s.m + (s.posted ? ' ' + badge('posted', 'green') : '') }, { h: 'Charge', num: 1, f: s => money(s.dep) }, { h: 'Accumulated', num: 1, f: s => money(s.acc) }, { h: 'NBV', num: 1, f: s => money(s.nbv) }], sched.slice(-36), { noTools: 1, empty: 'Not depreciated – fill in the cost and date.' })}`,
      post ? [{ label: 'Close' }, { label: 'Save IAS 16 data', cls: 'pri', onClick: o => { try { const val = readForm($('.modal-b', o), fields); Object.assign(a, val); stamp(a); audit('ASSET_IAS16_UPDATED', 'Asset', a.id, `${a.tag}: cost ${val.acquisitionCost}, life ${val.usefulLifeMonths || 'class'}`, a.locationId); closeModal(o.id); commit('Saved.'); } catch (e) { toast(e.message, 'err'); } return false; } }] : [{ label: 'Close' }], 'wide');
  };
  function runLines(period) {
    const PL = postedMap();
    return faAssets().map(a => ({ a, v: faValue(a, period, PL) })).filter(r => r.v.p.capital && r.v.periodDep > 0).map(r => ({ assetId: r.a.id, classId: r.v.p.c ? r.v.p.c.id : '', locationId: r.a.locationId || '', costCentre: r.a.costCentre || '', amount: r.v.periodDep }));
  }
  function journalOf(lines) {
    const by = {}; lines.forEach(l => { const k = l.classId; (by[k] = by[k] || { classId: k, amount: 0 }).amount += l.amount; });
    return Object.values(by).map(j => { const c = byId('depreciationClasses', j.classId) || {}; return { classId: j.classId, glExpense: c.glExpense || '', glAccum: c.glAccum || '', amount: Math.round(j.amount * 100) / 100 }; });
  }
  function faRuns(post) {
    const runs = list('depreciationRuns').slice().sort((a, b) => String(b.period).localeCompare(a.period)), last = lastPosted();
    const next = last ? addMonthsYm(last, 1) : thisMonth();
    return (post ? `<div class="panel"><h3>Run depreciation</h3><div class="pb"><div class="t-tools"><label class="small muted" for="faRunP">Month</label><input class="inp" type="month" id="faRunP" value="${next}" ${last ? `min="${next}" max="${next}"` : `max="${thisMonth()}"`} style="max-width:170px"><button class="btn pri" onclick="faRunPreview()">Calculate</button></div>
      <p class="small muted" style="margin:0">${last ? `Months are posted in order – the next month is ${next}.` : 'Choose the first month to post. Earlier months are calculated but not posted.'} A month cannot be later than the current month.</p></div></div>` : '') +
      `<div class="panel">${table([{ h: 'Month', f: r => `<b>${r.period}</b>` }, { h: 'Assets', num: 1, f: r => (r.lines || []).length }, { h: 'Charge (LKR)', num: 1, f: r => money(r.total) }, { h: 'Status', f: r => r.status === 'POSTED' ? badge('Posted', 'green') : badge('Reversed', 'red') },
        { h: 'Posted by', f: r => esc(userName(r.postedBy)) + `<div class="small muted">${fdt(r.postedDate)}</div>` }, { h: '', f: r => `<button class="btn sm" onclick="faJournal('${r.id}')">${ic('download')}Journal</button>${post && r.status === 'POSTED' && r.period === last ? ` <button class="btn sm dan" onclick="faReverse('${r.id}')">Reverse</button>` : ''}` }], runs, { empty: 'No depreciation posted yet.', noTools: 1 })}</div>`;
  }
  window.faRunPreview = function () {
    const p = $('#faRunP').value, last = lastPosted();
    if (!/^\d{4}-\d{2}$/.test(p)) return toast('Choose the month.', 'err');
    if (p > thisMonth()) return toast('You cannot post a future month.', 'err');
    if (last && p !== addMonthsYm(last, 1)) return toast('Post ' + addMonthsYm(last, 1) + ' next.', 'err');
    const lines = runLines(p), jr = journalOf(lines), total = Math.round(lines.reduce((n, l) => n + l.amount, 0) * 100) / 100;
    openModal('Depreciation for ' + p, `<p style="margin-top:0">${lines.length} asset(s), total <b>LKR ${money(total)}</b>.</p>${table([{ h: 'Class', f: j => esc(nm('depreciationClasses', j.classId)) }, { h: 'Dr – expense', f: j => `<span class="mono">${esc(j.glExpense)}</span>` }, { h: 'Cr – accumulated depreciation', f: j => `<span class="mono">${esc(j.glAccum)}</span>` }, { h: 'Amount', num: 1, f: j => money(j.amount) }], jr, { noTools: 1 })}
      <div class="alert warn">Posting locks ${p}. Only the latest month can be reversed.</div>`, [{ label: 'Cancel' }, {
      label: 'Post', cls: 'pri', onClick: o => {
        if (!lines.length) { toast('Nothing to post.', 'warn'); return false; }
        if (list('depreciationRuns').some(x => x.period === p && x.status === 'POSTED')) { toast(p + ' is already posted.', 'err'); return false; }
        const r = stamp({ id: uid('DPR'), period: p, status: 'POSTED', lines, journal: jr, total, postedBy: CU.id, postedDate: nowIso() }, true);
        list('depreciationRuns').push(r); audit('DEPRECIATION_POSTED', 'DepreciationRun', r.id, `${p}: LKR ${money(total)} on ${lines.length} assets`);
        closeModal(o.id); commit('Depreciation for ' + p + ' posted.'); return false;
      }
    }], 'wide');
  };
  window.faReverse = function (id) {
    const r = byId('depreciationRuns', id);
    askComment('Reverse depreciation ' + r.period, 'Reason', true, cm => { Object.assign(r, { status: 'REVERSED', reversedBy: CU.id, reversedDate: nowIso(), reverseReason: cm }); stamp(r); audit('DEPRECIATION_REVERSED', 'DepreciationRun', r.id, `${r.period}: ${cm}`); commit('Reversed. Correct the asset data and post the month again.'); });
  };
  window.faJournal = function (id) {
    const r = byId('depreciationRuns', id);
    downloadCsv(`Depreciation_journal_${r.period}.csv`, (r.journal || []).flatMap(j => [{ Period: r.period, Account: j.glExpense, Description: 'Depreciation – ' + nm('depreciationClasses', j.classId), Debit: j.amount.toFixed(2), Credit: '' }, { Period: r.period, Account: j.glAccum, Description: 'Accumulated depreciation – ' + nm('depreciationClasses', j.classId), Debit: '', Credit: j.amount.toFixed(2) }])
      .concat((r.lines || []).map(l => { const a = Q.get('items', l.assetId) || {}; return { Period: r.period, Account: '', Description: `Detail: ${a.tag || l.assetId} ${a.name || ''} (${nm('locations', l.locationId)}${l.costCentre ? ', CC ' + l.costCentre : ''})`, Debit: l.amount.toFixed(2), Credit: '' }; })));
  };
  const ADJ_TYPES = [{ v: 'IMPAIRMENT', l: 'Impairment loss (IAS 36)' }, { v: 'IMPAIRMENT_REVERSAL', l: 'Reversal of impairment' }, { v: 'REVALUATION', l: 'Revaluation to fair value' }, { v: 'ADDITION', l: 'Subsequent cost (upgrade that extends life or capacity)' }];
  function faAdjust(post) {
    const rows = list('assetValueAdjustments').slice().sort((a, b) => String(b.date).localeCompare(a.date));
    return (post ? `<div class="actions" style="margin-bottom:8px"><button class="btn pri" onclick="faAdj()">${ic('plus')}Record adjustment</button></div>` : '') +
      `<div class="panel">${table([{ h: 'Date', f: x => fd(x.date) }, { h: 'Asset', f: x => { const a = Q.get('items', x.assetId) || {}; return `<b>${esc(a.tag || '')}</b> ${esc(a.name || '')}`; } }, { h: 'Type', f: x => esc((ADJ_TYPES.find(t => t.v === x.type) || {}).l || x.type) },
        { h: 'Amount (LKR)', num: 1, f: x => money(x.amount) + (x.type === 'REVALUATION' ? `<div class="small muted">fair value ${money(x.fairValue)}</div>` : '') }, { h: 'Reason', f: x => `<span class="small">${esc(x.reason)}</span>${x.reference ? `<div class="small muted">${esc(x.reference)}</div>` : ''}` },
        { h: 'By', f: x => esc(userName(x.createdBy)) }, { h: 'Status', f: x => x.status === 'POSTED' ? badge('Posted', 'green') : badge('Reversed', 'red') }], rows, { empty: 'No impairments, revaluations or subsequent costs recorded.' })}</div>`;
  }
  window.faAdj = function () {
    const PL = postedMap(), assets = faAssets().filter(a => faParams(a).capital);
    const fields = [S_('assetId', 'Asset', assets.map(a => ({ v: a.id, l: a.tag + ' ' + a.name })), { req: 1 }), S_('type', 'Type', ADJ_TYPES, { req: 1 }), D_('date', 'Date', { req: 1, val: today() }),
      N('amount', 'Amount (LKR) – for a revaluation enter the new fair value', { req: 1 }), TA_('reason', 'Reason / evidence (valuation report, damage, obsolescence…)', { req: 1 }), T('reference', 'Reference (valuer, report number)')];
    openModal('Record adjustment', formHtml(fields, {}), [{ label: 'Cancel' }, {
      label: 'Post', cls: 'pri', onClick: o => {
        try {
          const v = readForm($('.modal-b', o), fields), a = Q.get('items', v.assetId), last = lastPosted();
          if (v.date > today()) throw new Error('The date cannot be in the future.');
          if (last && ym(v.date) <= last) throw new Error(`${last} is already posted – date the adjustment in a later month.`);
          const cur = faValue(a, ym(v.date), PL); let amount = num(v.amount), fairValue = '';
          if (amount <= 0) throw new Error('Enter an amount above zero.');
          if (v.type === 'IMPAIRMENT' && amount > cur.nbv) throw new Error('An impairment cannot exceed the carrying amount (' + money(cur.nbv) + ').');
          if (v.type === 'IMPAIRMENT_REVERSAL' && amount > cur.imp) throw new Error('Only ' + money(cur.imp) + ' of impairment can be reversed.');
          if (v.type === 'REVALUATION') { fairValue = amount; amount = Math.round((fairValue - cur.nbv) * 100) / 100; }
          const x = stamp({ id: uid('AVA'), assetId: a.id, type: v.type, date: v.date, amount, fairValue, carryingBefore: cur.nbv, reason: v.reason, reference: v.reference, status: 'POSTED' }, true);
          list('assetValueAdjustments').push(x); audit('ASSET_VALUE_ADJUSTED', 'Asset', a.id, `${a.tag}: ${v.type} ${money(amount)} – ${v.reason}`, a.locationId);
          closeModal(o.id); commit('Adjustment posted.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }], 'wide');
  };
  function faDisposals() {
    const PL = postedMap();
    const rows = list('disposalActions').map(d => { const a = Q.get('items', d.assetId); if (!a) return null; const v = faValue(a, addMonthsYm(ym(d.actionDate), -1), PL); return { d, a, v, gain: num(d.proceeds) - (v.p.capital ? v.nbv : 0) }; }).filter(Boolean).sort((x, y) => String(y.d.actionDate).localeCompare(x.d.actionDate));
    const g = rows.reduce((n, r) => n + r.gain, 0);
    return `<div class="cards">${card(rows.length, 'Disposals')}${card(money(rows.reduce((n, r) => n + num(r.d.proceeds), 0)), 'Proceeds (LKR)')}${card(money(g), g >= 0 ? 'Net gain on disposal' : 'Net loss on disposal', g >= 0 ? 'good' : 'bad')}</div>
      <div class="panel">${table([{ h: 'Date', f: r => fd(r.d.actionDate) }, { h: 'Asset', f: r => `<b>${esc(r.a.tag)}</b> ${esc(r.a.name)}` }, { h: 'Method', f: r => esc(nm('disposalMethods', r.d.methodId)) }, { h: 'Cost', num: 1, f: r => money(r.v.cost) },
        { h: 'NBV at disposal', num: 1, f: r => r.v.p.capital ? money(r.v.nbv) : '— (expensed)' }, { h: 'Proceeds', num: 1, f: r => money(r.d.proceeds) }, { h: 'Gain / (loss)', num: 1, f: r => `<b style="color:var(${r.gain >= 0 ? '--green' : '--red'})">${r.gain < 0 ? '(' + money(-r.gain) + ')' : money(r.gain)}</b>` }], rows, { empty: 'No completed disposals.' })}
      <div class="pb"><p class="small muted" style="margin:0">IAS 16.68–71: the gain or loss is the proceeds less the carrying amount; it is recognised in profit or loss, not as revenue.</p></div></div>`;
  }

  /* =============================================================== 6. CUSTOMER SATISFACTION */
  const rated = id => byId('csatResponses', 'CSAT-' + id);
  const isDone = t => ['RESOLVED', 'CLOSED'].includes(tstOf(t).statusCategory);
  const toRate = () => list('helpdeskTickets').filter(t => t.reporterUserId === CU.id && isDone(t) && !rated(t.id) && (t.resolvedDate || t.closedDate || t.modifiedDate) >= addDays(today(), -30));
  if (typeof ACTIONS !== 'undefined' && ACTIONS['hd.transition']) {
    const tr = ACTIONS['hd.transition'], base = tr.local;
    tr.local = function (p) {
      const t0 = Q.get('helpdeskTickets', p && p.ticketId), wasDone = t0 ? isDone(t0) : true;
      const r = base.apply(this, arguments);
      const t = Q.get('helpdeskTickets', p && p.ticketId);
      if (t && !wasDone && isDone(t) && t.reporterUserId && !rated(t.id))
        X.notifyUsers([t.reporterUserId], 'How did we do? ' + t.ticketNo, `Your ticket ${t.ticketNo} – ${t.title} has been resolved. Please rate the service – it takes 10 seconds and helps us improve.`, { m: 'hd-my', p: { rate: t.id } }, 'CSAT_SURVEY');
      return r;
    };
  }
  const shownRate = {};
  if (VIEWS['hd-my']) {
    const baseMy = VIEWS['hd-my'];
    VIEWS['hd-my'] = function () {
      const html = baseMy.apply(this, arguments), due = toRate();
      if (ROUTE.p.rate && !shownRate[ROUTE.p.rate]) { shownRate[ROUTE.p.rate] = 1; setTimeout(() => csatRate(ROUTE.p.rate), 60); }
      if (!due.length) return html;
      const banner = `<div class="alert info" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${ic('star')}<b>How did we do?</b> Rate your resolved ticket${due.length > 1 ? 's' : ''}: ${due.slice(0, 5).map(t => `<button class="btn sm" onclick="csatRate('${t.id}')">${esc(t.ticketNo)}</button>`).join(' ')}</div>`;
      const i = html.indexOf('<div class="page-h">'), j = i < 0 ? -1 : html.indexOf('</div></div>', i);
      return j < 0 ? banner + html : html.slice(0, j + 12) + banner + html.slice(j + 12);
    };
  }
  window.csatRate = function (tid) {
    const t = Q.get('helpdeskTickets', tid); if (!t) return;
    if (rated(t.id)) return toast('You have already rated ' + t.ticketNo + '. Thank you!');
    if (t.reporterUserId !== CU.id) return toast('Only the person who reported the ticket can rate it.', 'warn');
    let score = 0;
    const ov = openModal('Rate ' + t.ticketNo, `<p style="margin-top:0"><b>${esc(t.title)}</b><br><span class="small muted">${esc(t.resolution || '')}</span></p>
      <div class="f">Overall, how satisfied are you? <span class="req">*</span></div><div role="radiogroup" aria-label="Rating from 1 to 5" style="display:flex;gap:6px;margin:6px 0 12px">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="btn csat-s" role="radio" aria-checked="false" aria-label="${n} of 5" data-n="${n}" style="font-size:20px;min-width:44px">☆</button>`).join('')}</div>
      <label class="f" for="csFix">Was the problem fixed?</label><select class="inp" id="csFix">${opt([{ v: 'YES', l: 'Yes' }, { v: 'PARTLY', l: 'Partly' }, { v: 'NO', l: 'No' }], 'YES')}</select>
      <label class="f" for="csCm" style="margin-top:8px">Anything we could do better? (optional)</label><textarea class="inp" id="csCm"></textarea>`, [{ label: 'Not now' }, {
      label: 'Send rating', cls: 'pri', onClick: o => {
        if (!score) { toast('Choose 1 to 5 stars.', 'err'); return false; }
        const r = stamp({ id: 'CSAT-' + t.id, ticketId: t.id, ticketNo: t.ticketNo, userId: CU.id, score, fixed: $('#csFix', o).value, comment: $('#csCm', o).value.trim(), date: nowIso(), supportGroupId: t.supportGroupId || '', technicianUserId: t.technicianUserId || '', locationId: t.locationId || '', priorityId: t.priorityId || '' }, true);
        list('csatResponses').push(r);
        if (score <= 2 || r.fixed === 'NO') X.notifyUsers(usersWith('IMPROVEMENT_MANAGE').concat(t.technicianUserId ? [t.technicianUserId] : []), `Low satisfaction: ${t.ticketNo}`, `${userName(CU.id)} rated ${t.ticketNo} – ${t.title} ${score}/5 (fixed: ${r.fixed.toLowerCase()}). ${r.comment}`, { m: 'csat', p: {} }, 'CSAT_LOW');
        closeModal(o.id); commit('Thank you for your feedback!'); return false;
      }
    }]);
    $$('.csat-s', ov).forEach(b => b.addEventListener('click', () => { score = +b.dataset.n; $$('.csat-s', ov).forEach(x => { const on = +x.dataset.n <= score; x.textContent = on ? '★' : '☆'; x.setAttribute('aria-checked', String(+x.dataset.n === score)); x.style.color = on ? 'var(--amber)' : ''; }); }));
  };
  VIEWS.csat = function () {
    const days = num(ROUTE.p.d) || 90, since = addDays(today(), -days);
    const vis = new Set(visibleTickets().map(t => t.id));
    const rs = list('csatResponses').filter(r => day(r.date) >= since && vis.has(r.ticketId));
    const resolved = visibleTickets().filter(t => isDone(t) && day(t.resolvedDate || t.closedDate) >= since);
    const sat = rs.filter(r => r.score >= 4).length, avg = rs.length ? rs.reduce((n, r) => n + r.score, 0) / rs.length : 0;
    const grp = (fn, label) => { const g = {}; rs.forEach(r => (g[fn(r)] = g[fn(r)] || []).push(r)); return `<div class="panel"><h3>${label}</h3>${table([{ h: label.replace('By ', ''), f: x => `<b>${esc(x[0])}</b>` }, { h: 'Ratings', num: 1, f: x => x[1].length }, { h: 'Average', num: 1, f: x => (x[1].reduce((n, r) => n + r.score, 0) / x[1].length).toFixed(2) }, { h: 'Satisfied (4–5)', num: 1, f: x => pctTxt(x[1].filter(r => r.score >= 4).length, x[1].length) }], Object.entries(g).sort((a, b) => b[1].length - a[1].length), { noTools: 1, empty: 'No ratings.' })}</div>`; };
    return pageHead('Customer satisfaction', 'After a ticket is resolved, the person who reported it is asked to rate the service (1–5 stars). Low ratings alert the improvement team and can be logged in the continual improvement register.') +
      `<div class="panel"><div class="t-tools"><select class="inp" style="max-width:200px" aria-label="Period" onchange="go('csat',{d:this.value})">${opt([{ v: 30, l: 'Last 30 days' }, { v: 90, l: 'Last 90 days' }, { v: 365, l: 'Last 12 months' }], days)}</select></div></div>
      <div class="cards">${card(pctTxt(sat, rs.length), 'CSAT – satisfied (4–5 stars)', rs.length ? (sat / rs.length >= 0.85 ? 'good' : sat / rs.length >= 0.7 ? 'warn' : 'bad') : '')}${card(rs.length ? avg.toFixed(2) + ' / 5' : '—', 'Average rating')}${card(pctTxt(rs.length, resolved.length), 'Response rate (' + rs.length + ' of ' + resolved.length + ')')}${card(pctTxt(rs.filter(r => r.fixed === 'YES').length, rs.length), 'Fixed first time (reporter’s view)')}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px">${grp(r => nm('supportGroups', r.supportGroupId), 'By support group')}${grp(r => r.technicianUserId ? userName(r.technicianUserId) : '—', 'By technician')}${grp(r => nm('locations', r.locationId), 'By store')}</div>
      <div class="panel"><h3>Comments and low ratings</h3>${table([{ h: 'Date', f: r => fd(r.date) }, { h: 'Ticket', f: r => `<b>${esc(r.ticketNo)}</b>` }, { h: 'Rating', f: r => `<span style="color:var(--amber)">${'★'.repeat(r.score)}</span>${'☆'.repeat(5 - r.score)}` }, { h: 'Fixed', f: r => esc(r.fixed) },
        { h: 'Comment', f: r => esc(r.comment || '') }, { h: 'From', f: r => esc(userName(r.userId)) }, { h: '', f: r => hasPermission('IMPROVEMENT_MANAGE') && (r.score <= 3 || r.fixed !== 'YES') ? `<button class="btn sm" onclick="event.stopPropagation();csiEdit(null,{source:'CSAT',sourceRef:'${esc(r.ticketNo)}',title:'Feedback on ${esc(r.ticketNo)}',description:${esc(JSON.stringify(r.comment || ''))}})">Log improvement</button>` : '' }],
        rs.filter(r => r.comment || r.score <= 3).sort((a, b) => String(b.date).localeCompare(a.date)), { onRow: r => `go('hd-ticket',{id:'${r.ticketId}'})`, empty: 'No comments or low ratings in this period.' })}</div>`;
  };

  /* =============================================================== 7. CONTINUAL IMPROVEMENT */
  const CSI_SOURCES = [{ v: 'CSAT', l: 'Customer feedback' }, { v: 'SLA_BREACH', l: 'SLA breach / report' }, { v: 'PROBLEM', l: 'Problem / major incident' }, { v: 'CHANGE_REVIEW', l: 'Change review' }, { v: 'AUDIT', l: 'Audit / compliance' }, { v: 'STAFF_IDEA', l: 'Staff idea' }, { v: 'SUPPLIER', l: 'Supplier review' }];
  const CSI_STATES = { IDENTIFIED: ['Identified', 'amber'], APPROVED: ['Approved', 'blue'], IN_PROGRESS: ['In progress', 'blue'], COMPLETED: ['Completed – measuring', 'amber'], VERIFIED: ['Benefit verified', 'green'], REJECTED: ['Not taken forward', ''] };
  VIEWS.csi = function () {
    const st = ROUTE.p.st || 'OPEN', all = list('improvements');
    const rows = all.filter(x => st === 'ALL' || (st === 'OPEN' ? !['VERIFIED', 'REJECTED'].includes(x.status) : x.status === st)).sort((a, b) => ({ HIGH: 0, MEDIUM: 1, LOW: 2 }[a.priority] - { HIGH: 0, MEDIUM: 1, LOW: 2 }[b.priority]) || String(a.targetDate || '9').localeCompare(String(b.targetDate || '9')));
    return pageHead('Continual improvement register', 'Ideas and actions to improve IT service for the stores – from customer feedback, SLA breaches, problems, change reviews, audits and staff. ITIL 4 continual improvement model: where are we now, where do we want to be, how do we get there, did we get there?',
      `<button class="btn pri" onclick="csiEdit()">${ic('plus')}${hasPermission('IMPROVEMENT_MANAGE') ? 'New improvement' : 'Suggest an improvement'}</button>`) +
      `<div class="cards">${card(all.filter(x => x.status === 'IDENTIFIED').length, 'New suggestions', 'warn')}${card(all.filter(x => ['APPROVED', 'IN_PROGRESS'].includes(x.status)).length, 'In progress')}${card(all.filter(x => !['VERIFIED', 'REJECTED', 'COMPLETED'].includes(x.status) && x.targetDate && x.targetDate < today()).length, 'Past target date', 'bad')}${card(all.filter(x => x.status === 'VERIFIED').length, 'Benefits verified', 'good')}</div>
      <div class="panel"><div class="t-tools"><select class="inp" style="max-width:240px" aria-label="Show" onchange="go('csi',{st:this.value})">${opt([{ v: 'OPEN', l: 'Open' }, { v: 'ALL', l: 'All' }].concat(Object.entries(CSI_STATES).map(([k, v]) => ({ v: k, l: v[0] }))), st)}</select></div>
      ${table([{ h: 'No.', f: x => `<b>${esc(x.csiNo)}</b>` }, { h: 'Improvement', f: x => `${esc(x.title)}<div class="small muted">${esc((CSI_SOURCES.find(s => s.v === x.source) || {}).l || '')}${x.sourceRef ? ' · ' + esc(x.sourceRef) : ''}</div>` },
        { h: 'Priority', f: x => badge(x.priority || 'MEDIUM', { HIGH: 'red', MEDIUM: 'amber', LOW: '' }[x.priority]) }, { h: 'Owner', f: x => esc(x.ownerId ? userName(x.ownerId) : '—') }, { h: 'Target', f: x => x.targetDate ? (x.targetDate < today() && !['VERIFIED', 'REJECTED', 'COMPLETED'].includes(x.status) ? badge(fd(x.targetDate), 'red') : fd(x.targetDate)) : '—' },
        { h: 'Status', f: x => badge(...(CSI_STATES[x.status] || [x.status])) }], rows, { onRow: x => `csiEdit('${x.id}')`, empty: 'Nothing in this view.' })}</div>`;
  };
  window.csiEdit = function (id, pre) {
    const x = id ? byId('improvements', id) : null, mgr = hasPermission('IMPROVEMENT_MANAGE');
    if (x && !mgr) return openModal(x.csiNo + ' – ' + x.title, `<p>${esc(x.description || '')}</p><p class="small muted">Status: ${esc((CSI_STATES[x.status] || [x.status])[0])}</p>`, [{ label: 'Close' }]);
    const fields = [T('title', 'Improvement', { req: 1, full: 1 }), TA_('description', 'Current situation – what is the problem or opportunity?', { req: 1 }), S_('source', 'Source', CSI_SOURCES, { req: 1 }), T('sourceRef', 'Reference (ticket, change, report)'),
      S_('category', 'Area', [{ v: 'SERVICE_DESK', l: 'Service desk' }, { v: 'STORE_IT', l: 'Store IT' }, { v: 'ASSETS', l: 'Assets and suppliers' }, { v: 'PROCESS', l: 'Process / workflow' }, { v: 'SECURITY', l: 'Security and data protection' }, { v: 'PEOPLE', l: 'People and training' }])]
      .concat(mgr ? [S_('priority', 'Priority', [{ v: 'HIGH', l: 'High' }, { v: 'MEDIUM', l: 'Medium' }, { v: 'LOW', l: 'Low' }], { req: 1 }), S_('ownerId', 'Owner', DB.users.filter(u => u.status === 'ACTIVE').map(u => ({ v: u.id, l: u.name }))), D_('targetDate', 'Target date'),
        T('baseline', 'Baseline – how it measures today'), T('targetMeasure', 'Target – how we will know it worked'), TA_('benefit', 'Expected benefit'), TA_('actions', 'Actions / progress'), TA_('result', 'Measured result'),
        S_('status', 'Status', Object.entries(CSI_STATES).map(([k, v]) => ({ v: k, l: v[0] })), { req: 1 })] : []);
    openModal(x ? x.csiNo + ' – ' + x.title : (mgr ? 'New improvement' : 'Suggest an improvement'), formHtml(fields, x || Object.assign({ source: 'STAFF_IDEA', priority: 'MEDIUM', status: 'IDENTIFIED', category: 'PROCESS' }, pre || {})), [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: o => {
        try {
          const v = readForm($('.modal-b', o), fields);
          if (v.status === 'VERIFIED' && !v.result) throw new Error('Record the measured result before marking the benefit verified.');
          if (x) { Object.assign(x, v); stamp(x); audit('IMPROVEMENT_UPDATED', 'Improvement', x.id, `${x.csiNo}: ${x.status}`); }
          else {
            const n = stamp(Object.assign({ id: uid('CSI'), csiNo: hdNo('CSI'), status: 'IDENTIFIED', priority: 'MEDIUM', raisedBy: CU.id }, v), true);
            list('improvements').push(n); audit('IMPROVEMENT_CREATED', 'Improvement', n.id, `${n.csiNo}: ${n.title}`);
            if (!mgr) X.notifyUsers(usersWith('IMPROVEMENT_MANAGE'), 'Improvement suggested: ' + n.csiNo, `${userName(CU.id)} suggested: ${n.title}`, { m: 'csi', p: {} }, 'CSI_NEW');
          }
          closeModal(o.id); commit(x ? 'Saved.' : 'Thank you – the improvement has been logged.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }], 'wide');
  };

  /* retail helpdesk catalogue for SPAR stores: POS, back office and master data categories with subcategories, keywords (used by
     smart assist) and default impact / urgency. The SaveMor store portal moved to the separate Partner Portal, so its role and
     permission are switched off here. */
  const RC = [
    ['IRPOS_TILL', 'POS', 'POS / till not working or frozen', 'till pos counter frozen hang stuck restart blank screen not starting billing machine', 'LOCATION', 'CRIT'],
    ['IRPOS_CARD', 'POS', 'Card payment terminal (PIN pad)', 'card payment terminal pin pad visa master bank declined transaction ecr swipe tap', 'LOCATION', 'HIGH'],
    ['IRPOS_PRINTER', 'POS', 'Receipt printer', 'receipt printer bill print paper jam not printing faded thermal', 'SINGLE', 'HIGH'],
    ['IRPOS_SCANNER', 'POS', 'Barcode scanner', 'scanner barcode scan not reading beep scanning gun', 'SINGLE', 'HIGH'],
    ['IRPOS_SCALE', 'POS', 'Weighing scale / label printer', 'scale weighing weight label sticker printer fresh produce kg', 'SINGLE', 'MED'],
    ['IRPOS_DRAWER', 'POS', 'Cash drawer', 'cash drawer open not opening key locked', 'SINGLE', 'MED'],
    ['IRPOS_SW', 'POS', 'POS software error or slow', 'error message software slow login cashier user invoice void return refund discount', 'SINGLE', 'HIGH'],
    ['IRPOS_PRICE', 'POS', 'Wrong price or item not found at POS', 'price wrong item not found plu barcode not found mismatch shelf price', 'SINGLE', 'HIGH'],
    ['IRPOS_DAYEND', 'POS', 'Day-end / Z-report at POS', 'day end z report shift close end of day cashier declaration', 'SINGLE', 'HIGH'],
    ['IRBO_GRN', 'BO', 'Stock receiving / GRN posting', 'grn goods received note receiving posting delivery invoice stock in', 'SINGLE', 'MED'],
    ['IRBO_ORDER', 'BO', 'Purchase orders / ordering', 'purchase order po ordering replenishment auto order supplier order', 'SINGLE', 'MED'],
    ['IRBO_STOCK', 'BO', 'Stock count / inventory', 'stock count inventory variance adjustment stock take negative stock', 'SINGLE', 'MED'],
    ['IRBO_REPORT', 'BO', 'Back-office reports', 'report sales report back office cannot open report wrong figures', 'SINGLE', 'LOW'],
    ['IRBO_UPLOAD', 'BO', 'Sales upload / day-end not received', 'sales upload sync not updated day end server transfer missing sales', 'LOCATION', 'HIGH'],
    ['IRBO_LOGIN', 'BO', 'Back-office PC or user login', 'back office pc computer login password locked user account system access', 'SINGLE', 'MED'],
    ['IRMD_NEWITEM', 'MDM', 'New item (article) creation', 'new item article create add product listing barcode new product', 'SINGLE', 'MED'],
    ['IRMD_PRICE', 'MDM', 'Price change', 'price change new price increase reduce selling price update', 'SINGLE', 'MED'],
    ['IRMD_PROMO', 'MDM', 'Promotion set-up', 'promotion promo offer discount deal buy one get one bundle campaign', 'SINGLE', 'MED'],
    ['IRMD_BARCODE', 'MDM', 'Add or change barcode', 'barcode add change ean extra barcode multipack', 'SINGLE', 'MED'],
    ['IRMD_DELIST', 'MDM', 'Block / delist item', 'delist block discontinue stop selling remove item', 'SINGLE', 'LOW'],
    ['IRMD_SUPPLIER', 'MDM', 'Supplier master change', 'supplier vendor master bank details new supplier address', 'SINGLE', 'LOW'],
    ['IRMD_USER', 'MDM', 'POS / system user (new, change, remove)', 'new user cashier user access create user remove user password reset pos user', 'SINGLE', 'MED']];
  const baseMigrateRC = migrateAll;
  migrateAll = function (d) {
    d = baseMigrateRC(d);
    d.settings.seeds = d.settings.seeds || {};
    if (!d.settings.seeds.retailcat1) {
      const add = (col, prefix, rows) => { d[col] = d[col] || []; mk(prefix, rows).forEach(r => { if (!d[col].some(x => x.code === r.code)) d[col].push(r); }); };
      add('supportGroups', 'SG', [['POS', 'POS and back-office support'], ['MDM', 'Master data team']]);
      add('ticketCategories', 'TCA', [['POS', 'POS – point of sale', { defaultSupportGroupId: 'SG-POS', assignmentRule: 'GROUP_QUEUE', ticketTypeCodes: 'INC,SR' }], ['BO', 'Back office', { defaultSupportGroupId: 'SG-POS', assignmentRule: 'GROUP_QUEUE', ticketTypeCodes: 'INC,SR' }],
        ['MDM', 'Master data', { defaultSupportGroupId: 'SG-MDM', assignmentRule: 'GROUP_QUEUE', ticketTypeCodes: 'SR,CHG' }]]);
      add('ticketSubcategories', 'TSC', RC.map(s => [s[0], s[2], { categoryId: 'TCA-' + s[1], keywords: s[3], defaultImpactId: 'IMP-' + s[4], defaultUrgencyId: 'URG-' + s[5] }]));
      // the SaveMor store portal now lives in the separate Partner Portal
      (d.systemRoles || []).filter(r => r.code === 'SAVEMOR_IR' && r.status !== 'INACTIVE').forEach(r => { r.status = 'INACTIVE'; });
      (d.permissions || []).filter(p => p.code === 'IR_PORTAL' && p.status !== 'INACTIVE').forEach(p => { p.status = 'INACTIVE'; });
      (d.users || []).filter(u => u.accountType === 'IR' && u.status === 'ACTIVE').forEach(u => { u.status = 'INACTIVE'; });
      d.settings.seeds.retailcat1 = today();
    }
    return d;
  };

  /* Every ticket needs a call-back number (at least 7 digits) so IT can reach the person who reported it.
     The prototype's own self-tests create tickets without one, so they are exempt while they run. */
  let inSelfTest = false;
  const baseRunSelfTests = runSelfTests;
  runSelfTests = async function () { inSelfTest = true; try { return await baseRunSelfTests.apply(this, arguments); } finally { inSelfTest = false; } };
  // the sample-data tickets (training / test sites) are created without a call-back number; let them through too
  if (typeof seedHelpdeskDemo === 'function') { const baseSeed = seedHelpdeskDemo; seedHelpdeskDemo = function () { inSelfTest = true; try { return baseSeed.apply(this, arguments); } finally { inSelfTest = false; } }; }
  if (ACTIONS['hd.createTicket']) {
    const baseCreate = ACTIONS['hd.createTicket'].local;
    ACTIONS['hd.createTicket'].local = function (p) {
      if (!inSelfTest && String((p && p.contactNumber) || '').replace(/\D/g, '').length < 7) throw new Error('Enter a call-back number (at least 7 digits) so IT can reach you about this ticket.');
      return baseCreate.apply(this, arguments);
    };
  }
  const baseRenderCb = render;
  render = function () {
    const r = baseRenderCb.apply(this, arguments);
    if (ROUTE && (ROUTE.m === 'hd-report' || ROUTE.m === 'svc-catalogue')) setTimeout(() => {
      document.querySelectorAll('#view label, main label').forEach(l => {
        if (/^\s*Contact number/i.test(l.textContent) && !l.dataset.cb) { l.dataset.cb = '1'; l.innerHTML = 'Call-back number <span class="req" style="color:var(--red)">*</span>'; const i = document.getElementById(l.htmlFor); if (i) { i.required = true; i.placeholder = i.placeholder || 'e.g. 077 123 4567'; } }
      });
      // PDPA: collect only what is needed to fix the problem
      document.querySelectorAll('#view textarea, main textarea').forEach(t => {
        const box = t.closest('form, .panel'); if (t.dataset.pdpa || !box || box.querySelector('.pdpa-hint')) return; t.dataset.pdpa = '1';
        t.insertAdjacentHTML('afterend', '<div class="small muted pdpa-hint" style="margin-top:4px">Do not type card numbers, PINs, passwords or customers\' personal details. Photos must not show customers\' faces or card details.</div>');
      });
    }, 0);
    return r;
  };

  /* every new notification type can be routed to e-mail / SMS / WhatsApp in Notification Channels */
  window.SPAR_EXTRA_EVENTS = (window.SPAR_EXTRA_EVENTS || []).concat([['SLA_ESCALATION', 'SLA escalation (level 1–3)'], ['CHG_REVIEW', 'Change needs review / CAB vote'], ['CHG_STATUS', 'Change status update'], ['CHG_OUTAGE', 'Planned IT work at your store'],
    ['CONTRACT_RENEWAL', 'Contract renewal due'], ['CSAT_SURVEY', 'Satisfaction survey after a resolved ticket'], ['CSAT_LOW', 'Low satisfaction rating'], ['CSI_NEW', 'Improvement suggested']]);
})();
