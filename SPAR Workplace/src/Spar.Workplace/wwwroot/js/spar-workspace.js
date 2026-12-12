/* spar-workspace.js - module workspaces.
   The menu shows one entry per main module (menu group). Clicking it opens that module's workspace page:
   header, search, KPI summary, frequently used actions, screen tiles, recent activity, pending approvals and reports.
   Every tile, KPI, action and list is tied to an existing screen and is shown only when canSeeModule() allows that
   screen, so permissions are unchanged. Existing screens and routes are reused as they are.
   Loaded last (after spar-ui.js, whose tree menu this replaces). */
(function () {
  'use strict';
  if (typeof MODULES === 'undefined' || typeof VIEWS === 'undefined') return;
  const WS = 'ws';
  if (!MODULES.some(m => m.k === WS)) MODULES.push({ k: WS, l: 'Workspace', i: 'grid', p: [], g: '', nav: false });

  const baseCan = canSeeModule;
  canSeeModule = function (m) { if (m && m.k === WS) return !!CU; return baseCan.apply(this, arguments); };

  /* ------------------------------------------------------------------ helpers */
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const mod = k => MODULES.find(m => m.k === k);
  const vis = k => { const m = mod(k); return !!(m && safe(() => canSeeModule(m), false)); };
  const gl = g => g === 'Documents' ? 'Documents & Requests' : String(g || '').replace(/\b([a-z])/g, (x, c) => c.toUpperCase());
  const rows = c => (DB[c] || []).filter(r => !r.locationId || safe(() => canAccessLocation(r.locationId), true));
  const code = (c, id) => safe(() => byId(c, id).code, '');
  const tkOpen = t => safe(() => !!byId('ticketStatuses', t.statusId).isOpen, false);
  const isAsset = i => code('assignmentCategories', i.categoryId) === 'ASSET';
  const daysTo = d => d ? Math.round((new Date(String(d).slice(0, 10)) - new Date(today())) / 864e5) : null;
  const ago = d => { const s = (Date.now() - new Date(d)) / 1000; if (!(s >= 0)) return fdt(d);
    return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : s < 86400 ? Math.floor(s / 3600) + ' h ago' : s < 7 * 86400 ? Math.floor(s / 86400) + ' d ago' : fdt(d); };
  const uname = id => safe(() => byId('users', id).name, '') || (id === 'SYSTEM' ? 'System' : '');
  const MODCNT = {};

  /* -------------------------------------------------------------- per-module spec
     kpis    [label, value(), screen, params?, tone?]       tone: warn | bad | ok
     quick   [label, icon, screen, params?, permission?]    or {l, i, m, run} for a custom action
     order   screens shown first, in this order;  names: tile names used in the workspace
     extra   extra tiles {l, d, i, m (screen that must be visible), run}
     pending [label, value(), screen, params?]
     recent  [collection, screen, title(r), open(r)?]
     reports [label, screen, params?]                                                   */
  const OPEN_FB = r => ['NEW', 'IN_PROGRESS', 'OPEN'].includes(r.status);
  const SPEC = {
    Overview: {
      icon: 'home', desc: 'Your day at a glance: approvals, tasks, calendar and contacts.',
      kpis: [['Waiting for my approval', () => myPendingApprovals().length, 'approvals', null, 'warn'],
        ['My open tasks', () => rows('tasks').filter(t => t.ownerUserId === CU.id && taskOpen(t)).length, 'tasks'],
        ['Open tickets', () => visibleTickets().filter(tkOpen).length, 'hd-dash'],
        ['Unread notifications', () => (DB.notifications || []).filter(n => n.userId === CU.id && !n.read).length, 'dashboard']],
      quick: [['Report an issue', 'plus', 'hd-report'], ['My profile', 'user', 'myprofile'], ['Phone directory', 'phone', 'directory'], ['Calendar', 'calendar', 'calendar']],
      pending: [['Approvals waiting for you', () => myPendingApprovals().length, 'approvals']],
      recent: [['helpdeskTickets', 'hd-my', r => `${r.ticketNo} ${r.title || ''}`, r => ['hd-ticket', { id: r.id }]]],
      reports: [['Reports', 'reports']]
    },
    'Supplier portal': { icon: 'supplier', desc: 'Service jobs assigned to your company.' },
    People: {
      icon: 'users', desc: 'Employees, employment records and identity approvals.',
      kpis: [['Active employees', () => scopedEmployments(true).length, 'employees'],
        ['Joined in the last 30 days', () => scopedEmployments(true).filter(e => e.joinedDate >= addDays(today(), -30)).length, 'employments'],
        ['Identity approvals waiting', () => rows('employeeIdApprovals').filter(a => a.status === 'PENDING').length, 'idapprovals', null, 'warn']],
      quick: [['Employees', 'users', 'employees'], ['Employee 360', 'user', 'emp360'], ['Identity approvals', 'check', 'idapprovals']],
      pending: [['Identity approvals', () => rows('employeeIdApprovals').filter(a => a.status === 'PENDING').length, 'idapprovals']],
      recent: [['employments', 'employments', r => safe(() => byId('employeeMasters', r.employeeMasterId).fullName, 'Employment record'), r => ['emp360', { id: r.employeeMasterId }]]],
      reports: [['People reports', 'reports']]
    },
    Access: {
      icon: 'key', desc: 'Access requests, approvals, IT provisioning and system accounts.',
      kpis: [['Waiting for my approval', () => myPendingApprovals().length, 'approvals', null, 'warn'],
        ['Requests waiting for approval', () => rows('accessRequests').filter(r => r.statusCode === 'PENDING_APPROVAL').length, 'requests'],
        ['Waiting for IT', () => provisioningQueue().length, 'provisioning', null, 'warn'],
        ['Active system accounts', () => rows('accounts').filter(a => code('accountStatuses', a.statusId) === 'ACTIVE' || a.status === 'ACTIVE').length, 'accounts']],
      quick: [['New access request', 'plus', 'requests'], ['Approvals', 'check', 'approvals'], ['IT provisioning', 'server', 'provisioning']],
      pending: [['Approvals waiting for you', () => myPendingApprovals().length, 'approvals'], ['Items waiting for IT', () => provisioningQueue().length, 'provisioning']],
      recent: [['accessRequests', 'requests', r => `${r.requestNo || 'Access request'} ${String(r.statusCode || '').replace(/_/g, ' ').toLowerCase()}`]],
      reports: [['Access reports', 'reports']]
    },
    'Store operations': {
      icon: 'box', desc: 'Daily checklists, store audits, cashier shifts and day-to-day store work.',
      kpis: [['Daily checklists done today', () => { const k = SPAR_STOREOPS.dueToday(); return k.done + ' / ' + k.due; }, 'store-checks'],
        ['Critical check failures (7 days)', () => SPAR_STOREOPS.criticalOpen(), 'store-checks', { tab: 'history' }, 'bad'],
        ['Average audit score', () => { const a = SPAR_STOREOPS.auditAvg(); return a == null ? '—' : a + '%'; }, 'store-checks', { tab: 'compliance' }],
        ['Shifts open now', () => rows('cashierShifts').filter(s => s.status === 'OPEN').length, 'cashier']],
      quick: [['Today’s checklists', 'check', 'store-checks'], ['Report an issue', 'plus', 'hd-report'], ['Cashier shifts', 'box', 'cashier'], ['24x7 Retail users', 'users', 'retaillic']],
      order: ['store-checks', 'cashier'],
      recent: [['checklistRuns', 'store-checks', r => `${r.runNo} ${Q.nm('checklistTemplates', r.templateId)} – ${r.status === 'SUBMITTED' ? r.score + '%' : 'in progress'}`, r => ['store-checks', { tab: 'run', id: r.id }]],
        ['cashierShifts', 'cashier', r => `${r.shiftNo || 'Shift'} ${String(r.status || '').toLowerCase()}`]],
      extra: [{ l: '24x7 Retail user requests', d: 'POS user requests, approvals and cards', i: 'users', m: 'retaillic', run: "go('retaillic')" }]
    },
    'Customer care': {
      icon: 'crm', desc: 'Customer complaints and feedback from store QR codes and staff.',
      kpis: [['New', () => rows('customerFeedback').filter(r => r.status === 'NEW').length, 'crm', { t: 'inbox' }, 'warn'],
        ['Open complaints', () => rows('customerFeedback').filter(r => r.kind === 'COMPLAINT' && OPEN_FB(r)).length, 'crm', { t: 'complaints' }, 'bad'],
        ['Feedback in 30 days', () => rows('customerFeedback').filter(r => (r.createdAt || r.createdDate || '') >= addDays(today(), -30)).length, 'crm', { t: 'feedback' }],
        ['Average rating', () => { const r = rows('customerFeedback').filter(x => +x.rating > 0); return r.length ? (r.reduce((n, x) => n + +x.rating, 0) / r.length).toFixed(1) + ' ★' : '—'; }, 'crm', { t: 'insights' }]],
      quick: [['Inbox', 'list', 'crm', { t: 'inbox' }], ['Complaints', 'crm', 'crm', { t: 'complaints' }], ['QR posters', 'grid', 'crm', { t: 'posters' }]],
      pending: [['New complaints and feedback', () => rows('customerFeedback').filter(r => r.status === 'NEW').length, 'crm', { t: 'inbox' }]],
      recent: [['customerFeedback', 'crm', r => `${r.refNo} ${String(r.kind || '').toLowerCase()} - ${String(r.status || '').replace(/_/g, ' ').toLowerCase()}`]],
      reports: [['Customer insights', 'crm', { t: 'insights' }]]
    },
    Helpdesk: {
      icon: 'info', desc: 'IT and store maintenance tickets, guides and branches.',
      kpis: [['Open tickets', () => visibleTickets().filter(tkOpen).length, 'hd-all'],
        ['Not yet assigned', () => visibleTickets().filter(t => tkOpen(t) && !t.technicianUserId).length, 'hd-queue', null, 'warn'],
        ['High priority open', () => visibleTickets().filter(t => tkOpen(t) && ['P1', 'P2'].includes(code('priorities', t.priorityId))).length, 'hd-all', null, 'bad'],
        ['Resolved in 7 days', () => visibleTickets().filter(t => (t.resolvedDate || '') >= addDays(today(), -7)).length, 'hd-dash', null, 'ok'],
        ['My open tickets', () => visibleTickets().filter(t => tkOpen(t) && t.reporterUserId === CU.id).length, 'hd-my']],
      quick: [['Report an issue', 'plus', 'hd-report'], ['My tickets', 'user', 'hd-my'], ['IT work queue', 'server', 'hd-queue'], ['Help centre', 'book', 'hd-help']],
      order: ['hd-home', 'hd-report', 'hd-my', 'hd-store', 'hd-queue', 'hd-all', 'hd-dash'],
      pending: [['Tickets not yet assigned', () => visibleTickets().filter(t => tkOpen(t) && !t.technicianUserId).length, 'hd-queue']],
      recent: [['helpdeskTickets', 'hd-all', r => `${r.ticketNo} ${r.title || ''}`, r => ['hd-ticket', { id: r.id }]]],
      reports: [['Helpdesk reports', 'hd-reports'], ['Helpdesk analytics', 'hd-analytics']]
    },
    'Repair logistics': {
      icon: 'swap', desc: 'Dispatches, repair transfers, workshop and supplier service jobs.',
      kpis: [['Dispatches waiting for approval', () => rows('dispatchRequests').filter(r => code('dispatchStatuses', r.statusId) === 'PENDING_APPROVAL').length, 'hd-dispatch', null, 'warn'],
        ['Items in transit', () => rows('dispatchRequests').filter(r => code('dispatchStatuses', r.statusId) === 'DISPATCHED').length + rows('repairTransfers').filter(r => /TRANSIT|DISPATCH/.test(r.statusCode || '')).length, 'hd-transit'],
        ['Supplier jobs open', () => rows('supplierServiceJobs').filter(j => !['RETURNED', 'VERIFIED', 'CANCELLED'].includes(code('supplierJobStatuses', j.statusId))).length, 'hd-supplier']],
      quick: [['Dispatch approvals', 'check', 'hd-dispatch'], ['Repair transfers', 'swap', 'hd-rtransfers'], ['Workshop', 'settings', 'hd-workshop']],
      pending: [['Dispatches waiting for approval', () => rows('dispatchRequests').filter(r => code('dispatchStatuses', r.statusId) === 'PENDING_APPROVAL').length, 'hd-dispatch']],
      recent: [['repairTransfers', 'hd-rtransfers', r => `${r.transferNo} ${String(r.statusCode || '').toLowerCase()}`],
        ['supplierServiceJobs', 'hd-supplier', r => `${r.jobNo} ${safe(() => byId('supplierJobStatuses', r.statusId).name, '')}`]],
      reports: [['Helpdesk reports', 'hd-reports']]
    },
    'Service management': {
      icon: 'settings', desc: 'Problems, changes, SLAs, tasks and service improvement.',
      kpis: [['Open tasks', () => rows('tasks').filter(taskOpen).length, 'tasks'],
        ['Changes in progress', () => rows('changeRequests').filter(c => !/CLOSED|CANCEL|REJECT|COMPLETE|REVIEW/i.test(c.state || '')).length, 'changes'],
        ['Problems open', () => rows('problems').filter(p => !/CLOSED|RESOLVED/.test(code('problemStatuses', p.statusId))).length, 'hd-problems'],
        ['SLA escalations', () => rows('slaEscalations').length, 'sla', null, 'warn']],
      quick: [['Work & tasks', 'check', 'tasks'], ['New change', 'calendar', 'changes'], ['Knowledge base', 'book', 'hd-kb']],
      pending: [['Changes waiting for approval', () => rows('changeRequests').filter(c => /APPROV|CAB|SUBMIT/i.test(c.state || '')).length, 'changes']],
      recent: [['changeRequests', 'changes', r => `${r.changeNo} ${r.title || ''}`], ['tasks', 'tasks', r => `${r.taskNo} ${r.title || ''}`]],
      reports: [['Customer satisfaction', 'csat'], ['Continual improvement', 'csi']]
    },
    'Issued items': {
      icon: 'link', desc: 'Items issued to employees: assets, accessories, SIMs and security items.',
      kpis: [['Items issued now', () => rows('assignments').filter(a => a.state === 'ISSUED').length, 'assignments'],
        ['Returns outstanding', () => outstandingReturns().length, 'assignments', null, 'warn']],
      quick: [['Employee assignments', 'link', 'assignments']],
      pending: [['Returns outstanding', () => outstandingReturns().length, 'assignments']],
      recent: [['assignments', 'assignments', r => `${safe(() => byId('items', r.itemId).name, 'Item')} ${r.returnedDate ? 'returned' : 'issued'}`]]
    },
    Registers: {
      icon: 'book', desc: 'Licences, Microsoft 365, SIMs, consumables and door access.',
      kpis: [['Licences expiring in 60 days', () => rows('softwareLicences').filter(l => l.status === 'ACTIVE' && l.expiryDate && daysTo(l.expiryDate) <= 60).length, 'licences', null, 'warn'],
        ['Microsoft 365 accounts', () => rows('m365Accounts').filter(a => code('m365Statuses', a.statusId) === 'ACTIVE').length, 'm365'],
        ['24x7 Retail users', () => rows('retailUsers').length, 'retaillic'],
        ['Door requests waiting', () => rows('doorRequests').filter(r => code('doorRequestStatuses', r.statusId) === 'WAITING_IT').length, 'doors', null, 'warn']],
      quick: [['Software licences', 'key', 'licences'], ['24x7 Retail', 'users', 'retaillic'], ['Door access', 'shield', 'doors']],
      pending: [['24x7 Retail user requests', () => rows('retailRequests').filter(r => /PENDING/.test(r.status || '')).length, 'retaillic'],
        ['Door requests waiting for IT', () => rows('doorRequests').filter(r => code('doorRequestStatuses', r.statusId) === 'WAITING_IT').length, 'doors']],
      recent: [['softwareLicences', 'licences', r => `${r.licNo} ${r.name || ''}`], ['retailRequests', 'retaillic', r => `${r.reqNo} ${r.name || ''}`]]
    },
    'Asset management': {
      icon: 'laptop', desc: 'Assets from purchase to disposal: requests, transfers, repairs, scales and calibration, warranties and contracts.',
      kpis: [['Assets', () => rows('items').filter(isAsset).length, 'as-register'],
        ['In repair', () => rows('items').filter(i => isAsset(i) && ['REPAIR', 'WITH_SUPPLIER'].includes(code('itemStatuses', i.itemStatusId))).length, 'as-repairs', null, 'warn'],
        ['Warranties ending in 60 days', () => rows('items').filter(i => isAsset(i) && i.warrantyEnd && daysTo(i.warrantyEnd) >= 0 && daysTo(i.warrantyEnd) <= 60).length, 'as-warranty', null, 'warn'],
        ['Calibrations due in 30 days', () => rows('assetCalibrations').filter(c => c.status === 'RECORDED' && c.nextDueDate && daysTo(c.nextDueDate) <= 30).length, 'reg-dash', { t: 'cal' }, 'warn'],
        ['Licences expiring in 90 days', () => rows('assetLicences').filter(l => l.status === 'ACTIVE' && daysTo(l.expiryDate) <= 90).length, 'reg-dash', { t: 'lic' }, 'bad']],
      quick: [['Asset register', 'laptop', 'as-register'], ['Request an asset', 'plus', 'as-purchase'], ['Transfer an asset', 'swap', 'as-transfers'], ['New gate pass', 'exit', 'as-gatepass'], ['Report a problem', 'info', 'hd-report']],
      order: ['as-register', 'as-purchase', 'as-transfers', 'as-repairs', 'reg-dash', '#lifecycle', '#qr', 'as-reports', 'as-dash'],
      names: { 'as-register': 'Assets', 'as-purchase': 'Asset Requests', 'as-transfers': 'Asset Transfers', 'as-repairs': 'Asset Repairs', 'reg-dash': 'Scale & Calibration Management', 'as-dash': 'Dashboard', 'as-reports': 'Reports' },
      extra: [{ id: '#lifecycle', l: 'Asset Lifecycle', d: 'Pick an asset to see its timeline, compliance and repair costs', i: 'history', m: 'as-register', run: 'sparWsAssetPick()' },
        { id: '#qr', l: 'QR Labels', d: 'Print QR labels from the asset register', i: 'grid', m: 'as-register', run: 'sparWsQr()' },
        { id: 'as-reports', l: 'Reports', d: 'Asset and regulated equipment reports', i: 'chart', m: 'as-reports', run: "go('as-reports')" }],
      pending: [['Asset requests waiting', () => rows('assetPurchaseRequests').filter(r => r.status === 'PENDING').length, 'as-purchase'],
        ['Gate passes waiting', () => rows('gatePasses').filter(r => r.status === 'PENDING').length, 'as-gatepass'],
        ['Repair costs waiting for approval', () => rows('assetRepairs').filter(r => r.status === 'AWAITING_COST_APPROVAL').length, 'reg-dash', { t: 'rpr' }]],
      recent: [['assetPurchaseRequests', 'as-purchase', r => `${r.reqNo} asset request - ${String(r.status || '').toLowerCase()}`],
        ['gatePasses', 'as-gatepass', r => `${r.passNo} gate pass - ${String(r.status || '').toLowerCase()}`],
        ['assetRepairs', 'reg-dash', r => `${r.repairNo} repair - ${String(r.status || '').replace(/_/g, ' ').toLowerCase()}`, r => ['as-asset', { id: r.assetId || r.itemId, tab: 'repaircost' }]],
        ['assetCalibrations', 'reg-dash', r => `${r.calNo} calibration`, r => ['as-asset', { id: r.assetId || r.itemId, tab: 'compliance' }]],
        ['items', 'as-register', r => `${r.tag || ''} ${r.name || ''}`, r => ['as-asset', { id: r.id }], isAsset]],
      reports: [['Asset reports', 'as-reports'], ['Regulated equipment reports', 'reg-dash', { t: 'reports' }], ['Depreciation (IAS 16)', 'as-deprec']]
    },
    'ELV Systems': {
      icon: 'server', desc: 'Network, IP addresses, VLANs, power and UPS.',
      kpis: [['UPS units', () => rows('upsUnits').filter(u => u.status === 'ACTIVE').length, 'elv-power'],
        ['UPS battery older than 3 years', () => rows('upsUnits').filter(u => u.batteryDate && daysTo(u.batteryDate) < -1095).length, 'elv-power', null, 'warn'],
        ['VLANs', () => rows('vlans').length, 'elv-net'], ['IP addresses', () => rows('ipAddresses').length, 'elv-net']],
      quick: [['Network', 'server', 'elv-net'], ['Power & UPS', 'plug', 'elv-power']],
      recent: [['upsUnits', 'elv-power', r => r.name || 'UPS'], ['vlans', 'elv-net', r => 'VLAN ' + (r.vlanId || r.name || '')]]
    },
    Lifecycle: {
      icon: 'history', desc: 'Employee transfers, separation and clearance.',
      kpis: [['Transfers waiting', () => rows('transfers').filter(t => t.statusCode === 'PENDING_APPROVAL').length, 'transfers', null, 'warn'],
        ['Open separations', () => openSeparations().length, 'separations'],
        ['Accounts to disable', () => pendingDisableActions().length, 'separations', null, 'bad']],
      quick: [['New transfer', 'swap', 'transfers'], ['New separation', 'exit', 'separations']],
      pending: [['Transfers waiting for approval', () => rows('transfers').filter(t => t.statusCode === 'PENDING_APPROVAL').length, 'transfers'],
        ['Separations to start', () => rows('separations').filter(s => s.clearanceStatusId === 'CLS-NOTIFIED').length, 'separations']],
      recent: [['transfers', 'transfers', r => `${r.transferNo} transfer`], ['separations', 'separations', r => `${r.separationNo} separation`]]
    },
    Documents: {
      icon: 'file', desc: 'Business requests and approvals, policies, procedures and digital forms.',
      kpis: [['Waiting for me', () => window.SPAR_DOCS ? SPAR_DOCS.myTasks().length : 0, 'eforms', { t: 'todo' }, 'warn'],
        ['My open requests', () => rows('formSubmissions').filter(f => f.requesterId === CU.id && ['PENDING', 'PROCESSING', 'RECEIPT'].includes(f.status)).length, 'eforms', { t: 'mine' }],
        ['Positions without a holder', () => window.SPAR_REQVIS ? SPAR_REQVIS.emptyPositions().length : 0, 'positions', null, 'warn'],
        ['Reviews due in 30 days', () => rows('libraryDocs').filter(d => d.status === 'PUBLISHED' && d.reviewDate && daysTo(d.reviewDate) <= 30).length, 'doclib', null, 'warn']],
      quick: [['New request', 'plus', 'reqcat'], ['Fill a form', 'form', 'eforms'], ['Request reports', 'chart', 'req-reports'], ['Approval positions', 'users', 'positions'], ['Document library', 'book', 'doclib']],
      pending: [['Requests and forms waiting for me', () => window.SPAR_DOCS ? SPAR_DOCS.myTasks().length : 0, 'eforms', { t: 'todo' }]],
      recent: [['libraryDocs', 'doclib', r => `${r.docNo} ${r.title || ''}`], ['formSubmissions', 'eforms', r => `${r.formNo} ${String(r.status || '').toLowerCase()}`]]
    },
    Finance: {
      icon: 'invoice', desc: 'Supplier invoices, approvals, payments and budgets.',
      kpis: [['Invoices in progress', () => rows('invoices').filter(i => !['ARCHIVED', 'CANCELLED', 'PAID'].includes(i.stage)).length, 'inv-register'],
        ['Waiting for department review', () => rows('invoices').filter(i => i.stage === 'DEPT_REVIEW').length, 'inv-register', null, 'warn'],
        ['Due in 7 days', () => rows('invoices').filter(i => !['ARCHIVED', 'CANCELLED', 'PAID'].includes(i.stage) && i.dueDate && daysTo(i.dueDate) <= 7).length, 'inv-register', null, 'bad'],
        ['Active budgets', () => rows('budgets').filter(b => b.status === 'ACTIVE').length, 'budgets']],
      quick: [['Invoice register', 'invoice', 'inv-register'], ['Invoice dashboard', 'chart', 'inv-dash'], ['Budgets', 'money', 'budgets']],
      pending: [['Invoices waiting for department review', () => rows('invoices').filter(i => i.stage === 'DEPT_REVIEW').length, 'inv-register'],
        ['Invoices waiting for finance', () => rows('invoices').filter(i => /^FIN/.test(i.stage || '')).length, 'inv-register']],
      recent: [['invoices', 'inv-register', r => `${r.registerNo} ${r.supplierName || ''} - ${String(r.stage || '').replace(/_/g, ' ').toLowerCase()}`]],
      reports: [['Invoice reports', 'inv-reports']]
    },
    'Master Data': {
      icon: 'masterdata', desc: 'Shared reference data: suppliers and master lists.',
      kpis: [['Active suppliers', () => rows('suppliers').filter(s => s.status === 'ACTIVE').length, 'md-suppliers']],
      quick: [['Supplier master', 'supplier', 'md-suppliers']],
      recent: [['suppliers', 'md-suppliers', r => `${r.code || ''} ${r.name || ''}`]]
    },
    Insight: {
      icon: 'chart', desc: 'Reports, analytics, report maker and audit history.',
      quick: [['Reports', 'chart', 'reports'], ['Report maker', 'funnel', 'report-builder'], ['Audit history', 'history', 'audit']],
      reports: [['All reports', 'reports'], ['Helpdesk reports', 'hd-reports'], ['Asset reports', 'as-reports'], ['Helpdesk analytics', 'hd-analytics']]
    },
    'Custom registers': { icon: 'file', desc: 'Registers built with the Module Builder.' },
    Administration: {
      icon: 'settings', desc: 'Users, sign-in, configuration, workflows, data and appearance.',
      kpis: [['Active users', () => rows('users').filter(u => u.status === 'ACTIVE').length, 'users'],
        ['Password reset requests', () => (DB.passwordResetRequests || []).filter(q => q.status === 'OPEN').length, 'pwrequests', null, 'warn']],
      quick: [['User accounts', 'users', 'users'], ['Configuration', 'settings', 'config'], ['Workflows', 'swap', 'workflows'], ['Appearance', 'settings', 'appearance']],
      pending: [['Password reset requests', () => (DB.passwordResetRequests || []).filter(q => q.status === 'OPEN').length, 'pwrequests']],
      recent: [['users', 'users', r => `${r.name || r.code} - ${String(r.status || '').toLowerCase()}`]],
      reports: [['Audit history', 'audit'], ['Self-tests', 'selftest']]
    },
    Help: { icon: 'help', desc: 'Guides and the mobile app.' }
  };
  const BLURB = {
    dashboard: 'Summary of everything in your scope', myprofile: 'Your details and preferences', directory: 'Find a colleague or store', calendar: 'Maintenance, calibration, licences and visits',
    employees: 'Employee master records', employments: 'Jobs, joins and moves', emp360: 'One view of an employee', idapprovals: 'New employee identity checks', compliance: 'Licences, permits and documents',
    requests: 'Ask for system access', approvals: 'Requests waiting for you', provisioning: 'Accounts for IT to create', accounts: 'All system accounts',
    cashier: 'Open and close cashier shifts', crm: 'Complaints and feedback from customers',
    'hd-home': 'Start here for help', 'hd-report': 'Raise a new ticket', 'hd-my': 'Tickets you reported', 'hd-store': 'Tickets for your store', 'hd-queue': 'Tickets for IT to work on', 'hd-all': 'Every ticket in your scope', 'hd-dash': 'Ticket numbers and trends',
    'as-register': 'Every asset and its details', 'as-purchase': 'Ask for new assets', 'as-transfers': 'Move assets between locations', 'as-repairs': 'Repairs and their costs', 'reg-dash': 'Scales, licences, calibration and repairs',
    'as-dash': 'Asset numbers at a glance', 'as-warranty': 'Warranty dates and claims', 'as-contracts': 'Service contracts', 'as-maint': 'Planned maintenance', 'as-gatepass': 'Assets leaving the premises', 'as-disposal': 'Retire and dispose of assets',
    reports: 'Standard reports', audit: 'Who changed what', 'report-builder': 'Build your own report', doclib: 'Policies and procedures', eforms: 'Digital forms', 'inv-register': 'All supplier invoices', budgets: 'Budgets and spend'
  };

  /* ----------------------------------------------------------------- the menu */
  const navGroups = () => {
    const out = [];
    MODULES.filter(m => m.nav !== false && m.g && safe(() => canSeeModule(m), false)).forEach(m => { if (!out.includes(m.g)) out.push(m.g); });
    return out;
  };
  const curGroup = () => ROUTE.m === WS ? (ROUTE.p && ROUTE.p.g) : safe(() => mod(ROUTE.m).g, '');
  window.sparWs = g => { if (typeof NAVQ !== 'undefined') NAVQ = ''; go(WS, { g }); };

  function groupNav() {
    const sb = document.getElementById('sidebar'); if (!sb || !CU) return;
    for (const k in MODCNT) delete MODCNT[k];
    sb.querySelectorAll('.nav-i').forEach(b => {
      const m = /go\('([^']+)'/.exec(b.getAttribute('onclick') || ''); if (!m) return;
      const c = b.querySelector('.cnt'); MODCNT[m[1]] = (c && parseInt(c.textContent, 10)) || 0;
    });
    const top = sb.querySelector('.nav-top');
    const searching = typeof NAVQ !== 'undefined' && String(NAVQ || '').trim().length > 0;
    if (searching) {   // "Find a screen": a flat list of matching screens, no folders
      const items = [...sb.querySelectorAll('.nav-i')];
      const frag = document.createDocumentFragment(); let g = '';
      items.forEach(b => { const k = (/go\('([^']+)'/.exec(b.getAttribute('onclick') || '') || [])[1]; const mg = safe(() => mod(k).g, '');
        if (mg !== g) { g = mg; const h = document.createElement('div'); h.className = 'nav-g'; h.textContent = gl(g); frag.appendChild(h); } frag.appendChild(b); });
      const empty = sb.querySelector('.nav-g:last-child'); const none = !items.length && empty ? empty.cloneNode(true) : null;
      sb.innerHTML = ''; if (top) sb.appendChild(top); sb.appendChild(frag); if (none) sb.appendChild(none);
      sb.classList.add('ws-nav');
      return;
    }
    const cur = curGroup();
    const html = navGroups().map(g => {
      const n = MODULES.filter(m => m.g === g && m.nav !== false).reduce((s, m) => s + (MODCNT[m.k] || 0), 0);
      const sp = SPEC[g] || {};
      return `<button type="button" class="nav-i ws-g" data-g="${esc(g)}" ${g === cur ? 'aria-current="page"' : ''} onclick="sparWs(this.dataset.g)" title="${esc(gl(g))}">${ic(sp.icon || 'file')}<span>${esc(gl(g))}</span>${n ? `<span class="cnt">${n}</span>` : ''}</button>`;
    }).join('');
    sb.innerHTML = html; if (top) sb.prepend(top);
    sb.classList.add('ws-nav');
  }
  const baseNav = renderNav;
  renderNav = function () {
    const r = baseNav.apply(this, arguments);
    try { groupNav(); const t = document.getElementById('mTitle'); if (t && ROUTE.m === WS) t.textContent = gl(ROUTE.p && ROUTE.p.g); } catch (e) { console.error(e); }
    return r;
  };

  /* breadcrumbs: the module name links back to its workspace */
  const basePH = pageHead;
  pageHead = function () {
    let h = basePH.apply(this, arguments);
    try {
      const m = mod(ROUTE.m);
      if (m && m.g && m.k !== WS) {
        const sep = '<span aria-hidden="true">/</span>';
        h = h.replace(sep + esc(m.g), `${sep}<button type="button" data-g="${esc(m.g)}" onclick="sparWs(this.dataset.g)">${esc(gl(m.g))}</button>`);
      }
    } catch (e) { console.error(e); }
    return h;
  };

  /* ------------------------------------------------------------ workspace page */
  const q = (m, p) => `go('${m}'${p ? ',' + esc(JSON.stringify(p)) : ''})`;
  const toneCls = t => t === 'bad' ? 'ws-bad' : t === 'warn' ? 'warn' : t === 'ok' ? 'ws-ok' : '';

  VIEWS[WS] = function () {
    const groups = navGroups();
    let g = ROUTE.p && ROUTE.p.g;
    if (!groups.includes(g)) { g = groups.includes(curGroup()) ? curGroup() : groups[0]; ROUTE.p = { g }; }
    if (!g) return `<div class="empty">No screens are available to you yet.</div>`;
    const sp = SPEC[g] || {};
    const mods = MODULES.filter(m => m.g === g && m.nav !== false && safe(() => canSeeModule(m), false));

    // tiles: existing screens (+ extra tiles), ordered by the spec
    const names = sp.names || {};
    let tiles = mods.map(m => ({ id: m.k, l: names[m.k] || m.l, sub: names[m.k] && names[m.k] !== m.l ? m.l : '', d: BLURB[m.k] || '', i: m.i, run: `go('${m.k}')`, n: MODCNT[m.k] || 0 }));
    (sp.extra || []).forEach(x => { if (vis(x.m) && !tiles.some(t => t.id === (x.id || x.m))) tiles.push({ id: x.id || x.m, l: x.l, d: x.d, i: x.i, run: x.run, n: 0 }); });
    const ord = sp.order || [];
    tiles.sort((a, b) => { const ia = ord.indexOf(a.id), ib = ord.indexOf(b.id); return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib); });

    const kpis = (sp.kpis || []).filter(k => vis(k[2])).map(k => ({ l: k[0], v: safe(k[1], null), m: k[2], p: k[3], t: k[4] })).filter(k => k.v !== null);
    const quick = (sp.quick || []).filter(x => vis(x[2]) && (!x[4] || hasPermission(x[4])));
    const pend = (sp.pending || []).filter(x => vis(x[2])).map(x => ({ l: x[0], n: safe(x[1], 0) || 0, m: x[2], p: x[3] }));
    mods.forEach(m => { const n = MODCNT[m.k] || 0; if (n && !pend.some(x => x.m === m.k)) pend.push({ l: m.l, n, m: m.k }); });
    const pendShown = pend.filter(x => x.n > 0);
    const reports = (sp.reports || []).filter(x => vis(x[1]));

    // recent activity from the module's own records (already limited to the user's scope by the server)
    let recent = [];
    (sp.recent || []).forEach(([c, m, title, open, keep]) => {
      if (!vis(m)) return;
      (c === 'helpdeskTickets' ? safe(() => visibleTickets(), []) : rows(c)).filter(r => !keep || safe(() => keep(r), false)).forEach(r => {
        const ts = r.modifiedDate || r.createdDate || r.ts; if (!ts) return;
        recent.push({ ts, t: safe(() => title(r), ''), by: uname(r.modifiedBy || r.createdBy), m, go: open ? safe(() => open(r), null) : null });
      });
    });
    recent.sort((a, b) => String(b.ts).localeCompare(String(a.ts))); recent = recent.slice(0, 8);

    const head = `<nav class="crumbs" aria-label="Breadcrumb"><button onclick="go('dashboard')">Home</button><span aria-hidden="true">/</span>${esc(gl(g))}</nav>
      <div class="ws-head"><div class="ws-ico">${ic(sp.icon || 'file')}</div><div class="ws-t"><h1>${esc(gl(g))}</h1>${sp.desc ? `<p>${esc(sp.desc)}</p>` : ''}</div>
      <div class="ws-search"><input class="inp" type="search" id="wsQ" placeholder="Search ${esc(gl(g))}…" aria-label="Search this module" oninput="sparWsFilter(this.value)" onkeydown="sparWsKey(event)"></div></div>`;
    const kpiHtml = kpis.length ? `<div class="cards ws-kpis">${kpis.map(k => `<button type="button" class="card ${toneCls(+k.v ? k.t : '')}" onclick="${q(k.m, k.p)}"><div class="n">${esc(String(k.v))}</div><div class="l">${esc(k.l)}</div></button>`).join('')}</div>` : '';
    const quickHtml = quick.length ? `<section class="ws-sec" data-ws-sec><h2>Frequently used</h2><div class="ws-quick">${quick.map(x => `<button type="button" class="btn ws-q" data-s="${esc(x[0].toLowerCase())}" onclick="${q(x[2], x[3])}">${ic(x[1])}<span>${esc(x[0])}</span></button>`).join('')}</div></section>` : '';
    const tileHtml = `<section class="ws-sec" data-ws-sec><h2>Screens</h2><div class="ws-tiles">${tiles.map((t, i) => `<button type="button" class="ws-tile" style="--d:${i * 25}ms" data-s="${esc((t.l + ' ' + (t.sub || '') + ' ' + t.d).toLowerCase())}" onclick="${esc(t.run)}"><span class="ws-ti">${ic(t.i)}</span><span class="ws-tx"><b>${esc(t.l)}</b>${t.d ? `<small>${esc(t.d)}</small>` : ''}</span>${t.n ? `<span class="cnt">${t.n}</span>` : ''}</button>`).join('')}</div><div class="empty ws-none" hidden>Nothing in ${esc(gl(g))} matches your search.</div></section>`;
    const recHtml = `<div class="panel ws-panel"><h3>Recent activity</h3><div class="pb">${recent.length ? `<ul class="ws-list">${recent.map(r => `<li><button type="button" onclick="${r.go ? q(r.go[0], r.go[1]) : `go('${r.m}')`}"><span class="ws-dot"></span><span class="ws-lt"><b>${esc(r.t)}</b><small>${esc(safe(() => mod(r.m).l, ''))}${r.by ? ' · ' + esc(r.by) : ''}</small></span><time>${esc(ago(r.ts))}</time></button></li>`).join('')}</ul>` : '<div class="empty">No recent activity.</div>'}</div></div>`;
    const penHtml = `<div class="panel ws-panel"><h3>Pending approvals</h3><div class="pb">${pendShown.length ? `<ul class="ws-list">${pendShown.map(x => `<li><button type="button" onclick="${q(x.m, x.p)}"><span class="badge b-amber">${x.n}</span><span class="ws-lt"><b>${esc(x.l)}</b><small>${esc(safe(() => mod(x.m).l, ''))}</small></span><span aria-hidden="true">›</span></button></li>`).join('')}</ul>` : '<div class="empty">Nothing is waiting.</div>'}</div></div>`;
    const repHtml = reports.length ? `<section class="ws-sec" data-ws-sec><h2>Reports</h2><div class="ws-quick">${reports.map(x => `<button type="button" class="btn ws-q" data-s="${esc(x[0].toLowerCase())}" onclick="${q(x[1], x[2])}">${ic('chart')}<span>${esc(x[0])}</span></button>`).join('')}</div></section>` : '';
    return `<div class="ws">${head}${kpiHtml}${quickHtml}${tileHtml}<div class="ws-two">${recHtml}${penHtml}</div>${repHtml}</div>`;
  };

  window.sparWsFilter = v => {
    const s = String(v || '').trim().toLowerCase();
    document.querySelectorAll('.ws [data-s]').forEach(el => { el.hidden = !!s && !el.dataset.s.includes(s); });
    const anyTile = [...document.querySelectorAll('.ws .ws-tile')].some(t => !t.hidden);
    const none = document.querySelector('.ws .ws-none'); if (none) none.hidden = anyTile;
  };
  window.sparWsKey = e => {
    if (e.key === 'Escape') { e.target.value = ''; sparWsFilter(''); }
    if (e.key === 'Enter') { const t = [...document.querySelectorAll('.ws .ws-tile,.ws .ws-q')].find(x => !x.hidden); if (t) t.click(); }
  };
  window.sparWsQr = () => {
    go('as-register');
    setTimeout(() => { const b = document.querySelector('.qr-btn'); if (b) { b.scrollIntoView({ block: 'center' }); b.classList.add('ws-flash'); b.focus(); toast('Filter the register to the assets you want, then press Print QR labels.'); } }, 60);
  };
  window.sparWsAssetPick = () => {
    const list = rows('items').filter(isAsset);
    const opt = a => `<button type="button" class="ws-pick" data-s="${esc(((a.tag || '') + ' ' + (a.name || '') + ' ' + (a.serialNo || '')).toLowerCase())}" onclick="closeAllModals();go('as-asset',{id:'${esc(a.id)}'})"><b>${esc(a.tag || '')}</b> ${esc(a.name || '')}<small>${esc(safe(() => byId('locations', a.locationId).name, ''))}${a.serialNo ? ' · ' + esc(a.serialNo) : ''}</small></button>`;
    openModal('Asset lifecycle', `<p class="small muted">Find an asset to open its lifecycle timeline, compliance and repair costs.</p>
      <input class="inp" type="search" placeholder="Asset tag, name or serial number" oninput="sparWsPick(this.value)" aria-label="Find an asset">
      <div class="ws-picks" id="wsPicks">${list.slice(0, 30).map(opt).join('')}</div>`, null, 'wide');
    window.sparWsPick = v => {
      const s = String(v || '').trim().toLowerCase(), box = document.getElementById('wsPicks'); if (!box) return;
      const hit = list.filter(a => !s || ((a.tag || '') + ' ' + (a.name || '') + ' ' + (a.serialNo || '')).toLowerCase().includes(s)).slice(0, 30);
      box.innerHTML = hit.length ? hit.map(opt).join('') : '<div class="empty">No asset matches.</div>';
    };
  };

  /* -------------------------------------------------------------------- styles */
  const css = document.createElement('style');
  css.textContent = `
  #sidebar.ws-nav .ws-g{font-weight:600}
  #sidebar.ws-nav .ws-g[aria-current="page"]{box-shadow:inset 3px 0 0 var(--side-ink,#fff)}
  .ws-head{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin:4px 0 16px}
  .ws-ico{width:48px;height:48px;border-radius:14px;display:grid;place-items:center;background:var(--green-l);color:var(--green-d,var(--green));flex:none}
  .ws-ico svg{width:26px;height:26px}
  .ws-t{flex:1 1 260px;min-width:0}.ws-t h1{margin:0;font-size:24px}.ws-t p{margin:2px 0 0;color:var(--muted)}
  .ws-search{flex:0 1 320px;min-width:200px}.ws-search .inp{width:100%}
  .ws-kpis .card.ws-bad .n{color:var(--red,#C62828)}.ws-kpis .card.ws-ok .n{color:var(--green)}
  .ws-sec{margin:0 0 18px}.ws-sec>h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:0 0 8px;font-weight:700}
  .ws-quick{display:flex;flex-wrap:wrap;gap:8px}.ws-q{display:inline-flex;align-items:center;gap:6px}.ws-q svg{width:16px;height:16px}
  .ws-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}
  .ws-tile{position:relative;display:flex;align-items:flex-start;gap:12px;text-align:left;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px;cursor:pointer;color:inherit;font:inherit;
    transition:transform .15s,border-color .15s,box-shadow .15s;animation:wsIn .3s ease both;animation-delay:var(--d,0ms)}
  .ws-tile:hover,.ws-tile:focus-visible{transform:translateY(-2px);border-color:var(--green-m,var(--green));box-shadow:0 6px 18px rgba(0,0,0,.08)}
  .ws-tile[hidden]{display:none}
  .ws-ti{width:38px;height:38px;border-radius:10px;display:grid;place-items:center;background:var(--green-l);color:var(--green-d,var(--green));flex:none}.ws-ti svg{width:20px;height:20px}
  .ws-tx{display:flex;flex-direction:column;gap:2px;min-width:0}.ws-tx b{font-size:14px}.ws-tx small{color:var(--muted);font-size:12px;line-height:1.35}
  .ws-tile .cnt{position:absolute;top:10px;right:10px;background:var(--brand-red,#E4253A);color:#fff;border-radius:9px;font-size:11px;padding:0 6px;line-height:18px;font-weight:700}
  .ws-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px;margin:0 0 18px}
  @media (max-width:1100px){.ws-two{grid-template-columns:minmax(0,1fr)}}
  .ws-panel{margin:0}.ws-list{list-style:none;margin:0;padding:0}
  .ws-list button{display:flex;align-items:center;gap:10px;width:100%;background:none;border:0;border-bottom:1px solid var(--line);padding:9px 2px;text-align:left;cursor:pointer;color:inherit;font:inherit}
  .ws-list li:last-child button{border-bottom:0}.ws-list button:hover{background:var(--green-l)}
  .ws-lt{flex:1;min-width:0;display:flex;flex-direction:column}.ws-lt b{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ws-lt small{color:var(--muted);font-size:12px}
  .ws-list time{color:var(--muted);font-size:12px;white-space:nowrap}
  .ws-dot{width:8px;height:8px;border-radius:50%;background:var(--green);flex:none}
  .ws-picks{display:flex;flex-direction:column;gap:4px;margin-top:10px;max-height:52vh;overflow:auto}
  .ws-pick{text-align:left;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:8px 10px;cursor:pointer;color:inherit;font:inherit}
  .ws-pick:hover{border-color:var(--green)}.ws-pick small{display:block;color:var(--muted)}
  .ws-flash{animation:wsFlash 1.2s ease 2}
  @keyframes wsIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
  @keyframes wsFlash{50%{box-shadow:0 0 0 4px var(--green-l);border-color:var(--green)}}
  @media (prefers-reduced-motion:reduce){.ws-tile{animation:none}.ws-flash{animation:none}}
  @media (max-width:760px){.ws-tiles{grid-template-columns:minmax(0,1fr);gap:8px}.ws-tile{align-items:center;padding:10px 12px}.ws-ti{width:34px;height:34px}.ws-tile .cnt{top:50%;transform:translateY(-50%)}.ws-search{flex:1 1 100%}.ws-head h1{font-size:21px}}`;
  document.head.appendChild(css);

  if (typeof sortModules === 'function') sortModules();
  if (typeof CU !== 'undefined' && CU && document.getElementById('sidebar')) { try { renderNav(); } catch (e) { console.error(e); } }
})();
