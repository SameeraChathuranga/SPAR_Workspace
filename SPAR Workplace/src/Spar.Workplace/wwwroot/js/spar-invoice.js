/* =====================================================================
   SPAR Workplace – Invoice Lifecycle & Approval Management
     Digital invoice register (INV-YYYY-000001) replacing the paper book:
     registration with the invoice copy, tax calculation (VAT, SSCL, NBT,
     other – configurable), Goods Received Voucher (asset purchases) and
     Service Completion Record / CLI (services), Department Head review,
     Finance acknowledgement, Finance review, payment tracking, archive,
     documents with versions, full timeline with old / new values,
     dashboards (department, finance, management) and reports.
   Re-uses: suppliers, departments + department heads, locations, cost
   centres, the asset register, helpdesk tickets / supplier jobs, files,
   notifications (e-mail / SMS / WhatsApp) and the audit trail.
   Server: Security/AccessRules.cs (InvoiceRule – stage transitions and
   segregation of duties), Security/ScopeFilter.cs (who sees which invoice),
   Data/RecordStore.cs (unique register no. / supplier invoice no.),
   Notify/NotificationService.cs (overdue stages, payment due).
   ===================================================================== */
'use strict';
(function () {
  const X = window.SPARX;
  const list = k => (DB[k] || (DB[k] = []));
  const num = v => Number(v) || 0;
  const r2 = v => Math.round(num(v) * 100) / 100;
  const money = v => num(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur == null ? '' : cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  const tabsHtml = (mod, cur, defs, keep) => `<div class="tabs" role="tablist">${defs.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${k === cur}" onclick="go('${mod}',Object.assign(${keep || '{}'},{t:'${k}'}))">${l}</button>`).join('')}</div>`;
  const card = (n, l, tone, click) => `<div class="card ${tone || ''}" style="cursor:${click ? 'pointer' : 'default'}" ${click ? `onclick="${click}"` : ''}><div class="n">${n}</div><div class="l">${l}</div></div>`;
  const usersWith = perm => DB.users.filter(u => u.status === 'ACTIVE' && hasPermission(perm, u.id)).map(u => u.id);
  const ym = d => String(d || '').slice(0, 7);
  const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5;

  /* ---------------------------------------------------------------- stages and statuses */
  const STAGE = {
    DRAFT: ['Draft', ''], DEPT_REVIEW: ['With Department Head', 'amber'], BUDGET_APPROVAL: ['Over budget – Budget Controller approval', 'amber'], RETURNED: ['Sent back to requester', 'red'], CLARIFICATION: ['Clarification requested', 'amber'],
    FIN_ACK: ['Awaiting Finance acknowledgement', 'blue'], DOCS_REQUESTED: ['Finance requested documents', 'amber'], FIN_REVIEW: ['Finance review', 'blue'], INFO_REQUESTED: ['Finance requested information', 'amber'],
    ON_HOLD: ['On hold by Finance', 'amber'], PAYMENT: ['Approved for payment', 'blue'], PAID: ['Paid', 'green'], ARCHIVED: ['Archived', ''], REJECTED: ['Rejected', 'red'], CANCELLED: ['Cancelled', ''],
  };
  const APPROVAL = { NOT_SUBMITTED: 'Not submitted', PENDING: 'Pending', BUDGET: 'Budget approval pending', APPROVED: 'Approved', REJECTED: 'Rejected', RETURNED: 'Sent back', CLARIFICATION: 'Clarification requested' };
  const FINANCE = { NOT_RECEIVED: '—', AWAITING_ACK: 'Awaiting acknowledgement', DOCS_REQUESTED: 'Documents requested', ACKNOWLEDGED: 'Acknowledged – in review', INFO_REQUESTED: 'Information requested', ON_HOLD: 'On hold', APPROVED: 'Approved for payment', REJECTED: 'Rejected' };
  const PAYMENT = { NOT_DUE: '—', PENDING: 'Pending', IN_PROGRESS: 'In progress', COMPLETED: 'Completed', CANCELLED: 'Cancelled', ON_HOLD: 'On hold' };
  const REQUESTER_STAGES = ['DRAFT', 'RETURNED', 'CLARIFICATION', 'DOCS_REQUESTED', 'INFO_REQUESTED'];
  const OPEN = s => !['PAID', 'ARCHIVED', 'REJECTED', 'CANCELLED'].includes(s);
  function derive(inv) {
    const s = inv.stage, after = ['FIN_ACK', 'DOCS_REQUESTED', 'FIN_REVIEW', 'INFO_REQUESTED', 'ON_HOLD', 'PAYMENT', 'PAID', 'ARCHIVED'];
    inv.approvalStatus = s === 'DRAFT' || s === 'CANCELLED' ? 'NOT_SUBMITTED' : s === 'DEPT_REVIEW' ? 'PENDING' : s === 'BUDGET_APPROVAL' ? 'BUDGET' : s === 'RETURNED' ? 'RETURNED' : s === 'CLARIFICATION' ? 'CLARIFICATION'
      : s === 'REJECTED' && inv.rejectedStage === 'DEPT_REVIEW' ? 'REJECTED' : 'APPROVED';
    inv.financeStatus = { FIN_ACK: 'AWAITING_ACK', DOCS_REQUESTED: 'DOCS_REQUESTED', FIN_REVIEW: 'ACKNOWLEDGED', INFO_REQUESTED: 'INFO_REQUESTED', ON_HOLD: 'ON_HOLD', PAYMENT: 'APPROVED', PAID: 'APPROVED', ARCHIVED: 'APPROVED' }[s]
      || (s === 'REJECTED' && inv.rejectedStage !== 'DEPT_REVIEW' ? 'REJECTED' : 'NOT_RECEIVED');
    inv.paymentStatus = s === 'PAYMENT' ? ((inv.payment || {}).status || 'PENDING') : s === 'PAID' || s === 'ARCHIVED' ? 'COMPLETED' : 'NOT_DUE';
    if (!after.includes(s) && s !== 'REJECTED' && inv.approvalStatus === 'APPROVED') inv.approvalStatus = 'PENDING';
    if (window.SPAR_BUDGET && s !== 'CANCELLED') { const ck = SPAR_BUDGET.budgetChecks(inv); inv.budgetStatus = SPAR_BUDGET.worst(ck); }
    return inv;
  }

  /* ---------------------------------------------------------------- permissions, roles, lists */
  const PERMS = [
    ['INV_CREATE', 'Register invoices (requester / department user)', ['STORE_MGR', 'STORE_ADMIN', 'ADMIN_OFF', 'IT_USER', 'IT_ADMIN', 'ASSET_OFF', 'OPS_MGR', 'HR_REG', 'HOO', 'REG_MGR', 'SYS_ADMIN', 'FIN_OFFICER']],
    ['INV_VIEW_DEPT', 'View the invoices of own department', ['STORE_MGR', 'STORE_ADMIN', 'ADMIN_OFF', 'IT_USER', 'IT_ADMIN', 'ASSET_OFF', 'OPS_MGR', 'HR_REG', 'HOO', 'REG_MGR']],
    ['INV_DEPT_APPROVE', 'Approve invoices as Department Head', ['OPS_MGR', 'HOO', 'IT_ADMIN', 'REG_MGR']],
    ['INV_FIN_ACK', 'Acknowledge invoices received by Finance', ['FIN_OFFICER', 'FIN_MANAGER']],
    ['INV_FIN_APPROVE', 'Review and approve invoices for payment (Finance Manager)', ['FIN_MANAGER']],
    ['INV_PAY', 'Record invoice payments', ['FIN_OFFICER', 'FIN_MANAGER']],
    ['INV_VIEW_ALL', 'View all invoices, dashboards and reports', ['FIN_OFFICER', 'FIN_MANAGER', 'AUDITOR', 'FINANCE', 'SYS_ADMIN', 'HOO']],
    ['INV_ADMIN', 'Administer invoices – cancel, categories, taxes, cost centres', ['SYS_ADMIN', 'FIN_MANAGER']],
    ['INV_BUDGET_MANAGE', 'Prepare and manage budgets (Budget Controller)', ['BUDGET_CONTROLLER', 'FIN_MANAGER']],
    ['INV_BUDGET_OVERRIDE', 'Approve invoices that exceed a budget', ['BUDGET_CONTROLLER', 'HOO']],
    ['BUDGET_MGMT_APPROVE', 'Approve budgets (management)', ['HOO']],
  ];
  const ROLES = [['FIN_OFFICER', 'Finance Officer', 'Acknowledges invoices, records payments'], ['FIN_MANAGER', 'Finance Manager', 'Reviews and approves invoices for payment'], ['AUDITOR', 'Auditor (read-only)', 'Reads invoices, history and reports'],
    ['BUDGET_CONTROLLER', 'Budget Controller', 'Prepares and monitors budgets, approves invoices over budget']];
  const COLS = ['invoices', 'grvs', 'serviceRecords', 'invoiceCategories', 'invoiceTaxTypes', 'costCentres', 'budgets'];
  const baseMigrate = migrateAll;
  migrateAll = function (d) {
    d = baseMigrate(d);
    ROLES.forEach(([c, n, desc], i) => { if (!d.systemRoles.some(r => r.code === c)) d.systemRoles.push(mk('ROL', [[c, n, { order: 160 + i * 10, description: desc }]])[0]); });
    PERMS.forEach(([c, n, roles]) => { X.ensurePermission(d, c, n, 'Invoices'); roles.forEach(r => X.grantPermission(d, r, c)); });
    ['AUDITOR'].forEach(r => { X.grantPermission(d, r, 'AUDIT_VIEW'); X.grantPermission(d, r, 'FA_VIEW'); });
    COLS.forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
    d.settings.seeds = d.settings.seeds || {};
    if (!d.settings.seeds.inv1) {
      if (!d.invoiceCategories.length) d.invoiceCategories.push(...mk('ICAT', [
        ['ASSET', 'Asset purchase', { requires: 'GRV', defaultDueDays: 30, description: 'Equipment and other assets – a Goods Received Voucher is required.' }],
        ['SERVICE', 'IT service / repair', { requires: 'SERVICE', defaultDueDays: 30, description: 'Repairs and services – a Service Completion Record / CLI is required.' }],
        ['MAINT', 'Maintenance', { requires: 'SERVICE', defaultDueDays: 30, description: 'Preventive and corrective maintenance.' }],
        ['RENTAL', 'Rental service', { requires: 'NONE', defaultDueDays: 30, description: 'Rental-related services and charges.' }],
        ['UTILITY', 'Utility', { requires: 'NONE', defaultDueDays: 14, description: 'Electricity, water, telephone, internet.' }],
        ['OPEX', 'Operational expense', { requires: 'NONE', defaultDueDays: 30, description: 'Other operating costs.' }],
        ['OTHER', 'Other', { requires: 'NONE', defaultDueDays: 30, description: '' }]]));
      if (!d.invoiceTaxTypes.length) d.invoiceTaxTypes.push(...mk('ITAX', [
        ['SSCL', 'Social Security Contribution Levy (SSCL)', { rate: 2.5, order: 10, baseIncludes: '', appliesByDefault: false }],
        ['VAT', 'Value Added Tax (VAT)', { rate: 18, order: 20, baseIncludes: 'SSCL', appliesByDefault: true }],
        ['NBT', 'Nation Building Tax (NBT)', { rate: 0, order: 30, baseIncludes: '', appliesByDefault: false, status: 'INACTIVE', description: 'Abolished from 1 December 2019 – kept for old invoices.' }],
        ['OTHER', 'Other tax / levy', { rate: 0, order: 40, baseIncludes: '', appliesByDefault: false }]]));
      if (!d.costCentres.length) d.costCentres.push(...mk('CC', d.locations.filter(l => l.status === 'ACTIVE').map(l => [l.id.replace(/^LOC-/, ''), l.name, { locationId: l.id, departmentId: '' }])));
      d.settings.invoiceSla = Object.assign({ DEPT_REVIEW: 3, FIN_ACK: 2, FIN_REVIEW: 5, PAYMENT: 7, REQUESTER: 5 }, d.settings.invoiceSla || {});
      d.settings.seeds.inv1 = today();
    }
    if (!d.settings.seeds.inv2) {
      // budget control release: Repair category, Budget Controller sees all invoices
      if (!d.invoiceCategories.some(c => c.code === 'REPAIR')) d.invoiceCategories.push(Object.assign(mk('ICAT', [['REPAIR', 'Repair', { requires: 'SERVICE', defaultDueDays: 30, description: 'Equipment and building repairs – counted against the monthly repair budget.' }]])[0], { order: 15 }));
      X.grantPermission(d, 'BUDGET_CONTROLLER', 'INV_VIEW_ALL');
      d.settings.invoiceSla = Object.assign({ BUDGET_APPROVAL: 2 }, d.settings.invoiceSla || {});
      d.settings.seeds.inv2 = today();
    }
    return d;
  };
  CONFIG_META.push(
    {key:'invoiceCategories',label:'Invoice categories',g:'Finance',perm:'INV_ADMIN',fields:[E('requires','Supporting record required',[{v:'NONE',l:'None'},{v:'GRV',l:'Goods Received Voucher (GRV)'},{v:'SERVICE',l:'Service Completion Record / CLI'}],{req:1}),N('defaultDueDays','Payment due after (days)')]},
    {key:'invoiceTaxTypes',label:'Invoice taxes',g:'Finance',perm:'INV_ADMIN',fields:[N('rate','Rate (%)',{req:1}),N('order','Calculation order'),T('baseIncludes','Calculated on the sub total plus these taxes (codes, comma)'),B('appliesByDefault','Ticked by default on new invoices')]},
    {key:'costCentres',label:'Cost centres',g:'Finance',perm:'INV_ADMIN',fields:[R('departmentId','Department','departments'),R('locationId','Location','locations')]}
  );
  if (!NAV_ORDER.includes('Finance')) NAV_ORDER.splice(Math.max(0, NAV_ORDER.indexOf('Insight')), 0, 'Finance');
  IC.invoice = IC.invoice || '<path d="M6 2h9l5 5v15H6z"/><path d="M15 2v5h5M9 12h8M9 16h8M9 8h3"/>';
  MODULES.push(
    { k: 'inv-dash', l: 'Invoice Dashboard', i: 'chart', p: ['INV_CREATE', 'INV_VIEW_DEPT', 'INV_DEPT_APPROVE', 'INV_FIN_ACK', 'INV_FIN_APPROVE', 'INV_PAY', 'INV_VIEW_ALL'], g: 'Finance' },
    { k: 'inv-register', l: 'Invoice Register', i: 'invoice', p: ['INV_CREATE', 'INV_VIEW_DEPT', 'INV_DEPT_APPROVE', 'INV_FIN_ACK', 'INV_FIN_APPROVE', 'INV_PAY', 'INV_VIEW_ALL'], g: 'Finance' },
    { k: 'inv-reports', l: 'Invoice Reports', i: 'file', p: ['INV_VIEW_ALL', 'INV_DEPT_APPROVE', 'INV_VIEW_DEPT', 'INV_FIN_APPROVE'], g: 'Finance' },
    { k: 'inv', l: 'Invoice', i: 'invoice', p: ['INV_CREATE', 'INV_VIEW_DEPT', 'INV_DEPT_APPROVE', 'INV_FIN_ACK', 'INV_FIN_APPROVE', 'INV_PAY', 'INV_VIEW_ALL'], g: 'Finance', nav: false },
  );
  sortModules();
  window.SPAR_EXTRA_EVENTS = (window.SPAR_EXTRA_EVENTS || []).concat([['INV_SUBMITTED', 'Invoice submitted / received by Finance'], ['INV_APPROVAL', 'Invoice approval required'], ['INV_APPROVED', 'Invoice approved'],
    ['INV_REJECTED', 'Invoice rejected'], ['INV_RETURNED', 'Invoice returned / more information needed'], ['INV_FIN_ACK', 'Invoice acknowledged by Finance'], ['INV_PAYMENT_DUE', 'Invoice payment due'],
    ['INV_PAID', 'Invoice payment completed'], ['INV_OVERDUE', 'Invoice action overdue'], ['INV_BUDGET_OVERRUN', 'Invoice approved over budget']]);

  /* ---------------------------------------------------------------- helpers */
  const invoices = () => list('invoices');
  const nextNo = (prefix, width) => { const y = today().slice(0, 4), k = prefix + '-' + y; DB.settings.counters = DB.settings.counters || {}; DB.settings.counters[k] = (DB.settings.counters[k] || 0) + 1; return `${prefix}-${y}-${String(DB.settings.counters[k]).padStart(width, '0')}`; };
  const catOf = inv => byId('invoiceCategories', inv.categoryId) || {};
  const supName = inv => inv.supplierId ? nm('suppliers', inv.supplierId) : inv.supplierName || '—';
  const stageBadge = s => badge(...(STAGE[s] || [s]));
  function deptHeadFor(depId, requesterId) {
    const dep = byId('departments', depId), h = dep && dep.headUserId;
    return h && h !== requesterId && (byId('users', h) || {}).status === 'ACTIVE' ? h : '';
  }
  function myDepartment() {
    const er = DB.employments.find(e => CU.employeeMasterId && e.employeeMasterId === CU.employeeMasterId && !e.lastWorkingDate);
    return er ? er.departmentId : '';
  }
  const isOwner = inv => inv.requesterId === CU.id || (hasPermission('INV_CREATE') && (hasPermission('INV_VIEW_ALL') || inv.departmentId === myDepartment()));
  const canDept = inv => inv.stage === 'DEPT_REVIEW' && inv.requesterId !== CU.id && (inv.deptHeadUserId ? inv.deptHeadUserId === CU.id || hasPermission('INV_ADMIN') : hasPermission('INV_DEPT_APPROVE'));
  const canAck = inv => inv.stage === 'FIN_ACK' && hasPermission('INV_FIN_ACK');
  const canReview = inv => ['FIN_REVIEW', 'ON_HOLD'].includes(inv.stage) && hasPermission('INV_FIN_APPROVE') && inv.requesterId !== CU.id;
  const canPay = inv => inv.stage === 'PAYMENT' && hasPermission('INV_PAY');
  const canBudget = inv => inv.stage === 'BUDGET_APPROVAL' && hasPermission('INV_BUDGET_OVERRIDE') && inv.requesterId !== CU.id;
  const myAction = inv => (REQUESTER_STAGES.includes(inv.stage) && inv.stage !== 'DRAFT' && isOwner(inv)) || (inv.stage === 'DRAFT' && inv.requesterId === CU.id) || canDept(inv) || canBudget(inv) || canAck(inv) || canReview(inv) || canPay(inv);
  // amounts in LKR (invoices in another currency carry their exchange rate)
  const rateOf = x => num(x.exchangeRate) > 0 ? num(x.exchangeRate) : 1;
  const L = (x, k) => num(x[k]) * rateOf(x);
  const cur = x => x.currency && x.currency !== 'LKR' ? x.currency + ' ' : '';
  const waitingDays = inv => inv.stageAt ? Math.floor(daysBetween(inv.stageAt, nowIso())) : 0;
  const overdue = inv => OPEN(inv.stage) && inv.stage !== 'DRAFT' && inv.dueDate && inv.dueDate < today();
  function log(inv, action, comment, changes) {
    (inv.timeline = inv.timeline || []).push(Object.assign({ at: nowIso(), by: CU.id, action, stage: inv.stage, comment: comment || '' }, changes && changes.length ? { changes } : {}));
    audit('INVOICE_' + action.toUpperCase().replace(/[^A-Z]+/g, '_'), 'Invoice', inv.id, `${inv.registerNo}: ${action}${comment ? ' – ' + comment : ''}${changes && changes.length ? ' (' + changes.map(c => `${c.f}: ${c.from} → ${c.to}`).join('; ') + ')' : ''}`, inv.locationId);
  }
  function move(inv, stage, action, comment, extra) {
    const from = inv.stage;
    Object.assign(inv, extra || {}, { stage, stageAt: nowIso() });
    derive(inv); stamp(inv);
    log(inv, action, comment, from !== stage ? [{ f: 'Stage', from: (STAGE[from] || [from])[0], to: (STAGE[stage] || [stage])[0] }] : null);
  }
  const notifyInv = (users, code, subject, body, inv) => X.notifyUsers(users.filter(Boolean), subject, body, { m: 'inv', p: { id: inv.id } }, code);
  const summary = inv => `${inv.registerNo} – ${supName(inv)} invoice ${inv.invoiceNo}, LKR ${money(inv.grandTotal)}`;

  /* ---------------------------------------------------------------- tax calculation (exclusive / inclusive, compound) */
  function taxTypes() { return activeList('invoiceTaxTypes').slice().sort((a, b) => num(a.order) - num(b.order)); }
  /** lines: [{code,name,rate,amount,manual,on}] – compute amounts for the ticked taxes (manual amounts kept) and totals. */
  function calc(mode, amount, lines) {
    const on = lines.filter(l => l.on);
    const includes = code => String((byCode('invoiceTaxTypes', code) || {}).baseIncludes || '').split(',').map(s => s.trim()).filter(Boolean);
    const run = (sub, exact) => { const amt = {}; on.forEach(l => { const base = sub + includes(l.code).reduce((n, c) => n + (amt[c] || 0), 0); const v = base * num(l.rate) / 100; amt[l.code] = l.manual ? (exact ? 0 : num(l.amount)) : exact ? v : r2(v); }); return amt; };
    let sub;
    if (mode === 'INCLUSIVE') {
      // grand total is known: find the sub total so that sub + taxes = grand (taxes are linear in sub unless typed manually)
      const manual = on.filter(l => l.manual).reduce((n, l) => n + num(l.amount), 0);
      const auto = on.filter(l => !l.manual); const unit = run(1, true); const factor = 1 + auto.reduce((n, l) => n + (unit[l.code] || 0), 0);
      sub = r2((num(amount) - manual) / factor);
    } else sub = r2(amount);
    const amt = run(sub);
    const out = lines.map(l => Object.assign({}, l, { amount: l.on ? r2(amt[l.code]) : 0 }));
    const totalTax = r2(out.reduce((n, l) => n + l.amount, 0));
    let grand = r2(sub + totalTax);
    if (mode === 'INCLUSIVE' && Math.abs(grand - num(amount)) <= 0.05) { sub = r2(sub + (num(amount) - grand)); grand = r2(amount); } // rounding to the printed total
    return { subTotal: sub, lines: out, totalTax, grandTotal: grand };
  }
  const taxLine = (inv, code) => ((inv.tax || {}).lines || []).find(l => l.code === code && l.on) || { amount: 0, rate: 0 };

  /* =============================================================== REGISTER (search and lists) */
  VIEWS['inv-register'] = function () {
    const t = ROUTE.p.t || 'invoices', can = hasPermission('INV_CREATE') || hasPermission('INV_FIN_ACK');
    const head = pageHead('Invoice register', 'The digital invoice register replaces the paper book: every invoice gets a register number (INV-YYYY-000001), its documents, approvals, Finance acknowledgement, payment and full history.',
      can ? `<button class="btn pri" onclick="invEdit()">${ic('plus')}Register invoice</button>` : '') + tabsHtml('inv-register', t, [['invoices', 'Invoices'], ['awaiting', 'Awaiting invoice' + ((n => n ? ` <span class="badge b-amber">${n}</span>` : '')(awaitingGroups(ROUTE.p.d || '180').length))], ['grv', 'Goods received (GRV)'], ['service', 'Service records / CLI']].concat(hasPermission('CONFIG_EDIT_ALL') ? [['settings', 'Settings']] : []));
    if (t === 'awaiting') return head + awaitingTab();
    if (t === 'grv') return head + linkedTable('grvs');
    if (t === 'service') return head + linkedTable('serviceRecords');
    if (t === 'settings') return head + settingsTab();
    const f = Object.assign({}, ROUTE.p), q = String(f.q || '').toLowerCase().trim();
    const deps = activeList('departments'), cats = activeList('invoiceCategories');
    const grvNo = inv => (byId('grvs', inv.grvId) || {}).grvNo || '', cli = inv => { const s = byId('serviceRecords', inv.serviceRecordId) || {}; return [s.recNo, s.cliNo].filter(Boolean).join(' '); };
    const rows = invoices().filter(inv => {
      if (q && ![inv.registerNo, inv.invoiceNo, supName(inv), grvNo(inv), cli(inv), inv.description, inv.supplierVatNo, assetTags(invAssetIds(inv))].join(' ').toLowerCase().includes(q)) return false;
      if (f.dep && inv.departmentId !== f.dep) return false; if (f.cat && inv.categoryId !== f.cat) return false; if (f.sup && supName(inv) !== f.sup) return false;
      if (f.st && inv.stage !== f.st) return false; if (f.ap && inv.approvalStatus !== f.ap) return false; if (f.fs && inv.financeStatus !== f.fs) return false; if (f.ps && inv.paymentStatus !== f.ps) return false;
      const dk = f.dk === 'received' ? 'receivedDate' : 'invoiceDate';
      if (f.from && String(inv[dk]) < f.from) return false; if (f.to && String(inv[dk]) > f.to) return false;
      const ak = { total: 'grandTotal', tax: 'totalTax', sub: 'subTotal' }[f.ak || 'total'];
      if (f.min !== undefined && f.min !== '' && L(inv, ak) < num(f.min)) return false; if (f.max !== undefined && f.max !== '' && L(inv, ak) > num(f.max)) return false;
      if (f.bs && (inv.budgetStatus || 'NONE') !== f.bs) return false; if (f.cc && inv.costCentreId !== f.cc) return false;
      if (f.mine === '1' && !myAction(inv)) return false; if (f.od === '1' && !overdue(inv)) return false;
      return f.st || f.all === '1' ? true : inv.stage !== 'ARCHIVED' && inv.stage !== 'CANCELLED';
    }).sort((a, b) => String(b.registerNo).localeCompare(a.registerNo));
    const set = (k, v) => `invFilter('${k}',${v})`;
    const sel = (k, label, opts) => `<select class="inp" style="max-width:200px" aria-label="${label}" onchange="${set(k, 'this.value')}"><option value="">${label}</option>${opt(opts, f[k])}</select>`;
    const sups = [...new Set(invoices().map(supName))].sort().map(s => [s, s]);
    const tot = k => money(rows.reduce((n, x) => n + L(x, k), 0));
    return head + `<div class="panel"><div class="pb">
      <div style="display:flex;gap:6px;flex-wrap:wrap"><input class="inp" type="search" style="max-width:360px" placeholder="Search register no., invoice no., supplier, GRV, CLI, asset tag…" aria-label="Search invoices" value="${esc(f.q || '')}" onchange="${set('q', 'this.value')}">
        <label class="chk"><input type="checkbox" ${f.mine === '1' ? 'checked' : ''} onchange="${set('mine', "this.checked?'1':''")}"> Waiting for me</label>
        <label class="chk"><input type="checkbox" ${f.od === '1' ? 'checked' : ''} onchange="${set('od', "this.checked?'1':''")}"> Overdue</label>
        <label class="chk"><input type="checkbox" ${f.all === '1' ? 'checked' : ''} onchange="${set('all', "this.checked?'1':''")}"> Include archived / cancelled</label>
        <button class="btn sm" onclick="go('inv-register',{})">Clear filters</button></div>
      <details style="margin-top:8px" ${['dep', 'cat', 'sup', 'st', 'ap', 'fs', 'ps', 'bs', 'cc', 'from', 'to', 'min', 'max'].some(k => f[k]) ? 'open' : ''}><summary class="small" style="cursor:pointer">Advanced filters</summary>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">${sel('dep', 'All departments', deps.map(d => [d.id, d.name]))}${sel('cat', 'All categories', cats.map(c => [c.id, c.name]))}${sel('sup', 'All suppliers', sups)}
        ${sel('st', 'Any stage', Object.entries(STAGE).map(([k, v]) => [k, v[0]]))}${sel('ap', 'Approval status', Object.entries(APPROVAL))}${sel('fs', 'Finance status', Object.entries(FINANCE).filter(x => x[0] !== 'NOT_RECEIVED'))}${sel('ps', 'Payment status', Object.entries(PAYMENT).filter(x => x[0] !== 'NOT_DUE'))}${sel('bs', 'Budget status', [['GREEN', 'Within budget'], ['AMBER', 'Above threshold'], ['RED', 'Budget exceeded'], ['NONE', 'No budget']])}${sel('cc', 'All cost centres', activeList('costCentres').map(c => [c.id, c.code + ' – ' + c.name]))}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;align-items:center"><select class="inp" style="max-width:170px" aria-label="Date" onchange="${set('dk', 'this.value')}">${opt([['invoice', 'Invoice date'], ['received', 'Received date']], f.dk || 'invoice')}</select>
          <input class="inp" type="date" style="max-width:160px" aria-label="From" value="${esc(f.from || '')}" onchange="${set('from', 'this.value')}"><span class="small muted">to</span><input class="inp" type="date" style="max-width:160px" aria-label="To" value="${esc(f.to || '')}" onchange="${set('to', 'this.value')}">
          <select class="inp" style="max-width:150px" aria-label="Amount" onchange="${set('ak', 'this.value')}">${opt([['total', 'Total amount'], ['sub', 'Invoice amount'], ['tax', 'Tax amount']], f.ak || 'total')}</select>
          <input class="inp" type="number" style="max-width:130px" placeholder="from LKR" aria-label="Minimum amount" value="${esc(f.min || '')}" onchange="${set('min', 'this.value')}"><input class="inp" type="number" style="max-width:130px" placeholder="to LKR" aria-label="Maximum amount" value="${esc(f.max || '')}" onchange="${set('max', 'this.value')}"></div></details></div>
      ${table([{ h: 'Register no.', f: x => `<b class="mono" style="white-space:nowrap">${esc(x.registerNo)}</b><div class="small muted">${fd(x.receivedDate)}</div>` }, { h: 'Supplier / invoice', f: x => `${esc(supName(x))}<div class="small muted">No. ${esc(x.invoiceNo)} · ${fd(x.invoiceDate)}</div>` },
        { h: 'Department', f: x => esc(nm('departments', x.departmentId)) + `<div class="small muted">${esc((catOf(x).name) || '')}</div>` },
        { h: 'Amount', num: 1, f: x => cur(x) + money(x.subTotal) }, { h: 'Tax', num: 1, f: x => cur(x) + money(x.totalTax) }, { h: 'Total', num: 1, f: x => `<b>${cur(x)}${money(x.grandTotal)}</b>` + (cur(x) ? `<div class="small muted">LKR ${money(L(x, 'grandTotal'))}</div>` : '') },
        { h: 'Approval', f: x => `<span class="small">${esc(APPROVAL[x.approvalStatus] || '')}</span>` }, { h: 'Finance', f: x => `<span class="small">${esc(FINANCE[x.financeStatus] || '')}</span>` },
        { h: 'Payment', f: x => `<span class="small">${esc(PAYMENT[x.paymentStatus] || '')}</span>${overdue(x) ? ' ' + badge('Overdue', 'red') : ''}` }, { h: 'Stage', f: x => stageBadge(x.stage) + (['AMBER', 'RED'].includes(x.budgetStatus) && OPEN(x.stage) && window.SPAR_BUDGET ? ' ' + SPAR_BUDGET.levelBadge(x.budgetStatus) : '') + (myAction(x) ? ' ' + badge('Your action', 'amber') : '') }],
        rows, { onRow: x => `go('inv',{id:'${x.id}'})`, empty: 'No invoices match.' })}
      <div class="pb small muted">${rows.length} invoice(s) · amount ${tot('subTotal')} · tax ${tot('totalTax')} · total LKR ${tot('grandTotal')}</div></div>`;
  };
  window.invFilter = function (k, v) { const p = Object.assign({}, ROUTE.p, { t: 'invoices' }); if (v === '' || v == null) delete p[k]; else p[k] = v; go('inv-register', p); };
  function linkedTable(c) {
    const rows = list(c).slice().sort((a, b) => String(b.createdDate).localeCompare(a.createdDate)), grv = c === 'grvs';
    return `<div class="panel">${table([{ h: grv ? 'GRV no.' : 'Record no.', f: x => `<b class="mono">${esc(grv ? x.grvNo : x.recNo)}</b>${!grv && x.cliNo ? `<div class="small muted">CLI ${esc(x.cliNo)}</div>` : ''}` },
      { h: 'Supplier', f: x => esc(x.supplierId ? nm('suppliers', x.supplierId) : x.supplierName || '—') }, { h: grv ? 'Received' : 'Completed', f: x => fd(grv ? x.receivedDate : x.completionDate) },
      { h: 'Details', f: x => `<span class="small">${esc(grv ? (x.items || []).map(i => `${i.qty || 1} × ${i.description}`).join(', ') : x.description || '')}</span>` },
      { h: 'Documents', num: 1, f: x => (x.attachments || []).filter(a => !a.superseded).length }, { h: 'Invoice', f: x => { const inv = byId('invoices', x.invoiceId); return inv ? `<a href="#" onclick="event.preventDefault();go('inv',{id:'${inv.id}'})">${esc(inv.registerNo)}</a>` : '<span class="muted">not linked</span>'; } }],
      rows, { empty: 'None recorded yet.' })}</div>`;
  }
  function settingsTab() {
    const s = DB.settings.invoiceSla || {};
    const row = (k, l) => `<div><label class="f" for="sla_${k}">${l}</label><input class="inp" type="number" min="1" id="sla_${k}" value="${esc(s[k] || '')}"></div>`;
    return `<div class="panel"><h3>Targets for reminders (days)</h3><div class="pb"><p class="small muted" style="margin-top:0">When an invoice waits longer than this at a stage, the person or team holding it is reminded (in the system and by e-mail / SMS / WhatsApp as set in Notification Channels). Finance is also told 3 days before and on the payment due date.</p>
      <div class="fgrid">${row('DEPT_REVIEW', 'Department Head review')}${row('FIN_ACK', 'Finance acknowledgement')}${row('FIN_REVIEW', 'Finance review')}${row('PAYMENT', 'Payment after approval')}${row('REQUESTER', 'Requester to answer')}</div>
      <div class="actions" style="margin-top:8px"><button class="btn pri" onclick="invSaveSla()">Save</button></div>
      <p class="small muted">Categories, taxes and cost centres: <a href="#" onclick="event.preventDefault();go('config',{c:'invoiceCategories'})">Configuration › Finance</a>.</p></div></div>`;
  }
  window.invSaveSla = function () { const s = {}; ['DEPT_REVIEW', 'FIN_ACK', 'FIN_REVIEW', 'PAYMENT', 'REQUESTER'].forEach(k => { s[k] = Math.max(1, num($('#sla_' + k).value) || 1); }); DB.settings.invoiceSla = s; audit('CONFIG_UPDATED', 'Settings', 'invoiceSla', JSON.stringify(s)); commit('Saved.'); };

  /* =============================================================== REGISTER / EDIT AN INVOICE */
  window.invEdit = function (id, preset) {
    const inv = id ? byId('invoices', id) : null;
    if (inv && !canEdit(inv)) return toast('This invoice cannot be changed at its current stage.', 'err');
    const r = inv || Object.assign({ categoryId: (activeList('invoiceCategories')[0] || {}).id, receivedDate: today(), departmentId: myDepartment(), currency: 'LKR', tax: { mode: 'EXCLUSIVE', lines: taxTypes().map(t => ({ code: t.code, name: t.name, rate: num(t.rate), amount: 0, manual: false, on: !!t.appliesByDefault })) } }, preset || {});
    const tax = r.tax || { mode: 'EXCLUSIVE', lines: [] };
    // taxes configured since the invoice was saved are offered too
    const lines = tax.lines.concat(taxTypes().filter(t => !tax.lines.some(l => l.code === t.code)).map(t => ({ code: t.code, name: t.name, rate: num(t.rate), amount: 0, manual: false, on: false })));
    const sups = activeList('suppliers').map(s => [s.id, s.name]);
    const ccs = activeList('costCentres').map(c => [c.id, c.code + ' – ' + c.name]);
    const amountIn = tax.mode === 'INCLUSIVE' ? r.grandTotal : r.subTotal;
    const body = `<div class="fgrid">
      <div><label class="f" for="ivCat">Category <span class="req">*</span></label><select class="inp" id="ivCat">${opt(activeList('invoiceCategories').map(c => [c.id, c.name + (c.requires === 'GRV' ? ' (GRV required)' : c.requires === 'SERVICE' ? ' (service record required)' : '')]), r.categoryId)}</select></div>
      <div><label class="f" for="ivSup">Supplier <span class="req">*</span></label><select class="inp" id="ivSup"><option value="">Not in the supplier list – type the name</option>${opt(sups, r.supplierId)}</select></div>
      <div id="ivSupNameBox"><label class="f" for="ivSupName">Supplier name</label><input class="inp" id="ivSupName" value="${esc(r.supplierName || '')}"></div>
      <div><label class="f" for="ivVatNo">Supplier VAT / TIN number</label><input class="inp" id="ivVatNo" value="${esc(r.supplierVatNo || '')}"></div>
      <div><label class="f" for="ivNo">Supplier invoice number <span class="req">*</span></label><input class="inp" id="ivNo" value="${esc(r.invoiceNo || '')}"></div>
      <div><label class="f" for="ivDate">Invoice date <span class="req">*</span></label><input class="inp" type="date" id="ivDate" value="${esc(r.invoiceDate || '')}"></div>
      <div><label class="f" for="ivRec">Received date <span class="req">*</span></label><input class="inp" type="date" id="ivRec" value="${esc(r.receivedDate || '')}"></div>
      <div><label class="f" for="ivDue">Payment due date</label><input class="inp" type="date" id="ivDue" value="${esc(r.dueDate || '')}"></div>
      <div><label class="f" for="ivDep">Department <span class="req">*</span></label><select class="inp" id="ivDep"><option value="">Select…</option>${opt(activeList('departments').map(d => [d.id, d.name]), r.departmentId)}</select></div>
      <div><label class="f" for="ivCc">Cost centre</label><select class="inp" id="ivCc"><option value="">—</option>${opt(ccs, r.costCentreId)}</select></div>
      <div><label class="f" for="ivLoc">Location</label><select class="inp" id="ivLoc"><option value="">—</option>${opt(activeList('locations').map(l => [l.id, l.name]), r.locationId)}</select></div>
      <div><label class="f" for="ivPo">Purchase order no. (if any)</label><input class="inp" id="ivPo" value="${esc(r.poNumber || '')}"></div>
      <div><label class="f" for="ivCur">Currency</label><select class="inp" id="ivCur">${opt(['LKR', 'USD', 'EUR', 'GBP', 'INR', 'SGD', 'AUD', 'JPY', 'CNY', 'AED'].map(c => [c, c]), r.currency || 'LKR')}</select></div>
      <div id="ivRateBox"><label class="f" for="ivRate">Exchange rate to LKR</label><input class="inp" type="number" step="0.0001" min="0" id="ivRate" value="${esc(r.exchangeRate || '')}" placeholder="e.g. 298.50"></div>
      <div class="full"><label class="f" for="ivDesc">Description – what was bought / done</label><textarea class="inp" id="ivDesc">${esc(r.description || '')}</textarea></div>
      ${assetPicker(r.assetIds || [])}</div>
      <div class="fset" style="margin-top:10px"><legend>Amounts and tax (LKR)</legend><div class="fgrid">
        <div><label class="f" for="ivMode">Amount entered is</label><select class="inp" id="ivMode">${opt([['EXCLUSIVE', 'Before tax (tax exclusive)'], ['INCLUSIVE', 'Including tax (tax inclusive)']], tax.mode)}</select></div>
        <div><label class="f" for="ivAmt" id="ivAmtL">Amount <span class="req">*</span></label><input class="inp" type="number" step="0.01" min="0" id="ivAmt" value="${esc(amountIn == null ? '' : amountIn)}"></div></div>
        <table class="tbl" style="width:100%;margin-top:8px"><thead><tr><th>Tax</th><th style="width:90px">Rate %</th><th style="width:150px">Amount</th><th style="width:110px">Typed by hand</th></tr></thead><tbody>
        ${lines.map((l, i) => `<tr data-tax="${i}"><td><label class="chk"><input type="checkbox" class="txOn" ${l.on ? 'checked' : ''}> ${esc(l.name)}</label></td><td><input class="inp txRate" type="number" step="0.01" value="${esc(l.rate)}"></td><td><input class="inp txAmt" type="number" step="0.01" value="${esc(l.on ? l.amount : '')}"></td><td><label class="chk"><input type="checkbox" class="txMan" ${l.manual ? 'checked' : ''}> manual</label></td></tr>`).join('')}</tbody></table>
        <div id="ivTot" class="small" style="margin-top:6px"></div></div>
      <div class="fset" style="margin-top:10px"><legend>Budget</legend><div id="ivBud"></div></div>
      ${inv ? '' : `<div class="fset" style="margin-top:10px"><legend>Invoice copy <span class="req">*</span></legend><input class="inp" type="file" id="ivFile" accept="application/pdf,image/*"><p class="small muted" style="margin-bottom:0">PDF or a clear photo / scan of the supplier invoice. More documents can be added after saving.</p></div>`}`;
    const ov = openModal(inv ? 'Edit ' + inv.registerNo : 'Register invoice', body, [{ label: 'Cancel' }, { label: inv ? 'Save' : 'Save as draft', cls: inv ? 'pri' : '', onClick: o => { save(o, false); return false; } }].concat(inv ? [] : [{ label: 'Save and continue', cls: 'pri', onClick: o => { save(o, true); return false; } }]), 'wide');
    const root = $('.modal-b', ov);
    const read = () => ({ mode: $('#ivMode', root).value, amount: num($('#ivAmt', root).value), lines: $$('[data-tax]', root).map(tr => { const l = lines[+tr.dataset.tax]; return { code: l.code, name: l.name, rate: num($('.txRate', tr).value), amount: num($('.txAmt', tr).value), manual: $('.txMan', tr).checked, on: $('.txOn', tr).checked }; }) });
    const refresh = () => {
      const v = read(), c = calc(v.mode, v.amount, v.lines);
      $$('[data-tax]', root).forEach((tr, i) => { if (!c.lines[i].manual) $('.txAmt', tr).value = c.lines[i].on ? c.lines[i].amount.toFixed(2) : ''; $('.txAmt', tr).readOnly = !c.lines[i].manual; });
      $('#ivAmtL', root).innerHTML = (v.mode === 'INCLUSIVE' ? 'Total including tax' : 'Amount before tax') + ' <span class="req">*</span>';
      const cc = $('#ivCur', root).value, rate = cc === 'LKR' ? 1 : num($('#ivRate', root).value);
      $('#ivTot', root).innerHTML = `Sub total <b>${money(c.subTotal)}</b> + tax <b>${money(c.totalTax)}</b> = <b>${cc} ${money(c.grandTotal)}</b>${cc !== 'LKR' ? ` = LKR ${rate ? money(c.grandTotal * rate) : '— enter the exchange rate'}` : ''}`;
      $('#ivSupNameBox', root).style.display = $('#ivSup', root).value ? 'none' : '';
      $('#ivRateBox', root).style.display = cc === 'LKR' ? 'none' : '';
      if (window.SPAR_BUDGET) {
        const draft = { id: inv ? inv.id : '__new', departmentId: $('#ivDep', root).value, costCentreId: $('#ivCc', root).value, categoryId: $('#ivCat', root).value, invoiceDate: $('#ivDate', root).value || $('#ivRec', root).value, grandTotal: c.grandTotal, vatAmount: (c.lines.find(l => l.code === 'VAT' && l.on) || {}).amount || 0, exchangeRate: rate || 1 };
        $('#ivBud', root).innerHTML = SPAR_BUDGET.widget(draft);
      }
    };
    // payment terms: the supplier's own terms (Supplier Master) win over the category default
    const setDue = () => { const c = byId('invoiceCategories', $('#ivCat', root).value), sp = byId('suppliers', $('#ivSup', root).value), d = $('#ivDate', root).value || $('#ivRec', root).value; if (d && !$('#ivDue', root).dataset.touched) $('#ivDue', root).value = addDays(d, num(sp && sp.paymentTermsDays) || num(c && c.defaultDueDays) || 30); };
    $('#ivDue', root).addEventListener('change', e => { e.target.dataset.touched = '1'; });
    ['#ivCat', '#ivDate', '#ivRec', '#ivSup'].forEach(s => $(s, root).addEventListener('change', setDue));
    // the supplier's VAT / TIN number comes from the Supplier Master when the box is empty
    const setVat = () => { const sp = byId('suppliers', $('#ivSup', root).value); if (sp && sp.vatNo && !$('#ivVatNo', root).value.trim()) $('#ivVatNo', root).value = sp.vatNo; };
    $('#ivSup', root).addEventListener('change', setVat); setVat();
    $('#ivDep', root).addEventListener('change', () => { const cc = activeList('costCentres').find(c => c.departmentId === $('#ivDep', root).value); if (cc && !$('#ivCc', root).value) $('#ivCc', root).value = cc.id; });
    $('#ivLoc', root).addEventListener('change', () => { const cc = activeList('costCentres').find(c => c.locationId === $('#ivLoc', root).value); if (cc && !$('#ivCc', root).value) $('#ivCc', root).value = cc.id; });
    root.addEventListener('input', refresh); root.addEventListener('change', refresh);
    wireAssetPicker(root);
    if (r.dueDate) $('#ivDue', root).dataset.touched = '1';
    refresh();
    async function save(o, cont) {
      try {
        const v = { categoryId: $('#ivCat', root).value, supplierId: $('#ivSup', root).value, supplierName: $('#ivSup', root).value ? nm('suppliers', $('#ivSup', root).value) : $('#ivSupName', root).value.trim(),
          supplierVatNo: $('#ivVatNo', root).value.trim(), invoiceNo: $('#ivNo', root).value.trim(), invoiceDate: $('#ivDate', root).value, receivedDate: $('#ivRec', root).value, dueDate: $('#ivDue', root).value,
          departmentId: $('#ivDep', root).value, costCentreId: $('#ivCc', root).value, locationId: $('#ivLoc', root).value, poNumber: $('#ivPo', root).value.trim(), description: $('#ivDesc', root).value.trim(),
          currency: $('#ivCur', root).value, exchangeRate: $('#ivCur', root).value === 'LKR' ? 1 : num($('#ivRate', root).value), assetIds: pickedAssets(root) };
        if (v.currency !== 'LKR' && !(v.exchangeRate > 0)) throw new Error('Enter the exchange rate to LKR.');
        const t = read(), c = calc(t.mode, t.amount, t.lines);
        if (!v.categoryId || !v.supplierName || !v.invoiceNo || !v.invoiceDate || !v.receivedDate || !v.departmentId) throw new Error('Complete the category, supplier, invoice number, invoice and received dates and department.');
        if (v.invoiceDate > today() || v.receivedDate > today()) throw new Error('Dates cannot be in the future.');
        if (v.receivedDate < v.invoiceDate) throw new Error('The received date is before the invoice date.');
        if (!(t.amount > 0)) throw new Error('Enter the invoice amount.');
        const norm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const dup = invoices().find(x => x.id !== (inv && inv.id) && x.stage !== 'CANCELLED' && norm(x.invoiceNo) === norm(v.invoiceNo) && (x.supplierId ? x.supplierId === v.supplierId : norm(x.supplierName) === norm(v.supplierName)));
        if (dup) throw new Error(`This supplier invoice is already registered as ${dup.registerNo}.`);
        const fin = { tax: { mode: t.mode, lines: c.lines }, subTotal: c.subTotal, totalTax: c.totalTax, grandTotal: c.grandTotal, vatAmount: (c.lines.find(l => l.code === 'VAT') || {}).amount || 0, lkrTotal: r2(c.grandTotal * v.exchangeRate) };
        let fileAtt = null;
        if (!inv) {
          const fl = $('#ivFile', root).files; if (!fl.length) throw new Error('Attach the invoice copy (PDF or photo).');
          fileAtt = await attFrom(fl, 'INVOICE');
        }
        if (inv) {
          // every changed value is kept in the timeline with its old and new value (tax changes included)
          const ch = []; inv.currency = inv.currency || 'LKR'; inv.exchangeRate = inv.exchangeRate || 1;
          const lab = { currency: 'Currency', exchangeRate: 'Exchange rate', categoryId: 'Category', supplierName: 'Supplier', supplierVatNo: 'Supplier VAT no.', invoiceNo: 'Invoice no.', invoiceDate: 'Invoice date', receivedDate: 'Received date', dueDate: 'Due date', departmentId: 'Department', costCentreId: 'Cost centre', locationId: 'Location', poNumber: 'PO no.', description: 'Description' };
          Object.entries(lab).forEach(([k, l]) => { if (String(inv[k] || '') !== String(v[k] || '')) ch.push({ f: l, from: disp(k, inv[k]), to: disp(k, v[k]) }); });
          if (r2(inv.subTotal) !== fin.subTotal) ch.push({ f: 'Sub total', from: money(inv.subTotal), to: money(fin.subTotal) });
          (fin.tax.lines).forEach(l => { const old = ((inv.tax || {}).lines || []).find(x => x.code === l.code) || { on: false, amount: 0, rate: 0 }; if (!!old.on !== !!l.on || r2(old.amount) !== r2(l.amount) || num(old.rate) !== num(l.rate)) ch.push({ f: 'Tax ' + l.code, from: old.on ? `${old.rate}% = ${money(old.amount)}${old.manual ? ' (manual)' : ''}` : 'not applied', to: l.on ? `${l.rate}% = ${money(l.amount)}${l.manual ? ' (manual)' : ''}` : 'not applied' }); });
          if (r2(inv.grandTotal) !== fin.grandTotal) ch.push({ f: 'Grand total', from: money(inv.grandTotal), to: money(fin.grandTotal) });
          if (inv.tax && inv.tax.mode !== t.mode) ch.push({ f: 'Tax mode', from: inv.tax.mode, to: t.mode });
          if ((inv.assetIds || []).slice().sort().join() !== v.assetIds.slice().sort().join()) ch.push({ f: 'Linked assets', from: assetTags(inv.assetIds) || '—', to: assetTags(v.assetIds) || '—' });
          if (!ch.length) { closeModal(o.id); return; }
          // amounts typed by a person are no longer recalculated from the linked assets
          if (ch.some(c => c.f !== 'Linked assets')) inv.autoAmounts = false;
          Object.assign(inv, v, fin); stamp(inv); log(inv, 'Edited', '', ch);
          closeModal(o.id); commit('Saved – the changes are in the invoice history.');
        } else {
          const n = derive(stamp(Object.assign({ id: uid('INV'), registerNo: nextNo('INV', 6), stage: 'DRAFT', stageAt: nowIso(), requesterId: CU.id, currency: 'LKR', attachments: [fileAtt], timeline: [] }, v, fin), true));
          invoices().push(n);
          n.timeline.push({ at: n.receivedDate + 'T00:00:00.000Z', by: CU.id, action: 'Received', stage: 'DRAFT', comment: 'Invoice received' });
          log(n, 'Registered', `Register no. ${n.registerNo}`);
          closeModal(o.id); commit(`${n.registerNo} registered.`); if (cont) go('inv', { id: n.id });
        }
      } catch (e) { toast(e.message, 'err'); }
    }
  };
  const disp = (k, v) => !v ? '—' : k === 'categoryId' ? nm('invoiceCategories', v) : k === 'departmentId' ? nm('departments', v) : k === 'costCentreId' ? nm('costCentres', v) : k === 'locationId' ? nm('locations', v) : String(v);
  const canEdit = inv => (REQUESTER_STAGES.includes(inv.stage) && isOwner(inv)) || (['FIN_ACK'].includes(inv.stage) && hasPermission('INV_FIN_ACK')) || (['FIN_REVIEW', 'ON_HOLD'].includes(inv.stage) && hasPermission('INV_FIN_APPROVE')) || hasPermission('INV_ADMIN') && OPEN(inv.stage);
  async function attFrom(fileList, type) {
    const prepared = await FileService.prepare(fileList, 'ATC-OTHER'), d = prepared[0], fileId = FileService.storeLocal(d);
    return { id: uid('ATT'), type, fileId, name: d.name, mime: d.mime, size: d.size, version: 1, uploadedBy: CU.id, uploadedAt: nowIso(), superseded: false };
  }

  /* =============================================================== ASSETS LINKED TO INVOICES */
  // An invoice can name the asset(s) it pays for: a new purchase, or a service / repair of an existing asset.
  const assetLabel = a => `${a.tag} – ${a.name || ''}${a.serialNo ? ' (S/N ' + a.serialNo + ')' : ''}`;
  const allAssets = () => typeof assetList === 'function' ? assetList() : Q.list('items').filter(i => i.categoryId === 'CAT-ASSET');
  function assetTags(ids) { return (ids || []).map(id => (Q.get('items', id) || {}).tag).filter(Boolean).join(', '); }
  function invAssetIds(inv) { const g = byId('grvs', inv.grvId); return [...new Set((inv.assetIds || []).concat(g ? (g.items || []).map(i => i.assetId).filter(Boolean) : []))]; }
  function assetPicker(sel) {
    const rows = allAssets().slice().sort((a, b) => String(a.tag).localeCompare(String(b.tag)));
    sel.forEach(id => { if (!rows.some(a => a.id === id)) { const a = Q.get('items', id); if (a) rows.unshift(a); } });
    return `<div class="full"><label class="f" for="ivAssetQ">Linked assets – the asset(s) bought, or the asset(s) serviced / repaired</label>
      <input class="inp" id="ivAssetQ" type="search" placeholder="Type to find by asset tag, name or serial number…" autocomplete="off">
      <select class="inp" id="ivAssets" multiple size="5" style="margin-top:4px" aria-label="Linked assets">${rows.map(a => `<option value="${esc(a.id)}" ${sel.includes(a.id) ? 'selected' : ''}>${esc(assetLabel(a))}</option>`).join('')}</select>
      <div class="small muted" id="ivAssetSel" style="margin-top:2px"></div></div>`;
  }
  function pickedAssets(root) { const s = $('#ivAssets', root); return s ? [...s.options].filter(o => o.selected).map(o => o.value) : []; }
  function wireAssetPicker(root) {
    const s = $('#ivAssets', root), q = $('#ivAssetQ', root), out = $('#ivAssetSel', root); if (!s) return;
    const show = () => { const ids = pickedAssets(root); out.textContent = ids.length ? 'Selected: ' + assetTags(ids) : 'None selected. Click an asset to select it; click it again to remove it.'; };
    // one click selects or removes (no Ctrl key needed)
    s.addEventListener('mousedown', e => { const o = e.target.closest && e.target.closest('option'); if (!o) return; e.preventDefault(); o.selected = !o.selected; s.dispatchEvent(new Event('change', { bubbles: true })); });
    s.addEventListener('change', show);
    q.addEventListener('input', () => { const t = q.value.trim().toLowerCase(); [...s.options].forEach(o => { o.hidden = !!t && !o.selected && !o.textContent.toLowerCase().includes(t); }); });
    show();
  }
  function linkedAssetsPanel(inv) {
    const rows = invAssetIds(inv).map(id => Q.get('items', id)).filter(Boolean); if (!rows.length) return '';
    return `<div class="panel" style="margin:0"><h3>Linked assets</h3><div class="pb">${table([{ h: 'Asset', f: a => `<a href="#" onclick="event.preventDefault();go('as-asset',{id:'${a.id}'})"><b class="mono">${esc(a.tag)}</b></a><div class="small muted">${esc(a.name || '')}</div>` },
      { h: 'Serial', f: a => esc(a.serialNo || '—') }, { h: 'Location', f: a => esc(nm('locations', a.locationId)) }, { h: 'Cost in asset register', num: 1, f: a => num(a.acquisitionCost) ? money(a.acquisitionCost) : '—' }], rows, { noTools: 1 })}</div></div>`;
  }

  // AWAITING INVOICE: assets bought and entered in the asset register (with a supplier invoice number and a cost) that are not yet
  // in the Invoice Register. They are grouped per supplier invoice; choosing one opens "Register invoice" already filled in
  // (invoice number, supplier, PO, dates, amount, VAT, location, department and the linked assets). Nothing is created until the
  // person attaches the invoice copy and saves, so the normal approval and payment steps stay in place.
  const normNo = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const AW_DAYS = [['90', 'Last 90 days'], ['180', 'Last 6 months'], ['365', 'Last 12 months'], ['all', 'All dates']];
  function awaitingGroups(days) {
    const linked = new Set(); invoices().filter(x => x.stage !== 'CANCELLED').forEach(x => invAssetIds(x).forEach(id => linked.add(id)));
    const since = days === 'all' ? '' : addDays(today(), -num(days || 180));
    const g = new Map();
    allAssets().forEach(a => {
      if (!String(a.invoiceNumber || '').trim() || !(num(a.acquisitionCost) > 0) || linked.has(a.id)) return;
      const d = a.purchaseDate || a.receivedDate || String(a.createdDate || '').slice(0, 10);
      if (since && d && d < since) return;
      const k = normNo(a.invoiceNumber) + '|' + (a.supplierId || '');
      if (!g.has(k)) g.set(k, { key: k, invoiceNo: String(a.invoiceNumber).trim(), supplierId: a.supplierId || '', assets: [] });
      g.get(k).assets.push(a);
    });
    return [...g.values()].map(x => {
      const as = x.assets, sub = r2(as.reduce((n, a) => n + num(a.acquisitionCost), 0));
      const vatTyped = as.every(a => a.vatAmount !== '' && a.vatAmount != null && !isNaN(Number(a.vatAmount))), vatPct = num(as[0].vatPct);
      const vat = vatTyped ? r2(as.reduce((n, a) => n + num(a.vatAmount), 0)) : r2(sub * vatPct / 100);
      const reg = invoices().find(i => i.stage !== 'CANCELLED' && normNo(i.invoiceNo) === normNo(x.invoiceNo) && (i.supplierId || '') === x.supplierId);
      const dates = as.map(a => a.purchaseDate).filter(Boolean).sort();
      return Object.assign(x, { sub, vat, vatPct, vatTyped, total: r2(sub + vat), reg, date: dates[0] || '', po: (as.find(a => a.purchaseOrder) || {}).purchaseOrder || '', grn: (as.find(a => a.grnNo) || {}).grnNo || '', currency: (as.find(a => a.currency) || {}).currency || 'LKR' });
    }).sort((a, b) => String(b.date).localeCompare(a.date));
  }
  function presetFromGroup(x) {
    const a = x.assets[0], cat = activeList('invoiceCategories').find(c => c.code === 'ASSET') || activeList('invoiceCategories')[0] || {};
    const invDate = x.date && x.date <= today() ? x.date : '';
    const recs = x.assets.map(z => z.receivedDate).filter(d => d && d <= today()).sort(); let rec = recs[recs.length - 1] || invDate || today(); if (invDate && rec < invDate) rec = invDate;
    const cc = activeList('costCentres').find(c => c.locationId === a.locationId), lkr = !x.currency || x.currency === 'LKR';
    const lines = taxTypes().map(t => t.code === 'VAT'
      ? { code: t.code, name: t.name, rate: x.vatPct || num(t.rate), amount: x.vat, manual: x.vatTyped && x.vat !== r2(x.sub * (x.vatPct || 0) / 100), on: x.vat > 0 }
      : { code: t.code, name: t.name, rate: num(t.rate), amount: 0, manual: false, on: false });
    return { categoryId: cat.id, supplierId: x.supplierId, supplierName: x.supplierId ? nm('suppliers', x.supplierId) : '', invoiceNo: x.invoiceNo, invoiceDate: invDate, receivedDate: rec,
      dueDate: invDate ? addDays(invDate, num(cat.defaultDueDays) || 30) : '', departmentId: a.owningDepartmentId || myDepartment(), locationId: a.locationId || '', costCentreId: cc ? cc.id : '',
      poNumber: x.po, currency: lkr ? 'LKR' : x.currency, exchangeRate: lkr ? 1 : '', subTotal: x.sub, grandTotal: x.total, tax: { mode: 'EXCLUSIVE', lines },
      description: 'Asset purchase: ' + x.assets.map(z => z.tag + ' ' + (z.name || '')).join(', ') + (x.grn ? ` (GRN ${x.grn})` : ''), assetIds: x.assets.map(z => z.id) };
  }
  function awaitingTab() {
    const days = ROUTE.p.d || '180', rows = awaitingGroups(days), can = hasPermission('INV_CREATE');
    window.__invAwait = rows;
    const sel = `<select class="inp" style="max-width:180px" aria-label="Purchase date" onchange="go('inv-register',{t:'awaiting',d:this.value})">${opt(AW_DAYS, days)}</select>`;
    return `<div class="panel"><div class="pb"><p style="margin-top:0">Assets that were bought and entered in the <b>asset register</b> with a supplier invoice number and cost, but are not yet in the Invoice Register.
      ${can ? 'Choose <b>Register invoice</b>: the form opens with the invoice number, supplier, PO number, amount and tax already filled in. Attach the invoice copy, check and save.' : 'A user who can register invoices registers them from here.'}</p>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${sel}<span class="small muted">${rows.length} supplier invoice(s) · ${rows.reduce((n, x) => n + x.assets.length, 0)} asset(s) · LKR ${money(rows.reduce((n, x) => n + x.total, 0))}</span></div></div>
      ${table([{ h: 'Supplier / invoice', f: x => `${esc(x.supplierId ? nm('suppliers', x.supplierId) : 'Supplier not set')}<div class="small muted">Invoice no. <b>${esc(x.invoiceNo)}</b>${x.date ? ' · ' + fd(x.date) : ''}</div>` },
        { h: 'PO / GRN', f: x => `<span class="small">${esc([x.po && 'PO ' + x.po, x.grn && 'GRN ' + x.grn].filter(Boolean).join(' · ') || '—')}</span>` },
        { h: 'Assets', f: x => `<span class="small">${x.assets.slice(0, 4).map(a => `<a href="#" onclick="event.preventDefault();event.stopPropagation();go('as-asset',{id:'${a.id}'})">${esc(a.tag)}</a>`).join(', ')}${x.assets.length > 4 ? ' +' + (x.assets.length - 4) + ' more' : ''}</span><div class="small muted">${esc(x.assets[0].name || '')}</div>` },
        { h: 'Amount', num: 1, f: x => money(x.sub) }, { h: 'VAT', num: 1, f: x => money(x.vat) + (x.vatPct && !x.vatTyped ? `<div class="small muted">${x.vatPct}%</div>` : '') }, { h: 'Total', num: 1, f: x => `<b>${money(x.total)}</b>` },
        { h: '', f: (x) => !can ? '' : x.reg ? `<button class="btn sm" onclick="event.stopPropagation();invAwaitLink('${x.key}')">Link to ${esc(x.reg.registerNo)}</button><div class="small muted">already registered</div>` : `<button class="btn sm pri" onclick="event.stopPropagation();invAwaitOpen('${x.key}')">Register invoice</button>` }],
        rows, { onRow: x => can ? (x.reg ? `invAwaitLink('${x.key}')` : `invAwaitOpen('${x.key}')`) : '', empty: 'Nothing is waiting: every purchased asset with an invoice number is in the Invoice Register.' })}</div>`;
  }
  const awaitFind = key => (window.__invAwait || awaitingGroups('all')).find(x => x.key === key) || awaitingGroups('all').find(x => x.key === key);
  window.invAwaitOpen = function (key) {
    if (!hasPermission('INV_CREATE')) return toast('You are not allowed to register invoices.', 'err');
    const x = awaitFind(key); if (!x) return toast('This item is no longer waiting – it may have been registered already.', 'warn');
    invEdit('', presetFromGroup(x));
  };
  window.invAwaitLink = function (key) {
    const x = awaitFind(key); if (!x || !x.reg) return;
    const inv = x.reg;
    confirmDlg(`Link ${x.assets.length} asset(s) (${x.assets.map(a => a.tag).join(', ')}) to ${inv.registerNo}? It is already registered with the same supplier and invoice number.`, () => {
      inv.assetIds = [...new Set((inv.assetIds || []).concat(x.assets.map(a => a.id)))]; stamp(inv); log(inv, 'Assets linked', x.assets.map(a => a.tag).join(', ') + ' – from Awaiting invoice');
      commit('Assets linked to ' + inv.registerNo + '.');
    }, { yes: 'Link assets' });
  };
  // after an asset is saved with an invoice number and cost, say where its invoice is waiting
  if (typeof ACTIONS !== 'undefined' && ACTIONS['asset.save']) {
    const baseAssetSave = ACTIONS['asset.save'].local; let told = null;
    ACTIONS['asset.save'].local = function () {
      const a = baseAssetSave.apply(this, arguments);
      try {
        if (a && String(a.invoiceNumber || '').trim() && num(a.acquisitionCost) > 0 && hasPermission('INV_CREATE') && !invoices().some(x => x.stage !== 'CANCELLED' && invAssetIds(x).includes(a.id))) {
          clearTimeout(told); told = setTimeout(() => toast('Purchase details saved. The supplier invoice is now in Invoice Register › Awaiting invoice, ready to register for payment.'), 700);
        }
      } catch (e) { console.error(e); }
      return a;
    };
  }
  // the asset page shows the invoices that pay for it, and can register a new one already linked
  if (VIEWS['as-asset']) {
    const baseAssetView = VIEWS['as-asset'];
    VIEWS['as-asset'] = function () {
      const html = baseAssetView.apply(this, arguments);
      try {
        const a = Q.get('items', ROUTE.p.id), m = MODULES.find(x => x.k === 'inv');
        if (!a || (ROUTE.p.tab && ROUTE.p.tab !== 'overview') || !m || !canSeeModule(m)) return html;
        const rows = invoices().filter(x => invAssetIds(x).includes(a.id)).sort((p, q) => String(q.registerNo).localeCompare(p.registerNo));
        const add = hasPermission('INV_CREATE') ? `<button class="btn sm" onclick="invEdit('',{assetIds:['${a.id}'],locationId:'${a.locationId || ''}',supplierId:'${a.supplierId || ''}'})">${ic('plus')}Register invoice for this asset</button>` : '';
        return html + `<div class="panel"><h3 style="display:flex;justify-content:space-between;align-items:center;gap:8px">Invoices<span>${add}</span></h3>${rows.length ? table([{ h: 'Register no.', f: x => `<b class="mono">${esc(x.registerNo)}</b>` }, { h: 'Supplier / invoice', f: x => `${esc(supName(x))}<div class="small muted">No. ${esc(x.invoiceNo)} · ${fd(x.invoiceDate)}</div>` },
          { h: 'Category', f: x => esc(catOf(x).name || '') }, { h: 'Total', num: 1, f: x => cur(x) + money(x.grandTotal) }, { h: 'Stage', f: x => stageBadge(x.stage) }], rows, { onRow: x => `go('inv',{id:'${x.id}'})`, noTools: 1 }) : '<div class="pb small muted">No invoices are linked to this asset yet. Purchases and repairs paid through the Invoice Register appear here.</div>'}</div>`;
      } catch (e) { console.error(e); return html; }
    };
  }

  /* =============================================================== INVOICE PAGE */
  const ATT_TYPES = [['INVOICE', 'Invoice'], ['GRV', 'GRV'], ['SERVICE', 'Service completion'], ['CLI', 'CLI'], ['APPROVAL', 'Approval attachment'], ['SUPPORTING', 'Supporting document'], ['PAYMENT', 'Payment proof']];
  const FLOW = [['REG', 'Registered'], ['LINK', 'GRV / service record'], ['DEPT', 'Department approval'], ['ACK', 'Finance acknowledged'], ['FIN', 'Finance approved'], ['PAY', 'Payment'], ['PAID', 'Paid'], ['ARC', 'Archived']];
  function flowState(inv) {
    const order = ['DRAFT', 'DEPT_REVIEW', 'FIN_ACK', 'FIN_REVIEW', 'PAYMENT', 'PAID', 'ARCHIVED'];
    const s = { RETURNED: 'DRAFT', CLARIFICATION: 'DEPT_REVIEW', DOCS_REQUESTED: 'FIN_ACK', INFO_REQUESTED: 'FIN_REVIEW', ON_HOLD: 'FIN_REVIEW' }[inv.stage] || inv.stage, i = order.indexOf(s), need = catOf(inv).requires;
    const linked = need === 'GRV' ? !!inv.grvId : need === 'SERVICE' ? !!inv.serviceRecordId : true;
    return { REG: true, LINK: linked, DEPT: i >= 2, ACK: i >= 3, FIN: i >= 4, PAY: i >= 5, PAID: i >= 5, ARC: i >= 6, cur: { DRAFT: linked ? 'DEPT' : 'LINK', DEPT_REVIEW: 'DEPT', FIN_ACK: 'ACK', FIN_REVIEW: 'FIN', PAYMENT: 'PAY', PAID: 'ARC' }[s] };
  }
  VIEWS.inv = function () {
    const inv = byId('invoices', ROUTE.p.id);
    if (!inv) return pageHead('Invoice', '') + '<div class="alert err">This invoice is not available to you.</div>';
    const cat = catOf(inv), fl = flowState(inv), owner = isOwner(inv), ended = ['REJECTED', 'CANCELLED'].includes(inv.stage);
    const btn = (l, fn, cls) => `<button class="btn ${cls || ''}" onclick="${fn}">${l}</button>`, a = [];
    if (REQUESTER_STAGES.includes(inv.stage) && owner) {
      a.push(btn('Edit', `invEdit('${inv.id}')`), btn('Add document', `invAttach('${inv.id}')`));
      if (cat.requires === 'GRV') a.push(btn(inv.grvId ? 'Change GRV' : 'Link / create GRV', `invGrv('${inv.id}')`));
      if (cat.requires === 'SERVICE' || inv.serviceRecordId) a.push(btn(inv.serviceRecordId ? 'Change service record' : 'Link / create service record', `invService('${inv.id}')`));
      a.push(btn(inv.stage === 'DRAFT' ? 'Submit for approval' : inv.stage === 'DOCS_REQUESTED' ? 'Send to Finance' : inv.stage === 'INFO_REQUESTED' ? 'Answer Finance' : 'Resubmit', `invSubmit('${inv.id}')`, 'pri'));
      if (['DRAFT', 'RETURNED'].includes(inv.stage)) a.push(btn('Cancel invoice', `invAct('${inv.id}','CANCEL')`, 'dan'));
    }
    if (canDept(inv)) a.push(btn('Approve', `invAct('${inv.id}','DEPT_APPROVE')`, 'pri'), btn('Request clarification', `invAct('${inv.id}','DEPT_CLARIFY')`), btn('Send back', `invAct('${inv.id}','DEPT_BACK')`), btn('Reject', `invAct('${inv.id}','DEPT_REJECT')`, 'dan'));
    if (canBudget(inv)) a.push(btn('Approve over budget', `invAct('${inv.id}','BUDGET_APPROVE')`, 'pri'), btn('Send back', `invAct('${inv.id}','BUDGET_RETURN')`), btn('Reject', `invAct('${inv.id}','BUDGET_REJECT')`, 'dan'));
    if (canAck(inv)) a.push(btn('Acknowledge received', `invAct('${inv.id}','FIN_ACK')`, 'pri'), btn('Request missing documents', `invAct('${inv.id}','FIN_DOCS')`), btn('Return to department', `invAct('${inv.id}','FIN_RETURN')`), btn('Add document', `invAttach('${inv.id}')`));
    if (canReview(inv)) a.push(btn('Approve for payment', `invAct('${inv.id}','FIN_APPROVE')`, 'pri'), inv.stage === 'ON_HOLD' ? btn('Release hold', `invAct('${inv.id}','FIN_RELEASE')`) : btn('Hold', `invAct('${inv.id}','FIN_HOLD')`), btn('Request information', `invAct('${inv.id}','FIN_INFO')`), btn('Reject', `invAct('${inv.id}','FIN_REJECT')`, 'dan'));
    if (canEdit(inv) && !REQUESTER_STAGES.includes(inv.stage) && (hasPermission('INV_FIN_ACK') || hasPermission('INV_FIN_APPROVE'))) a.push(btn('Adjust amounts / tax', `invEdit('${inv.id}')`));
    if (canPay(inv)) a.push(btn('Record payment', `invPay('${inv.id}')`, 'pri'));
    if (inv.stage === 'PAID' && (hasPermission('INV_PAY') || hasPermission('INV_ADMIN'))) a.push(btn('Archive', `invAct('${inv.id}','ARCHIVE')`));
    if (hasPermission('INV_ADMIN') && OPEN(inv.stage) && !['DRAFT', 'RETURNED'].includes(inv.stage)) a.push(btn('Cancel invoice', `invAct('${inv.id}','CANCEL')`, 'dan'));
    a.push(btn(`${ic('download')}Print approval slip`, `invPrint('${inv.id}')`));
    const kv = (k, v) => `<dt>${k}</dt><dd>${v || '—'}</dd>`;
    const grv = byId('grvs', inv.grvId), sr = byId('serviceRecords', inv.serviceRecordId);
    const atts = (inv.attachments || []).concat(grv ? (grv.attachments || []).map(x => Object.assign({ from: grv.grvNo }, x)) : []).concat(sr ? (sr.attachments || []).map(x => Object.assign({ from: sr.recNo }, x)) : []);
    const pay = inv.payment || {};
    return pageHead(`${inv.registerNo}`, `${esc(supName(inv))} · invoice ${esc(inv.invoiceNo)} · ${esc(cat.name || '')}`, '', [`<button onclick="go('inv-register')">Invoice Register</button>`, esc(inv.registerNo)]) +
      `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px">${stageBadge(inv.stage)}${overdue(inv) ? badge('Payment overdue', 'red') : ''}${OPEN(inv.stage) && inv.stageAt ? `<span class="small muted">at this stage for ${waitingDays(inv)} day(s)</span>` : ''}${myAction(inv) ? badge('Waiting for your action', 'amber') : ''}</div>
      ${ended ? '' : `<ol aria-label="Progress" style="display:flex;flex-wrap:wrap;gap:4px;list-style:none;padding:0;margin:0 0 12px">${FLOW.filter(([k]) => k !== 'LINK' || cat.requires !== 'NONE').map(([k, l]) => `<li class="badge ${fl[k] ? 'b-green' : fl.cur === k ? 'b-amber' : ''}" style="padding:4px 10px">${fl[k] ? '✓ ' : fl.cur === k ? '● ' : ''}${esc(l)}</li>`).join('')}</ol>`}
      <div class="actions" style="justify-content:flex-start;flex-wrap:wrap;margin-bottom:12px">${a.join('')}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px">
      <div class="panel" style="margin:0"><h3>Invoice</h3><div class="pb"><dl class="kv">${kv('Register no.', `<b class="mono">${esc(inv.registerNo)}</b>`)}${kv('Supplier', esc(supName(inv)) + (inv.supplierVatNo ? ` <span class="small muted">VAT ${esc(inv.supplierVatNo)}</span>` : ''))}${kv('Invoice no.', esc(inv.invoiceNo))}
        ${kv('Invoice date', fd(inv.invoiceDate))}${kv('Received', fd(inv.receivedDate))}${kv('Payment due', inv.dueDate ? fd(inv.dueDate) + (overdue(inv) ? ' ' + badge('overdue', 'red') : '') : '')}${kv('Department', esc(nm('departments', inv.departmentId)))}
        ${kv('Cost centre', inv.costCentreId ? esc(nm('costCentres', inv.costCentreId)) : '')}${kv('Location', inv.locationId ? esc(nm('locations', inv.locationId)) : '')}${kv('Purchase order', esc(inv.poNumber || ''))}${kv('Registered by', esc(userName(inv.requesterId)))}
        ${kv('Department Head', inv.deptHeadUserId ? esc(userName(inv.deptHeadUserId)) : inv.stage === 'DRAFT' ? '<span class="muted">set when submitted</span>' : 'Any approver of the department')}${kv('Description', esc(inv.description || ''))}</dl></div></div>
      <div class="panel" style="margin:0"><h3>Amounts and tax</h3><div class="pb">${table([{ h: '', f: x => esc(x[0]) }, { h: inv.currency || 'LKR', num: 1, f: x => x[1] }], [['Sub total', money(inv.subTotal)]].concat(((inv.tax || {}).lines || []).filter(l => l.on).map(l => [`${l.name} @ ${l.rate}%${l.manual ? ' (manual)' : ''}`, money(l.amount)])).concat([['Total tax', money(inv.totalTax)], ['Grand total', `<b>${money(inv.grandTotal)}</b>`]]), { noTools: 1 })}
        <p class="small muted" style="margin-bottom:0">Amount entered ${((inv.tax || {}).mode === 'INCLUSIVE') ? 'including' : 'before'} tax.${inv.currency && inv.currency !== 'LKR' ? ` Exchange rate ${inv.exchangeRate} – LKR ${money(L(inv, 'grandTotal'))}.` : ''} Every change is kept in the history below.</p></div></div>
      ${window.SPAR_BUDGET ? `<div class="panel" style="margin:0"><h3>Budget</h3><div class="pb">${OPEN(inv.stage) && !['PAYMENT'].includes(inv.stage) ? SPAR_BUDGET.widget(inv, { note: 'Current position, as if this invoice is approved now.' }) : ''}
        ${inv.budgetCheck ? `<p class="small" style="margin-bottom:0">At department approval (${fdt(inv.budgetCheck.at)}): ${(inv.budgetCheck.checks || []).map(c => `${esc(c.name)} ${c.pct}% – ${esc((SPAR_BUDGET.LEVEL[c.level] || [c.level])[0])}`).join('; ') || 'no budget'}.</p>` : ''}
        ${inv.budgetJustification ? `<p class="small"><b>Justification:</b> ${esc(inv.budgetJustification)}</p>` : ''}${inv.budgetOverride ? `<p class="small"><b>Approved over budget</b> by ${esc(userName(inv.budgetOverride.by))}, ${fdt(inv.budgetOverride.at)}${inv.budgetOverride.comment ? ' – ' + esc(inv.budgetOverride.comment) : ''}</p>` : ''}</div></div>` : ''}
      ${cat.requires === 'GRV' || grv ? `<div class="panel" style="margin:0"><h3>Goods Received Voucher</h3><div class="pb">${grv ? `<dl class="kv">${kv('GRV no.', `<b class="mono">${esc(grv.grvNo)}</b>`)}${kv('Goods received', fd(grv.receivedDate))}${kv('Received by', esc(userName(grv.receivedBy)))}${kv('Items', esc((grv.items || []).map(i => `${i.qty || 1} × ${i.description}${i.assetId ? ' [' + ((Q.get('items', i.assetId) || {}).tag || '') + ']' : ''}`).join(', ')))}${kv('Reference', esc(grv.reference || ''))}</dl>` : '<div class="alert warn" style="margin:0">A GRV is required before the invoice can be submitted.</div>'}</div></div>` : ''}
      ${cat.requires === 'SERVICE' || sr ? `<div class="panel" style="margin:0"><h3>Service Completion Record / CLI</h3><div class="pb">${sr ? `<dl class="kv">${kv('Record no.', `<b class="mono">${esc(sr.recNo)}</b>`)}${kv('CLI no.', esc(sr.cliNo || ''))}${kv('Completed', fd(sr.completionDate))}${kv('Work done', esc(sr.description || ''))}${kv('Job completion confirmed', sr.jobConfirmed ? `✓ by ${esc(sr.confirmedBy || '')}${sr.confirmedDate ? ', ' + fd(sr.confirmedDate) : ''}` : '<span class="muted">not confirmed</span>')}${kv('Linked to', esc([sr.ticketId && (Q.get('helpdeskTickets', sr.ticketId) || {}).ticketNo, sr.supplierJobId && (Q.get('supplierServiceJobs', sr.supplierJobId) || {}).jobNo, sr.workOrderId && (Q.get('maintenanceWorkOrders', sr.workOrderId) || {}).woNo].filter(Boolean).join(', ')))}</dl>` : '<div class="alert warn" style="margin:0">A service completion record (with evidence) is required before the invoice can be submitted.</div>'}</div></div>` : ''}
      ${linkedAssetsPanel(inv)}
      ${['PAYMENT', 'PAID', 'ARCHIVED'].includes(inv.stage) ? `<div class="panel" style="margin:0"><h3>Payment</h3><div class="pb"><dl class="kv">${kv('Status', esc(PAYMENT[inv.paymentStatus] || ''))}${kv('Payment date', fd(pay.date))}${kv('Amount paid', pay.amount ? money(pay.amount) : '')}${kv('Voucher no.', esc(pay.voucherNo || ''))}${kv('Cheque no.', esc(pay.chequeNo || ''))}${kv('Bank / reference', esc([pay.bankName, pay.bankRef, pay.transactionNo, pay.transferRef, pay.accountRef].filter(Boolean).join(' · ')))}${kv('Recorded by', pay.by ? esc(userName(pay.by)) + ' – ' + fdt(pay.at) : '')}${kv('Notes', esc(pay.notes || ''))}</dl></div></div>` : ''}
      </div>
      <div class="panel"><h3>Documents</h3>${table([{ h: 'Type', f: x => esc((ATT_TYPES.find(t => t[0] === x.type) || [, x.type])[1]) + (x.from ? `<div class="small muted">${esc(x.from)}</div>` : '') }, { h: 'File', f: x => `${esc(x.name)}${x.superseded ? ' ' + badge('older version', '') : ''}` }, { h: 'Version', num: 1, f: x => 'v' + (x.version || 1) },
        { h: 'Added by', f: x => esc(userName(x.uploadedBy)) + `<div class="small muted">${fdt(x.uploadedAt)}</div>` }, { h: '', f: x => `<button class="btn sm" onclick="event.stopPropagation();invOpenFile('${x.fileId}')">Preview / download</button>` }], atts.slice().sort((p, q) => (p.superseded ? 1 : 0) - (q.superseded ? 1 : 0)), { noTools: 1, empty: 'No documents.' })}</div>
      <div class="panel"><h3>Timeline and history</h3>${table([{ h: 'When', f: x => fdt(x.at) }, { h: 'What', f: x => `<b>${esc(x.action)}</b>${x.comment ? `<div class="small">${esc(x.comment)}</div>` : ''}` }, { h: 'By', f: x => esc(userName(x.by)) },
        { h: 'Changes (old → new)', f: x => (x.changes || []).map(c => `<div class="small">${esc(c.f)}: <span class="muted">${esc(c.from)}</span> → ${esc(c.to)}</div>`).join('') }], (inv.timeline || []).slice().reverse(), { noTools: 1 })}</div>`;
  };
  window.invOpenFile = function (fileId) { const u = FileService.url(fileId); if (!u) return toast('The file is not available.', 'warn'); window.open(u, '_blank', 'noopener'); audit('INVOICE_DOCUMENT_OPENED', 'File', fileId, (Q.get('files', fileId) || {}).name || fileId); saveDB(); };
  window.invAttach = function (id) {
    const inv = byId('invoices', id), cur = (inv.attachments || []).filter(a => !a.superseded);
    openModal('Add document – ' + inv.registerNo, `<div class="fgrid"><div><label class="f" for="atType">Type</label><select class="inp" id="atType">${opt(ATT_TYPES, 'SUPPORTING')}</select></div>
      <div><label class="f" for="atRep">Replaces (new version of)</label><select class="inp" id="atRep"><option value="">Nothing – a new document</option>${opt(cur.map(a => [a.id, a.name + ' (v' + (a.version || 1) + ')']), '')}</select></div>
      <div class="full"><label class="f" for="atFile">File (PDF or image) <span class="req">*</span></label><input class="inp" type="file" id="atFile" accept="application/pdf,image/*"></div></div>`, [{ label: 'Cancel' }, {
      label: 'Add', cls: 'pri', onClick: async o => {
        try {
          const fl = $('#atFile', o).files; if (!fl.length) throw new Error('Choose the file.');
          const rep = cur.find(a => a.id === $('#atRep', o).value), att = await attFrom(fl, rep ? rep.type : $('#atType', o).value);
          if (rep) { rep.superseded = true; att.version = (rep.version || 1) + 1; att.replaces = rep.id; }
          inv.attachments.push(att); stamp(inv); log(inv, rep ? 'Document replaced' : 'Document added', `${att.name}${rep ? ' (v' + att.version + ' of ' + rep.name + ')' : ''}`);
          closeModal(o.id); commit('Document added.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }]);
  };

  /* ---- GRV (asset purchases) */
  window.invGrv = function (id) {
    const inv = byId('invoices', id), free = list('grvs').filter(g => !g.invoiceId || g.invoiceId === inv.id);
    const assets = (typeof assetList === 'function' ? assetList() : Q.list('items')).map(a => [a.id, a.tag + ' ' + a.name]);
    openModal('Goods Received Voucher – ' + inv.registerNo, `${free.length ? `<label class="f" for="grvSel">Link an existing GRV</label><select class="inp" id="grvSel"><option value="">— create a new GRV below —</option>${opt(free.map(g => [g.id, g.grvNo + ' – ' + fd(g.receivedDate) + ' – ' + (g.items || []).map(i => i.description).join(', ')]), inv.grvId || '')}</select><hr>` : ''}
      <div class="fgrid"><div><label class="f" for="grvDate">Goods received date <span class="req">*</span></label><input class="inp" type="date" id="grvDate" value="${today()}"></div><div><label class="f" for="grvRef">Delivery note / reference</label><input class="inp" id="grvRef"></div>
      <div class="full"><label class="f" for="grvItems">Items received – one per line: “quantity | description | unit cost”</label><textarea class="inp" id="grvItems" placeholder="2 | Dell Latitude 5440 laptop | 385000"></textarea></div>
      <div class="full"><label class="f" for="grvAssets">Assets in the register received with this GRV (optional – their purchase details are filled in when Finance approves)</label><select class="inp" id="grvAssets" multiple size="5">${opt(assets, '')}</select></div>
      <div class="full"><label class="f" for="grvFile">Signed GRV / delivery note (PDF or image) <span class="req">*</span></label><input class="inp" type="file" id="grvFile" accept="application/pdf,image/*"></div></div>`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: async o => {
        try {
          const sel = $('#grvSel', o) && $('#grvSel', o).value;
          let g;
          if (sel) g = byId('grvs', sel);
          else {
            const items = $('#grvItems', o).value.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const p = l.split('|').map(x => x.trim()); return p.length >= 2 ? { qty: num(p[0]) || 1, description: p[1], unitCost: num(p[2]) } : { qty: 1, description: p[0], unitCost: 0 }; });
            const assetIds = $$('#grvAssets option', o).filter(x => x.selected).map(x => x.value), fl = $('#grvFile', o).files;
            if (!$('#grvDate', o).value || (!items.length && !assetIds.length)) throw new Error('Enter the date and the items received.');
            if ($('#grvDate', o).value > today()) throw new Error('The date cannot be in the future.');
            if (!fl.length) throw new Error('Attach the signed GRV or delivery note.');
            assetIds.forEach(aid => { const a = Q.get('items', aid); items.push({ qty: 1, description: a ? a.name : aid, unitCost: 0, assetId: aid }); });
            g = stamp({ id: uid('GRV'), grvNo: nextNo('GRV', 5), supplierId: inv.supplierId, supplierName: inv.supplierName, receivedDate: $('#grvDate', o).value, reference: $('#grvRef', o).value.trim(), items, receivedBy: CU.id, locationId: inv.locationId, departmentId: inv.departmentId, attachments: [await attFrom(fl, 'GRV')], status: 'ACTIVE' }, true);
            list('grvs').push(g); audit('GRV_CREATED', 'GRV', g.id, `${g.grvNo} for ${inv.registerNo}`, inv.locationId);
          }
          const old = byId('grvs', inv.grvId); if (old && old !== g) { old.invoiceId = ''; stamp(old); }
          g.invoiceId = inv.id; stamp(g); inv.grvId = g.id; stamp(inv); log(inv, 'GRV linked', g.grvNo);
          closeModal(o.id); commit(`${g.grvNo} linked.`);
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }], 'wide');
  };
  /* ---- Service Completion Record / CLI */
  window.invService = function (id) {
    const inv = byId('invoices', id), free = list('serviceRecords').filter(g => !g.invoiceId || g.invoiceId === inv.id);
    const tickets = visibleTickets().filter(t => !['CANCELLED'].includes(tstOf(t).code)).slice(-200).map(t => [t.id, t.ticketNo + ' ' + t.title]);
    const jobs = Q.list('supplierServiceJobs').map(j => [j.id, j.jobNo + ' – ' + nm('suppliers', j.supplierId)]);
    const wos = Q.list('maintenanceWorkOrders').map(w => [w.id, w.woNo]);
    openModal('Service Completion Record – ' + inv.registerNo, `${free.length ? `<label class="f" for="srSel">Link an existing record</label><select class="inp" id="srSel"><option value="">— create a new record below —</option>${opt(free.map(g => [g.id, g.recNo + (g.cliNo ? ' / CLI ' + g.cliNo : '') + ' – ' + fd(g.completionDate)]), inv.serviceRecordId || '')}</select><hr>` : ''}
      <div class="fgrid"><div><label class="f" for="srCli">CLI number</label><input class="inp" id="srCli"></div><div><label class="f" for="srDate">Service completion date <span class="req">*</span></label><input class="inp" type="date" id="srDate" value="${today()}"></div>
      <div class="full"><label class="f" for="srDesc">Work done <span class="req">*</span></label><textarea class="inp" id="srDesc">${esc(inv.description || '')}</textarea></div>
      <div><label class="f" for="srConfBy">Job completion confirmed by (name, position) <span class="req">*</span></label><input class="inp" id="srConfBy" placeholder="e.g. K. Fernando, Store Manager"></div>
      <div><label class="f" for="srConfDate">Confirmed on <span class="req">*</span></label><input class="inp" type="date" id="srConfDate" value="${today()}"></div>
      <div class="full"><label class="chk"><input type="checkbox" id="srConf"> The work is complete and working to the satisfaction of the department</label></div>
      <div><label class="f" for="srTkt">Helpdesk ticket</label><select class="inp" id="srTkt"><option value="">—</option>${opt(tickets, '')}</select></div><div><label class="f" for="srJob">Supplier service job</label><select class="inp" id="srJob"><option value="">—</option>${opt(jobs, '')}</select></div>
      <div><label class="f" for="srWo">Maintenance work order</label><select class="inp" id="srWo"><option value="">—</option>${opt(wos, '')}</select></div><div></div>
      <div class="full"><label class="f" for="srEv">Service evidence – job card, photos, sign-off (PDF / images) <span class="req">*</span></label><input class="inp" type="file" id="srEv" accept="application/pdf,image/*" multiple></div>
      <div class="full"><label class="f" for="srRep">Service report / CLI document</label><input class="inp" type="file" id="srRep" accept="application/pdf,image/*" multiple></div></div>`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: async o => {
        try {
          const sel = $('#srSel', o) && $('#srSel', o).value;
          let g;
          if (sel) g = byId('serviceRecords', sel);
          else {
            const ev = $('#srEv', o).files, rep = $('#srRep', o).files;
            if (!$('#srDate', o).value || !$('#srDesc', o).value.trim()) throw new Error('Enter the completion date and the work done.');
            if (!$('#srConf', o).checked || !$('#srConfBy', o).value.trim() || !$('#srConfDate', o).value) throw new Error('Record who confirmed that the job is complete, and tick the confirmation.');
            if ($('#srDate', o).value > today()) throw new Error('The date cannot be in the future.');
            if (!ev.length) throw new Error('Attach the service evidence.');
            const atts = []; for (const f of ev) atts.push(await attFrom([f], 'SERVICE')); for (const f of rep) atts.push(await attFrom([f], 'CLI'));
            g = stamp({ id: uid('SCR'), recNo: nextNo('SCR', 5), cliNo: $('#srCli', o).value.trim(), supplierId: inv.supplierId, supplierName: inv.supplierName, completionDate: $('#srDate', o).value, description: $('#srDesc', o).value.trim(), jobConfirmed: true, confirmedBy: $('#srConfBy', o).value.trim(), confirmedDate: $('#srConfDate', o).value, confirmedRecordedBy: CU.id,
              ticketId: $('#srTkt', o).value, supplierJobId: $('#srJob', o).value, workOrderId: $('#srWo', o).value, locationId: inv.locationId, departmentId: inv.departmentId, attachments: atts, status: 'ACTIVE' }, true);
            list('serviceRecords').push(g); audit('SERVICE_RECORD_CREATED', 'ServiceRecord', g.id, `${g.recNo} for ${inv.registerNo}`, inv.locationId);
          }
          const old = byId('serviceRecords', inv.serviceRecordId); if (old && old !== g) { old.invoiceId = ''; stamp(old); }
          g.invoiceId = inv.id; stamp(g); inv.serviceRecordId = g.id; stamp(inv); log(inv, 'Service record linked', g.recNo + (g.cliNo ? ' / CLI ' + g.cliNo : ''));
          closeModal(o.id); commit(`${g.recNo} linked.`);
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }], 'wide');
  };

  /* ---- submit and workflow actions */
  function readyProblems(inv) {
    const p = [], cat = catOf(inv), cur = (inv.attachments || []).filter(a => !a.superseded);
    if (!cur.some(a => a.type === 'INVOICE')) p.push('Attach the invoice copy.');
    if (!(num(inv.grandTotal) > 0)) p.push('Enter the invoice amount.');
    if (cat.requires === 'GRV') { const g = byId('grvs', inv.grvId); if (!g) p.push('Link or create the Goods Received Voucher.'); else if (!g.receivedDate || !(g.attachments || []).length) p.push('The GRV needs the goods received date and the signed GRV document.'); }
    if (cat.requires === 'SERVICE') { const s = byId('serviceRecords', inv.serviceRecordId); if (!s) p.push('Link or create the Service Completion Record / CLI.'); else if (!s.completionDate || !(s.attachments || []).some(a => a.type === 'SERVICE')) p.push('The service record needs the completion date and service evidence.'); else if (!s.jobConfirmed) p.push('The job completion must be confirmed on the service record.'); }
    return p;
  }
  window.invSubmit = function (id) {
    const inv = byId('invoices', id), p = readyProblems(inv);
    if (p.length) return openModal('Not ready to submit', `<ul style="margin-top:0">${p.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`, [{ label: 'OK' }]);
    const to = { DOCS_REQUESTED: 'FIN_ACK', INFO_REQUESTED: 'FIN_REVIEW' }[inv.stage] || 'DEPT_REVIEW';
    const answer = inv.stage !== 'DRAFT';
    askNote(answer ? 'Send back with your answer' : 'Submit ' + inv.registerNo, answer ? 'Your answer / what was added' : 'Comment (optional)', answer, note => {
      const head = to === 'DEPT_REVIEW' ? deptHeadFor(inv.departmentId, inv.requesterId) : inv.deptHeadUserId;
      move(inv, to, answer ? 'Resubmitted' : 'Submitted', note, { deptHeadUserId: head, submittedAt: inv.submittedAt || nowIso() });
      if (to === 'DEPT_REVIEW') notifyInv(head ? [head] : usersWith('INV_DEPT_APPROVE').filter(u => u !== inv.requesterId), 'INV_APPROVAL', `Invoice approval required: ${inv.registerNo}`, `${summary(inv)} (${nm('departments', inv.departmentId)}) needs your approval.`, inv);
      else notifyInv(usersWith(to === 'FIN_ACK' ? 'INV_FIN_ACK' : 'INV_FIN_APPROVE'), 'INV_SUBMITTED', `Invoice updated: ${inv.registerNo}`, `${summary(inv)}: ${note}`, inv);
      commit(answer ? 'Sent.' : `${inv.registerNo} submitted to the Department Head.`);
    }, null, inv);
  };
  const INV_ACTIONS = {
    DEPT_APPROVE: ['Approve invoice', 'Comment', false, 'FIN_ACK', 'Approved by Department Head'],
    DEPT_REJECT: ['Reject invoice', 'Reason', true, 'REJECTED', 'Rejected by Department Head'],
    DEPT_BACK: ['Send back to requester', 'What needs to change', true, 'RETURNED', 'Sent back by Department Head'],
    DEPT_CLARIFY: ['Request clarification', 'Your question', true, 'CLARIFICATION', 'Clarification requested'],
    FIN_ACK: ['Acknowledge receipt', 'Notes (e.g. original received)', false, 'FIN_REVIEW', 'Acknowledged by Finance'],
    FIN_DOCS: ['Request missing documents', 'Which documents are missing', true, 'DOCS_REQUESTED', 'Missing documents requested by Finance'],
    FIN_RETURN: ['Return to department', 'Reason', true, 'DEPT_REVIEW', 'Returned to the department by Finance'],
    FIN_APPROVE: ['Approve for payment', 'Comment', false, 'PAYMENT', 'Approved for payment'],
    FIN_REJECT: ['Reject invoice', 'Reason', true, 'REJECTED', 'Rejected by Finance'],
    FIN_HOLD: ['Put on hold', 'Reason', true, 'ON_HOLD', 'Put on hold by Finance'],
    FIN_RELEASE: ['Release hold', 'Comment', false, 'FIN_REVIEW', 'Hold released'],
    FIN_INFO: ['Request additional information', 'What is needed', true, 'INFO_REQUESTED', 'Additional information requested by Finance'],
    ARCHIVE: ['Archive invoice', 'Comment', false, 'ARCHIVED', 'Archived'],
    CANCEL: ['Cancel invoice', 'Reason', true, 'CANCELLED', 'Cancelled'],
    BUDGET_APPROVE: ['Approve over budget', 'Comment', false, 'FIN_ACK', 'Approved over budget by Budget Controller'],
    BUDGET_RETURN: ['Send back to requester', 'What needs to change', true, 'RETURNED', 'Sent back by Budget Controller'],
    BUDGET_REJECT: ['Reject invoice', 'Reason', true, 'REJECTED', 'Rejected by Budget Controller'],
  };
  window.invAct = function (id, key) {
    const inv = byId('invoices', id); let [title, label, req, to, action] = INV_ACTIONS[key];
    // budget control on the department approval, the budget approval and the finance approval
    const B = window.SPAR_BUDGET, budgetStep = B && ['DEPT_APPROVE', 'FIN_APPROVE', 'BUDGET_APPROVE'].includes(key);
    const checks = budgetStep ? B.budgetChecks(inv) : [], policy = budgetStep ? B.strictestRed(checks) : null, bs = B ? B.settings() : {};
    if (budgetStep && key !== 'BUDGET_APPROVE') {
      const blocked = policy === 'BLOCK' ? 'The budget would be exceeded and the budget policy blocks approval. Ask the Budget Controller to revise the budget, or send the invoice back.'
        : !checks.length && bs.noBudgetPolicy === 'BLOCK' ? 'There is no active budget for this department / cost centre and category. A budget must be approved first.'
        : key === 'FIN_APPROVE' && policy === 'HIGHER_APPROVAL' && !inv.budgetOverride ? 'The budget would now be exceeded and this invoice has no budget approval. Return it to the department so that it goes to the Budget Controller.' : '';
      if (blocked) return openModal(`${title} – ${inv.registerNo}`, `<div class="alert err" style="margin-top:0">${esc(blocked)}</div>${B.widget(inv)}`, [{ label: 'Close' }], 'wide');
      if (key === 'DEPT_APPROVE' && policy === 'HIGHER_APPROVAL') { to = 'BUDGET_APPROVAL'; action = 'Approved by Department Head – over budget, sent for budget approval'; }
    }
    const needJust = budgetStep && !!policy && key !== 'BUDGET_APPROVE';
    askNote(`${title} – ${inv.registerNo}`, label, req, (note, just) => {
      const from = inv.stage, extra = {};
      if (budgetStep) Object.assign(extra, key === 'DEPT_APPROVE' ? { budgetCheck: { at: nowIso(), by: CU.id, checks } } : {}, needJust ? { budgetJustification: key === 'FIN_APPROVE' && inv.budgetJustification ? `${inv.budgetJustification} | Finance: ${just}` : just } : {}, key === 'BUDGET_APPROVE' ? { budgetOverride: { by: CU.id, at: nowIso(), comment: note } } : {});
      if (to === 'REJECTED') extra.rejectedStage = from;
      if (key === 'FIN_ACK') extra.ack = { by: CU.id, at: nowIso(), notes: note };
      if (key === 'FIN_APPROVE') Object.assign(extra, { financeApproval: { by: CU.id, at: nowIso(), comment: note }, payment: Object.assign({ status: 'PENDING' }, inv.payment || {}) });
      if (key === 'DEPT_APPROVE') extra.deptApproval = { by: CU.id, at: nowIso(), comment: note };
      move(inv, to, action, note, extra);
      if (key === 'FIN_APPROVE') updateAssets(inv);
      const req2 = [inv.requesterId];
      ({
        DEPT_APPROVE: () => {
          if (to === 'BUDGET_APPROVAL') { notifyInv(usersWith('INV_BUDGET_OVERRIDE').filter(u => u !== inv.requesterId), 'INV_APPROVAL', `Over-budget approval needed: ${inv.registerNo}`, `${summary(inv)} exceeds the budget. Justification: ${just}`, inv); notifyInv(req2, 'INV_APPROVED', `Invoice approved – over budget: ${inv.registerNo}`, `${summary(inv)} was approved by ${CU.name} and is waiting for budget approval.`, inv); return; }
          notifyInv(req2, 'INV_APPROVED', `Invoice approved: ${inv.registerNo}`, `${summary(inv)} was approved by ${CU.name} and sent to Finance.`, inv); notifyInv(usersWith('INV_FIN_ACK'), 'INV_SUBMITTED', `Invoice for Finance: ${inv.registerNo}`, `${summary(inv)} is approved by the department. Please acknowledge receipt.`, inv);
        },
        BUDGET_APPROVE: () => { notifyInv(req2, 'INV_APPROVED', `Over-budget invoice approved: ${inv.registerNo}`, `${summary(inv)} was approved over budget by ${CU.name} and sent to Finance.`, inv); notifyInv(usersWith('INV_FIN_ACK'), 'INV_SUBMITTED', `Invoice for Finance: ${inv.registerNo}`, `${summary(inv)} is approved (over budget, approved by ${CU.name}). Please acknowledge receipt.`, inv); },
        BUDGET_RETURN: () => notifyInv(req2, 'INV_RETURNED', `Invoice sent back: ${inv.registerNo}`, `${summary(inv)}: ${note}`, inv),
        BUDGET_REJECT: () => notifyInv(req2.concat([inv.deptHeadUserId || '']), 'INV_REJECTED', `Invoice rejected (budget): ${inv.registerNo}`, `${summary(inv)}: ${note}`, inv),
        DEPT_REJECT: () => notifyInv(req2, 'INV_REJECTED', `Invoice rejected: ${inv.registerNo}`, `${summary(inv)}: ${note}`, inv),
        DEPT_BACK: () => notifyInv(req2, 'INV_RETURNED', `Invoice sent back: ${inv.registerNo}`, `${summary(inv)}: ${note}`, inv),
        DEPT_CLARIFY: () => notifyInv(req2, 'INV_RETURNED', `Clarification needed: ${inv.registerNo}`, `${summary(inv)}: ${note}`, inv),
        FIN_ACK: () => { notifyInv(req2, 'INV_FIN_ACK', `Finance received ${inv.registerNo}`, `${summary(inv)} was acknowledged by Finance (${CU.name}).`, inv); notifyInv(usersWith('INV_FIN_APPROVE'), 'INV_APPROVAL', `Invoice for review: ${inv.registerNo}`, `${summary(inv)} is acknowledged and waiting for Finance review.`, inv); },
        FIN_DOCS: () => notifyInv(req2, 'INV_RETURNED', `Documents needed: ${inv.registerNo}`, `${summary(inv)}: ${note}`, inv),
        FIN_RETURN: () => notifyInv([inv.deptHeadUserId || '', inv.requesterId], 'INV_RETURNED', `Invoice returned by Finance: ${inv.registerNo}`, `${summary(inv)}: ${note}`, inv),
        FIN_APPROVE: () => { notifyInv(req2, 'INV_APPROVED', `Approved for payment: ${inv.registerNo}`, `${summary(inv)} is approved for payment.`, inv); notifyInv(usersWith('INV_PAY'), 'INV_PAYMENT_DUE', `Ready for payment: ${inv.registerNo}`, `${summary(inv)}, due ${fd(inv.dueDate)}.`, inv); },
        FIN_REJECT: () => notifyInv(req2.concat([inv.deptHeadUserId || '']), 'INV_REJECTED', `Invoice rejected by Finance: ${inv.registerNo}`, `${summary(inv)}: ${note}`, inv),
        FIN_INFO: () => notifyInv(req2, 'INV_RETURNED', `Information needed: ${inv.registerNo}`, `${summary(inv)}: ${note}`, inv),
      }[key] || (() => { }))();
      // management is told whenever an invoice is approved over budget
      if (needJust) notifyInv(usersWith('BUDGET_MGMT_APPROVE').concat(usersWith('INV_BUDGET_MANAGE')).filter(u => u !== CU.id), 'INV_BUDGET_OVERRUN', `Over budget: ${inv.registerNo}`, `${summary(inv)} – ${checks.filter(c => c.level === 'RED').map(c => `${c.name} ${c.pct}%`).join('; ')}. ${action} by ${CU.name}. Justification: ${just}`, inv);
      commit(action + '.');
    }, null, inv, key, budgetStep ? { checks, policy, needJust } : null);
  };
  function askNote(title, label, required, cb, _x, inv, key, bud) {
    const extra = (key === 'FIN_APPROVE' && inv && overdue(inv) ? `<div class="alert warn" style="margin-top:0">The payment due date (${fd(inv.dueDate)}) has passed.</div>` : '') + (['DEPT_APPROVE', 'BUDGET_APPROVE', 'FIN_APPROVE'].includes(key) && inv ? `<p style="margin-top:0">${esc(summary(inv))}</p>` : '')
      + (bud ? `<div style="margin-bottom:8px">${window.SPAR_BUDGET.widget(inv)}</div>` + (bud.needJust ? `<div class="alert ${bud.policy === 'HIGHER_APPROVAL' && key === 'DEPT_APPROVE' ? 'warn' : 'err'}" style="margin-top:0">${bud.policy === 'HIGHER_APPROVAL' && key === 'DEPT_APPROVE' ? 'This invoice exceeds the budget. After your approval it goes to a Budget Controller before Finance.' : 'This invoice exceeds the budget. Management will be informed.'}</div><label class="f" for="ivJust">Justification for exceeding the budget <span class="req">*</span></label><textarea class="inp" id="ivJust"></textarea>` : '') : '');
    openModal(title, extra + `<label class="f" for="ivNote">${label}${required ? ' <span class="req">*</span>' : ''}</label><textarea class="inp" id="ivNote"></textarea>`, [{ label: 'Cancel' }, {
      label: 'Confirm', cls: 'pri', onClick: o => {
        const v = $('#ivNote', o).value.trim(), j = $('#ivJust', o) ? $('#ivJust', o).value.trim() : '';
        if (required && !v) { toast('Enter the ' + label.toLowerCase() + '.', 'err'); return false; }
        if (bud && bud.needJust && j.length < 5) { toast('Enter the justification for exceeding the budget.', 'err'); return false; }
        try { cb(v, j); closeModal(o.id); } catch (e) { toast(e.message, 'err'); } return false;
      }
    }], bud ? 'wide' : '');
  }
  // asset purchases: once Finance approves, the purchase details of the received assets are filled in (only where empty)
  function updateAssets(inv) {
    // assets linked directly on an asset-purchase invoice get the invoice details too (only where empty)
    if (catOf(inv).code === 'ASSET') (inv.assetIds || []).forEach(aid => {
      const a = Q.get('items', aid); if (!a) return; const set = {};
      if (!a.invoiceNumber) set.invoiceNumber = inv.invoiceNo; if (!a.supplierId && inv.supplierId) set.supplierId = inv.supplierId; if (!a.purchaseOrder && inv.poNumber) set.purchaseOrder = inv.poNumber;
      if (!a.purchaseDate && inv.invoiceDate) set.purchaseDate = inv.invoiceDate;
      if (!num(a.acquisitionCost) && inv.assetIds.length === 1 && num(inv.subTotal)) { set.acquisitionCost = r2(L(inv, 'subTotal')); set.value = set.acquisitionCost; }
      if (Object.keys(set).length) { Object.assign(a, set); stamp(a); audit('ASSET_PURCHASE_DETAILS', 'Asset', a.id, `${a.tag}: from ${inv.registerNo} (${Object.keys(set).join(', ')})`, a.locationId); }
    });
    const g = byId('grvs', inv.grvId); if (!g) return;
    (g.items || []).filter(i => i.assetId).forEach(i => {
      const a = Q.get('items', i.assetId); if (!a) return;
      const set = {}; if (!a.invoiceNumber) set.invoiceNumber = inv.invoiceNo; if (!a.grnNo) set.grnNo = g.grvNo; if (!a.supplierId && inv.supplierId) set.supplierId = inv.supplierId;
      if (!a.purchaseOrder && inv.poNumber) set.purchaseOrder = inv.poNumber; if (!num(a.acquisitionCost) && num(i.unitCost)) set.acquisitionCost = num(i.unitCost);
      if (Object.keys(set).length) { Object.assign(a, set); stamp(a); audit('ASSET_PURCHASE_DETAILS', 'Asset', a.id, `${a.tag}: from ${inv.registerNo} / ${g.grvNo} (${Object.keys(set).join(', ')})`, a.locationId); }
    });
  }
  window.invPay = function (id) {
    const inv = byId('invoices', id), p = inv.payment || {};
    const f = (k, l, t, v) => `<div><label class="f" for="py_${k}">${l}</label><input class="inp" id="py_${k}" type="${t || 'text'}" value="${esc(v == null ? '' : v)}"></div>`;
    openModal('Payment – ' + inv.registerNo, `<p style="margin-top:0">${esc(summary(inv))}${inv.dueDate ? ' · due ' + fd(inv.dueDate) : ''}</p><div class="fgrid">
      <div><label class="f" for="py_status">Payment status <span class="req">*</span></label><select class="inp" id="py_status">${opt(Object.entries(PAYMENT).filter(x => x[0] !== 'NOT_DUE'), p.status || 'PENDING')}</select></div>
      ${f('date', 'Payment date *', 'date', p.date || today())}${f('amount', 'Amount paid (LKR)', 'number', p.amount || inv.grandTotal)}${f('voucherNo', 'Payment voucher no.', '', p.voucherNo)}${f('chequeNo', 'Cheque no.', '', p.chequeNo)}
      ${f('bankRef', 'Bank reference no.', '', p.bankRef)}${f('transactionNo', 'Transaction no.', '', p.transactionNo)}${f('transferRef', 'Transfer reference', '', p.transferRef)}${f('bankName', 'Bank', '', p.bankName)}${f('accountRef', 'Account reference', '', p.accountRef)}
      <div class="full"><label class="f" for="py_notes">Notes</label><textarea class="inp" id="py_notes">${esc(p.notes || '')}</textarea></div>
      <div class="full"><label class="f" for="py_file">Payment proof (optional – PDF or image)</label><input class="inp" type="file" id="py_file" accept="application/pdf,image/*"></div></div>
      <p class="small muted">Only the status and the date are required – payment references can be added later.</p>`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: async o => {
        try {
          const g = k => $('#py_' + k, o).value.trim();
          const np = { status: g('status'), date: g('date'), amount: num(g('amount')), voucherNo: g('voucherNo'), chequeNo: g('chequeNo'), bankRef: g('bankRef'), transactionNo: g('transactionNo'), transferRef: g('transferRef'), bankName: g('bankName'), accountRef: g('accountRef'), notes: g('notes'), by: CU.id, at: nowIso() };
          if (!np.status || !np.date) throw new Error('Choose the payment status and date.');
          if (np.status === 'COMPLETED' && np.date > today()) throw new Error('A completed payment cannot be dated in the future.');
          const fl = $('#py_file', o).files; if (fl.length) inv.attachments.push(await attFrom(fl, 'PAYMENT'));
          const ch = ['status', 'date', 'amount', 'voucherNo', 'chequeNo', 'bankRef', 'transactionNo', 'transferRef', 'bankName', 'accountRef'].filter(k => String(p[k] || '') !== String(np[k] || '')).map(k => ({ f: 'Payment ' + k, from: k === 'status' ? PAYMENT[p[k]] || '—' : p[k] || '—', to: k === 'status' ? PAYMENT[np[k]] : np[k] || '—' }));
          inv.payment = np;
          if (np.status === 'COMPLETED') { move(inv, 'PAID', 'Payment completed', np.notes); inv.timeline[inv.timeline.length - 1].changes = (inv.timeline[inv.timeline.length - 1].changes || []).concat(ch); notifyInv([inv.requesterId, inv.deptHeadUserId || ''], 'INV_PAID', `Payment completed: ${inv.registerNo}`, `${summary(inv)} was paid on ${fd(np.date)}.`, inv); }
          else { derive(inv); stamp(inv); log(inv, 'Payment updated', `${PAYMENT[np.status]}${np.notes ? ' – ' + np.notes : ''}`, ch); }
          closeModal(o.id); commit('Payment saved.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }], 'wide');
  };
  window.invPrint = function (id) {
    const inv = byId('invoices', id), w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print.', 'warn');
    const e = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const g = byId('grvs', inv.grvId), sr = byId('serviceRecords', inv.serviceRecordId), p = inv.payment || {};
    const steps = (inv.timeline || []).filter(t => /Submitted|Approved|Acknowledged|Rejected|Sent back|Returned|Payment completed|hold|Archived|Resubmitted/i.test(t.action));
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${e(inv.registerNo)} approval slip</title><style>@page{size:A4;margin:12mm}body{font:10pt "Segoe UI",Arial,sans-serif;color:#1d2a24}h1{font-size:15pt;color:#0B4F2C;margin:0}.hd{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #00843E;padding-bottom:6px;margin-bottom:10px}table{width:100%;border-collapse:collapse;margin:6px 0 10px}td,th{border:1px solid #b7cbbf;padding:4px 6px;text-align:left;vertical-align:top}th{background:#E6F4EC}.r{text-align:right}h2{font-size:10.5pt;color:#0B4F2C;margin:10px 0 2px}.s{font-size:8pt;color:#55635b}</style></head><body>
      <div class="hd"><div><h1>Invoice approval slip</h1><div class="s">SPAR Sri Lanka – digital invoice register</div></div><img src="${location.origin}/img/spar-logo-print.jpg" alt="SPAR" style="height:36px"></div>
      <table><tr><th>Register no.</th><td><b>${e(inv.registerNo)}</b></td><th>Stage</th><td>${e((STAGE[inv.stage] || [inv.stage])[0])}</td></tr><tr><th>Supplier</th><td>${e(supName(inv))}${inv.supplierVatNo ? '<br>VAT ' + e(inv.supplierVatNo) : ''}</td><th>Invoice no.</th><td>${e(inv.invoiceNo)}</td></tr>
        <tr><th>Invoice date</th><td>${e(fd(inv.invoiceDate))}</td><th>Received</th><td>${e(fd(inv.receivedDate))}</td></tr><tr><th>Department</th><td>${e(nm('departments', inv.departmentId))}</td><th>Cost centre</th><td>${e(inv.costCentreId ? nm('costCentres', inv.costCentreId) : '')}</td></tr>
        <tr><th>Category</th><td>${e(catOf(inv).name || '')}</td><th>Due date</th><td>${e(fd(inv.dueDate))}</td></tr>${g ? `<tr><th>GRV</th><td colspan="3">${e(g.grvNo)} – received ${e(fd(g.receivedDate))}</td></tr>` : ''}${sr ? `<tr><th>Service record</th><td colspan="3">${e(sr.recNo)}${sr.cliNo ? ' / CLI ' + e(sr.cliNo) : ''} – completed ${e(fd(sr.completionDate))}</td></tr>` : ''}</table>
      <h2>Amounts (LKR)</h2><table><tr><td>Sub total</td><td class="r">${money(inv.subTotal)}</td></tr>${((inv.tax || {}).lines || []).filter(l => l.on).map(l => `<tr><td>${e(l.name)} @ ${l.rate}%</td><td class="r">${money(l.amount)}</td></tr>`).join('')}<tr><th>Grand total</th><th class="r">${money(inv.grandTotal)}</th></tr></table>
      <h2>Approvals and acknowledgement</h2><table><tr><th>Action</th><th>By</th><th>Date and time</th><th>Comment</th></tr>${steps.map(t => `<tr><td>${e(t.action)}</td><td>${e(userName(t.by))}</td><td>${e(fdt(t.at))}</td><td>${e(t.comment)}</td></tr>`).join('')}</table>
      ${p.status ? `<h2>Payment</h2><table><tr><th>Status</th><td>${e(PAYMENT[p.status])}</td><th>Date</th><td>${e(fd(p.date))}</td></tr><tr><th>Voucher / cheque</th><td>${e([p.voucherNo, p.chequeNo].filter(Boolean).join(' / '))}</td><th>Bank reference</th><td>${e([p.bankName, p.bankRef, p.transactionNo, p.transferRef].filter(Boolean).join(' · '))}</td></tr></table>` : ''}
      <p class="s">Approvals recorded electronically in the SPAR system by the signed-in users; the full history is kept in the system (Electronic Transactions Act No. 19 of 2006). Printed ${e(fdt(nowIso()))} by ${e(CU.name)}.</p></body></html>`);
    w.document.close(); setTimeout(() => { try { w.print(); } catch (_) { } }, 500);
    audit('INVOICE_PRINTED', 'Invoice', inv.id, inv.registerNo, inv.locationId); saveDB();
  };

  /* =============================================================== DASHBOARDS */
  // single-measure bar charts: one hue, value labels in text colour, hover shows the exact value, a table view underneath
  function bars(rows, fmt, opts) {
    opts = opts || {}; const max = Math.max(1, ...rows.map(r => r.value));
    if (!rows.length) return '<p class="small muted">No data yet.</p>';
    if (opts.columns) return `<div role="img" aria-label="${esc(opts.label || '')}" style="display:flex;align-items:flex-end;gap:2px;height:150px;padding:4px 0;border-bottom:1px solid var(--line)">${rows.map(r => `<div title="${esc(r.label)}: ${esc(fmt(r.value))}" style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%"><div style="height:${Math.max(r.value ? 2 : 0, r.value / max * 100)}%;background:var(--green);border-radius:4px 4px 0 0"></div></div>`).join('')}</div>
      <div style="display:flex;gap:2px">${rows.map(r => `<div class="small muted" style="flex:1;text-align:center;overflow:hidden;white-space:nowrap">${esc(r.short || r.label)}</div>`).join('')}</div>`;
    return `<div role="list" aria-label="${esc(opts.label || '')}">${rows.map(r => `<div role="listitem" title="${esc(r.label)}: ${esc(fmt(r.value))}" style="display:grid;grid-template-columns:minmax(90px,34%) 1fr auto;gap:8px;align-items:center;margin:3px 0"><span class="small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.label)}</span>
      <span style="background:var(--line);border-radius:4px;height:12px;overflow:hidden"><span style="display:block;height:100%;width:${r.value / max * 100}%;background:var(--green);border-radius:0 4px 4px 0"></span></span><span class="small muted" style="min-width:70px;text-align:right">${esc(fmt(r.value))}</span></div>`).join('')}</div>`;
  }
  const tableView = (rows, cols) => `<details class="small" style="margin-top:6px"><summary style="cursor:pointer">Show as table</summary>${table(cols, rows, { noTools: 1 })}</details>`;
  const months12 = () => { const out = [], d = new Date(); d.setDate(1); for (let i = 11; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`); } return out; };
  const short = m => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short' });
  VIEWS['inv-dash'] = function () {
    const fin = hasPermission('INV_FIN_ACK') || hasPermission('INV_FIN_APPROVE') || hasPermission('INV_PAY'), mgmt = hasPermission('INV_VIEW_ALL');
    const tabs = [['dept', 'Department']].concat(fin ? [['finance', 'Finance']] : []).concat(mgmt ? [['mgmt', 'Management']] : []);
    const t = tabs.some(x => x[0] === ROUTE.p.t) ? ROUTE.p.t : fin ? 'finance' : 'dept';
    const head = pageHead('Invoice dashboard', 'Where every invoice is, what is waiting for whom, and what is owed.', hasPermission('INV_CREATE') ? `<button class="btn pri" onclick="invEdit()">${ic('plus')}Register invoice</button>` : '') + tabsHtml('inv-dash', t, tabs);
    const all = invoices(), since30 = addDays(today(), -30), lastAt = (x, act) => ((x.timeline || []).filter(e => String(e.action).startsWith(act)).slice(-1)[0] || {}).at || '';
    const link = (p) => `go('inv-register',${JSON.stringify(p).replace(/"/g, '&quot;')})`;
    const listOf = (rows, empty) => table([{ h: 'Register no.', f: x => `<b class="mono">${esc(x.registerNo)}</b>` }, { h: 'Supplier', f: x => esc(supName(x)) }, { h: 'Department', f: x => esc(nm('departments', x.departmentId)) }, { h: 'Total', num: 1, f: x => money(x.grandTotal) }, { h: 'Stage', f: x => stageBadge(x.stage) }, { h: 'Waiting', num: 1, f: x => waitingDays(x) + ' d' }, { h: 'Due', f: x => fd(x.dueDate) + (overdue(x) ? ' ' + badge('overdue', 'red') : '') }],
      rows.slice().sort((a, b) => String(a.stageAt).localeCompare(b.stageAt)), { onRow: x => `go('inv',{id:'${x.id}'})`, empty, noTools: rows.length < 10 });
    if (t === 'dept') {
      const mine = all.filter(myAction), pend = all.filter(x => canDept(x) || canBudget(x));
      const ret = all.filter(x => ['RETURNED', 'CLARIFICATION', 'DOCS_REQUESTED', 'INFO_REQUESTED'].includes(x.stage)), rej = all.filter(x => x.stage === 'REJECTED' && String(x.stageAt) >= since30);
      const appr = all.filter(x => x.deptApproval && String(x.deptApproval.at) >= since30);
      return head + `<div class="cards">${card(pend.length, 'Waiting for my approval', pend.length ? 'warn' : 'good', link({ mine: '1' }))}${card(ret.length, 'Returned / information requested', ret.length ? 'warn' : '', link({ st: 'RETURNED' }))}${card(rej.length, 'Rejected (30 days)', rej.length ? 'bad' : '')}${card(appr.length, 'Approved by department (30 days)', 'good')}${card(mine.length, 'All my due actions', mine.length ? 'warn' : 'good', link({ mine: '1' }))}</div>
        <div class="panel"><h3>My due actions</h3>${listOf(mine, 'Nothing is waiting for you.')}</div><div class="panel"><h3>Returned to the department</h3>${listOf(ret, 'Nothing returned.')}</div>`;
    }
    if (t === 'finance') {
      const ack = all.filter(x => x.stage === 'FIN_ACK'), rev = all.filter(x => x.stage === 'FIN_REVIEW'), hold = all.filter(x => x.stage === 'ON_HOLD'), pay = all.filter(x => x.stage === 'PAYMENT');
      const paidM = all.filter(x => ['PAID', 'ARCHIVED'].includes(x.stage) && ym((x.payment || {}).date) === today().slice(0, 7)), od = all.filter(overdue);
      const due7 = all.filter(x => OPEN(x.stage) && x.stage !== 'DRAFT' && x.dueDate && x.dueDate >= today() && x.dueDate <= addDays(today(), 7));
      const sum = rows => 'LKR ' + money(rows.reduce((n, x) => n + L(x, 'grandTotal'), 0));
      return head + `<div class="cards">${card(ack.length, 'Awaiting acknowledgement', ack.length ? 'warn' : 'good', link({ st: 'FIN_ACK' }))}${card(rev.length, 'Awaiting review', rev.length ? 'warn' : 'good', link({ st: 'FIN_REVIEW' }))}${card(pay.length, 'Awaiting payment · ' + sum(pay), pay.length ? 'warn' : 'good', link({ st: 'PAYMENT' }))}
        ${card(paidM.length, 'Payments completed this month · ' + sum(paidM), 'good')}${card(hold.length, 'Held', hold.length ? 'warn' : '', link({ st: 'ON_HOLD' }))}${card(od.length, 'Overdue · ' + sum(od), od.length ? 'bad' : 'good', link({ od: '1' }))}</div>
        <div class="panel"><h3>Overdue and due in the next 7 days</h3>${listOf(od.concat(due7), 'Nothing overdue or due this week.')}</div><div class="panel"><h3>Waiting for Finance</h3>${listOf(ack.concat(rev, hold), 'Nothing waiting.')}</div>`;
    }
    // management
    const ms = months12(), live = all.filter(x => x.stage !== 'CANCELLED' && x.stage !== 'DRAFT');
    const vol = ms.map(m => { const r = live.filter(x => ym(x.invoiceDate) === m); return { label: m, short: short(m), value: r.length, total: r.reduce((n, x) => n + L(x, 'grandTotal'), 0) }; });
    const val = vol.map(v => Object.assign({}, v, { value: v.total }));
    const groupBy = (fn) => { const g = {}; live.forEach(x => { const k = fn(x); g[k] = (g[k] || 0) + L(x, 'grandTotal'); }); return Object.entries(g).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value); };
    const sup = groupBy(supName).slice(0, 10), dep = groupBy(x => nm('departments', x.departmentId));
    const stageDays = [['Submitted', 'Approved by Department Head', 'Department Head review'], ['Approved by Department Head', 'Acknowledged by Finance', 'Finance acknowledgement'], ['Acknowledged by Finance', 'Approved for payment', 'Finance review'], ['Approved for payment', 'Payment completed', 'Payment']].map(([a, b, l]) => {
      const ds = live.map(x => { const s = lastAt(x, a), e = lastAt(x, b); return s && e && e >= s ? daysBetween(s, e) : null; }).filter(v => v != null);
      return { label: l, value: ds.length ? Math.round(ds.reduce((n, v) => n + v, 0) / ds.length * 10) / 10 : 0, n: ds.length };
    });
    const paidTrend = ms.map(m => ({ label: m, short: short(m), value: all.filter(x => ['PAID', 'ARCHIVED'].includes(x.stage) && ym((x.payment || {}).date) === m).reduce((n, x) => n + num((x.payment || {}).amount || x.grandTotal) * rateOf(x), 0) }));
    const taxRows = ms.map(m => { const r = live.filter(x => ym(x.invoiceDate) === m); return { label: m, short: short(m), value: r.reduce((n, x) => n + L(x, 'totalTax'), 0), vat: r.reduce((n, x) => n + (num(taxLine(x, 'VAT').amount) * rateOf(x)), 0), sscl: r.reduce((n, x) => n + (num(taxLine(x, 'SSCL').amount) * rateOf(x)), 0) }; });
    const outstanding = all.filter(x => OPEN(x.stage) && x.stage !== 'DRAFT'), aged = [['Not yet due', x => !x.dueDate || x.dueDate >= today()], ['1–30 days overdue', x => x.dueDate < today() && x.dueDate >= addDays(today(), -30)], ['31–60 days', x => x.dueDate < addDays(today(), -30) && x.dueDate >= addDays(today(), -60)], ['61–90 days', x => x.dueDate < addDays(today(), -60) && x.dueDate >= addDays(today(), -90)], ['Over 90 days', x => x.dueDate < addDays(today(), -90)]]
      .map(([label, fn]) => ({ label, value: outstanding.filter(fn).reduce((n, x) => n + L(x, 'grandTotal'), 0) }));
    const lkr = v => 'LKR ' + money(v), cnt = v => String(v);
    const panel = (title, inner) => `<div class="panel" style="margin:0"><h3>${title}</h3><div class="pb">${inner}</div></div>`;
    return head + `<div class="cards">${card(live.filter(x => ym(x.invoiceDate) === today().slice(0, 7)).length, 'Invoices this month')}${card(lkr(outstanding.reduce((n, x) => n + L(x, 'grandTotal'), 0)), 'Outstanding liabilities', 'warn')}${card(lkr(taxRows.slice(-1)[0].vat), 'VAT this month')}${card(all.filter(overdue).length, 'Overdue invoices', all.some(overdue) ? 'bad' : 'good')}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:12px">
      ${panel('Monthly invoice volume (number)', bars(vol, cnt, { columns: 1, label: 'Invoices per month' }) + tableView(vol, [{ h: 'Month', f: r => r.label }, { h: 'Invoices', num: 1, f: r => r.value }, { h: 'Value (LKR)', num: 1, f: r => money(r.total) }]))}
      ${panel('Monthly invoice value (LKR)', bars(val, lkr, { columns: 1, label: 'Invoice value per month' }) + tableView(val, [{ h: 'Month', f: r => r.label }, { h: 'Value', num: 1, f: r => money(r.value) }]))}
      ${panel('Top suppliers by value', bars(sup, lkr, { label: 'Suppliers' }))}
      ${panel('Departments by value', bars(dep, lkr, { label: 'Departments' }))}
      ${panel('Approval delays – average days per stage', bars(stageDays, v => v + ' days', { label: 'Average days per stage' }) + `<p class="small muted">Based on ${Math.max(0, ...stageDays.map(s => s.n))} invoice(s) that passed each stage.</p>`)}
      ${panel('Payments made per month (LKR)', bars(paidTrend, lkr, { columns: 1, label: 'Payments per month' }) + tableView(paidTrend, [{ h: 'Month', f: r => r.label }, { h: 'Paid', num: 1, f: r => money(r.value) }]))}
      ${panel('Tax per month (LKR)', bars(taxRows, lkr, { columns: 1, label: 'Tax per month' }) + tableView(taxRows, [{ h: 'Month', f: r => r.label }, { h: 'VAT', num: 1, f: r => money(r.vat) }, { h: 'SSCL', num: 1, f: r => money(r.sscl) }, { h: 'All taxes', num: 1, f: r => money(r.value) }]))}
      ${panel('Outstanding liabilities by age', bars(aged, lkr, { label: 'Outstanding by age' }))}
      ${window.SPAR_BUDGET ? panel(`Budget utilization ${esc(SPAR_BUDGET.fyLabel(SPAR_BUDGET.currentFy()))} – committed and paid as % of budget`, (() => { const rowsB = list('budgets').filter(b => b.status === 'ACTIVE' && b.fiscalYear === SPAR_BUDGET.currentFy()).map(b => { const u = SPAR_BUDGET.usage(b); return { label: b.name, value: u.pct, b }; }).sort((a, b) => b.value - a.value);
        return bars(rowsB, v => v + '%', { label: 'Budget utilization' }) + `<p class="small muted"><a href="#" onclick="event.preventDefault();go('budgets')">Open the budget dashboard</a></p>`; })()) : ''}</div>`;
  };

  /* =============================================================== REPORTS */
  const REPORTS = [
    ['register', 'Invoice register', 'Invoices'], ['dept', 'Department invoice report', 'Invoices'], ['supplier', 'Supplier invoice report', 'Invoices'],
    ['pending', 'Pending approvals', 'Approvals'], ['turnaround', 'Approval turnaround time', 'Approvals'],
    ['payment', 'Payment status report', 'Finance'], ['outstanding', 'Outstanding payments (aged)', 'Finance'], ['paid', 'Completed payments', 'Finance'], ['payanalysis', 'Payment analysis', 'Finance'],
    ['vat', 'VAT summary', 'Tax'], ['suptax', 'Supplier tax summary', 'Tax'], ['monthtax', 'Monthly tax report', 'Tax'], ['taxanalysis', 'Tax analysis by category', 'Tax'],
    ['bud_month', 'Monthly budget utilization', 'Budget'], ['bud_annual', 'Annual budget utilization', 'Budget'], ['bud_vs_actual', 'Budget vs actual', 'Budget'], ['repair', 'Repair cost analysis', 'Budget'],
    ['bud_dept', 'Department budget summary', 'Budget'], ['variance', 'Variance analysis', 'Budget'], ['overrun', 'Budget overrun report', 'Budget'],
    ['activity', 'User activity log', 'Audit'], ['changes', 'Change history (incl. tax)', 'Audit'], ['apphistory', 'Approval history', 'Audit'], ['budchanges', 'Budget change log', 'Audit'],
  ];
  VIEWS['inv-reports'] = function () {
    const r = ROUTE.p.r || 'register', from = ROUTE.p.from || addDays(today(), -90), to = ROUTE.p.to || today(), dep = ROUTE.p.dep || '';
    const keep = { r, from, to, dep };
    const nav = p => `go('inv-reports',${JSON.stringify(Object.assign({}, keep, p)).replace(/"/g, '&quot;')})`;
    const inRange = x => String(x.invoiceDate) >= from && String(x.invoiceDate) <= to && (!dep || x.departmentId === dep) && x.stage !== 'CANCELLED';
    const base = invoices().filter(inRange), live = base.filter(x => x.stage !== 'DRAFT');
    const sumBy = (rows, keyFn, label) => { const g = {}; rows.forEach(x => { const k = keyFn(x); const o = g[k] = g[k] || { [label]: k, Invoices: 0, 'Sub total': 0, Tax: 0, Total: 0, Paid: 0, Outstanding: 0 }; o.Invoices++; o['Sub total'] += L(x, 'subTotal'); o.Tax += L(x, 'totalTax'); o.Total += L(x, 'grandTotal'); if (['PAID', 'ARCHIVED'].includes(x.stage)) o.Paid += L(x, 'grandTotal'); else if (OPEN(x.stage)) o.Outstanding += L(x, 'grandTotal'); }); return Object.values(g).sort((a, b) => b.Total - a.Total); };
    const lastAt = (x, act) => ((x.timeline || []).filter(e => String(e.action).startsWith(act)).slice(-1)[0] || {}).at || '';
    const d1 = (a, b) => a && b ? Math.round(daysBetween(a, b) * 10) / 10 : '';
    const taxCodes = taxTypes().map(t => t.code).concat(['VAT', 'SSCL', 'NBT', 'OTHER']).filter((v, i, a) => a.indexOf(v) === i);
    let rows = [];
    if (r === 'register') rows = base.map(x => ({ 'Register no.': x.registerNo, 'Invoice no.': x.invoiceNo, Supplier: supName(x), 'Supplier VAT no.': x.supplierVatNo || '', Department: nm('departments', x.departmentId), Category: catOf(x).name || '', 'Invoice date': x.invoiceDate, Received: x.receivedDate, 'Sub total': r2(x.subTotal), Tax: r2(x.totalTax), Total: r2(x.grandTotal), Approval: APPROVAL[x.approvalStatus] || '', Finance: FINANCE[x.financeStatus] || '', Payment: PAYMENT[x.paymentStatus] || '', 'GRV no.': (byId('grvs', x.grvId) || {}).grvNo || '', 'CLI no.': (byId('serviceRecords', x.serviceRecordId) || {}).cliNo || '' }));
    if (r === 'dept') rows = sumBy(live, x => nm('departments', x.departmentId), 'Department');
    if (r === 'supplier') rows = sumBy(live, supName, 'Supplier');
    if (r === 'pending') rows = invoices().filter(x => ['DEPT_REVIEW', 'FIN_ACK', 'FIN_REVIEW', 'ON_HOLD', 'CLARIFICATION', 'RETURNED', 'DOCS_REQUESTED', 'INFO_REQUESTED'].includes(x.stage) && (!dep || x.departmentId === dep)).map(x => ({ 'Register no.': x.registerNo, Supplier: supName(x), Department: nm('departments', x.departmentId), Total: r2(x.grandTotal), Stage: STAGE[x.stage][0], 'Waiting with': x.stage === 'DEPT_REVIEW' ? (x.deptHeadUserId ? userName(x.deptHeadUserId) : 'Department approvers') : REQUESTER_STAGES.includes(x.stage) ? userName(x.requesterId) : 'Finance', 'Days waiting': waitingDays(x), 'Due date': x.dueDate || '' })).sort((a, b) => b['Days waiting'] - a['Days waiting']);
    if (r === 'turnaround') rows = live.map(x => ({ 'Register no.': x.registerNo, Department: nm('departments', x.departmentId), 'Received → submitted': d1(x.receivedDate, lastAt(x, 'Submitted')), 'Department review': d1(lastAt(x, 'Submitted'), lastAt(x, 'Approved by Department Head')), 'Finance acknowledgement': d1(lastAt(x, 'Approved by Department Head'), lastAt(x, 'Acknowledged by Finance')), 'Finance review': d1(lastAt(x, 'Acknowledged by Finance'), lastAt(x, 'Approved for payment')), 'Payment': d1(lastAt(x, 'Approved for payment'), lastAt(x, 'Payment completed')), 'Received → paid (days)': d1(x.receivedDate, lastAt(x, 'Payment completed')) }));
    if (r === 'payment') rows = live.filter(x => ['PAYMENT', 'PAID', 'ARCHIVED'].includes(x.stage)).map(x => { const p = x.payment || {}; return { 'Register no.': x.registerNo, Supplier: supName(x), Total: r2(x.grandTotal), Status: PAYMENT[x.paymentStatus] || '', 'Payment date': p.date || '', 'Amount paid': r2(p.amount), 'Voucher no.': p.voucherNo || '', 'Cheque no.': p.chequeNo || '', Bank: p.bankName || '', 'Bank / transaction ref.': [p.bankRef, p.transactionNo, p.transferRef].filter(Boolean).join(' '), 'Due date': x.dueDate || '' }; });
    if (r === 'outstanding') rows = invoices().filter(x => OPEN(x.stage) && x.stage !== 'DRAFT' && (!dep || x.departmentId === dep)).map(x => { const od = x.dueDate && x.dueDate < today() ? Math.floor(daysBetween(x.dueDate, today())) : 0; return { 'Register no.': x.registerNo, Supplier: supName(x), Department: nm('departments', x.departmentId), Stage: STAGE[x.stage][0], 'Due date': x.dueDate || '', 'Days overdue': od, Bucket: !od ? 'Not yet due' : od <= 30 ? '1–30' : od <= 60 ? '31–60' : od <= 90 ? '61–90' : '90+', Total: r2(x.grandTotal) }; }).sort((a, b) => b['Days overdue'] - a['Days overdue']);
    if (r === 'vat') { const g = {}; live.forEach(x => { const m = ym(x.invoiceDate), v = taxLine(x, 'VAT'); const o = g[m] = g[m] || { Month: m, Invoices: 0, 'Invoices with VAT': 0, 'Taxable value': 0, VAT: 0 }; o.Invoices++; if (v.amount) { o['Invoices with VAT']++; o['Taxable value'] += L(x, 'subTotal') + (num(taxLine(x, 'SSCL').amount) * rateOf(x)); o.VAT += num(v.amount) * rateOf(x); } }); rows = Object.values(g).sort((a, b) => a.Month.localeCompare(b.Month)); }
    if (r === 'suptax') { const g = {}; live.forEach(x => { const k = supName(x); const o = g[k] = g[k] || { Supplier: k, 'VAT no.': x.supplierVatNo || '', Invoices: 0, 'Sub total': 0 }; taxCodes.forEach(c => { o[c] = o[c] || 0; }); o.Invoices++; o['Sub total'] += L(x, 'subTotal'); taxCodes.forEach(c => { o[c] += (num(taxLine(x, c).amount) * rateOf(x)); }); o['Total tax'] = (o['Total tax'] || 0) + L(x, 'totalTax'); if (!o['VAT no.'] && x.supplierVatNo) o['VAT no.'] = x.supplierVatNo; }); rows = Object.values(g).sort((a, b) => b['Total tax'] - a['Total tax']); }
    if (r === 'monthtax') { const g = {}; live.forEach(x => { const m = ym(x.invoiceDate); const o = g[m] = g[m] || { Month: m, 'Sub total': 0 }; taxCodes.forEach(c => { o[c] = (o[c] || 0) + (num(taxLine(x, c).amount) * rateOf(x)); }); o['Sub total'] += L(x, 'subTotal'); o['Total tax'] = (o['Total tax'] || 0) + L(x, 'totalTax'); o['Grand total'] = (o['Grand total'] || 0) + L(x, 'grandTotal'); }); rows = Object.values(g).sort((a, b) => a.Month.localeCompare(b.Month)); }
    if (r === 'taxanalysis') { const g = {}; live.forEach(x => { const k = catOf(x).name || '—'; const o = g[k] = g[k] || { Category: k, Invoices: 0, 'Sub total': 0 }; o.Invoices++; o['Sub total'] += L(x, 'subTotal'); taxCodes.forEach(c => { o[c] = (o[c] || 0) + (num(taxLine(x, c).amount) * rateOf(x)); }); o['Total tax'] = (o['Total tax'] || 0) + L(x, 'totalTax'); o['Effective tax %'] = o['Sub total'] ? Math.round(o['Total tax'] / o['Sub total'] * 1000) / 10 : 0; }); rows = Object.values(g); }
    if (r === 'paid') rows = invoices().filter(x => ['PAID', 'ARCHIVED'].includes(x.stage) && String((x.payment || {}).date) >= from && String((x.payment || {}).date) <= to && (!dep || x.departmentId === dep)).map(x => { const p = x.payment || {}; return { 'Register no.': x.registerNo, Supplier: supName(x), Department: nm('departments', x.departmentId), 'Payment date': p.date || '', 'Paid (LKR)': r2(num(p.amount || x.grandTotal) * rateOf(x)), 'Voucher no.': p.voucherNo || '', 'Cheque no.': p.chequeNo || '', Bank: p.bankName || '', Reference: [p.bankRef, p.transactionNo, p.transferRef].filter(Boolean).join(' '), 'Days received → paid': d1(x.receivedDate, p.date), 'Paid on time': x.dueDate ? (p.date <= x.dueDate ? 'Yes' : 'No') : '' }; });
    if (r === 'payanalysis') { const g = {}; invoices().filter(x => ['PAID', 'ARCHIVED'].includes(x.stage) && String((x.payment || {}).date) >= from && String((x.payment || {}).date) <= to && (!dep || x.departmentId === dep)).forEach(x => { const p = x.payment || {}, m = ym(p.date), o = g[m] = g[m] || { Month: m, Payments: 0, 'Paid (LKR)': 0, 'By cheque': 0, 'By transfer / bank': 0, 'No reference': 0, 'On time': 0, 'Late': 0, 'Average days to pay': 0, _d: [] }; o.Payments++; o['Paid (LKR)'] += num(p.amount || x.grandTotal) * rateOf(x); if (p.chequeNo) o['By cheque']++; else if (p.bankRef || p.transactionNo || p.transferRef) o['By transfer / bank']++; else o['No reference']++; if (x.dueDate) { if (p.date <= x.dueDate) o['On time']++; else o.Late++; } o._d.push(daysBetween(x.receivedDate, p.date)); }); rows = Object.values(g).sort((a, b) => a.Month.localeCompare(b.Month)).map(o => { const d = o._d; delete o._d; o['Average days to pay'] = d.length ? Math.round(d.reduce((n, v) => n + v, 0) / d.length * 10) / 10 : 0; o['Paid (LKR)'] = r2(o['Paid (LKR)']); return o; }); }
    if (r === 'apphistory') invoices().filter(x => !dep || x.departmentId === dep).forEach(x => (x.timeline || []).filter(e => String(e.at).slice(0, 10) >= from && String(e.at).slice(0, 10) <= to && /Submitted|Resubmitted|Approved|Rejected|Sent back|Clarification|Acknowledged|Returned|requested|hold|released|Payment completed/i.test(e.action)).forEach(e => rows.push({ When: fdt(e.at), 'Register no.': x.registerNo, Supplier: supName(x), Action: e.action, By: userName(e.by), Comment: e.comment || '' })));
    if (r.startsWith('bud_') || ['variance', 'overrun', 'repair', 'budchanges'].includes(r)) {
      const B = window.SPAR_BUDGET, fy = B ? B.fyOf(to) : 0, buds = B ? list('budgets').filter(b => b.fiscalYear === fy && (!dep || b.departmentId === dep) && ['ACTIVE', 'CLOSED'].includes(b.status)) : [];
      const U = buds.map(b => ({ b, u: B.usage(b) })), ms = B ? B.fyMonths(fy) : [];
      if (r === 'bud_month') U.forEach(({ b, u }) => ms.forEach(m => { const x = u.months[m.i]; if (!x.allocated && !x.committed && !x.actual) return; rows.push({ Budget: b.name, 'Budget no.': b.budgetNo, Month: m.label, Allocation: r2(x.allocated), Committed: r2(x.committed), Actual: r2(x.actual), Balance: r2(x.allocated - x.committed - x.actual), 'Used %': x.allocated ? Math.round((x.committed + x.actual) / x.allocated * 1000) / 10 : 0 }); }));
      if (r === 'bud_annual' || r === 'bud_vs_actual') rows = U.map(({ b, u }) => Object.assign({ Budget: b.name, 'Budget no.': b.budgetNo, Type: B.TYPES[b.type] || b.type, 'Department / cost centre': B.scopeName(b), Allocated: r2(u.allocated), Committed: r2(u.committed), Actual: r2(u.actual), Remaining: r2(u.remaining), 'Used %': u.pct },
        r === 'bud_vs_actual' ? { 'Variance (allocated − actual)': r2(u.allocated - u.actual), 'Variance %': u.allocated ? Math.round((u.allocated - u.actual) / u.allocated * 1000) / 10 : 0, 'Forecast (actual + committed)': r2(u.actual + u.committed) } : { Status: (B.LEVEL[B.levelOf(b, u.pct)] || [''])[0] }));
      if (r === 'bud_dept') { const g = {}; U.filter(x => x.b.type !== 'MONTHLY_REPAIR').forEach(({ b, u }) => { const k = B.scopeName(b), o = g[k] = g[k] || { 'Department / cost centre': k, Budgets: 0, Allocated: 0, Committed: 0, Actual: 0 }; o.Budgets++; o.Allocated += u.allocated; o.Committed += u.committed; o.Actual += u.actual; }); rows = Object.values(g).map(o => Object.assign(o, { Allocated: r2(o.Allocated), Committed: r2(o.Committed), Actual: r2(o.Actual), Remaining: r2(o.Allocated - o.Committed - o.Actual), 'Used %': o.Allocated ? Math.round((o.Committed + o.Actual) / o.Allocated * 1000) / 10 : 0 })); }
      if (r === 'variance') U.forEach(({ b, u }) => ms.filter(m => m.key <= today().slice(0, 7)).forEach(m => { const x = u.months[m.i]; rows.push({ Budget: b.name, Month: m.label, Allocation: r2(x.allocated), Actual: r2(x.actual), 'Variance (allocation − actual)': r2(x.allocated - x.actual), 'Variance %': x.allocated ? Math.round((x.allocated - x.actual) / x.allocated * 1000) / 10 : 0, Note: x.actual > x.allocated ? 'Over' : x.actual < x.allocated * 0.5 ? 'Under 50%' : '' }); }));
      if (r === 'overrun') rows = invoices().filter(x => x.budgetJustification && String(x.invoiceDate) >= from && String(x.invoiceDate) <= to && (!dep || x.departmentId === dep)).map(x => ({ 'Register no.': x.registerNo, Supplier: supName(x), Department: nm('departments', x.departmentId), 'Total (LKR)': r2(L(x, 'grandTotal')), Budgets: ((x.budgetCheck || {}).checks || []).filter(c => c.level === 'RED').map(c => `${c.name} ${c.pct}%`).join('; '), Justification: x.budgetJustification, 'Approved over budget by': x.budgetOverride ? userName(x.budgetOverride.by) : (x.deptApproval ? userName(x.deptApproval.by) + ' (department)' : ''), Stage: STAGE[x.stage][0] }));
      if (r === 'repair') { const repairCats = activeList('invoiceCategories').filter(c => ['REPAIR', 'SERVICE', 'MAINT'].includes(c.code)).map(c => c.id), g = {}; live.filter(x => repairCats.includes(x.categoryId)).forEach(x => { const sr = byId('serviceRecords', x.serviceRecordId) || {}, tk = sr.ticketId && Q.get('helpdeskTickets', sr.ticketId), a = tk && tk.assetId && Q.get('items', tk.assetId), k = [ym(x.invoiceDate), nm('departments', x.departmentId), supName(x)].join('|'), o = g[k] = g[k] || { Month: ym(x.invoiceDate), Department: nm('departments', x.departmentId), Supplier: supName(x), Invoices: 0, 'Cost (LKR)': 0, Assets: new Set() }; o.Invoices++; o['Cost (LKR)'] += L(x, 'grandTotal'); if (a) o.Assets.add(a.tag); }); rows = Object.values(g).map(o => Object.assign(o, { 'Cost (LKR)': r2(o['Cost (LKR)']), Assets: [...o.Assets].join(', ') })).sort((a, b) => a.Month.localeCompare(b.Month)); }
      if (r === 'budchanges') list('budgets').filter(b => !dep || b.departmentId === dep).forEach(b => (b.history || []).filter(e => String(e.at).slice(0, 10) >= from && String(e.at).slice(0, 10) <= to).forEach(e => { if ((e.changes || []).length) e.changes.forEach(c => rows.push({ When: fdt(e.at), Budget: b.name, 'Budget no.': b.budgetNo, Version: b.version || 1, Action: e.action, By: userName(e.by), Field: c.f, 'Previous value': c.from, 'New value': c.to })); else rows.push({ When: fdt(e.at), Budget: b.name, 'Budget no.': b.budgetNo, Version: b.version || 1, Action: e.action, By: userName(e.by), Field: '', 'Previous value': '', 'New value': e.comment || '' }); }));
    }
    if (r === 'activity' || r === 'changes') {
      invoices().filter(x => !dep || x.departmentId === dep).forEach(x => (x.timeline || []).filter(e => String(e.at).slice(0, 10) >= from && String(e.at).slice(0, 10) <= to).forEach(e => {
        if (r === 'activity') rows.push({ When: fdt(e.at), User: userName(e.by), Action: e.action, 'Register no.': x.registerNo, Comment: e.comment || '' });
        else (e.changes || []).forEach(c => rows.push({ When: fdt(e.at), User: userName(e.by), 'Register no.': x.registerNo, Action: e.action, Field: c.f, 'Previous value': c.from, 'New value': c.to }));
      }));
      rows.sort((a, b) => String(b.When).localeCompare(a.When));
    }
    const groups = [...new Set(REPORTS.map(x => x[2]))];
    const repInfo = REPORTS.find(x => x[0] === r) || [r, 'Invoice report', 'Invoices'];
    const noPeriod = ['pending', 'outstanding'].includes(r), budgetYear = ['bud_month', 'bud_annual', 'bud_vs_actual', 'bud_dept', 'variance'].includes(r) && window.SPAR_BUDGET;
    const doc = SPAR_INVOICE_DOC(r, repInfo[1], repInfo[2], rows, [[noPeriod ? 'Position' : budgetYear ? 'Financial year' : 'Period', noPeriod ? 'Current' : budgetYear ? SPAR_BUDGET.fyLabel(SPAR_BUDGET.fyOf(to)) : SparReport.fmtDate(from) + ' – ' + SparReport.fmtDate(to)], ['Department', dep ? nm('departments', dep) : 'All departments']]);
    return pageHead('Invoice reports', 'Choose a report and a period. Export any report as PDF, Excel or CSV.', SparReport.actions(doc.key)) +
      `<div class="panel"><div class="pb"><div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><select class="inp" style="max-width:300px" aria-label="Report" onchange="${nav({ r: '__R__' }).replace('&quot;__R__&quot;', 'this.value')}">${groups.map(g => `<optgroup label="${g}">${opt(REPORTS.filter(x => x[2] === g).map(x => [x[0], x[1]]), r)}</optgroup>`).join('')}</select>
        <label class="small muted" for="rpFrom">Invoice date from</label><input class="inp" type="date" id="rpFrom" style="max-width:160px" value="${from}" onchange="${nav({ from: '__F__' }).replace('&quot;__F__&quot;', 'this.value')}"><label class="small muted" for="rpTo">to</label><input class="inp" type="date" id="rpTo" style="max-width:160px" value="${to}" onchange="${nav({ to: '__T__' }).replace('&quot;__T__&quot;', 'this.value')}">
        <select class="inp" style="max-width:220px" aria-label="Department" onchange="${nav({ dep: '__D__' }).replace('&quot;__D__&quot;', 'this.value')}"><option value="">All departments</option>${opt(activeList('departments').map(d => [d.id, d.name]), dep)}</select></div>
        <p class="small muted" style="margin-bottom:0">${esc((REPORTS.find(x => x[0] === r) || [, ''])[1])} · ${rows.length} row(s)${['pending', 'outstanding'].includes(r) ? ' · current position (the period does not apply)' : ''}${['bud_month', 'bud_annual', 'bud_vs_actual', 'bud_dept', 'variance'].includes(r) && window.SPAR_BUDGET ? ' · financial year ' + esc(SPAR_BUDGET.fyLabel(SPAR_BUDGET.fyOf(to))) + ' (the year of the “to” date)' : ''}</p></div>
      </div>${SparReport.html(doc)}`;
  };
})();
