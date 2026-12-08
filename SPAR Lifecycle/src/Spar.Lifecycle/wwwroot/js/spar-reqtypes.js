/* SPAR – Business Requests, phase 3: request types as configuration.
   CAPEX, OPEX, Recruitment, Vendor registration, Asset disposal, Training, Store improvement, Project and Marketing are
   ordinary Digital Forms (seeded once as published designs, changed in Design forms like any other form). What a request
   type adds is three settings on the form design:
     commit  {budget, amt}  – when the last approval is given, the amount (data key amt) is committed to the budget line
                              (data key budget) as a budgetCommitments record; budgets count it as committed (spar-budget.js,
                              Data/BudgetCalc.cs) until the request is closed or released
     after   'APR' | 'DISPOSAL' | 'SUPPLIER' | 'TICKET_FM' | 'EMPLOYEE' – the follow-up raised from the approved request
     closure true           – the requester or Finance closes it with the actual cost; the commitment is closed
   Server: AccessRules.CommitRule (budgetCommitments), purchase requests raised from an approved request, closure rules in
   FormRule; ScopeFilter (budgetCommitments follow the budget line). Loaded after spar-positions.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || !window.SPAR_FORMS) return;
  const F = window.SPAR_FORMS, X = window.SPARX || {};
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = k => (DB[k] || (DB[k] = []));
  const num = v => Number(v) || 0;
  const money = v => 'LKR ' + num(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur == null ? '' : cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  const defOfSub = s => F.def(s.formKey, s.formVersion) || F.def(s.formKey);
  const AFTER = { '': 'Nothing', APR: 'Asset purchase request (procurement)', DISPOSAL: 'Asset disposal request', SUPPLIER: 'New supplier in the Supplier Master', TICKET_FM: 'Maintenance job (helpdesk)', EMPLOYEE: 'Register the new employee (People)' };

  /* ------------------------------------------------------------------ standard request types (seeded once) */
  const st = (id, name, assign, extra) => Object.assign({ id, name, type: 'APPROVAL', assign, allowChange: assign.type === 'DEPT_HEAD' || assign.type === 'REPORTING_MANAGER', remindAfterHours: 24, escalateAfterHours: 0, escalateToRoleId: '', sections: [] }, extra || {});
  const pos = code => ({ type: 'POSITION', positionId: 'POS-' + code });
  const over = (k, v) => ({ cond: { k, op: '>', v: String(v) } });
  const t = (k, l, x) => Object.assign({ k, l }, x || {});
  const COST = cols => t('items', 'Cost lines', { t: 'table', w: 'full', req: 1, columns: cols });
  const FIN = (sid, extra) => ({ id: 'F', title: 'Finance review', stage: sid, fields: [t('budget', 'Budget line', { t: 'budget', amt: 'items_total', req: 1 }), t('financeNote', 'Finance comment', { t: 'textarea' })].concat(extra || []) });
  const FIN_TASK = sid => st(sid, 'Finance review – budget line', pos('FIN_MGR'), { type: 'TASK', sections: ['F'] });
  const base = (key, docNo, title, prefix, category, purpose, x) => Object.assign({ key, docNo, title, prefix, category, purpose, std: true, version: '1.1', effective: '', classification: 'Internal', owner: 'Finance', startPerm: 'FORM_SUBMIT', employee: false, asset: '', receipt: false, closure: true }, x);
  const BUDGETED = t('budgeted', 'Is it in this year’s budget?', { t: 'radio', req: 1, opts: [['YES', 'Yes'], ['NO', 'No – not budgeted'], ['UNSURE', 'Not sure – Finance to check']] });
  const TYPES = [
    // CAPEX in the SPAR standard request layout (std): one common form for every department. Items 1–6 are printed at the top, the
    // requester's fields are numbered from 7, then the approvals, then Finance department use only, the required documents and the
    // payment control summary. Every CAPEX is signed by the CEO. The approval route of each department (IT, development, operations …)
    // is set in Administration › Request Approval Workflows; this default route is used where no workflow applies.
    base('REQ_CAPEX', 'FIN-F-101', 'Capital Expenditure Authorization Form (CAPEX)', 'CPX', 'CAPEX', 'Capital expenditure for any department: equipment, fixtures and fittings, vehicles, buildings, systems and other assets the company keeps. Give the details and the justification, the budget position and three competitive quotations. The approval route of your department is shown below the form; every CAPEX is signed by the CEO.', {
      // v1.5 – one CAPEX form for every department; only the approval route differs. auto: approvers come from People (department
      // head, approval positions, reporting hierarchy) and cannot be chosen by hand; recommend: the recommendation authority of the
      // department's route fills item 19 when the recommended supplier is not the lowest (spar-capex.js).
      version: '1.5', commit: { budget: 'budget', amt: 'items_total' }, after: 'APR', payments: true, ceoAlways: true, auto: true, recommend: true,
      sections: [
        { id: 'A', title: 'Capex item, budget and justification', stage: '', fields: [t('subject', 'Capex item (describe in detail)', { t: 'textarea', req: 1, w: 'full' }),
          t('itemType', 'Type of capex item', { t: 'radio', req: 1, opts: [['IT', 'IT equipment and software'], ['FURN', 'Furniture, fixtures and fittings'], ['PLANT', 'Plant, machinery and equipment'], ['VEH', 'Motor vehicles'], ['BLDG', 'Buildings and improvements'], ['OTHER', 'Other']] }),
          t('budgeted', 'Budgeted / non-budgeted', { t: 'radio', req: 1, opts: [['YES', 'Budgeted'], ['NO', 'Non-budgeted']] }),
          t('budget', 'Approved CAPEX budget line', { t: 'budget', amt: 'items_total', req: 1, nonum: 1, showIf: { k: 'budgeted', v: 'YES' } }),
          t('budgetedValue', 'Budgeted value (excluding VAT)', { t: 'money', req: 1, showIf: { k: 'budgeted', v: 'YES' } }),
          t('budgetExceptionWhy', 'Budget exception – justification (required when the budget is exceeded)', { t: 'textarea', nonum: 1, showIf: { k: 'budgeted', v: 'YES' } }),
          t('nbApproval', 'CEO approval / management approval / budget exception approval', { t: 'file', req: 1, nonum: 1, accept: 'pdf,jpg,png', hint: 'Required for a non-budgeted CAPEX: attach the CEO, management or budget exception approval (PDF, JPG or PNG).', showIf: { k: 'budgeted', v: 'NO' } }),
          t('replacement', 'Replacement / new item', { t: 'radio', req: 1, opts: [['NEW', 'New item'], ['REPLACE', 'Replacement']] }),
          t('replacesAsset', 'Asset being replaced', { t: 'lookup', lk: 'assets', showIf: { k: 'replacement', v: 'REPLACE' } }),
          t('reasonType', 'The capex will', { t: 'checks', opts: [['OUTPUT', 'Increase output'], ['COST', 'Reduce cost'], ['INFRA', 'Support the infrastructure'], ['COMPLIANCE', 'Meet compliance / safety'], ['OTHER', 'Other appropriate reason']] }),
          t('justification', 'Justification for capex', { t: 'textarea', req: 1 }), t('neededBy', 'Needed by', { t: 'date' }), t('payback', 'Expected payback (months)', { t: 'number' })] },
        { id: 'B', title: 'Competitive quotations', stage: '', fields: [t('quotes', 'Competitive quotations received (suppliers’ names and addresses)', { t: 'quotes', min: 3, w: 'full', recBy: 'AUTHORITY',
            labels: { why: 'Reasons why three quotations have not been obtained', not: 'Recommendation and justification for the purchase if not the lowest quotation' } }), t('quoteDocs', 'Quotation comparison', { t: 'file', accept: 'pdf,jpg,png' })] },
        { id: 'C', title: 'Final value for approval and payment terms', stage: '', fields: [Object.assign(t('items', 'Final value for approval (excluding / including VAT)', { t: 'table', w: 'full', req: 1,
            columns: [{ k: 'item', l: 'Item / description' }, { k: 'qty', l: 'Qty', t: 'number' }, { k: 'price', l: 'Unit price (excl. VAT)', t: 'money' }, { k: 'amount', l: 'Amount (excl. VAT)', t: 'money', calc: 'qty*price' }] }), { vat: 18 }),
          t('paymentTerms', 'Payment terms and conditions', { req: 1, w: 'full' })] },
        { id: 'D', afterWf: true, title: 'Required documents – application stage', stage: '', fields: [t('appDocs', 'Documents attached', { t: 'checks', cols: 1, opts: [['QUOTES', 'Quotation comparison with quotations'], ['PROFORMA', 'Proforma invoice'], ['BANK_GUARANTEE', 'Bank guarantee (APBG, PBG)'], ['WORKMEN', 'Workmen compensation insurance cover'], ['LIABILITY', 'Public liability (3rd party) insurance cover'], ['OTHER', 'Any other supporting documents']] }),
          t('supportDocs', 'Supporting documents (quotations, BOQ, specifications, drawings, vendor proposals, approval e-mails)', { t: 'docs', w: 'full' })] },
        { id: 'F', title: 'Finance department use only', stage: 'S4', fields: [t('financeRef', 'Reference no.'), t('budget', 'Budget line (confirmed by Finance)', { t: 'budget', amt: 'items_total', req: 1 }),
          t('funds', 'Adequacy of funds', { t: 'radio', req: 1, opts: [['YES', 'Funds are adequate'], ['NO', 'Funds are not adequate – approve as an overrun']] }),
          t('capexCategory', 'Capex category', { t: 'radio', req: 1, opts: [['IT', 'IT equipment and software'], ['FURN', 'Furniture, fixtures and fittings'], ['PLANT', 'Plant, machinery and equipment'], ['VEH', 'Motor vehicles'], ['BLDG', 'Buildings and improvements'], ['OTHER', 'Other']] }),
          t('deprRate', 'Depreciation rate (% a year)', { t: 'number', req: 1 }), t('financeNote', 'Finance comment', { t: 'textarea' })] }],
      stages: [st('S1', 'Head of Department', { type: 'DEPT_HEAD' }), st('S3', 'Director – Commercial', pos('DIR_COMM')),
        st('S4', 'Head of Finance (incl. adequacy of funds)', pos('FIN_MGR'), { type: 'TASK', sections: ['F'] }), st('S5', 'CEO', pos('CEO'))] }),
    base('REQ_OPEX', 'FIN-F-102', 'Operating Expenditure Request (OPEX)', 'OPX', 'OPEX', 'Spending that is used up (services, repairs, consumables, rentals). Finance checks the budget line; the CEO approves above the limit.', {
      commit: { budget: 'budget', amt: 'items_total' },
      sections: [
        { id: 'A', title: 'Request', stage: '', fields: [t('subject', 'Short title', { req: 1, w: 'full' }), t('kind', 'Type of expense', { t: 'radio', req: 1, opts: [['SERVICE', 'Service'], ['REPAIR', 'Repair'], ['CONSUMABLE', 'Consumables'], ['RENTAL', 'Rental'], ['OTHER', 'Other']] }), t('justification', 'Why is it needed?', { t: 'textarea', req: 1 }), t('supplier', 'Supplier (if known)', { t: 'lookup', lk: 'suppliers' }), BUDGETED] },
        { id: 'B', title: 'Cost', stage: '', fields: [COST([{ k: 'item', l: 'Description' }, { k: 'qty', l: 'Qty', t: 'number' }, { k: 'price', l: 'Unit price', t: 'money' }, { k: 'amount', l: 'Amount', t: 'money', calc: 'qty*price' }]), t('quoteDocs', 'Quotation / supporting documents', { t: 'file' })] },
        FIN('S2')],
      stages: [st('S1', 'Head of Department approval', { type: 'DEPT_HEAD' }), FIN_TASK('S2'), st('S3', 'CEO approval', pos('CEO'), over('items_total', 500000))] }),
    base('REQ_RECRUIT', 'HR-F-101', 'Recruitment Request', 'RCR', 'HR', 'Fill a vacancy or add a new position. HR and Finance check it; a new head count also needs the CEO. When the person joins, register them in People.', {
      after: 'EMPLOYEE', owner: 'HR',
      sections: [
        { id: 'A', title: 'Position', stage: '', fields: [t('designation', 'Designation', { t: 'lookup', lk: 'designations', req: 1 }), t('positions', 'Number of people', { t: 'number', req: 1 }), t('headcount', 'Is this a new head count?', { t: 'radio', req: 1, opts: [['REPLACE', 'Replacement for someone who left'], ['NEW', 'New head count']] }),
          t('replaces', 'Replaces (name, if a replacement)'), t('employmentType', 'Employment type', { t: 'radio', req: 1, opts: [['PERM', 'Permanent'], ['CONTRACT', 'Contract'], ['TEMP', 'Temporary'], ['INTERN', 'Intern / trainee']] }), t('startBy', 'Needed from', { t: 'date' }),
          t('salary', 'Proposed monthly salary (gross)', { t: 'money' }), t('justification', 'Why is the position needed?', { t: 'textarea', req: 1 })] }],
      stages: [st('S1', 'Head of Department approval', { type: 'DEPT_HEAD' }), st('S2', 'HR Manager approval', pos('HR_MGR')), st('S3', 'Finance Manager – cost', pos('FIN_MGR')), st('S4', 'CEO approval (new head count)', pos('CEO'), { cond: { k: 'headcount', op: '=', v: 'NEW' } })] }),
    base('REQ_VENDOR', 'FIN-F-103', 'Vendor / Supplier Registration', 'VND', 'VENDOR', 'Add a new supplier. Procurement and Finance check the details; when approved, the supplier is added to the Supplier Master. Bank details are given to Finance directly, not on this form.', {
      after: 'SUPPLIER', closure: false, owner: 'Procurement',
      sections: [
        { id: 'A', title: 'Supplier', stage: '', fields: [t('vendorName', 'Registered business name', { req: 1, w: 'full' }), t('regNo', 'Business registration number', { req: 1 }), t('vatNo', 'VAT / SVAT number'), t('contactName', 'Contact person', { req: 1 }), t('phone', 'Phone', { t: 'tel', req: 1 }), t('email', 'E-mail', { req: 1 }), t('address', 'Address', { t: 'textarea', req: 1 }),
          t('supplies', 'What will they supply?', { t: 'textarea', req: 1 }), t('regDocs', 'Business registration and other documents', { t: 'file' })] }],
      stages: [st('S1', 'Procurement Manager review', pos('PROC_MGR')), st('S2', 'Finance Manager approval', pos('FIN_MGR'))] }),
    base('REQ_DISPOSAL', 'FIN-F-104', 'Asset Disposal Request', 'ADR', 'ASSET', 'Sell, scrap, donate or write off an asset. When approved, the disposal is started in Asset Management (data-bearing devices need a data destruction certificate there).', {
      after: 'DISPOSAL', closure: false, owner: 'Finance',
      sections: [
        { id: 'A', title: 'Asset', stage: '', fields: [t('asset', 'Asset', { t: 'lookup', lk: 'assets', req: 1 }), t('method', 'Proposed method', { t: 'radio', req: 1, opts: [['SELL', 'Sell'], ['SCRAP', 'Scrap'], ['DONATE', 'Donate'], ['WRITEOFF', 'Write off (lost / stolen)'], ['RETURN', 'Return to supplier']] }),
          t('condition', 'Condition', { t: 'textarea', req: 1 }), t('estValue', 'Estimated value now', { t: 'money' }), t('reason', 'Reason', { t: 'textarea', req: 1 }), t('photos', 'Photos', { t: 'file' })] }],
      stages: [st('S1', 'Head of Department approval', { type: 'DEPT_HEAD' }), st('S2', 'Asset officer review', { type: 'PERM', perm: 'DISPOSAL_APPROVE' }), st('S3', 'Finance Manager approval', pos('FIN_MGR'))] }),
    base('REQ_TRAINING', 'HR-F-102', 'Training Request', 'TRN', 'HR', 'Training, courses and certifications for an employee. Finance approves when the fee is above the limit. Close it with the actual cost when the training is done.', {
      employee: true, owner: 'HR',
      sections: [
        { id: 'A', title: 'Employee', stage: '', fields: [t('name', 'Name', { req: 1, src: 'fullName' }), t('employeeId', 'Employee number', { req: 1, src: 'employeeId' }), t('designation', 'Designation', { src: 'designation' }), t('department', 'Department', { src: 'department' })] },
        { id: 'B', title: 'Training', stage: '', fields: [t('course', 'Course / programme', { req: 1, w: 'full' }), t('provider', 'Provider', { req: 1 }), t('from', 'From', { t: 'date', req: 1 }), t('to', 'To', { t: 'date' }), t('fee', 'Fee', { t: 'money', req: 1 }),
          t('bond', 'Training bond needed?', { t: 'check' }), t('benefit', 'How will it help the job?', { t: 'textarea', req: 1 }), t('brochure', 'Brochure / quotation', { t: 'file' })] }],
      stages: [st('S1', 'Reporting manager approval', { type: 'REPORTING_MANAGER' }), st('S2', 'HR Manager approval', pos('HR_MGR')), st('S3', 'Finance approval (fee above limit)', pos('FIN_MGR'), over('fee', 50000))] }),
    base('REQ_STOREIMP', 'OPS-F-101', 'Store Improvement Request', 'SIR', 'OPS', 'Changes to a store: layout, fixtures, signage, refurbishment. The Regional Manager and Operations approve, the COO above the limit. When approved, a maintenance job is raised for the work.', {
      commit: { budget: 'budget', amt: 'items_total' }, after: 'TICKET_FM', owner: 'Operations',
      sections: [
        { id: 'A', title: 'Improvement', stage: '', fields: [t('subject', 'Short title', { req: 1, w: 'full' }), t('area', 'Area of the store', { t: 'radio', req: 1, opts: [['SALES', 'Sales floor'], ['FRESH', 'Fresh / chillers'], ['STORE', 'Back store'], ['FRONT', 'Front / signage'], ['OTHER', 'Other']] }),
          t('justification', 'What is the problem and how will this help?', { t: 'textarea', req: 1 }), t('photos', 'Photos', { t: 'file' }), BUDGETED] },
        { id: 'B', title: 'Estimated cost', stage: '', fields: [COST([{ k: 'item', l: 'Work / item' }, { k: 'qty', l: 'Qty', t: 'number' }, { k: 'price', l: 'Unit price', t: 'money' }, { k: 'amount', l: 'Amount', t: 'money', calc: 'qty*price' }])] },
        FIN('S4')],
      stages: [st('S1', 'Store Manager', pos('STORE_MGR')), st('S2', 'Regional Manager approval', pos('REG_MGR')), st('S3', 'Operations Manager approval', pos('OPS_MGR')), FIN_TASK('S4'), st('S5', 'COO approval', pos('COO'), over('items_total', 500000))] }),
    base('REQ_PROJECT', 'FIN-F-105', 'Project Request', 'PRJ', 'CAPEX', 'A project with its own budget (new store, system, refurbishment programme). Finance, the COO and the CEO approve.', {
      commit: { budget: 'budget', amt: 'items_total' },
      sections: [
        { id: 'A', title: 'Project', stage: '', fields: [t('subject', 'Project name', { req: 1, w: 'full' }), t('objective', 'Objective and scope', { t: 'textarea', req: 1 }), t('start', 'Start', { t: 'date', req: 1 }), t('end', 'End', { t: 'date', req: 1 }),
          t('owner', 'Project owner', { t: 'user', req: 1 }), t('benefit', 'Expected benefit', { t: 'textarea', req: 1 }), t('plan', 'Project plan / proposal', { t: 'file' })] },
        { id: 'B', title: 'Budget', stage: '', fields: [COST([{ k: 'item', l: 'Cost item' }, { k: 'amount', l: 'Amount', t: 'money' }])] },
        FIN('S2')],
      stages: [st('S1', 'Head of Department approval', { type: 'DEPT_HEAD' }), FIN_TASK('S2'), st('S3', 'COO approval', pos('COO')), st('S4', 'CEO approval', pos('CEO'))] }),
    base('REQ_MARKETING', 'MKT-F-101', 'Marketing Request', 'MKT', 'MKT', 'Campaigns, promotions, events, printing and media. Finance checks the budget; the COO approves above the limit.', {
      commit: { budget: 'budget', amt: 'items_total' }, owner: 'Marketing',
      sections: [
        { id: 'A', title: 'Campaign', stage: '', fields: [t('subject', 'Campaign / activity', { req: 1, w: 'full' }), t('objective', 'Objective', { t: 'textarea', req: 1 }), t('channels', 'Channels', { t: 'checks', opts: [['STORE', 'In store'], ['PRINT', 'Print'], ['SOCIAL', 'Social media'], ['RADIO', 'Radio / TV'], ['EVENT', 'Event'], ['OTHER', 'Other']] }),
          t('from', 'From', { t: 'date', req: 1 }), t('to', 'To', { t: 'date', req: 1 }), t('stores', 'Stores / areas'), t('brief', 'Brief / artwork', { t: 'file' }), BUDGETED] },
        { id: 'B', title: 'Cost', stage: '', fields: [COST([{ k: 'item', l: 'Item' }, { k: 'qty', l: 'Qty', t: 'number' }, { k: 'price', l: 'Unit price', t: 'money' }, { k: 'amount', l: 'Amount', t: 'money', calc: 'qty*price' }])] },
        FIN('S2')],
      stages: [st('S1', 'Marketing Manager approval', pos('MKT_MGR')), FIN_TASK('S2'), st('S3', 'COO approval', pos('COO'), over('items_total', 500000))] })
  ];

  if (typeof migrateAll === 'function') {
    const baseMig = migrateAll;
    migrateAll = function (d) {
      d = baseMig(d);
      safe(() => {
        if (!Array.isArray(d.budgetCommitments)) d.budgetCommitments = [];
        X.ensurePermission(d, 'REQUEST_CLOSE', 'Close approved requests (actual cost, release the budget)', 'Documents');
        ['SYS_ADMIN', 'FIN_MANAGER', 'FIN_OFFICER'].forEach(r => safe(() => X.grantPermission(d, r, 'REQUEST_CLOSE')));
        d.settings.seeds = d.settings.seeds || {};
        if (d.settings.seeds.reqtypes1) return;
        const now = new Date().toISOString(), day = now.slice(0, 10);
        if (Array.isArray(d.approvalPositions) && !d.approvalPositions.some(p => p.code === 'MKT_MGR'))
          d.approvalPositions.push({ id: 'POS-MKT_MGR', code: 'MKT_MGR', name: 'Marketing Manager', designationIds: (d.designations || []).filter(x => /marketing manager|head of marketing/i.test(x.name)).map(x => x.id), departmentId: '', scope: 'COMPANY',
            backups: [{ positionId: 'POS-COO' }], status: 'ACTIVE', order: 110, createdBy: 'SYSTEM', createdDate: now, modifiedBy: 'SYSTEM', modifiedDate: now });
        if (!Array.isArray(d.formDefinitions)) d.formDefinitions = [];
        TYPES.forEach(def => {
          if (d.formDefinitions.some(r => r.key === def.key)) return;
          const c = JSON.parse(JSON.stringify(def)); c.effective = day;
          c.stages.forEach(s => { s.sections = c.sections.filter(x => x.stage === s.id).map(x => x.id); });
          d.formDefinitions.push({ id: 'FDEF-' + def.key, key: def.key, def: c, draft: null, history: [], customised: true, status: 'ACTIVE', changeNote: 'SPAR standard request type', createdBy: 'SYSTEM', createdDate: now, modifiedBy: 'SYSTEM', modifiedDate: now });
        });
        d.settings.seeds.reqtypes1 = day;
      });
      // v1.1 of CAPEX (paper Annexure 01): Director – Commercial position; the standard CAPEX design is upgraded only if nobody has changed it
      safe(() => {
        d.settings.seeds = d.settings.seeds || {};
        if (d.settings.seeds.reqtypes2) return;
        const now = new Date().toISOString(), day = now.slice(0, 10);
        if (Array.isArray(d.approvalPositions) && !d.approvalPositions.some(p => p.code === 'DIR_COMM'))
          d.approvalPositions.push({ id: 'POS-DIR_COMM', code: 'DIR_COMM', name: 'Director – Commercial', designationIds: (d.designations || []).filter(x => /director.*commercial|commercial director/i.test(x.name)).map(x => x.id), departmentId: '', scope: 'COMPANY',
            backups: [{ positionId: 'POS-COO' }], status: 'ACTIVE', order: 85, createdBy: 'SYSTEM', createdDate: now, modifiedBy: 'SYSTEM', modifiedDate: now });
        const r = (d.formDefinitions || []).find(x => x.key === 'REQ_CAPEX'), def = TYPES.find(x => x.key === 'REQ_CAPEX');
        if (r && def && r.def && r.def.version === '1.0' && !r.draft && r.changeNote === 'SPAR standard request type') {
          const c = JSON.parse(JSON.stringify(def)); c.effective = day;
          c.stages.forEach(s => { s.sections = c.sections.filter(x => x.stage === s.id).map(x => x.id); });
          (r.history = r.history || []).push({ version: r.def.version, def: r.def, publishedBy: r.modifiedBy, publishedDate: r.modifiedDate });
          Object.assign(r, { def: c, changeNote: 'SPAR standard request type – CAPEX Authorization Form (Annexure 01): VAT, payment terms, required documents, Finance use only, Director – Commercial, payment control', modifiedBy: 'SYSTEM', modifiedDate: now });
        }
        d.settings.seeds.reqtypes2 = day;
      });
      // v1.2 of CAPEX: laid out and numbered like the paper form; every CAPEX signed by the CEO
      safe(() => {
        if (d.settings.seeds.reqtypes3) return;
        const now = new Date().toISOString(), day = now.slice(0, 10);
        const r = (d.formDefinitions || []).find(x => x.key === 'REQ_CAPEX'), def = TYPES.find(x => x.key === 'REQ_CAPEX');
        if (r && def && r.def && ['1.0', '1.1'].includes(r.def.version) && !r.draft && /^SPAR standard request type/.test(r.changeNote || '')) {
          const c = JSON.parse(JSON.stringify(def)); c.effective = day;
          c.stages.forEach(x => { x.sections = c.sections.filter(y => y.stage === x.id).map(y => y.id); });
          (r.history = r.history || []).push({ version: r.def.version, def: r.def, publishedBy: r.modifiedBy, publishedDate: r.modifiedDate });
          Object.assign(r, { def: c, changeNote: 'SPAR standard request type – CAPEX laid out like the Capital Expenditure Authorization Form; every CAPEX signed by the CEO', modifiedBy: 'SYSTEM', modifiedDate: now });
        }
        d.settings.seeds.reqtypes3 = day;
      });
      // one standard layout for every request type; CAPEX common to all departments (v1.3) – only designs nobody has changed are upgraded
      safe(() => {
        const now = new Date().toISOString(), day = now.slice(0, 10);
        TYPES.forEach(def => {
          const r = (d.formDefinitions || []).find(x => x.key === def.key);
          if (!r || !r.def || r.draft || !/^SPAR standard request type/.test(r.changeNote || '') || !(parseFloat(def.version) > parseFloat(r.def.version))) return;
          const c = JSON.parse(JSON.stringify(def)); c.effective = day;
          c.stages.forEach(x => { x.sections = c.sections.filter(y => y.stage === x.id).map(y => y.id); });
          (r.history = r.history || []).push({ version: r.def.version, def: r.def, publishedBy: r.modifiedBy, publishedDate: r.modifiedDate });
          Object.assign(r, { def: c, changeNote: 'SPAR standard request type – standard request layout' + (def.key === 'REQ_CAPEX' ? '; CAPEX common to every department, approval route per department in Administration' : ''), modifiedBy: 'SYSTEM', modifiedDate: now });
        });
        d.settings.seeds.reqtypes4 = day;
      });
      return d;
    };
  }

  /* ------------------------------------------------------------------ approval done: commit the budget */
  function onComplete(s) {
    safe(() => {
      const m = defOfSub(s), c = m && m.commit; if (!c || !c.budget || !c.amt) return;
      const budgetId = (s.data || {})[c.budget], amount = num((s.data || {})[c.amt]);
      if (!budgetId || amount <= 0 || list('budgetCommitments').some(x => x.sourceId === s.id)) return;
      const b = Q.get('budgets', budgetId) || {};
      const r = stamp({ id: uid('BCM'), budgetId, budgetNo: b.budgetNo || '', departmentId: b.departmentId || '', amount, date: today(), sourceType: 'FORM', sourceId: s.id, sourceNo: s.formNo, sourceTitle: m.title,
        requesterId: s.requesterId, budgetKey: c.budget, amountKey: c.amt, status: 'OPEN', actual: 0 }, true);
      list('budgetCommitments').push(r); s.commitmentId = r.id;
      audit('BUDGET_COMMITTED', 'BudgetCommitment', r.id, `${s.formNo}: ${money(amount)} committed to ${b.budgetNo || budgetId}`, s.locationId);
    });
    // CAPEX: Finance is told when the last approval is given – purchase order, payment control and closure are theirs
    safe(() => {
      const m = defOfSub(s); if (!m || !m.payments) return;
      const fin = DB.users.filter(u => u.status === 'ACTIVE' && hasPermission('REQUEST_CLOSE', u.id) && !hasPermission('DATA_ADMIN', u.id)).map(u => u.id);
      X.notifyUsers(fin, `CAPEX approved – Finance stage: ${s.formNo}`, `${m.title} ${s.formNo} (${(s.data || {}).subject || ''}) has all approvals. Record the purchase order details, payments and close it when done.`.slice(0, 400), { m: 'eforms', p: { id: s.id } }, 'FORM_TODO');
    });
  }
  const commitOf = s => list('budgetCommitments').find(x => x.sourceId === s.id);
  const canClose = s => s.requesterId === CU.id || hasPermission('REQUEST_CLOSE') || hasPermission('FORM_PROCESS');

  /* ------------------------------------------------------------------ follow-up records */
  const firstTable = (m, d) => { const f = m.sections.flatMap(x => x.fields || []).find(f => f.t === 'table'); return f ? (d[f.k] || []) : []; };
  const linkTo = (s, type, id, no) => { s.links = (s.links || []).filter(l => !(l.type === type && l.id === id)).concat([{ type, id, no, at: nowIso(), by: CU.id }]); stamp(s); };
  function raiseApr(s) {
    const m = defOfSub(s), d = s.data || {};
    try {
      if (list('assetPurchaseRequests').some(x => x.fromFormId === s.id && x.status !== 'CANCELLED')) throw new Error('A purchase request already exists for ' + s.formNo + '.');
      const items = firstTable(m, d).map(r => ({ assetTypeId: '', description: String(r.item || r.description || 'Item'), qty: Math.max(1, Math.round(num(r.qty) || 1)), estUnitCost: num(r.price || r.amount) })).filter(i => i.description);
      if (!items.length) throw new Error('The request has no items to buy.');
      const q = (d.quotes || []).find(x => x.chosen);
      const r = stamp({ id: uid('APR'), reqNo: hdNo('APR'), locationId: s.locationId, neededBy: d.neededBy || '', items, justification: `Approved ${m.title} ${s.formNo}: ${d.subject || d.justification || ''}`.slice(0, 500), status: 'APPROVED',
        requestedBy: CU.id, requestedAt: nowIso(), approvedBy: CU.id, approvedAt: nowIso(), fromFormId: s.id, fromFormNo: s.formNo, supplierId: q && q.supplierId || '', budgetId: d.budget || '',
        log: [{ at: nowIso(), by: CU.id, action: 'Raised from approved request ' + s.formNo + ' (approvals done there)' }] }, true);
      list('assetPurchaseRequests').push(r); linkTo(s, 'APR', r.id, r.reqNo);
      audit('ASSET_PR_CREATED', 'AssetPurchaseRequest', r.id, `${r.reqNo} raised from ${s.formNo}`, r.locationId);
      safe(() => X.notifyUsers(DB.users.filter(u => u.status === 'ACTIVE' && hasPermission('ASSET_PR_PROCESS', u.id)).map(u => u.id), `Purchase to order: ${r.reqNo}`, `${s.formNo} is approved. Order the items and record the PO in Asset Purchase Requests.`, { m: 'as-purchase', p: { s: 'APPROVED' } }, 'ASSET_PR'));
      commit(`${r.reqNo} raised – procurement orders it.`);
    } catch (e) { toast(e.message, 'err'); }
  }
  function addSupplier(s) {
    const d = s.data || {};
    try {
      const name = String(d.vendorName || '').trim(); if (!name) throw new Error('The request has no supplier name.');
      if (list('suppliers').some(x => String(x.name || '').trim().toLowerCase() === name.toLowerCase())) throw new Error(name + ' is already in the Supplier Master.');
      const code = 'V' + String(list('suppliers').length + 1).padStart(4, '0');
      const r = stamp({ id: uid('SUP'), code, name, contactName: d.contactName || '', phone: d.phone || '', email: d.email || '', address: d.address || '', regNo: d.regNo || '', vatNo: d.vatNo || '', status: 'ACTIVE', fromFormNo: s.formNo }, true);
      list('suppliers').push(r); linkTo(s, 'SUPPLIER', r.id, name);
      audit('SUPPLIER_CREATED', 'Supplier', r.id, `${name} added from ${s.formNo}`);
      commit(name + ' added to the Supplier Master.');
    } catch (e) { toast(e.message, 'err'); }
  }
  let LINK = null;
  function raiseJob(s) {
    const d = s.data || {}, type = Q.id('ticketTypes', 'FM');
    LINK = s.id;
    HDF = { user: CU.id, kind: 'SELF', locationId: s.locationId, ticketTypeId: type, categoryId: '', subcategoryId: '', areaPicked: true, issuePicked: false, assetNotFound: false, step: 2,
      title: ('Store improvement: ' + (d.subject || s.formNo)).slice(0, 120), desc: `Approved ${s.formNo}.\n${d.justification || ''}\n\n${firstTable(defOfSub(s), d).map(r => `- ${r.item || ''} ${r.qty ? '× ' + r.qty : ''}`).join('\n')}` };
    go('hd-report');
  }
  safe(() => {
    const a = ACTIONS['hd.createTicket']; if (!a || a.__req) return;
    const local = a.local;
    a.local = function () { const tk = local.apply(this, arguments); if (LINK && tk && tk.id) { const s = byId('formSubmissions', LINK); if (s) { if (s.locationId && tk.locationId !== s.locationId) { tk.locationId = s.locationId; stamp(tk); } linkTo(s, 'TICKET', tk.id, tk.ticketNo || tk.id); } LINK = null; } return tk; };
    a.__req = true;
  });
  function linksHtml(s, m) {
    const rows = (s.links || []).map(l => {
      if (l.type === 'APR') { const r = Q.get('assetPurchaseRequests', l.id); return `Purchase request <a href="#" onclick="event.preventDefault();fxPurchaseView('${esc(l.id)}')">${esc(l.no)}</a>${r ? ' – ' + esc(String(r.status).toLowerCase()) + (r.poNumber ? ', PO ' + esc(r.poNumber) : '') : ''}`; }
      if (l.type === 'SUPPLIER') return `Supplier <b>${esc(l.no)}</b> in the Supplier Master`;
      if (l.type === 'TICKET') { const tk = Q.get('helpdeskTickets', l.id); return `Maintenance job ${esc(l.no)}${tk ? ' – ' + esc(nm('ticketStatuses', tk.statusId) || '') : ''}`; }
      return esc(l.type + ' ' + l.no);
    });
    if (m.after === 'DISPOSAL' && s.data && s.data.asset) list('disposalRequests').filter(x => x.assetId === s.data.asset && (x.createdDate || '') >= (s.completedAt || '')).forEach(x => rows.push(`Disposal request ${esc(x.requestNo)} – ${esc(nm('caseStatuses', x.statusId) || '')}`));
    return rows.length ? `<div class="small" style="margin:4px 0">${rows.map(r => '→ ' + r).join('<br>')}</div>` : '';
  }

  /* ------------------------------------------------------------------ closure */
  function closeReq(s, cancelled) {
    const m = defOfSub(s), c = commitOf(s), approved = c ? num(c.amount) : num((s.data || {})[(m.commit || {}).amt]), paidSum = (() => { const p = paidOf(s), tb = (m.sections || []).flatMap(x => x.fields || []).find(f => f.t === 'table' && f.vat != null && f.vat !== ''), r = tb ? num((s.data || {})[tb.k + '_vatRate']) : 0; return p ? Math.round(p / (1 + r / 100) * 100) / 100 : 0; })();   // payments include VAT; budgets count the value without VAT
    openModal(`${cancelled ? 'Not going ahead' : 'Close'} – ${s.formNo}`, `${cancelled ? '<p style="margin-top:0">The request is closed without spending, and its budget commitment is released.</p>' : `<p style="margin-top:0">Record what it really cost. ${c ? 'The budget commitment of ' + esc(money(c.amount)) + ' is closed; invoices carry the actual spend.' : ''}</p>`}
      <div class="fgrid">${cancelled ? '' : `<div><label class="f" for="rqAct">Actual cost (LKR${m.payments ? ', excluding VAT' : ''}) <span class="req">*</span></label><input class="inp" type="number" step="0.01" min="0" id="rqAct" value="${esc(paidSum || approved || '')}"></div>
      <div><label class="f" for="rqRef">Invoice / PO numbers</label><input class="inp" id="rqRef" placeholder="e.g. INV-2027-00012, PO 4512"></div>
      <div class="full"><label class="f" for="rqAssets">Assets registered (asset codes, if any)</label><input class="inp" id="rqAssets" placeholder="e.g. SPR-AST-00123" value="${esc((s.assetIds || []).map(id => (Q.get('items', id) || {}).tag || '').filter(Boolean).join(', '))}">${m.payments ? '<div class="small muted">After closing, the asset records can be created from the line items.</div>' : ''}</div>`}
      <div class="full"><label class="f" for="rqNote">${cancelled ? 'Why is it not going ahead?' : 'Outcome'} <span class="req">*</span></label><textarea class="inp" id="rqNote"></textarea></div></div>`, [{ label: 'Cancel' }, {
      label: cancelled ? 'Close and release budget' : 'Close request', cls: 'pri', onClick: o => {
        try {
          const note = $('#rqNote', o).value.trim(); if (!note) throw new Error(cancelled ? 'Enter the reason.' : 'Describe the outcome.');
          const actual = cancelled ? 0 : num($('#rqAct', o).value); if (!cancelled && $('#rqAct', o).value === '') throw new Error('Enter the actual cost.');
          s.closure = { status: 'CLOSED', outcome: cancelled ? 'CANCELLED' : 'DONE', actualCost: actual, approvedAmount: approved, refs: cancelled ? '' : $('#rqRef', o).value.trim(), assets: cancelled ? '' : $('#rqAssets', o).value.trim(), note, closedBy: CU.id, closedByName: CU.name, closedAt: nowIso() };
          stamp(s);
          if (c && c.status === 'OPEN') { Object.assign(c, { status: cancelled ? 'RELEASED' : 'CLOSED', actual, closedAt: nowIso(), closedBy: CU.id }); stamp(c); }
          audit('FORM_CLOSED', 'FormSubmission', s.id, `${s.formNo} ${cancelled ? 'not going ahead – budget released' : 'closed, actual ' + money(actual)}`, s.locationId);
          // CAPEX done: register what was bought in Asset Management (spar-capex.js)
          if (!cancelled && m.payments && window.SPAR_CAPEX) setTimeout(() => window.SPAR_CAPEX.afterClose(s), 300);
          safe(() => X.notifyUsers([s.requesterId].filter(x => x !== CU.id), `${s.formNo} closed`, `${m.title} ${s.formNo} was closed by ${CU.name}.`, { m: 'eforms', p: { id: s.id } }, 'FORM_DECISION'));
          closeModal(o.id); commit(s.formNo + ' closed.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      } }]);
  }

  /* ------------------------------------------------------------------ the request page: budget, follow-up, closure */
  /* ------------------------------------------------------------------ payment control (CAPEX paper form: payment stage documents and
     payment control summary). Finance records each payment voucher; the balance is the final value including VAT less what was paid. */
  const PAY_DOCS = [['CAPEX_FORM', 'Capex form'], ['QUOTES', 'Quotation comparison with quotations'], ['PROFORMA', 'Proforma invoice'], ['BANK_GUARANTEE', 'Bank guarantee (APBG, PBG)'],
    ['WORKMEN', 'Workmen compensation insurance cover'], ['LIABILITY', 'Public liability (3rd party) insurance cover'], ['PO', 'Purchase order'], ['IPC', 'IPC(s)'], ['POD', 'Proof of delivery'],
    ['GRV', 'GRV / take-over certificates'], ['INVOICE', 'Final invoices'], ['WARRANTY', 'Warranty certificates'], ['RELEASE', 'Final payment release certificate approved by CEO'], ['OTHER', 'Any other supporting documents']];
  // CAPEX payment stage: Finance only (REQUEST_CLOSE – Finance Manager / Finance Officer); the server applies the same rule
  const canPay = () => hasPermission('REQUEST_CLOSE');
  /** Final value for approval including VAT (line items with VAT), else the committed amount. */
  function finalValue(s, m) {
    const d = s.data || {}, tb = (m.sections || []).flatMap(x => x.fields || []).find(f => f.t === 'table' && f.vat != null && f.vat !== '');
    return tb && d[tb.k + '_gross'] != null ? num(d[tb.k + '_gross']) : num(d[(m.commit || {}).amt]);
  }
  const paidOf = s => (s.payments || []).reduce((n, p) => n + num(p.amount), 0);
  function poInfo(s) {
    const l = (s.links || []).find(x => x.type === 'APR'), a = l && Q.get('assetPurchaseRequests', l.id); if (!a) return null;
    const ord = (a.log || []).find(x => x.action === 'Ordered');
    return { no: a.reqNo, received: a.requestedAt, issued: ord ? ord.at : '', po: a.poNumber || '', status: a.status };
  }
  function recordPayment(s) {
    const m = defOfSub(s), fin = finalValue(s, m), bal = Math.round((fin - paidOf(s)) * 100) / 100;
    openModal('Record payment – ' + s.formNo, `<p style="margin-top:0">Final value including VAT ${esc(money(fin))}; paid so far ${esc(money(paidOf(s)))}; <b>balance ${esc(money(bal))}</b>.</p>
      <div class="fgrid"><div><label class="f" for="pyDate">Payment voucher date <span class="req">*</span></label><input class="inp" type="date" id="pyDate" value="${today()}"></div>
      <div><label class="f" for="pyIpc">IPC number</label><input class="inp" id="pyIpc" placeholder="interim payment certificate, if any"></div>
      <div><label class="f" for="pyAmt">Amount (LKR) <span class="req">*</span></label><input class="inp" type="number" step="0.01" min="0" id="pyAmt" value="${esc(bal > 0 ? bal : '')}"></div>
      <div><label class="f" for="pyBank">Bank <span class="req">*</span></label><input class="inp" id="pyBank"></div>
      <div class="full"><label class="f" for="pyRef">Cheque no. / online reference <span class="req">*</span></label><input class="inp" id="pyRef"></div></div>`, [{ label: 'Cancel' }, {
      label: 'Save payment', cls: 'pri', onClick: o => {
        try {
          const date = $('#pyDate', o).value, amt = num($('#pyAmt', o).value), bank = $('#pyBank', o).value.trim(), ref = $('#pyRef', o).value.trim();
          if (!date || amt <= 0 || !bank || !ref) throw new Error('Enter the voucher date, amount, bank and cheque number / reference.');
          if (date > today()) throw new Error('The voucher date cannot be in the future.');
          if (amt > bal + 0.01) throw new Error(`This is more than the balance of ${money(bal)}. Close the request with the real cost if the final value changed.`);
          const p = { id: uid('PAY'), voucherDate: date, ipcNo: $('#pyIpc', o).value.trim(), amount: amt, bank, ref, by: CU.id, byName: CU.name, at: nowIso() };
          s.payments = (s.payments || []).concat([p]); stamp(s);
          audit('FORM_PAYMENT', 'FormSubmission', s.id, `${s.formNo}: payment ${money(amt)} (${bank} ${ref}), balance ${money(bal - amt)}`, s.locationId);
          closeModal(o.id); commit('Payment recorded – balance ' + money(bal - amt) + '.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      } }]);
  }
  function paymentDocs(s) {
    const pd = s.paymentDocs || {}, items = pd.items || [];
    const ov = openModal('Required documents – payment stage – ' + s.formNo, `<div role="group" aria-label="Documents received">${PAY_DOCS.map(([k, l]) => `<label class="chk" style="display:block"><input type="checkbox" value="${k}" ${items.includes(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>
      <label class="f" for="pdFiles" style="margin-top:8px">Attach documents (PDF / image)</label><input class="inp" type="file" id="pdFiles" multiple accept="application/pdf,image/*">
      ${(pd.fileIds || []).length ? `<p class="small">Already attached: ${(pd.fileIds || []).map(id => esc((Q.get('files', id) || {}).name || 'file')).join(', ')}</p>` : ''}`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: async o => {
        try {
          const sel = $$('input[type=checkbox]', o).filter(x => x.checked).map(x => x.value), fl = $('#pdFiles', o).files;
          let ids = []; if (fl.length) { const prepared = await FileService.prepare(fl, 'ATC-OTHER'); ids = prepared.map(p => FileService.storeLocal(p)); }
          s.paymentDocs = { items: sel, fileIds: (pd.fileIds || []).concat(ids), preparedBy: CU.id, preparedByName: CU.name, preparedAt: nowIso() };
          if (ids.length) s.fileIds = (s.fileIds || []).concat(ids);
          stamp(s); audit('FORM_PAYMENT_DOCS', 'FormSubmission', s.id, `${s.formNo}: ${sel.length} payment documents recorded`, s.locationId);
          closeModal(o.id); commit('Payment documents saved.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      } }]);
    return ov;
  }
  function paymentsHtml(s, m) {
    const fin = finalValue(s, m), paid = paidOf(s), po = poInfo(s), pd = s.paymentDocs;
    let bal = fin;
    const rows = (s.payments || []).slice().sort((a, b) => String(a.voucherDate).localeCompare(b.voucherDate)).map(p => { bal -= num(p.amount);
      return `<tr><td>${esc(fd(p.voucherDate))}</td><td>${esc(p.ipcNo || '')}</td><td class="num">${esc(money(p.amount))}</td><td>${esc(p.bank)}</td><td>${esc(p.ref)}</td><td class="num">${esc(money(bal))}</td></tr>`; }).join('');
    return `<div style="margin-top:6px"><b>Finance department use only</b> – ${po ? `purchase order request received ${esc(fd(po.received))} (${esc(po.no)}) · PO issued ${po.issued ? esc(fd(po.issued)) : '—'} · PO number ${esc(po.po || '—')}` : 'no purchase order request yet'}</div>
      <div style="margin-top:6px"><b>Payment control</b> – final value incl. VAT ${esc(money(fin))} · paid ${esc(money(paid))} · <b>balance ${esc(money(fin - paid))}</b></div>
      ${rows ? `<table class="tbl" style="width:100%;margin-top:4px"><thead><tr><th>Voucher date</th><th>IPC no.</th><th class="num">Amount</th><th>Bank</th><th>Cheque / online ref.</th><th class="num">Balance</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
      ${pd ? `<div class="small" style="margin-top:4px">Payment stage documents (${esc(pd.preparedByName || '')}, ${esc(fd(pd.preparedAt))}): ${pd.items.map(k => esc((PAY_DOCS.find(x => x[0] === k) || [k, k])[1])).join(', ') || 'none ticked'}</div>` : ''}`;
  }
  /** Printed at the top (paper form items 1–6): reference no. (Finance), application date, location, department, originator, head of department. */
  function printTop(s) {
    return safe(() => {
      const m = defOfSub(s); if (!m || (!m.paperHeader && !m.std)) return '';
      const e = v => esc(v == null ? '' : v), cell = 'border:1px solid #222;padding:3px 6px;font-size:8pt;vertical-align:top;width:33%';
      const hod = (s.steps || []).find(x => x.stageId === 'S1' || /head of department/i.test(x.name || '')) || {};
      const c = (n, l, v) => `<td style="${cell}">${n}. ${e(l)}<br><b>${e(v || '')}</b></td>`;
      return `<table style="width:100%;border-collapse:collapse;margin:6px 0"><tr>${c(1, m.payments ? 'Reference no. (Finance)' : 'Reference no.', (s.data || {}).financeRef || s.formNo)}${c(2, 'Application date', s.submittedAt ? fd(s.submittedAt) : '')}${c(3, 'Location', nm('locations', s.locationId))}</tr>
        <tr>${c(4, 'Department', s.departmentId ? nm('departments', s.departmentId) : '')}${c(5, 'Originator (name)', userName(s.requesterId))}${c(6, 'Head of Department (name)', hod.actedByName || hod.userName || '')}</tr></table>`;
    }, '');
  }
  /** Printed with the form: Finance department use only, required documents (payment stage), payment control summary. */
  function printExtra(s) {
    return safe(() => {
      const m = defOfSub(s); if (!m || !m.payments) return '';
      const e = v => esc(v == null ? '' : v), po = poInfo(s) || {}, pd = s.paymentDocs || { items: [] }, fin = finalValue(s, m);
      const cell = 'border:1px solid #222;padding:3px 6px;font-size:8pt;vertical-align:top';
      let bal = fin;
      const pays = (s.payments || []).slice().sort((a, b) => String(a.voucherDate).localeCompare(b.voucherDate)).map(p => { bal -= num(p.amount); return [fd(p.voucherDate), p.ipcNo || '', money(p.amount), p.bank, p.ref, money(bal)]; });
      while (pays.length < 4) pays.push(['', '', '', '', '', '']);
      const half = Math.ceil(PAY_DOCS.length / 2);
      return `<table style="width:100%;border-collapse:collapse;margin-top:-1px"><tr><td style="${cell}">Purchase order request received date<br><b>${e(po.received ? fd(po.received) : '')}</b></td><td style="${cell}">Purchase order issued date to projects team<br><b>${e(po.issued ? fd(po.issued) : '')}</b></td><td style="${cell}">Purchase order number<br><b>${e(po.po || '')}</b></td></tr></table><!--split-->
        <h2>Required documents – payment stage</h2><table style="width:100%;border-collapse:collapse">${PAY_DOCS.slice(0, half).map((x, i) => { const y = PAY_DOCS[half + i]; return `<tr><td style="${cell}">${e(x[1])}</td><td style="${cell};width:30px;text-align:center">${pd.items.includes(x[0]) ? '✓' : ''}</td><td style="${cell}">${y ? e(y[1]) : ''}</td><td style="${cell};width:30px;text-align:center">${y && pd.items.includes(y[0]) ? '✓' : ''}</td></tr>`; }).join('')}
          <tr><td colspan="4" style="${cell}">Prepared by: ${e(pd.preparedByName || '')}${pd.preparedAt ? ', ' + e(fd(pd.preparedAt)) : ''}</td></tr></table>
        <h2>Payment control summary</h2><table style="width:100%;border-collapse:collapse"><tr>${['Payment voucher date', 'IPC number', 'Amount – Rs.', 'Bank', 'Cheque no. / online ref.', 'Balance to be paid – Rs.'].map(h => `<th style="${cell};background:#eef2ef;text-align:left">${h}</th>`).join('')}</tr>
          ${pays.map(r => `<tr>${r.map((v, i) => `<td style="${cell};height:14px;${i === 2 || i === 5 ? 'text-align:right' : ''}">${e(v)}</td>`).join('')}</tr>`).join('')}</table>`;
    }, '');
  }

  function view(s, m, act) {
    if (!m || (!m.commit && !m.after && !m.closure && !m.category)) return '';
    const d = s.data || {}, c = commitOf(s), parts = [];
    if (m.commit && d[m.commit.budget]) {
      const p = window.SPAR_FX && window.SPAR_FX.budgetPos(d[m.commit.budget], d[m.commit.amt]);
      parts.push(`<div><b>Budget:</b> ${esc(d[m.commit.budget + '_name'] || (c && c.budgetNo) || '')}${c ? ` · ${badge(c.status === 'OPEN' ? 'Committed ' + money(c.amount) : c.status === 'CLOSED' ? 'Closed – actual ' + money(c.actual) : 'Released', c.status === 'OPEN' ? 'amber' : c.status === 'CLOSED' ? 'green' : '')}` : s.status === 'PENDING' ? ' · commits ' + esc(money(d[m.commit.amt])) + ' when approved' : ''}
        ${p && s.status === 'PENDING' ? window.SPAR_FX.budgetPanel(p) : ''}</div>`);
    }
    if (s.closure) parts.push(`<div><b>${s.closure.outcome === 'CANCELLED' ? 'Not going ahead' : 'Closed'}</b> ${esc(fdt(s.closure.closedAt))} by ${esc(s.closure.closedByName || '')}${s.closure.outcome === 'CANCELLED' ? '' : ` – actual ${esc(money(s.closure.actualCost))}${s.closure.approvedAmount ? ` (approved ${esc(money(s.closure.approvedAmount))}, variance ${esc(money(s.closure.approvedAmount - s.closure.actualCost))})` : ''}${s.closure.refs ? ' · ' + esc(s.closure.refs) : ''}${s.closure.assets ? ' · assets ' + esc(s.closure.assets) : ''}`}<div class="small muted">${esc(s.closure.note || '')}</div></div>`);
    const links = linksHtml(s, m); if (links) parts.push(links);
    if (m.payments && s.status === 'COMPLETED') parts.push(paymentsHtml(s, m));
    if (s.status === 'COMPLETED') {
      const has = t => (s.links || []).some(l => l.type === t);
      if (m.after === 'APR' && !has('APR') && (s.requesterId === CU.id || hasPermission('ASSET_PR_PROCESS') || hasPermission('FORM_PROCESS'))) act('Raise purchase request', () => raiseApr(s), 'pri');
      if (m.after === 'SUPPLIER' && !has('SUPPLIER') && hasPermission('HELPDESK_MANAGE_CATALOGUE')) act('Add to Supplier Master', () => addSupplier(s), 'pri');
      if (m.after === 'TICKET_FM' && !has('TICKET')) act('Raise maintenance job', () => raiseJob(s), 'pri');
      if (m.after === 'DISPOSAL' && d.asset && typeof uiDisposal === 'function' && hasPermission('DISPOSAL_REQUEST')) act('Start disposal', () => uiDisposal(d.asset), 'pri');
      if (m.after === 'EMPLOYEE' && hasPermission('EMP_CREATE')) act('Register the new employee', () => go('employees'));
      if (m.payments && !s.closure && canPay()) { act('Payment documents', () => paymentDocs(s)); act('Record payment', () => recordPayment(s)); }
      if (m.closure && !s.closure && canClose(s)) { act('Not going ahead', () => closeReq(s, true), 'dan'); act('Close request', () => closeReq(s, false)); }
    }
    return parts.length ? `<div class="fset" style="margin:0 0 8px"><legend>${esc(window.SPAR_FX ? window.SPAR_FX.catName(m.category) : 'Request')}</legend>${parts.join('')}</div>` : '';
  }

  /* ------------------------------------------------------------------ designer: request type settings */
  function designer(d) {
    const fs = (d.sections || []).flatMap(s => s.fields || []);
    const budgets = fs.filter(f => f.t === 'budget').map(f => [f.k, f.l || f.k]);
    const amounts = fs.flatMap(f => f.t === 'table' ? [[f.k + '_total', (f.l || f.k) + ' – total']] : f.t === 'quotes' ? [[f.k + '_chosen', (f.l || f.k) + ' – chosen quotation']] : ['money', 'number'].includes(f.t) ? [[f.k, f.l || f.k]] : []);
    const c = d.commit || {};
    return `<div class="full" style="border-top:1px solid var(--line);padding-top:8px"><b>Request type settings</b> <span class="small muted">– what happens when the request is approved</span></div>
      <div><label class="f">Commit budget – budget line field</label><select class="inp" onchange="fdSet('commit',this.value?{budget:this.value,amt:'${esc(c.amt || '')}'}:undefined);fdRe()"><option value="">Does not commit budget</option>${opt(budgets, c.budget || '')}</select>${budgets.length ? '' : '<div class="small muted">Add a “Budget line” field first.</div>'}</div>
      ${c.budget ? `<div><label class="f">Amount to commit</label><select class="inp" onchange="fdSet('commit.amt',this.value)"><option value="">Select…</option>${opt(amounts, c.amt || '')}</select></div>` : ''}
      <div><label class="f">After approval, raise</label><select class="inp" onchange="fdSet('after',this.value||undefined)">${opt(Object.entries(AFTER), d.after || '')}</select></div>
      <div><label class="chk" style="margin-top:22px"><input type="checkbox" ${d.closure ? 'checked' : ''} onchange="fdSet('closure',this.checked||undefined)"> Closed with the actual cost when done</label></div>`;
  }

  window.SPAR_REQ = { onComplete, view, designer, commitOf, printExtra, printTop, finalValue, paidOf, poInfo, TYPES, AFTER };
})();
