/* =====================================================================
   SPAR Lifecycle – document library and digital forms
     1. Document library: controlled forms, policies, procedures and
        notices of every department (sections), with document number,
        version, effective / review date, owner, classification and
        audience (roles). Staff see only what is published for them;
        downloads are recorded; policies can require “read and
        understood” acknowledgement with a report per document.
     2. Digital forms: Employee IT Request (IT-F-001), IT Equipment
        Handover and Systems Checklist (IT-F-002), IT Asset / Mobile
        Phone and SIM Receipt (IT-F-003 / 004) – filled in online,
        approved electronically (approval chains from the Workflows
        module), receipt confirmed with the employee’s own password,
        a signature on screen or a signed paper copy, and printed in
        the controlled layout (js/spar-forms.js).
   Server rules: Security/AccessRules.cs (libraryDocs, docAcknowledgements,
   formSubmissions), Security/ScopeFilter.cs (who may read), reminders and
   escalations in Notify/NotificationService.cs.
   ===================================================================== */
'use strict';
(function () {
  const X = window.SPARX, F = window.SPAR_FORMS;
  const list = k => (DB[k] || (DB[k] = []));
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  const tabsHtml = (mod, cur, defs) => `<div class="tabs" role="tablist">${defs.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${k === cur}" onclick="go('${mod}',{t:'${k}'})">${l}</button>`).join('')}</div>`;
  const card = (n, l, tone, click) => `<div class="card ${tone || ''}" style="cursor:${click ? 'pointer' : 'default'}" ${click ? `onclick="${click}"` : ''}><div class="n">${n}</div><div class="l">${l}</div></div>`;
  const DOC_TYPES = [['FORM', 'Form'], ['POLICY', 'Policy'], ['PROCEDURE', 'Procedure / SOP'], ['GUIDELINE', 'Guideline'], ['NOTICE', 'Notice'], ['MANUAL', 'Manual / user guide'], ['TEMPLATE', 'Template'],
    // IT Systems Registry (spar-regcode.js): technical documents linked to systems, repositories and devices
    ['README', 'ReadMe'], ['TECH_GUIDE', 'Technical guide'], ['DEPLOY_GUIDE', 'Deployment guide'], ['RUNBOOK', 'Run book'], ['RECOVERY', 'Recovery procedure'], ['ARCH_DIAGRAM', 'Architecture diagram'], ['NETWORK_DIAGRAM', 'Network diagram'], ['VENDOR_DOC', 'Vendor documentation']];
  const CLASSES = [['PUBLIC', 'Public'], ['INTERNAL', 'Internal'], ['CONFIDENTIAL', 'Confidential'], ['RESTRICTED', 'Restricted']];
  const CLASS_TONE = { PUBLIC: 'green', INTERNAL: 'blue', CONFIDENTIAL: 'amber', RESTRICTED: 'red' };
  const digitalOpts = () => [['', 'No digital form']].concat(F.keys().map(k => [k, F.def(k).title + ' (' + F.def(k).docNo + ')']));
  const FORM_ST = { DRAFT: ['Draft', ''], PENDING: ['In progress', 'amber'], PROCESSING: ['Approved – with IT', 'blue'], RECEIPT: ['Waiting for receipt', 'amber'], COMPLETED: ['Completed', 'green'], REJECTED: ['Rejected', 'red'], CANCELLED: ['Cancelled', ''] };
  const usersWith = perm => DB.users.filter(u => u.status === 'ACTIVE' && hasPermission(perm, u.id)).map(u => u.id);
  const ext = n => String(n || '').toLowerCase().split('.').pop();
  const ver = v => /^\d/.test(String(v || '')) ? 'v' + esc(v) : esc(v || '');

  /* ---------------------------------------------------------------- permissions, lists, seed data */
  const PERMS = [
    ['DOC_LIBRARY_VIEW', 'View the document library', null],
    ['DOC_MANAGE', 'Publish and manage library documents', ['SYS_ADMIN', 'IT_ADMIN', 'HR_REG']],
    ['FORM_SUBMIT', 'Fill in and submit digital forms', null],
    ['FORM_APPROVE', 'Approve digital forms (head of department)', ['STORE_MGR', 'OPS_MGR', 'REG_MGR', 'HOO', 'IT_ADMIN', 'SYS_ADMIN', 'HR_REG', 'ADMIN_OFF']],
    ['FORM_PROCESS', 'Process IT forms – handover, receipts, IT section', ['IT_ADMIN', 'IT_USER', 'SYS_ADMIN', 'ASSET_OFF']],
    ['FORM_DESIGN', 'Design digital forms – fields, sections and workflow', ['SYS_ADMIN', 'IT_ADMIN']],
  ];
  const FILES = { IT_REQUEST: 'forms/IT-F-001_Employee_IT_Request_Form_v2.0.pdf', IT_CHECKLIST: 'forms/IT-F-002_IT_Equipment_Handover_Checklist_v2.0.pdf', ASSET_RECEIPT: 'forms/IT-F-003_IT_Asset_Receipt_v2.0.pdf',
    MOBILE_RECEIPT: 'forms/IT-F-004_Mobile_Phone_Receipt_v2.0.pdf', SIM_RECEIPT: 'forms/IT-F-005_SIM_Card_Issue_v2.0.pdf', SIM_CONNECTION: 'forms/IT-F-006_Mobile_Connection_Voice_Data_v1.0.pdf' };
  const baseMigrate = migrateAll;
  migrateAll = function (d) {
    d = baseMigrate(d);
    PERMS.forEach(([c, n, roles]) => { X.ensurePermission(d, c, n, 'Documents'); (roles || d.systemRoles.filter(r => r.code !== 'VENDOR').map(r => r.code)).forEach(r => X.grantPermission(d, r, c)); });
    ['docCategories', 'libraryDocs', 'docAcknowledgements', 'formSubmissions'].forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
    d.settings.seeds = d.settings.seeds || {};
    if (!d.settings.seeds.docs1) {
      if (!d.docCategories.length) d.docCategories.push(...mk('DCAT', [
        ['IT', 'Information technology', { departmentId: 'DEP-IT', ownerName: 'IT Department' }], ['HR', 'Human resources', { departmentId: '', ownerName: 'HR Department' }],
        ['FIN', 'Finance', { departmentId: '', ownerName: 'Finance Department' }], ['OPS', 'Store operations', { departmentId: 'DEP-OPS', ownerName: 'Operations' }],
        ['LP', 'Loss prevention and security', { departmentId: '', ownerName: 'Loss Prevention' }], ['HS', 'Health and safety', { departmentId: '', ownerName: 'Health and Safety' }],
        ['DP', 'Data protection (PDPA)', { departmentId: '', ownerName: 'Data Protection Officer' }], ['POL', 'Company policies', { departmentId: '', ownerName: 'Management' }]]));
      const formDoc = (no, title, key, summary, note, old) => ({ id: 'LDOC-' + no, docNo: no, title, categoryId: 'DCAT-IT', docType: 'FORM', classification: 'INTERNAL', version: '2.0', effectiveDate: '2026-10-15', reviewDate: '2027-10-15', ownerName: 'IT Department',
        status: 'PUBLISHED', audienceRoleIds: [], requiresAck: false, staticFile: FILES[key], fileName: FILES[key].split('/')[1], digitalForm: key, summary, changeNote: note, history: [old], keywords: '', createdBy: 'SYSTEM', createdDate: SEEDTS, modifiedBy: 'SYSTEM', modifiedDate: SEEDTS });
      if (!d.libraryDocs.length) d.libraryDocs.push(
        formDoc('IT-F-001', 'Employee IT Request Form', 'IT_REQUEST', 'Accounts, e-mail, system and door access and IT equipment for an employee. Fill in online for electronic approval, or print the blank form.',
          'v2.0: new controlled layout; “WPS Office” replaced by “Door access”; request type, required-by date, business justification and IT fulfilment record added; electronic approval in SPAR.', { version: '1.2', effectiveDate: '2024-08-29', changeNote: 'Paper form' }),
        formDoc('IT-F-002', 'IT Equipment Handover and Systems Checklist', 'IT_CHECKLIST', 'Checklist completed by IT for every item issued, transferred or returned from repair, with dispatch approval and the receiver’s acceptance.',
          'v2.0: “WPS Office” removed; security baseline (encryption, updates, no local admin, asset tag) and accessories added; electronic dispatch approval and receipt.', { version: '1.2', effectiveDate: '2025-08-25', changeNote: 'Paper form' }),
        formDoc('IT-F-003', 'IT Asset Receipt and Acceptance', 'ASSET_RECEIPT', 'Employee’s receipt of a laptop, desktop, scanner or other IT asset and acceptance of responsibility.',
          'v2.0: replaces “Receipt of IT Assets” (2020); plain-language declaration with acceptable use and 24-hour loss reporting; asset code, accessories and condition added.', { version: '1.0', effectiveDate: '2020-06-26', changeNote: 'Paper form' }),
        formDoc('IT-F-004', 'Mobile Phone Receipt and Acceptance', 'MOBILE_RECEIPT', 'Employee’s receipt of a company mobile phone and acceptance of responsibility. No approval needed.',
          'v2.0: replaces “Receipt of Mobile Cellphone Assets” (2020); PIN no longer written on the form (PUK kept by IT); SIM issue moved to IT-F-005; accessories and condition added.', { version: '1.0', effectiveDate: '2020-06-26', changeNote: 'Paper form' }),
        SIM_DOC(formDoc),
        { id: 'LDOC-DP-N-001', docNo: 'DP-N-001', title: 'Staff Privacy Notice (PDPA)', categoryId: 'DCAT-DP', docType: 'NOTICE', classification: 'INTERNAL', version: 'current', effectiveDate: today(), reviewDate: '', ownerName: 'Data Protection Officer',
          status: 'PUBLISHED', audienceRoleIds: [], requiresAck: false, contentSource: 'PRIVACY_NOTICE', summary: 'How SPAR Sri Lanka uses the personal data of its staff under the Personal Data Protection Act No. 9 of 2022. Everyone acknowledges it when signing in.', changeNote: '', history: [], createdBy: 'SYSTEM', createdDate: SEEDTS, modifiedBy: 'SYSTEM', modifiedDate: SEEDTS });
      d.settings.seeds.docs1 = today();
    }
    if (!Array.isArray(d.formDefinitions)) d.formDefinitions = [];
    if (!d.settings.seeds.docs2) {
      // forms 2.0 – workflow stages inside each form (designer), separate SIM issue form, department heads
      d.formSubmissions.forEach(s => { if (s.formKey === 'ASSET_RECEIPT' && s.variant === 'MOBILE') { s.formKey = 'MOBILE_RECEIPT'; s.docNo = 'IT-F-004'; } s.variant = ''; });
      d.libraryDocs.forEach(x => {
        if (x.digitalForm === 'ASSET_RECEIPT:IT') x.digitalForm = 'ASSET_RECEIPT';
        if (x.digitalForm === 'ASSET_RECEIPT:MOBILE') Object.assign(x, { digitalForm: 'MOBILE_RECEIPT', title: 'Mobile Phone Receipt and Acceptance', summary: 'Employee’s receipt of a company mobile phone and acceptance of responsibility. No approval needed.' });
        if (x.digitalForm && FILES[x.digitalForm] && x.staticFile) Object.assign(x, { staticFile: FILES[x.digitalForm], fileName: FILES[x.digitalForm].split('/')[1] });
        if (x.digitalForm === 'IT_CHECKLIST') x.summary = 'Checklist completed by IT for every item issued, transferred or returned from repair, signed by the receiver.';
      });
      if (!d.libraryDocs.some(x => x.docNo === 'IT-F-005')) d.libraryDocs.push(SIM_DOC((no, title, key, summary, note, old) => ({ id: 'LDOC-' + no, docNo: no, title, categoryId: 'DCAT-IT', docType: 'FORM', classification: 'INTERNAL', version: '2.0', effectiveDate: '2026-10-15', reviewDate: '2027-10-15', ownerName: 'IT Department', status: 'PUBLISHED', audienceRoleIds: [], requiresAck: false, staticFile: FILES[key], fileName: FILES[key].split('/')[1], digitalForm: key, summary, changeNote: note, history: [old], keywords: 'sim mobile', createdBy: 'SYSTEM', createdDate: SEEDTS, modifiedBy: 'SYSTEM', modifiedDate: SEEDTS })));
      d.approvalWorkflows.filter(w => ['WF_ITREQ', 'WF_ITDISP'].includes(w.code)).forEach(w => { w.status = 'INACTIVE'; w.description = 'Replaced by the workflow stages in Digital Forms › Design forms.'; });
      delete d.settings.formWorkflows;
      d.settings.formSettings = Object.assign({ itDepartmentId: 'DEP-IT' }, d.settings.formSettings || {});
      d.settings.seeds.docs2 = today();
    }
    if (!d.settings.seeds.docs3) {
      // IT-F-006 mobile connection (voice and data) in the document library
      if (!d.libraryDocs.some(x => x.docNo === 'IT-F-006')) d.libraryDocs.push({ id: 'LDOC-IT-F-006', docNo: 'IT-F-006', title: 'Mobile Connection Request – Voice & Data', categoryId: 'DCAT-IT', docType: 'FORM', classification: 'INTERNAL', version: '1.0', effectiveDate: '2026-10-16', reviewDate: '2027-10-16', ownerName: 'IT Department',
        status: 'PUBLISHED', audienceRoleIds: [], requiresAck: false, staticFile: FILES.SIM_CONNECTION, fileName: FILES.SIM_CONNECTION.split('/')[1], digitalForm: 'SIM_CONNECTION',
        summary: 'New company mobile connection or a change – voice, data or both on one SIM, package change, replacement, transfer or disconnection. IT activates it; the employee confirms receipt.', changeNote: 'v1.0: new form.', history: [], keywords: 'sim mobile data voice connection package', createdBy: 'SYSTEM', createdDate: SEEDTS, modifiedBy: 'SYSTEM', modifiedDate: SEEDTS });
      d.settings.seeds.docs3 = today();
    }
    return d;
  };
  function SIM_DOC(formDoc) {
    return formDoc('IT-F-005', 'SIM Card Issue and Acceptance', 'SIM_RECEIPT', 'Issue of a company SIM card to an employee (phone or device) and acceptance of responsibility. No approval needed.',
      'v2.0: new form – SIM issue separated from the mobile phone receipt; PIN / PUK never written on the form.', { version: '1.0', effectiveDate: '2020-06-26', changeNote: 'Part of “Receipt of Mobile Cellphone Assets”' });
  }
  // departments carry the head who approves forms for their employees
  (function () { const m = metaOf('departments'); if (m && !(m.fields || []).some(f => f.k === 'headUserId')) m.fields = (m.fields || []).concat([R('headUserId', 'Department head (approves forms)', 'users')]); })();
  CONFIG_META.push(
    {key:'docCategories',label:'Document library sections',g:'Documents',perm:'DOC_MANAGE',fields:[R('departmentId','Department','departments'),T('ownerName','Section owner / contact')]}
  );
  if (!NAV_ORDER.includes('Documents')) NAV_ORDER.splice(Math.max(0, NAV_ORDER.indexOf('Insight')), 0, 'Documents');
  IC.book = IC.book || '<path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 21.5A2.5 2.5 0 0 1 6.5 19H20v3H6.5"/>';
  IC.form = IC.form || '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M8 8h8M8 12h8M8 16h5"/>';
  MODULES.push(
    { k: 'doclib', l: 'Document Library', i: 'book', p: ['DOC_LIBRARY_VIEW', 'DOC_MANAGE'], g: 'Documents' },
    { k: 'eforms', l: 'Digital Forms', i: 'form', p: ['FORM_SUBMIT', 'FORM_PROCESS', 'FORM_APPROVE'], g: 'Documents' },
  );
  sortModules();
  // the Workflows module lists where each approval chain is used
  window.SPAR_WF_USAGE = () => [];
  window.SPAR_EXTRA_EVENTS = (window.SPAR_EXTRA_EVENTS || []).concat([['FORM_APPROVAL', 'Digital form needs your approval'], ['FORM_DECISION', 'Digital form approved / rejected / completed'], ['FORM_TODO', 'IT form to process'],
    ['FORM_RECEIPT', 'Please confirm receipt of equipment'], ['DOC_PUBLISHED', 'New document to read and acknowledge']]);

  /* =============================================================== 1. DOCUMENT LIBRARY */
  const acked = d => list('docAcknowledgements').some(a => a.docId === d.id && a.version === d.version && a.userId === CU.id);
  const myRoles = () => new Set(rolesOf(CU.id).map(r => r.id));
  const forMe = d => d.status === 'PUBLISHED' && (!(d.audienceRoleIds || []).length || d.audienceRoleIds.some(r => myRoles().has(r)));
  const audienceUsers = d => DB.users.filter(u => u.status === 'ACTIVE' && rolesOf(u.id).some(r => r.code !== 'VENDOR' && (!(d.audienceRoleIds || []).length || d.audienceRoleIds.includes(r.id))));
  const reviewBadge = d => !d.reviewDate ? '' : d.reviewDate < today() ? badge('Review overdue', 'red') : d.reviewDate <= addDays(today(), 30) ? badge('Review due ' + fd(d.reviewDate), 'amber') : '';
  const hasContent = d => !!(d.fileId || d.staticFile || d.contentSource);
  const fileKind = d => d.contentSource ? 'Notice' : ({ pdf: 'PDF', docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint', png: 'Image', jpg: 'Image', jpeg: 'Image' })[ext(d.fileName)] || 'File';
  const formKeyOf = d => String(d.digitalForm || '').split(':');
  const canStart = key => { const m = F.def(key); return !!m && hasPermission(m.startPerm); };

  VIEWS.doclib = function () {
    const mgr = hasPermission('DOC_MANAGE'), t = mgr ? (ROUTE.p.t || 'library') : 'library';
    const head = pageHead('Document library', 'Controlled forms, policies, procedures and notices of every department – always the current version. You see the documents published for your role; downloads are recorded.',
      mgr ? `<button class="btn pri" onclick="docEdit()">${ic('plus')}Add document</button>` : '') + (mgr ? tabsHtml('doclib', t, [['library', 'Library'], ['manage', 'Manage documents'], ['sections', 'Sections']]) : '');
    if (t === 'manage') return head + docManage();
    if (t === 'sections') return head + docSections();
    const cats = activeList('docCategories'), cat = ROUTE.p.c || '', ty = ROUTE.p.ty || '', q = String(ROUTE.p.q || '').toLowerCase();
    const docs = list('libraryDocs').filter(forMe);
    const shown = docs.filter(d => (!cat || d.categoryId === cat) && (!ty || d.docType === ty) && (!q || (d.title + ' ' + d.docNo + ' ' + (d.summary || '') + ' ' + (d.keywords || '')).toLowerCase().includes(q)));
    const todo = docs.filter(d => d.requiresAck && !acked(d));
    const nav = (p) => `go('doclib',${JSON.stringify(Object.assign({ t: 'library', c: cat, ty, q: ROUTE.p.q || '' }, p)).replace(/"/g, '&quot;')})`;
    return head + (todo.length ? `<div class="alert warn" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${ic('info')}<b>Please read and acknowledge:</b> ${todo.map(d => `<button class="btn sm" onclick="docOpen('${d.id}')">${esc(d.docNo)} ${esc(d.title)}</button>`).join(' ')}</div>` : '') +
      `<div class="panel"><div class="t-tools" style="flex-wrap:wrap"><input class="inp" type="search" placeholder="Search title, number or keyword" aria-label="Search documents" value="${esc(ROUTE.p.q || '')}" style="max-width:300px" onchange="${nav({ q: '__Q__' }).replace('&quot;__Q__&quot;', 'this.value')}">
        <select class="inp" style="max-width:200px" aria-label="Type" onchange="${nav({ ty: '__T__' }).replace('&quot;__T__&quot;', 'this.value')}"><option value="">All types</option>${opt(DOC_TYPES, ty)}</select></div>
        <div class="pb" style="display:flex;gap:6px;flex-wrap:wrap;padding-top:0"><button class="btn sm ${!cat ? 'pri' : ''}" onclick="${nav({ c: '' })}">All sections (${docs.length})</button>${cats.map(c => { const n = docs.filter(d => d.categoryId === c.id).length; return n || mgr ? `<button class="btn sm ${cat === c.id ? 'pri' : ''}" onclick="${nav({ c: c.id })}">${esc(c.name)} (${n})</button>` : ''; }).join('')}</div></div>` +
      cats.filter(c => shown.some(d => d.categoryId === c.id)).map(c => `<div class="panel"><h3>${esc(c.name)}${c.ownerName ? ` <span class="small muted" style="font-weight:400">· ${esc(c.ownerName)}</span>` : ''}</h3>${table([
        { h: 'Document', f: d => `<b>${esc(d.title)}</b> <span class="small muted mono">${esc(d.docNo)}</span><div class="small muted">${esc(d.summary || '')}</div>` },
        { h: 'Type', f: d => esc((DOC_TYPES.find(x => x[0] === d.docType) || [, d.docType])[1]) }, { h: 'Version', f: d => `${ver(d.version)}<div class="small muted">${fd(d.effectiveDate)}</div>` },
        { h: 'Class', f: d => badge((CLASSES.find(x => x[0] === d.classification) || [, d.classification])[1], CLASS_TONE[d.classification]) },
        { h: '', f: d => `<div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">${d.digitalForm && canStart(formKeyOf(d)[0]) ? `<button class="btn sm pri" onclick="event.stopPropagation();formNew('${formKeyOf(d)[0]}','${formKeyOf(d)[1] || ''}')">Fill in online</button>` : ''}${hasContent(d) ? `<button class="btn sm" onclick="event.stopPropagation();docDownload('${d.id}')">${ic('download')}${d.digitalForm ? 'Blank form' : fileKind(d)}</button>` : ''}${d.requiresAck ? (acked(d) ? badge('Acknowledged', 'green') : badge('To acknowledge', 'amber')) : ''}</div>` }],
        shown.filter(d => d.categoryId === c.id).sort((a, b) => String(a.docNo).localeCompare(b.docNo)), { onRow: d => `docOpen('${d.id}')`, noTools: 1 })}</div>`).join('') +
      (shown.length ? '' : '<div class="alert info">No documents match. Try another section or search.</div>');
  };
  function docSections() {
    const can = canEditConfig(metaOf('docCategories'));
    return `<div class="panel"><h3><span>Sections</span>${can ? `<span><button class="btn sm pri" onclick="itsmCfg('docCategories')">${ic('plus')}Add section</button></span>` : ''}</h3>${table([{ h: 'Section', f: c => `<b>${esc(c.name)}</b>` }, { h: 'Department', f: c => esc(c.departmentId ? nm('departments', c.departmentId) : '—') }, { h: 'Owner / contact', f: c => esc(c.ownerName || '') },
      { h: 'Documents', num: 1, f: c => list('libraryDocs').filter(d => d.categoryId === c.id && d.status !== 'ARCHIVED').length }, { h: 'Status', f: c => badge(c.status === 'ACTIVE' ? 'Active' : 'Inactive', c.status === 'ACTIVE' ? 'green' : '') }],
      list('docCategories').slice().sort((a, b) => a.order - b.order), Object.assign({ noTools: 1 }, can ? { onRow: c => `itsmCfg('docCategories','${c.id}')` } : {}))}
      <div class="pb"><p class="small muted" style="margin:0">One section per department (HR, Finance, Operations…) or subject (policies, data protection). Department heads can be given the permission “Publish and manage library documents” in Role-permission mappings.</p></div></div>`;
  }
  function docManage() {
    const docs = list('libraryDocs').slice().sort((a, b) => String(a.docNo).localeCompare(b.docNo));
    const ackStat = d => { if (!d.requiresAck) return '—'; const aud = audienceUsers(d), n = aud.filter(u => list('docAcknowledgements').some(a => a.docId === d.id && a.version === d.version && a.userId === u.id)).length; return `<button class="btn sm" onclick="event.stopPropagation();docAckReport('${d.id}')">${n} / ${aud.length}</button>`; };
    return `<div class="cards">${card(docs.filter(d => d.status === 'PUBLISHED').length, 'Published')}${card(docs.filter(d => d.status === 'DRAFT').length, 'Drafts', 'warn')}${card(docs.filter(d => d.status === 'PUBLISHED' && d.reviewDate && d.reviewDate < today()).length, 'Review overdue', docs.some(d => d.status === 'PUBLISHED' && d.reviewDate && d.reviewDate < today()) ? 'bad' : 'good')}${card(docs.filter(d => d.requiresAck && d.status === 'PUBLISHED').length, 'Need acknowledgement')}</div>
      <div class="panel">${table([{ h: 'No.', f: d => `<b class="mono" style="white-space:nowrap">${esc(d.docNo)}</b>` }, { h: 'Title', f: d => esc(d.title) + `<div class="small muted">${esc(nm('docCategories', d.categoryId))} · ${esc((DOC_TYPES.find(x => x[0] === d.docType) || [, ''])[1])}${d.digitalForm ? ' · digital form' : ''}</div>` },
        { h: 'Version', f: d => ver(d.version) }, { h: 'Effective', f: d => fd(d.effectiveDate) }, { h: 'Review', f: d => (d.reviewDate ? fd(d.reviewDate) : '—') + ' ' + reviewBadge(d) },
        { h: 'Audience', f: d => (d.audienceRoleIds || []).length ? esc(d.audienceRoleIds.map(r => nm('systemRoles', r)).join(', ')) : 'All staff' }, { h: 'Read & understood', num: 1, f: ackStat },
        { h: 'Status', f: d => badge({ DRAFT: 'Draft', PUBLISHED: 'Published', ARCHIVED: 'Archived' }[d.status] || d.status, { PUBLISHED: 'green', DRAFT: 'amber' }[d.status]) },
        { h: '', f: d => d.contentSource ? '' : `<button class="btn sm" onclick="event.stopPropagation();docEdit('${d.id}',true)">New version</button>` }], docs, { onRow: d => `docEdit('${d.id}')`, empty: 'No documents yet.' })}</div>`;
  }
  window.docOpen = function (id) {
    const d = byId('libraryDocs', id); if (!d) return;
    const mgr = hasPermission('DOC_MANAGE'), [fk, fv] = formKeyOf(d);
    const kv = (k, v) => v ? `<dt>${k}</dt><dd>${v}</dd>` : '';
    const ov = openModal(`${d.docNo} – ${d.title}`, `<p style="margin-top:0">${esc(d.summary || '')}</p><dl class="kv">${kv('Section', esc(nm('docCategories', d.categoryId)))}${kv('Type', esc((DOC_TYPES.find(x => x[0] === d.docType) || [, ''])[1]))}${kv('Version', ver(d.version) + (d.effectiveDate ? ' – effective ' + fd(d.effectiveDate) : ''))}
        ${kv('Classification', badge((CLASSES.find(x => x[0] === d.classification) || [, ''])[1], CLASS_TONE[d.classification]))}${kv('Owner', esc(d.ownerName || ''))}${kv('Next review', d.reviewDate ? fd(d.reviewDate) + ' ' + reviewBadge(d) : '')}${kv('What changed', esc(d.changeNote || ''))}</dl>
      ${(d.history || []).length ? `<h4 style="margin:12px 0 4px">Earlier versions</h4>${table([{ h: 'Version', f: v => 'v' + esc(v.version) }, { h: 'Effective', f: v => fd(v.effectiveDate) }, { h: 'Change', f: v => esc(v.changeNote || '') }, { h: '', f: v => mgr && v.fileId ? `<a href="${esc(FileService.url(v.fileId))}" target="_blank" rel="noopener">Open</a>` : '' }], d.history.slice().reverse(), { noTools: 1 })}` : ''}
      ${d.classification === 'CONFIDENTIAL' || d.classification === 'RESTRICTED' ? `<div class="alert warn">${esc((CLASSES.find(x => x[0] === d.classification) || [, ''])[1])} – do not forward or print more copies than needed; keep it out of public view.</div>` : ''}
      ${d.requiresAck ? (acked(d) ? `<div class="alert info">You acknowledged version ${esc(d.version)} on ${fd((list('docAcknowledgements').find(a => a.docId === d.id && a.version === d.version && a.userId === CU.id) || {}).date)}.</div>` : `<div class="fset"><legend>Read and understood</legend><label class="chk"><input type="checkbox" id="docAckChk"> I have read and understood ${esc(d.docNo)} ${esc(d.title)} (version ${esc(d.version)}) and will follow it.</label></div>`) : ''}`,
      [{ label: 'Close' }].concat(d.digitalForm && canStart(fk) ? [{ label: 'Fill in online', onClick: o => { closeModal(o.id); formNew(fk, fv || ''); return false; } }] : [])
        .concat(hasContent(d) ? [{ label: d.digitalForm ? 'Blank form (PDF)' : 'Open / download', onClick: () => { docDownload(d.id); return false; } }] : [])
        .concat(d.requiresAck && !acked(d) ? [{ label: 'Acknowledge', cls: 'pri', onClick: o => { if (!$('#docAckChk', o).checked) { toast('Tick the box to confirm you have read the document.', 'warn'); return false; } docAck(d); closeModal(o.id); return false; } }] : [])
        .concat(mgr ? [{ label: 'Edit', onClick: o => { closeModal(o.id); docEdit(d.id); return false; } }] : []), 'wide');
    return ov;
  };
  function docAck(d) {
    list('docAcknowledgements').push(stamp({ id: 'DACK-' + d.id + '-' + String(d.version).replace(/[^\w.]/g, '') + '-' + CU.id, docId: d.id, version: d.version, userId: CU.id, date: nowIso() }, true));
    audit('DOC_ACKNOWLEDGED', 'LibraryDoc', d.id, `${d.docNo} v${d.version} read and understood`);
    commit('Thank you – your acknowledgement is recorded.');
  }
  window.docDownload = function (id) {
    const d = byId('libraryDocs', id); if (!d) return;
    if (d.contentSource === 'PRIVACY_NOTICE') {
      const n = activeList('privacyNotices').slice(-1)[0];
      openModal(d.title, n ? `<div style="white-space:pre-wrap">${esc(n.body || '')}</div><p class="small muted">${esc(n.dpoContact || '')}</p>` : '<p>No privacy notice is set up yet.</p>', [{ label: 'Close' }], 'wide');
    } else if (d.digitalForm && !d.fileId && F.isCustomised(d.digitalForm)) {
      formBlank(d.digitalForm); // the design was changed in the system: print the current version
    } else {
      const url = d.fileId ? FileService.url(d.fileId) : d.staticFile;
      if (!url) return toast('This document has no file yet.', 'warn');
      window.open(url, '_blank', 'noopener');
    }
    audit('DOC_DOWNLOADED', 'LibraryDoc', d.id, `${d.docNo} ${d.title} v${d.version}`); saveDB();
  };
  window.docEdit = function (id, newVersion) {
    if (!hasPermission('DOC_MANAGE')) return toast('Only document controllers can change the library.', 'err');
    const d = id ? byId('libraryDocs', id) : null;
    const bump = v => { const m = String(v || '1.0').match(/^(\d+)\.(\d+)$/); return m ? m[1] + '.' + (+m[2] + 1) : ''; };
    const r = d ? Object.assign({}, d, newVersion ? { version: bump(d.version), effectiveDate: today(), changeNote: '', status: 'PUBLISHED' } : {}) : { docType: 'POLICY', classification: 'INTERNAL', version: '1.0', effectiveDate: today(), reviewDate: addDays(today(), 365), status: 'DRAFT', categoryId: (activeList('docCategories')[0] || {}).id, audienceRoleIds: [] };
    r.digitalFormSel = r.digitalForm || '';
    const fields = [T('title', 'Title', { req: 1, full: 1 }), T('docNo', 'Document number (e.g. HR-P-003)', { req: 1 }), S_('categoryId', 'Section', activeList('docCategories').map(c => ({ v: c.id, l: c.name })), { req: 1 }),
      S_('docType', 'Type', DOC_TYPES.map(x => ({ v: x[0], l: x[1] })), { req: 1 }), S_('classification', 'Classification', CLASSES.map(x => ({ v: x[0], l: x[1] })), { req: 1 }),
      T('version', 'Version', { req: 1 }), D_('effectiveDate', 'Effective from', { req: 1 }), D_('reviewDate', 'Next review'), T('ownerName', 'Owner (department / person)'),
      TA_('summary', 'Summary – what it is for'), T('keywords', 'Search keywords', { full: 1 }), TA_('changeNote', 'What changed in this version'),
      { k: 'audienceRoleIds', label: 'Who may see it (no tick = all staff)', type: 'multi', opts: activeList('systemRoles').filter(x => x.code !== 'VENDOR').map(x => ({ v: x.id, l: x.name })) },
      B('requiresAck', 'Staff must confirm they have read and understood it (policies)', { full: 1 }), S_('digitalFormSel', 'Linked digital form', digitalOpts().map(x => ({ v: x[0], l: x[1] }))),
      S_('status', 'Status', [{ v: 'DRAFT', l: 'Draft – only document controllers see it' }, { v: 'PUBLISHED', l: 'Published' }, { v: 'ARCHIVED', l: 'Archived (withdrawn)' }], { req: 1 })];
    const ov = openModal(d ? (newVersion ? 'New version of ' : 'Edit ') + d.docNo : 'Add document', formHtml(fields, r) + `<div class="fset" style="margin-top:8px"><legend>${d && d.fileName ? 'Replace the file' : 'File'}</legend><input class="inp" type="file" id="docFile" accept=".pdf,.docx,.xlsx,.pptx,.png,.jpg,.jpeg">
      <p class="small muted" style="margin-bottom:0">PDF is best for policies and forms people print. Word, Excel and PowerPoint (.docx, .xlsx, .pptx – without macros) are accepted for editable templates. Old .doc / .xls files: save them as .docx / .xlsx first.${d && d.fileName ? ` Current file: <b>${esc(d.fileName)}</b>.` : ''}</p></div>`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: async o => {
        try {
          const v = readForm($('.modal-b', o), fields), f = $('#docFile', o).files[0];
          if (list('libraryDocs').some(x => x.docNo.toUpperCase() === v.docNo.toUpperCase() && x.status !== 'ARCHIVED' && (!d || x.id !== d.id))) throw new Error('Document number ' + v.docNo + ' is already used.');
          if (v.reviewDate && v.reviewDate < v.effectiveDate) throw new Error('The review date is before the effective date.');
          if (newVersion && v.version === d.version) throw new Error('Give the new version a new number.');
          let file = null;
          if (f) {
            if (!['pdf', 'docx', 'xlsx', 'pptx', 'png', 'jpg', 'jpeg'].includes(ext(f.name))) throw new Error('Use PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx) or an image.');
            if (f.size > FileService.maxKb() * 1024) throw new Error(`${f.name} is larger than the ${Math.round(FileService.maxKb() / 1024)} MB limit.`);
            const dataUrl = await new Promise((ok, ko) => { const rd = new FileReader(); rd.onload = () => ok(rd.result); rd.onerror = () => ko(new Error('Could not read the file.')); rd.readAsDataURL(f); });
            file = { id: uid('FIL'), name: f.name, mime: f.type || 'application/octet-stream', size: f.size, dataUrl, uploadedBy: CU.id, uploadedDate: nowIso() };
          }
          const [dfKey] = String(v.digitalFormSel || '').split(':');
          if (v.status === 'PUBLISHED' && !file && !(d && (d.fileId || d.staticFile || d.contentSource)) && !dfKey) throw new Error('Attach the document file before publishing.');
          if (newVersion && !file && d.fileId) throw new Error('Attach the file of the new version.');
          const vals = Object.assign({}, v, { digitalForm: v.digitalFormSel || '' }); delete vals.digitalFormSel;
          if (dfKey && !file && !(d && d.fileId)) vals.staticFile = FILES[v.digitalFormSel] || (d && d.staticFile) || '';
          if (file) { list('files').push(file); Object.assign(vals, { fileId: file.id, fileName: file.name, staticFile: '' }); }
          let rec = d;
          const wasPublished = d && d.status === 'PUBLISHED';
          if (d) {
            if (newVersion) (d.history = d.history || []).push({ version: d.version, fileId: d.fileId || '', fileName: d.fileName || '', effectiveDate: d.effectiveDate, changeNote: d.changeNote || '', publishedBy: d.modifiedBy, publishedDate: d.modifiedDate });
            Object.assign(d, vals); stamp(d);
          } else { rec = stamp(Object.assign({ id: uid('LDOC'), history: [] }, vals), true); list('libraryDocs').push(rec); }
          audit(d ? (newVersion ? 'DOC_NEW_VERSION' : 'DOC_UPDATED') : 'DOC_CREATED', 'LibraryDoc', rec.id, `${rec.docNo} ${rec.title} v${rec.version} (${rec.status.toLowerCase()})`);
          if (rec.status === 'PUBLISHED' && rec.requiresAck && (newVersion || !wasPublished))
            X.notifyUsers(audienceUsers(rec).map(u => u.id), `Please read: ${rec.docNo} ${rec.title}`, `Version ${rec.version} of ${rec.title} is published. Please read it and confirm in the Document Library.`, { m: 'doclib', p: {} }, 'DOC_PUBLISHED');
          closeModal(o.id); commit(rec.status === 'PUBLISHED' ? 'Document published.' : 'Document saved.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }], 'wide');
    return ov;
  };
  window.docAckReport = function (id) {
    const d = byId('libraryDocs', id), aud = audienceUsers(d);
    const rows = aud.map(u => ({ u, a: list('docAcknowledgements').find(a => a.docId === d.id && a.version === d.version && a.userId === u.id) })).sort((x, y) => (x.a ? 1 : 0) - (y.a ? 1 : 0) || x.u.name.localeCompare(y.u.name));
    const missing = rows.filter(r => !r.a).map(r => r.u.id);
    openModal(`Read and understood – ${d.docNo} v${d.version}`, `<p style="margin-top:0">${rows.length - missing.length} of ${rows.length} people have confirmed.</p>${table([{ h: 'Name', f: r => esc(r.u.name) }, { h: 'Role', f: r => esc(rolesOf(r.u.id).map(x => x.name).join(', ')) }, { h: 'Confirmed', f: r => r.a ? badge(fd(r.a.date), 'green') : badge('Not yet', 'amber') }], rows, { noTools: 0 })}`,
      [{ label: 'Close' }].concat(missing.length ? [{ label: `Remind ${missing.length}`, cls: 'pri', onClick: o => { X.notifyUsers(missing, `Reminder: please read ${d.docNo} ${d.title}`, `Please read version ${d.version} of ${d.title} and confirm in the Document Library.`, { m: 'doclib', p: {} }, 'DOC_PUBLISHED'); closeModal(o.id); commit('Reminder sent.'); return false; } }] : []), 'wide');
  };

  /* =============================================================== 2. DIGITAL FORMS
     Each form has workflow stages (Digital Forms › Design forms): approvals and tasks, each assigned to the employee's
     department head, reporting manager, the IT department head, a role, a permission, a named person or someone the
     requester picks. Task stages fill in their own sections (e.g. IT records the e-mail it created). */
  const subs = () => list('formSubmissions');
  const defOf = s => F.def(s.formKey, s.formVersion);
  const nameOf = s => s.data && (s.data.name || [s.data.firstName, s.data.lastName].filter(Boolean).join(' ')) || '—';
  const curStep = s => s.status === 'PENDING' && s.steps && s.steps[s.currentIndex || 0];
  const activeUser = id => { const u = id && byId('users', id); return u && u.status === 'ACTIVE' ? u : null; };
  const ASSIGN = { DEPT_HEAD: 'Head of the employee’s department', REPORTING_MANAGER: 'Employee’s reporting manager', IT_HEAD: 'Head of the IT department', ROLE: 'Everyone with a role', PERM: 'Everyone with a permission', USER: 'A named person', PICK: 'Chosen by the requester', POSITION: 'An approval position (from People)' };
  /* ---- who approves: department head (Configuration › Departments), else the reporting manager */
  function reportingManager(employmentId) {
    const er = byId('employments', employmentId), mgr = er && er.reportingManagerId && byId('employments', er.reportingManagerId);
    const u = mgr && DB.users.find(x => x.status === 'ACTIVE' && x.employeeMasterId === mgr.employeeMasterId);
    return u ? { userId: u.id, source: 'reporting manager of the employee' } : null;
  }
  function deptHead(departmentId, employmentId) {
    const dep = byId('departments', departmentId);
    // from People first: whoever holds the department's head designation today (Configuration › Departments)
    const byDes = dep && window.SPAR_POS ? window.SPAR_POS.deptHeadByDesignation(departmentId) : null;
    if (byDes) return { userId: byDes, source: 'head of ' + dep.name + ' (' + nm('designations', dep.headDesignationId) + ')' };
    if (dep && activeUser(dep.headUserId)) return { userId: dep.headUserId, source: 'head of ' + dep.name };
    return reportingManager(employmentId);
  }
  function itHead() {
    const dep = byId('departments', (DB.settings.formSettings || {}).itDepartmentId || 'DEP-IT');
    return dep && activeUser(dep.headUserId) ? { userId: dep.headUserId, source: 'head of ' + dep.name } : null;
  }
  /** Turns a stage into the step of one form: who must act. ctx: { departmentId, employmentId, picks{stageId:userId} } */
  function resolve(stage, ctx) {
    const a = stage.assign || {}, pick = (ctx.picks || {})[stage.id];
    let r = null;
    if (a.type === 'DEPT_HEAD') r = deptHead(ctx.departmentId, ctx.employmentId);
    else if (a.type === 'REPORTING_MANAGER') r = reportingManager(ctx.employmentId);
    else if (a.type === 'IT_HEAD') r = itHead() || { roleId: a.roleId || 'ROL-IT_ADMIN', source: 'IT Admin role (no IT department head set)' };
    else if (a.type === 'ROLE') r = { roleId: a.roleId, source: nm('systemRoles', a.roleId) };
    else if (a.type === 'PERM') r = { perm: a.perm, source: 'permission ' + a.perm };
    else if (a.type === 'USER') r = activeUser(a.userId) ? { userId: a.userId, source: 'named person' } : null;
    // a position is kept on the step and worked out again whenever it is shown, notified or acted on
    else if (a.type === 'POSITION') r = a.positionId && byId('approvalPositions', a.positionId) ? { positionId: a.positionId, positionName: nm('approvalPositions', a.positionId), source: 'position ' + nm('approvalPositions', a.positionId) } : null;
    if (pick && (a.type === 'PICK' || !r || stage.allowChange)) r = { userId: pick, source: r && r.userId === pick ? r.source : 'chosen by the requester' };
    return r;
  }
  const permLabel = p => p === 'FORM_PROCESS' ? 'IT team' : 'Everyone with “' + ((DB.permissions.find(x => x.code === p) || {}).name || p) + '”';
  const needsPerson = st => ['DEPT_HEAD', 'REPORTING_MANAGER', 'IT_HEAD', 'USER', 'PICK'].includes((st.assign || {}).type);
  function canAct(s, st) {
    st = st || curStep(s); if (!st) return false;
    if ((st.type || 'APPROVAL') === 'APPROVAL' && s.requesterId === CU.id) return false;
    const locOk = !s.locationId || canAccessLocation(s.locationId);
    if (st.userId) return st.userId === CU.id;
    if (st.positionId) return !!window.SPAR_POS && window.SPAR_POS.canAct(st.positionId, s, CU.id);
    if (st.roleId) return userHasRole(st.roleId) && locOk;
    if (st.perm) return hasPermission(st.perm) && locOk;
    return false;
  }
  const whoOf = (st, s) => st.userId ? userName(st.userId) : st.positionId ? (() => { const P = window.SPAR_POS; const h = P && s ? P.holderText(P.holders(st.positionId, P.ctxOf(s))) : ''; return nm('approvalPositions', st.positionId) + (h ? ' – ' + h : s ? ' – nobody holds it' : ''); })() : st.roleId ? nm('systemRoles', st.roleId) : st.perm ? permLabel(st.perm) : '—';
  const waitingFor = s => s.status === 'PENDING' && curStep(s) ? `${curStep(s).name} – ${whoOf(curStep(s), s)}` : s.status === 'PROCESSING' ? 'IT department' : s.status === 'RECEIPT' ? 'Receiver: ' + nameOf(s) : '';
  function myTasks() {
    return subs().filter(s => (s.status === 'DRAFT' && s.requesterId === CU.id) || (s.status === 'PENDING' && canAct(s)) ||
      (s.status === 'RECEIPT' && (s.receiverUserId === CU.id || hasPermission('FORM_PROCESS'))));
  }
  const titleOf = s => { const m = defOf(s); return m ? m.docNo + ' ' + m.title : s.formKey; };
  function subTable(rows, empty) {
    return table([{ h: 'Form no.', f: s => `<b class="mono">${esc(s.formNo || '(draft)')}</b>` }, { h: 'Form', f: s => esc(titleOf(s)) }, { h: 'Employee', f: s => esc(nameOf(s)) + `<div class="small muted">${esc((s.data || {}).employeeId || '')}${s.locationId ? ' · ' + esc(nm('locations', s.locationId)) : ''}</div>` },
      { h: 'Status', f: s => badge(...(FORM_ST[s.status] || [s.status])) }, { h: 'Waiting for', f: s => `<span class="small">${esc(waitingFor(s))}</span>${(() => { try { const w = s.status === 'PENDING' && window.SPAR_REQVIS && SPAR_REQVIS.waiting(s); if (!w) return ''; const d = Math.floor(w.h / 24); return ' ' + badge(d ? d + (d === 1 ? ' day' : ' days') : 'today', w.sla === 'LATE' || d > 5 ? 'red' : d > 2 ? 'amber' : ''); } catch (e) { return ''; } })()}` }, { h: 'Submitted', f: s => fd(s.submittedAt || s.createdDate) }, { h: 'By', f: s => esc(userName(s.requesterId)) }],
      rows.slice().sort((a, b) => String(b.submittedAt || b.createdDate).localeCompare(a.submittedAt || a.createdDate)), { onRow: s => `formView('${s.id}')`, empty });
  }
  window.SPAR_DOCS = { myTasks, curStep, canAct, waitingFor, FORM_ST, DOC_TYPES, defOf: s => defOf(s) };   // used by spar-reqvis.js (inbox, reports, request page)
  const opened = {};
  VIEWS.eforms = function () {
    if (ROUTE.p.id && !opened[ROUTE.p.id]) { opened[ROUTE.p.id] = 1; setTimeout(() => formView(ROUTE.p.id), 60); }
    const tasks = myTasks(), all = hasPermission('FORM_PROCESS') || hasPermission('FORM_APPROVE'), design = hasPermission('FORM_DESIGN');
    const t = ROUTE.p.t || (tasks.length ? 'todo' : 'start');
    const head = pageHead('Digital forms', 'Fill in forms online instead of on paper: approvals, tasks, receipts and signatures are recorded electronically, and every form can still be printed in the controlled layout.') +
      tabsHtml('eforms', t, [['start', 'New form'], ['todo', `My tasks (${tasks.length})`], ['mine', 'My forms']].concat(all ? [['all', 'All forms']] : []).concat(design || hasPermission('CONFIG_EDIT_ALL') ? [['heads', 'Department heads']] : []).concat(design ? [['design', 'Design forms']] : []));
    if (t === 'design' && design && window.SPAR_FORM_DESIGNER) return head + window.SPAR_FORM_DESIGNER();
    if (t === 'heads') return head + headsTab();
    if (t === 'todo') return head + `<div class="panel">${subTable(tasks, 'Nothing is waiting for you.')}</div>`;
    if (t === 'mine') return head + `<div class="panel">${subTable(subs().filter(s => s.requesterId === CU.id || s.receiverUserId === CU.id || (s.steps || []).some(x => x.actedBy === CU.id)), 'You have not taken part in any forms yet.')}</div>`;
    if (t === 'all') {
      const st = ROUTE.p.st || '', fk = ROUTE.p.fk || '';
      const rows = subs().filter(s => s.status !== 'DRAFT' && (!st || s.status === st) && (!fk || s.formKey === fk));
      return head + `<div class="panel"><div class="t-tools"><select class="inp" style="max-width:260px" aria-label="Form" onchange="go('eforms',{t:'all',st:'${st}',fk:this.value})"><option value="">All forms</option>${opt(F.keys().map(k => [k, F.def(k).docNo + ' ' + F.def(k).title]), fk)}</select>
        <select class="inp" style="max-width:220px" aria-label="Status" onchange="go('eforms',{t:'all',fk:'${fk}',st:this.value})"><option value="">All statuses</option>${opt(Object.entries(FORM_ST).filter(([k]) => k !== 'DRAFT').map(([k, v]) => [k, v[0]]), st)}</select></div>${subTable(rows, 'No forms.')}</div>`;
    }
    const starts = F.keys().filter(canStart);
    return head + `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px">${starts.map(k => { const m = F.def(k), stages = F.activeStages(m);
      return `<div class="panel" style="margin:0;display:flex;flex-direction:column"><div class="pb" style="flex:1;display:flex;flex-direction:column;gap:6px"><span class="small muted mono">${esc(m.docNo)} · v${esc(m.version)}</span><b>${esc(m.title)}</b><span class="small muted">${esc(m.purpose || '')}</span>
        <span class="small">${stages.length ? 'Workflow: ' + stages.map(x => esc(x.name)).join(' → ') : 'No approval needed'}${m.receipt ? ' → receiver confirms' : ''}</span>
        <div style="margin-top:auto;padding-top:6px;display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm pri" onclick="formNew('${k}')">Fill in online</button><button class="btn sm" onclick="formBlank('${k}')">${ic('download')}Blank form</button></div></div></div>`; }).join('')}</div>` +
      (starts.length ? '' : '<div class="alert info">Your role cannot start a digital form.</div>') + `<p class="small muted">Other departments’ forms are in the <a href="#" onclick="event.preventDefault();go('doclib')">Document Library</a>.</p>`;
  };
  function headsTab() {
    const can = hasPermission('CONFIG_EDIT_ALL'), it = (DB.settings.formSettings || {}).itDepartmentId || 'DEP-IT';
    const users = DB.users.filter(u => u.status === 'ACTIVE').map(u => [u.id, u.name]).sort((a, b) => a[1].localeCompare(b[1]));
    return `<div class="panel"><h3>Department heads</h3><div class="pb" style="padding-bottom:0"><p class="small muted" style="margin:0">When a form is filled in, the head of the employee’s department is loaded automatically as the approver. If a department has no head, the employee’s reporting manager is used; otherwise the requester chooses.</p></div>
      ${table([{ h: 'Department', f: d => `<b>${esc(d.name)}</b>${d.id === it ? ' ' + badge('IT department', 'blue') : ''}` },
        { h: 'Head (approves forms)', f: d => can ? `<select class="inp" style="max-width:280px" aria-label="Head of ${esc(d.name)}" onchange="formSetHead('${d.id}',this.value)"><option value="">— not set —</option>${opt(users, d.headUserId || '')}</select>` : esc(d.headUserId ? userName(d.headUserId) : '— not set —') },
        { h: 'Employees', num: 1, f: d => DB.employments.filter(e => e.departmentId === d.id && isActiveEmployment(e)).length }], activeList('departments'), { noTools: 1 })}
      <div class="pb"><label class="f" for="itDep">The IT department (its head is the “IT Department Head” in the workflows)</label><select class="inp" id="itDep" style="max-width:320px" ${can ? '' : 'disabled'} onchange="formSetIt(this.value)">${opt(activeList('departments').map(d => [d.id, d.name]), it)}</select>
      ${can ? '' : '<p class="small muted">Only configuration administrators can change department heads.</p>'}</div></div>`;
  }
  window.formSetHead = function (depId, userId) { const d = byId('departments', depId); if (!d) return; d.headUserId = userId; stamp(d); audit('DEPARTMENT_HEAD_SET', 'Department', d.id, `${d.name}: ${userId ? userName(userId) : 'none'}`); commit('Department head saved.'); };
  window.formSetIt = function (depId) { DB.settings.formSettings = Object.assign({}, DB.settings.formSettings, { itDepartmentId: depId }); audit('CONFIG_UPDATED', 'Settings', 'formSettings', 'IT department: ' + nm('departments', depId)); commit('Saved.'); };
  window.formBlank = function (key) {
    const m = F.def(key); if (!m) return;
    if (!F.isCustomised(key) && FILES[key]) window.open(FILES[key], '_blank', 'noopener');
    else { const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups for SPAR to print forms.', 'warn'); w.document.open(); w.document.write(F.render(m, { extra: window.SPAR_REQ && window.SPAR_REQ.printExtra ? window.SPAR_REQ.printExtra({ formKey: m.key, formVersion: m.version, data: {} }) : '' }, { blank: true, base: location.origin + '/' })); w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch (e) { } }, 600); }
    audit('DOC_DOWNLOADED', 'Form', m.docNo, `Blank ${m.docNo} v${m.version}`); saveDB();
  };

  /* ---- employee and asset details used to fill the form */
  function empData(employmentId) {
    const er = byId('employments', employmentId); if (!er) return {};
    const m = byId('employeeMasters', er.employeeMasterId) || {}, clean = v => (v && !String(v).includes('•')) ? v : '';
    const parts = String(m.fullName || '').trim().split(/\s+/);
    return { employeeId: er.employeeId, joinDate: er.joinedDate || '', fullName: m.fullName || '', firstName: parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] || '', lastName: parts.length > 1 ? parts[parts.length - 1] : '',
      company: DB.settings.orgName || 'SPAR Sri Lanka', designation: nm('designations', er.designationId), department: nm('departments', er.departmentId), location: nm('locations', er.locationId),
      deptLoc: nm('departments', er.departmentId) + ' / ' + nm('locations', er.locationId), mobile: clean(m.mobile), officeMobile: er.officeMobile || '', officeEmail: er.officeEmail || '', _loc: er.locationId, _dept: er.departmentId };
  }
  function assetData(id, simId) {
    const a = Q.get('items', id), s = Q.get('items', simId), o = {};
    if (a) Object.assign(o, { 'asset.tag': a.tag || '', 'asset.model': a.model || a.makeModel || a.name || '', 'asset.serial': String(a.serialNo || '').replace(/^IMEI\s*/i, ''), 'asset.type': nm('assetTypes', a.typeId) });
    if (s) Object.assign(o, { 'sim.number': s.msisdn || '', 'sim.iccid': s.iccid || '', 'sim.provider': s.provider || nm('simProviders', s.providerId), 'sim.plan': s.plan || nm('simPackages', s.packageId) });
    return o;
  }
  function inputFor(f, v, all) {
    if (window.SPAR_FX && window.SPAR_FX.input[f.t]) return window.SPAR_FX.input[f.t](f, v, all);   // number, money, line items, look-up, file (spar-formfields.js)
    const n = `name="fe_${f.k}"`, id = `fe_${f.k}`, opts = f.opts || [];
    if (f.t === 'checks') return `<div role="group" aria-label="${esc(f.l)}" style="display:flex;flex-wrap:wrap;gap:2px 14px">${opts.map(([k, l]) => `<label class="chk"><input type="checkbox" ${n} value="${esc(k)}" ${F.has(v, k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>`;
    if (f.t === 'radio') return `<div role="radiogroup" aria-label="${esc(f.l)}" style="display:flex;flex-wrap:wrap;gap:2px 14px">${opts.map(([k, l]) => `<label class="chk"><input type="radio" ${n} value="${esc(k)}" ${v === k ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>`;
    if (f.t === 'check') return `<label class="chk"><input type="checkbox" ${n} id="${id}" ${v ? 'checked' : ''}> Yes</label>`;
    if (f.t === 'textarea') return `<textarea class="inp" ${n} id="${id}">${esc(v || '')}</textarea>`;
    if (f.t === 'user') return `<select class="inp" ${n} id="${id}"><option value="">Select…</option>${opt(DB.users.filter(u => u.status === 'ACTIVE').map(u => [u.id, u.name]), v)}</select>`;
    return `<input class="inp" ${n} id="${id}" type="${f.t === 'date' ? 'date' : f.t === 'tel' ? 'tel' : 'text'}" value="${esc(v || '')}">`;
  }
  const defaultOf = f => f.def === 'today' ? today() : f.def === 'me' ? CU.id : '';
  function fieldsHtml(sections, d, nums) {
    const no = f => nums && nums.f[f.k] ? nums.f[f.k] + '. ' : '';
    return sections.map(s => `<div class="fset" style="margin-top:10px"><legend>${s.num === false || nums ? "" : esc(s.id) + ". "}${esc(s.title)}</legend><div class="fgrid">${F.fieldsOf(s).map((f, i) =>
      `<div class="${f.w === 'full' || f.t === 'textarea' || f.t === 'checks' || f.t === 'radio' || (window.SPAR_FX && window.SPAR_FX.FULL.includes(f.t)) ? 'full' : ''}" data-fe="${esc(s.id)}:${i}"><label class="f" for="fe_${esc(f.k)}">${esc(no(f) + f.l)}${f.req ? ' <span class="req">*</span>' : ''}</label>${inputFor(nums ? Object.assign({}, f, { _nos: nums.f }) : f, d[f.k] != null ? d[f.k] : defaultOf(f), d)}</div>`).join('')}</div></div>`).join('');
  }
  function readFields(root, sections, check) {
    const d = {}, missing = [];
    sections.forEach(s => F.fieldsOf(s).forEach(f => {
      const els = $$(`[name="fe_${f.k}"]`, root);
      if (f.t === 'checks') d[f.k] = els.filter(x => x.checked).map(x => x.value);
      else if (f.t === 'radio') d[f.k] = (els.find(x => x.checked) || {}).value || '';
      else if (f.t === 'check') d[f.k] = !!(els[0] && els[0].checked);
      else if (window.SPAR_FX && window.SPAR_FX.read[f.t]) Object.assign(d, window.SPAR_FX.read[f.t](f, root, check));
      else d[f.k] = els[0] ? els[0].value.trim() : '';
    }));
    sections.forEach(s => F.fieldsOf(s).forEach(f => { if (!F.visible(f, d)) { delete d[f.k]; return; } if (check && f.req && (Array.isArray(d[f.k]) ? !d[f.k].length : !d[f.k])) missing.push(f.l); }));
    if (missing.length) throw new Error('Complete: ' + missing.join(', '));
    return d;
  }
  function refreshShow(root, sections) {
    const all = {};
    $$('[name^="fe_"]', root).forEach(x => { const k = x.name.slice(3); if (x.type === 'checkbox') { if (!all[k]) all[k] = []; if (x.checked) all[k].push(x.value); } else if (x.type === 'radio') { if (x.checked) all[k] = x.value; } else all[k] = x.value; });
    sections.forEach(s => F.fieldsOf(s).forEach((f, i) => { const el = root.querySelector(`[data-fe="${s.id}:${i}"]`); if (el) el.style.display = F.visible(f, all) ? '' : 'none'; }));
  }
  window.formNew = function (key, _v, prefill) { formEdit(key, null, prefill || {}); };
  function formEdit(key, subId, prefill) {
    const s = subId ? byId('formSubmissions', subId) : null, m = s ? defOf(s) : F.def(key);
    if (!m) return;
    if (!s && !hasPermission(m.startPerm)) return toast('Your role cannot start this form.', 'err');
    const d = Object.assign({}, s ? s.data : {}), sections = m.sections.filter(x => !x.stage);
    // the approval workflow: set up per request type and department in Administration › Request Approval Workflows (spar-reqwf.js), else the form design
    const wfOf = (dep, loc) => window.SPAR_WF ? window.SPAR_WF.stagesFor(m, dep, loc) : { stages: F.activeStages(m), name: '' };
    let wf = wfOf((s && s.departmentId) || '', (s && s.locationId) || ''), stages = wf.stages;
    const emps = scopedEmployments(true).map(er => { const mm = byId('employeeMasters', er.employeeMasterId) || {}; return [er.id, `${er.employeeId} ${mm.fullName || ''} – ${nm('locations', er.locationId)}`]; }).sort((a, b) => a[1].localeCompare(b[1]));
    const assets = m.asset === 'IT' ? assetList().filter(a => !['ATY-PHONE'].includes(a.typeId)) : m.asset === 'PHONE' ? assetList().filter(a => ['ATY-PHONE', 'ATY-TABLET'].includes(a.typeId)) : [];
    const sims = m.asset === 'PHONE' || m.asset === 'SIM' ? Q.list('items').filter(i => i.categoryId === 'CAT-SIM' && (hasPermission('ASSET_LIFECYCLE_MANAGE') || hasPermission('SIM_MANAGE') || canAccessLocation(i.locationId))) : [];
    const users = DB.users.filter(u => u.status === 'ACTIVE').map(u => [u.id, u.name + (rolesOf(u.id).length ? ' – ' + rolesOf(u.id).map(r => r.name).join(', ') : '')]).sort((a, b) => a[1].localeCompare(b[1]));
    const empSel = (s && s.employmentId) || prefill.employmentId || '';
    // auto (CAPEX): every approver comes from People – department head, approval positions, reporting hierarchy – and cannot be
    // chosen by hand; employee number, name, designation and digital signature are shown for each step (spar-capex.js)
    const AUTO = !!(m.auto && window.SPAR_CAPEX);
    const wfRowsOf = () => stages.map(st => `<tr data-st="${esc(st.id)}"><td><b>${esc(st.name)}</b><div class="small muted">${st.type === 'TASK' ? 'Task' : 'Approval'}${window.SPAR_FX && st.cond && st.cond.k ? ' – ' + esc(window.SPAR_FX.condText(st, m)) : ''}</div></td><td>${AUTO && needsPerson(st)
      ? `<div data-auto="${esc(st.id)}" class="small muted">Choose the department to load the approver.</div>`
      : needsPerson(st)
      ? `<select class="inp" data-pick="${esc(st.id)}" aria-label="${esc(st.name)}"><option value="">Select…</option>${opt(users, (s && (s.picks || {})[st.id]) || '')}</select><div class="small muted" data-src="${esc(st.id)}"></div>`
      : st.assign && st.assign.type === 'POSITION' ? `<b>${esc(nm('approvalPositions', st.assign.positionId))}</b><div class="small muted" data-pos="${esc(st.assign.positionId)}"></div>`
      : esc(st.assign && st.assign.type === 'ROLE' ? nm('systemRoles', st.assign.roleId) + ' (role)' : st.assign && st.assign.type === 'PERM' ? permLabel(st.assign.perm) : '—')}</td></tr>`).join('')
      + (AUTO && m.recommend ? `<tr data-recrow><td><b>Recommendation authority</b><div class="small muted">Recommendation if not the lowest quotation – filled in and signed by this person</div></td><td><div data-rec class="small muted">Choose the department.</div></td></tr>` : '');
    const wfRows = wfRowsOf();
    const top = `<div class="alert info" style="margin-top:0">${esc(m.docNo)} v${esc(m.version)} – ${esc(m.purpose || '')}</div><div class="fgrid">
      ${m.employee ? `<div class="full"><label class="f" for="feEmp">Employee</label><select class="inp" id="feEmp"><option value="">Not in the system yet – type the details below</option>${opt(emps, empSel)}</select></div>` : ''}
      <div><label class="f" for="feDept">Department${AUTO ? ' <span class="req">*</span>' : ''}</label><select class="inp" id="feDept"><option value="">Select…</option>${opt(activeList('departments').map(x => [x.id, x.name]), (s && s.departmentId) || '')}</select></div>
      <div><label class="f" for="feLoc">Location <span class="req">*</span></label><select class="inp" id="feLoc"><option value="">Select…</option>${opt(activeList('locations').filter(l => canAccessLocation(l.id) || hasPermission('FORM_PROCESS')).map(l => [l.id, l.name]), (s && s.locationId) || '')}</select></div>
      ${assets.length || m.asset === 'IT' || m.asset === 'PHONE' ? `<div><label class="f" for="feAsset">${m.asset === 'PHONE' ? 'Handset from the asset register' : 'Asset from the register'}</label><select class="inp" id="feAsset"><option value="">Not in the register – type below</option>${opt(assets.map(a => [a.id, a.tag + ' ' + a.name]), (s && s.assetId) || prefill.assetId || '')}</select></div>` : ''}
      ${m.asset === 'PHONE' || m.asset === 'SIM' ? `<div><label class="f" for="feSim">SIM from the register</label><select class="inp" id="feSim"><option value="">${m.asset === 'SIM' ? 'Not in the register – type below' : 'No SIM / type below'}</option>${opt(sims.map(x => [x.id, (x.msisdn || x.tag) + ' – ' + (x.provider || '')]), (s && s.simId) || '')}</select></div>` : ''}
      ${prefill.relatedFormNo ? `<div class="full small muted">Linked to ${esc(prefill.relatedFormNo)}</div>` : ''}</div>
      <div class="fset" id="feWfBox" style="margin-top:10px;${stages.length ? '' : 'display:none'}"><legend>Workflow after you submit<span id="feWfName">${wf.name ? ' – ' + esc(wf.name) : ''}</span></legend><table class="tbl" style="width:100%"><tbody id="feWf">${wfRows}</tbody></table></div>`;
    const ov = openModal(`${s && s.formNo ? s.formNo + ' – ' : ''}${m.title}`, top + fieldsHtml(sections, d, F.numbers && F.numbers(m).on ? F.numbers(m) : null), [{ label: 'Cancel' }, { label: 'Save draft', onClick: o => { save(o, false); return false; } }, { label: 'Submit', cls: 'pri', onClick: o => { save(o, true); return false; } }], 'wide');
    const root = $('.modal-b', ov);
    const fill = vals => sections.forEach(sec => F.fieldsOf(sec).forEach(f => { if (f.src && vals[f.src] !== undefined && vals[f.src] !== '') { const el = root.querySelector(`[name="fe_${f.k}"]`); if (el && el.type !== 'checkbox' && el.type !== 'radio') el.value = vals[f.src]; } }));
    // approvers: the department head etc. are found automatically and shown; changeable only where the design allows
    const loadPeople = () => {
      const ctx = { departmentId: $('#feDept', root).value, employmentId: $('#feEmp', root) ? $('#feEmp', root).value : '' };
      if (AUTO) { window.SPAR_CAPEX.fillApprovers(root, m, stages, { departmentId: ctx.departmentId, locationId: $('#feLoc', root).value }); return; }
      // approval positions: show who holds each one today for this employee and location
      if (window.SPAR_POS) $$('[data-pos]', root).forEach(el => { const P = window.SPAR_POS, c = P.ctxOf({ employmentId: ctx.employmentId, departmentId: ctx.departmentId, locationId: $('#feLoc', root).value, requesterId: CU.id }), h = P.holders(el.dataset.pos, c);
        el.textContent = h.size ? 'Today: ' + P.holderText(h) : 'Nobody holds this position – ask HR to set it up'; });
      stages.filter(needsPerson).forEach(st => {
        const sel = root.querySelector(`[data-pick="${st.id}"]`), src = root.querySelector(`[data-src="${st.id}"]`), r = resolve(st, ctx);
        const auto = r && r.userId;
        if (auto && (!sel.dataset.touched || !st.allowChange)) sel.value = r.userId;
        sel.disabled = !!auto && !st.allowChange && st.assign.type !== 'PICK';
        src.textContent = auto ? 'Loaded automatically: ' + r.source + (st.allowChange ? ' – you may change it' : '') : r && r.roleId ? 'Anyone with the ' + nm('systemRoles', r.roleId) + ' role (no person set)' : st.assign.type === 'PICK' ? 'Choose the person' : 'Not found automatically – choose the person';
      });
    };
    $$('[data-pick]', root).forEach(x => x.addEventListener('change', () => { x.dataset.touched = '1'; }));
    const onEmp = () => { const v = $('#feEmp', root) && $('#feEmp', root).value; if (v) { const e = empData(v); fill(e); if (e._loc) $('#feLoc', root).value = e._loc; if (e._dept) $('#feDept', root).value = e._dept; } loadPeople(); };
    const onAsset = () => fill(assetData($('#feAsset', root) && $('#feAsset', root).value, $('#feSim', root) && $('#feSim', root).value));
    if ($('#feEmp', root)) $('#feEmp', root).addEventListener('change', onEmp);
    // another department can have another approval workflow: rebuild the list of stages when the department or location changes
    const refreshWf = () => { const n = wfOf($('#feDept', root).value, $('#feLoc', root).value); if ((n.id || '') !== (wf.id || '') || n.stages.length !== stages.length) { wf = n; stages = n.stages; $('#feWf', root).innerHTML = wfRowsOf(); $('#feWfBox', root).style.display = stages.length ? '' : 'none'; $('#feWfName', root).textContent = wf.name ? ' – ' + wf.name : ''; setTimeout(liveWf, 0); $$('[data-pick]', root).forEach(x => x.addEventListener('change', () => { x.dataset.touched = '1'; })); } loadPeople(); };
    $('#feDept', root).addEventListener('change', refreshWf);
    $('#feLoc', root).addEventListener('change', refreshWf);
    ['#feAsset', '#feSim'].forEach(x => { if ($(x, root)) $(x, root).addEventListener('change', onAsset); });
    root.addEventListener('change', () => refreshShow(root, sections));
    // list only the approvals this request will really go through: a stage with “Only when …” that does not apply is hidden
    const liveWf = () => { let dd = {}; try { dd = readFields(root, sections, false); } catch (e) { return; } const all = Object.assign({}, s ? s.data : {}, dd);
      stages.forEach(st => { const tr = root.querySelector(`#feWf tr[data-st="${st.id}"]`); if (tr) tr.style.display = !window.SPAR_FX || window.SPAR_FX.condOk(st, all) ? '' : 'none'; }); };
    let lwT = 0; ['change', 'input'].forEach(t => root.addEventListener(t, () => { clearTimeout(lwT); lwT = setTimeout(liveWf, 250); }));
    setTimeout(liveWf, 60);
    if (!s && empSel) onEmp(); else loadPeople();
    if (!s && prefill.data) Object.entries(prefill.data).forEach(([k, v]) => $$(`[name="fe_${k}"]`, root).forEach(el => { if (el.type === 'radio' || el.type === 'checkbox') el.checked = el.checked || el.value === v; else if (!el.value) el.value = v; }));
    refreshShow(root, sections);
    function save(o, submit) {
      try {
        const data = Object.assign({}, s ? s.data : {}, readFields(root, sections, submit));
        const loc = $('#feLoc', root).value, empId = $('#feEmp', root) ? $('#feEmp', root).value : '', dep = $('#feDept', root).value;
        if (submit && !loc) throw new Error('Choose the location.');
        if (submit && AUTO && !dep) throw new Error('Choose the department – its approval route and approvers are loaded from it.');
        if (submit && AUTO) window.SPAR_CAPEX.validate(m, data);   // budget exception, non-budgeted approval
        const picks = {}; if (!AUTO) $$('[data-pick]', root).forEach(x => { if (x.value) picks[x.dataset.pick] = x.value; });
        const er = byId('employments', empId), receiver = er ? DB.users.find(u => u.status === 'ACTIVE' && u.employeeMasterId === er.employeeMasterId) : null;
        const rec = s || stamp({ id: uid('FRM'), formNo: '', formKey: m.key, formVersion: m.version, docNo: m.docNo, status: 'DRAFT', requesterId: CU.id, steps: [], currentIndex: 0, fileIds: [], relatedFormNo: prefill.relatedFormNo || '' }, true);
        sections.forEach(sec => F.fieldsOf(sec).filter(f => f.t === 'file' && Array.isArray(data[f.k])).forEach(f => { rec.fileIds = [...new Set((rec.fileIds || []).concat(data[f.k]))]; }));
        Object.assign(rec, { workflowId: wf.id || '', workflowName: wf.name || '', data, locationId: loc, departmentId: dep, employmentId: empId, employeeMasterId: er ? er.employeeMasterId : '', receiverUserId: receiver ? receiver.id : '', assetId: $('#feAsset', root) ? $('#feAsset', root).value : '', simId: $('#feSim', root) ? $('#feSim', root).value : '', picks });
        if (submit) {
          const steps = stages.filter(st => !window.SPAR_FX || window.SPAR_FX.condOk(st, data)).map(st => { const r = AUTO ? window.SPAR_CAPEX.resolveAuto(st, { departmentId: dep, locationId: loc }) : resolve(st, { departmentId: dep, employmentId: empId, picks });
            if (!r) throw new Error(AUTO ? `No approver was found for “${st.name}” in ${nm('departments', dep)}. Ask HR to set the head of the department (Digital Forms › Department heads) or the position holder (Approval Positions).` : `Choose who does “${st.name}”.`); return Object.assign({ stageId: st.id, name: st.name, type: st.type || 'APPROVAL', sections: st.sections || [], state: 'PENDING', remindAfterHours: num(st.remindAfterHours), escalateAfterHours: num(st.escalateAfterHours), escalateToRoleId: st.escalateToRoleId || '' }, r.userId ? { userId: r.userId, userName: userName(r.userId) } : r.positionId ? { positionId: r.positionId, positionName: r.positionName } : r.roleId ? { roleId: r.roleId } : { perm: r.perm }); });
          if (steps.some(x => x.type === 'APPROVAL' && x.userId === CU.id)) throw new Error('You cannot be the approver of your own form – choose another person.');
          // every approval position must have someone to act today (holder, acting, backup or delegate)
          if (window.SPAR_POS) { const c = window.SPAR_POS.ctxOf({ employmentId: empId, departmentId: dep, locationId: loc, requesterId: CU.id }), empty = steps.filter(x => x.positionId && !window.SPAR_POS.holders(x.positionId, c).size);
            if (empty.length) throw new Error('Nobody holds the ' + empty.map(x => x.positionName).join(', ') + ' position for this request. Ask HR to set the designation or a backup in Approval Positions.'); }
          if (AUTO && m.recommend) { const rc = window.SPAR_CAPEX.recommenderFor(m, dep, loc); if (!rc) throw new Error(`No recommendation authority was found for ${nm('departments', dep)}. Ask HR to set the head of the department, or set the authority on the department's CAPEX workflow.`);
            Object.assign(rec, { recommenderUserId: rc.userId, recommender: rc }); }
          if (!s) subs().push(rec);
          submitForm(rec, m, steps);
          if (AUTO) window.SPAR_CAPEX.afterSubmit(rec);
        } else { if (!s) subs().push(rec); stamp(rec); audit('FORM_SAVED', 'FormSubmission', rec.id, `${m.docNo} draft for ${nameOf(rec)}`, loc); }
        closeModal(o.id); commit(submit ? `${rec.formNo} submitted.` : 'Draft saved – find it under My tasks.');
      } catch (e) { toast(e.message, 'err'); }
    }
  }
  const num = v => Number(v) || 0;
  function submitForm(rec, m, steps) {
    if (!rec.formNo) rec.formNo = hdNo(m.prefix || 'FRM');
    Object.assign(rec, { submittedAt: nowIso(), formVersion: m.version, steps, currentIndex: 0 });
    if (m.receipt) Object.assign(rec, { issuedById: CU.id, issuedByName: CU.name, issuedAt: nowIso() });
    audit('FORM_SUBMITTED', 'FormSubmission', rec.id, `${rec.formNo} ${m.docNo} for ${nameOf(rec)}`, rec.locationId);
    if (steps.length) { rec.status = 'PENDING'; stamp(rec); notifyStep(rec); } else finish(rec);
  }
  function notifyStep(s) {
    const st = curStep(s); if (!st) return;
    const locOk = u => !s.locationId || canAccessLocation(s.locationId, u.id);
    const who = st.userId ? [st.userId] : st.positionId && window.SPAR_POS ? [...window.SPAR_POS.holders(st.positionId, window.SPAR_POS.ctxOf(s)).keys()] : DB.users.filter(u => u.status === 'ACTIVE' && locOk(u) && (st.roleId ? rolesOf(u.id).some(r => r.id === st.roleId) : hasPermission(st.perm, u.id))).map(u => u.id);
    X.notifyUsers(who.filter(u => st.type === 'TASK' || u !== s.requesterId), `${st.type === 'TASK' ? 'Task' : 'Approval needed'}: ${s.formNo} ${titleOf(s)}`, `${s.formNo} for ${nameOf(s)} – ${st.name}. Submitted by ${userName(s.requesterId)}.`, { m: 'eforms', p: { id: s.id } }, st.type === 'TASK' ? 'FORM_TODO' : 'FORM_APPROVAL');
  }
  function finish(s) {
    const m = defOf(s);
    if (m && m.receipt) {
      s.status = 'RECEIPT'; stamp(s);
      if (s.receiverUserId) X.notifyUsers([s.receiverUserId], `Please confirm receipt: ${s.formNo}`, `IT has issued ${(s.data || {}).model || (s.data || {}).mobileNumber || 'equipment'} to you (${titleOf(s)}). Open the form, read the conditions and confirm receipt.`, { m: 'eforms', p: { id: s.id } }, 'FORM_RECEIPT');
    } else complete(s, 'All stages done');
  }
  function complete(s, text) {
    s.status = 'COMPLETED'; s.completedAt = nowIso(); stamp(s);
    if (window.SPAR_REQ) window.SPAR_REQ.onComplete(s);   // request types: budget commitment (spar-reqtypes.js)
    audit('FORM_COMPLETED', 'FormSubmission', s.id, `${s.formNo}: ${text}`, s.locationId);
    X.notifyUsers([s.requesterId, s.issuedById].filter(Boolean), `${s.formNo} completed`, `${titleOf(s)} for ${nameOf(s)} is completed. ${text}`, { m: 'eforms', p: { id: s.id } }, 'FORM_DECISION');
  }
  const forRender = s => ({ data: s.data, formNo: s.formNo, status: s.status, steps: s.steps, receipt: s.receipt, issuedByName: s.issuedByName, issuedAt: s.issuedAt, formVersion: s.formVersion, submittedAt: s.submittedAt, createdDate: s.createdDate,
    requesterId: s.requesterId, requesterName: s.requesterId ? userName(s.requesterId) : '', extra: window.SPAR_REQ && window.SPAR_REQ.printExtra ? window.SPAR_REQ.printExtra(s) : '', top: window.SPAR_REQ && window.SPAR_REQ.printTop ? window.SPAR_REQ.printTop(s) : '' });
  /** Employee number of a user (printed next to each signature). */
  const empNoOf = id => { const u = byId('users', id); if (!u || !u.employeeMasterId) return ''; const es = (DB.employments || []).filter(x => x.employeeMasterId === u.employeeMasterId).sort((a, b) => (b.sequence || 0) - (a.sequence || 0)); return es.length ? es[0].employeeId || '' : ''; };
  /** Designation of a user today (from People). */
  const desigOf = id => { const u = byId('users', id); if (!u || !u.employeeMasterId) return ''; const es = (DB.employments || []).filter(x => x.employeeMasterId === u.employeeMasterId).sort((a, b) => (b.sequence || 0) - (a.sequence || 0)); return es.length ? nm('designations', es[0].designationId) : ''; };
  /** Digital signature reference of one decision: a fingerprint of the form, the stage, the signer and the moment – printed with the signature. */
  const sigRef = (...p) => { let h = 2166136261; const str = p.join('|'); for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return 'SIG-' + h.toString(16).toUpperCase().padStart(8, '0'); };
  const signOf = (s, st) => ({ actedEmpNo: empNoOf(CU.id), actedDesignation: desigOf(CU.id), signatureRef: sigRef(s.formNo, st.stageId || st.name, CU.id, st.actedDate) });
  Object.assign(window.SPAR_DOCS, { empNoOf, desigOf, sigRef, resolve, reportingManager, deptHead });
  const fileUrl = id => { const u = FileService.url(id); return !u || u.startsWith('data:') ? u : location.origin + '/' + u.replace(/^\//, ''); };
  const renderOpts = () => ({ base: location.origin + '/', printedBy: CU.name, users: id => userName(id), fileUrl, empNo: empNoOf });
  window.formPrint = function (id) {
    const s = byId('formSubmissions', id), w = window.open('', '_blank');
    if (!w) return toast('Allow pop-ups for SPAR to print forms.', 'warn');
    const capex = window.SPAR_CAPEX && window.SPAR_CAPEX.is(s);   // CAPEX: the two-page CAPEX layout (spar-capex.js)
    w.document.open(); w.document.write(capex ? window.SPAR_CAPEX.pdf(s) : F.render(defOf(s), forRender(s), renderOpts())); w.document.close();
    setTimeout(() => { try { w.focus(); w.print(); } catch (e) { } }, 600);
    audit('FORM_PRINTED', 'FormSubmission', s.id, s.formNo || 'draft', s.locationId); saveDB();
  };
  // after an IT request is completed, IT issues what was requested with the matching form
  const ISSUE = [['IT_CHECKLIST', 'Issue equipment – handover checklist', ['LAPTOP', 'DESKTOP', 'DONGLE', 'OTHER']], ['MOBILE_RECEIPT', 'Issue mobile phone', ['PHONE']], ['SIM_RECEIPT', 'Issue SIM card', ['SIM']]];
  window.formView = function (id) {
    const s = byId('formSubmissions', id); if (!s) return toast('This form is not available to you.', 'warn');
    const m = defOf(s), mine = s.requesterId === CU.id, proc = hasPermission('FORM_PROCESS'), st = curStep(s);
    const b = [{ label: 'Close' }, { label: 'Print / PDF', onClick: () => { formPrint(s.id); return false; } }];
    const act = (label, fn, cls) => b.push({ label, cls: cls || '', onClick: o => { closeModal(o.id); fn(); return false; } });
    if (s.status === 'DRAFT' && mine) { act('Delete draft', () => formCancel(s.id), 'dan'); act('Edit', () => formEdit(s.formKey, s.id, {}), 'pri'); }
    if (s.status === 'PENDING' && mine && !(s.steps || []).some(x => x.state !== 'PENDING')) act('Withdraw', () => formCancel(s.id), 'dan');
    if (st && canAct(s)) {
      if (st.type === 'TASK') { act('Return / reject', () => formDecide(s.id, false), 'dan'); act('Complete: ' + st.name, () => formTask(s.id), 'pri'); }
      else { act('Reject', () => formDecide(s.id, false), 'dan'); act('Approve', () => formDecide(s.id, true), 'pri'); }
    }
    if (s.formKey === 'IT_REQUEST' && s.status === 'COMPLETED' && proc) {
      const req = [...(s.data.equipment || [])];
      ISSUE.filter(([k, , items]) => items.some(i => req.includes(i)) && canStart(k)).forEach(([k, l]) => act(l, () => formNew(k, '', { employmentId: s.employmentId, relatedFormNo: s.formNo, data: { purpose: 'NEW' } })));
    }
    if (s.status === 'RECEIPT' && s.receiverUserId === CU.id) act('Confirm receipt', () => receiptAccount(s.id), 'pri');
    if (s.status === 'RECEIPT' && proc) { act('Upload signed paper copy', () => receiptPaper(s.id)); act('Sign on screen', () => receiptPad(s.id), s.receiverUserId === CU.id ? '' : 'pri'); }
    const files = (s.fileIds || []).filter(Boolean), related = subs().filter(x => x.relatedFormNo && x.relatedFormNo === s.formNo);
    const rx = (window.SPAR_REQVIS ? window.SPAR_REQVIS.timeline(s, m) : '') + (window.SPAR_REQ ? window.SPAR_REQ.view(s, m, act) : '');   // timeline + SLA (spar-reqvis.js); budget, follow-up, closure (spar-reqtypes.js)   // request types: budget, follow-up and closure (spar-reqtypes.js)
    openModal(`${s.formNo || 'Draft'} – ${m.title}`, `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">${badge(...(FORM_ST[s.status] || [s.status]))}<span class="small muted">${esc(waitingFor(s))}</span>${s.relatedFormNo ? `<span class="small muted">· linked to ${esc(s.relatedFormNo)}</span>` : ''}</div>
      ${(s.steps || []).length && !window.SPAR_REQVIS ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:8px">${s.steps.map((x, i) => badge(`${i + 1}. ${x.name}${x.state === 'PENDING' ? '' : ' ✓'}`, x.state === 'APPROVED' || x.state === 'DONE' ? 'green' : x.state === 'REJECTED' ? 'red' : i === (s.currentIndex || 0) && s.status === 'PENDING' ? 'amber' : '')).join('<span aria-hidden="true">→</span>')}</div>` : ''}
      ${(s.steps || []).some(x => x.actedBy) ? `<div class="small" style="margin:-2px 0 8px">${s.steps.filter(x => x.actedBy).map(x => `<div>${x.state === 'REJECTED' ? '✕' : '✓'} <b>${esc(x.name)}</b> – ${esc(x.actedByName || userName(x.actedBy))}${x.actedVia === 'delegate' || x.actedVia === 'backup' ? ` (${esc(x.actedVia)} for ${esc(x.actingFor || x.actedAs || '')})` : x.actedVia === 'acting' ? ` (acting ${esc(x.actedAs || '')})` : x.actedAs ? ` (${esc(x.actedAs)})` : ''} · ${esc(fdt(x.actedDate))}${x.comment ? ' · “' + esc(x.comment) + '”' : ''}</div>`).join('')}</div>` : ''}
      ${related.length ? `<p class="small">Issued from this request: ${related.map(x => `<a href="#" onclick="event.preventDefault();formView('${x.id}')">${esc(x.formNo || 'draft')}</a> (${esc((FORM_ST[x.status] || [x.status])[0])})`).join(', ')}</p>` : ''}
      ${s.status === 'RECEIPT' && !s.receiverUserId && proc ? '<div class="alert info">The employee has no SPAR account: let them sign on screen, or print the form, have it signed and upload the scan.</div>' : ''}
      ${rx}
      <iframe title="Form" style="width:100%;height:58vh;border:1px solid var(--line);border-radius:6px;background:#fff" srcdoc="${esc(window.SPAR_CAPEX && window.SPAR_CAPEX.is(s) ? window.SPAR_CAPEX.pdf(s) : F.render(m, forRender(s), renderOpts()))}"></iframe>
      ${files.length ? `<p class="small">Attachments: ${files.map((f, i) => `<a href="${esc(fileUrl(f))}" target="_blank" rel="noopener">${esc((Q.get('files', f) || {}).name || 'File ' + (i + 1))}</a>`).join(' · ')}</p>` : ''}`, b, 'wide');
  };
  function askNote(title, label, required, cb, intro) {
    openModal(title, (intro || '') + `<label class="f" for="feNote">${label}${required ? ' <span class="req">*</span>' : ''}</label><textarea class="inp" id="feNote"></textarea>`, [{ label: 'Cancel' }, {
      label: 'Confirm', cls: 'pri', onClick: o => { const v = $('#feNote', o).value.trim(); if (required && !v) { toast('Enter a comment.', 'err'); return false; } try { cb(v); closeModal(o.id); } catch (e) { toast(e.message, 'err'); } return false; }
    }]);
  }
  function advance(s) {
    if ((s.currentIndex || 0) + 1 < s.steps.length) { s.currentIndex = (s.currentIndex || 0) + 1; stamp(s); notifyStep(s); }
    else finish(s);
  }
  window.formDecide = function (id, ok) {
    const s = byId('formSubmissions', id); if (!canAct(s)) return toast('This stage is not yours.', 'err');
    const st = curStep(s);
    askNote(`${ok ? 'Approve' : st.type === 'TASK' ? 'Return / reject' : 'Reject'} ${s.formNo}`, ok ? 'Comment' : 'Reason', !ok, note => {
      Object.assign(st, { state: ok ? 'APPROVED' : 'REJECTED', actedBy: CU.id, actedByName: CU.name, actedDate: nowIso(), comment: note });
      Object.assign(st, signOf(s, st));   // employee number, designation and digital signature reference of the signer
      if (st.positionId && window.SPAR_POS) Object.assign(st, window.SPAR_POS.actedAs(st.positionId, s, CU.id));   // e.g. approved by X acting for the Finance Manager
      audit(ok ? 'FORM_APPROVED' : 'FORM_REJECTED', 'FormSubmission', s.id, `${s.formNo} – ${st.name}${note ? ': ' + note : ''}`, s.locationId);
      if (!ok) { s.status = 'REJECTED'; stamp(s); X.notifyUsers([s.requesterId], `${s.formNo} rejected`, `${st.name} (${CU.name}): ${note}`, { m: 'eforms', p: { id: s.id } }, 'FORM_DECISION'); }
      else advance(s);
      commit(ok ? 'Approved.' : 'Rejected.');
    });
  };
  window.formTask = function (id) {
    const s = byId('formSubmissions', id), st = curStep(s); if (!st || !canAct(s)) return toast('This stage is not yours.', 'err');
    const m = defOf(s), sections = m.sections.filter(x => (st.sections || []).includes(x.id));
    const req = [...(s.data.access || []), ...(s.data.systems || []), ...(s.data.equipment || [])];
    const ov = openModal(`${s.formNo} – ${st.name}`, (req.length ? `<p class="small muted" style="margin-top:0">Requested: ${esc(req.join(', '))}</p>` : '') + fieldsHtml(sections, s.data, F.numbers && F.numbers(m).on ? F.numbers(m) : null) + `<label class="f" for="feNote" style="margin-top:8px">Comment</label><textarea class="inp" id="feNote"></textarea>`, [{ label: 'Cancel' }, {
      label: 'Save for later', onClick: o => { try { Object.assign(s.data, readFields($('.modal-b', o), sections, false)); stamp(s); closeModal(o.id); commit('Saved.'); } catch (e) { toast(e.message, 'err'); } return false; }
    }, {
      label: 'Mark as done', cls: 'pri', onClick: o => {
        try {
          const v = readFields($('.modal-b', o), sections, true), note = $('#feNote', o).value.trim();
          if (s.formKey === 'IT_REQUEST' && (st.sections || []).includes('E')) {
            if (F.has(s.data.access, 'DOMAIN') && 'domainId' in v && !v.domainId) throw new Error('Enter the Domain ID that was created.');
            if (F.has(s.data.access, 'EMAIL') && 'emailId' in v && !v.emailId) throw new Error('Enter the e-mail ID that was created.');
          }
          Object.assign(s.data, v);
          Object.assign(st, { state: 'DONE', actedBy: CU.id, actedByName: CU.name, actedDate: nowIso(), comment: note });
          Object.assign(st, signOf(s, st));
          if (st.positionId && window.SPAR_POS) Object.assign(st, window.SPAR_POS.actedAs(st.positionId, s, CU.id));
          audit('FORM_TASK_DONE', 'FormSubmission', s.id, `${s.formNo} – ${st.name}`, s.locationId);
          advance(s); closeModal(o.id); commit(`${st.name} – done.`);
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }], 'wide');
    refreshShow($('.modal-b', ov), sections);
  };
  window.formCancel = function (id) {
    const s = byId('formSubmissions', id);
    askNote(`${s.status === 'DRAFT' ? 'Delete draft' : 'Withdraw ' + s.formNo}`, 'Reason', s.status !== 'DRAFT', note => { s.status = 'CANCELLED'; s.cancelReason = note; stamp(s); audit('FORM_CANCELLED', 'FormSubmission', s.id, `${s.formNo || 'draft'}: ${note}`, s.locationId); commit('Done.'); });
  };
  const declHtml = s => { const m = defOf(s); return `<div class="decl" style="border:1px solid var(--line);border-radius:6px;padding:8px 12px;max-height:38vh;overflow:auto"><b>${esc(m.declarationTitle || 'Declaration')}</b><ol style="margin:6px 0;padding-left:18px">${(m.declaration || []).map(t => `<li>${esc(t.replace('{name}', nameOf(s)))}</li>`).join('')}</ol></div><p class="small"><b>${esc((s.data || {}).model || (s.data || {}).mobileNumber || '')}</b> ${esc((s.data || {}).serialNo || (s.data || {}).imei || (s.data || {}).simNumber || '')}</p>`; };
  function setReceipt(s, r, text) { s.receipt = Object.assign({ acceptedAt: nowIso(), signerName: nameOf(s) }, r); complete(s, text); }
  window.receiptAccount = function (id) {
    const s = byId('formSubmissions', id);
    openModal('Confirm receipt – ' + s.formNo, declHtml(s) + `<label class="chk"><input type="checkbox" id="rcOk"> I have received the item described above in good working condition and I accept the conditions.</label>`, [{ label: 'Cancel' }, {
      label: 'Confirm with my password', cls: 'pri', onClick: o => {
        if (!$('#rcOk', o).checked) { toast('Tick the box to accept the conditions.', 'warn'); return false; }
        closeModal(o.id);
        X.confirmWithPassword('Confirm receipt', `You confirm receipt for ${esc(s.formNo)}.`, 'Equipment receipt ' + s.formNo)
          .then(() => { setReceipt(s, { method: 'ACCOUNT', acceptedBy: CU.id, signerName: CU.name }, 'Receipt confirmed by ' + CU.name + ' with password'); commit('Thank you – receipt confirmed.'); }).catch(e => { if (e && e.message !== 'Cancelled.') toast(e.message, 'err'); });
        return false;
      }
    }], 'wide');
  };
  window.receiptPad = function (id) {
    const s = byId('formSubmissions', id);
    const ov = openModal('Signature on screen – ' + s.formNo, declHtml(s) + `<label class="f" for="rcName">Name of the person signing <span class="req">*</span></label><input class="inp" id="rcName" value="${esc(nameOf(s))}">
      <div class="f" style="margin-top:8px">Signature <span class="req">*</span> <button type="button" class="btn sm" id="rcClear" style="margin-left:8px">Clear</button></div>
      <canvas id="rcPad" width="640" height="180" style="width:100%;max-width:640px;height:180px;border:1px dashed var(--line);border-radius:6px;background:#fff;touch-action:none;cursor:crosshair" aria-label="Signature area – sign with finger, pen or mouse"></canvas>
      <label class="chk"><input type="checkbox" id="rcRead"> The employee has read the conditions (or they were read to them) and signs in front of me.</label>`, [{ label: 'Cancel' }, {
      label: 'Save signature', cls: 'pri', onClick: async o => {
        try {
          const name = $('#rcName', o).value.trim(); if (!name) throw new Error('Enter the name of the person signing.');
          if (!drawn) throw new Error('The employee must sign in the box.');
          if (!$('#rcRead', o).checked) throw new Error('Confirm that the employee has read the conditions.');
          const dataUrl = pad.toDataURL('image/png');
          const f = { id: uid('FIL'), name: `${s.formNo}-signature.png`, mime: 'image/png', size: Math.round(dataUrl.length * 0.75), dataUrl, uploadedBy: CU.id, uploadedDate: nowIso() };
          list('files').push(f); s.fileIds = (s.fileIds || []).concat([f.id]);
          setReceipt(s, { method: 'PAD', signatureFileId: f.id, signerName: name, witnessedBy: CU.id, witnessedByName: CU.name }, `Signed on screen by ${name}, witnessed by ${CU.name}`);
          closeModal(o.id); commit('Signature saved – the form is completed.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }], 'wide');
    const pad = $('#rcPad', ov), cx = pad.getContext('2d'); let drawing = false, drawn = false;
    cx.lineWidth = 2.4; cx.lineCap = 'round'; cx.strokeStyle = '#10203a';
    const pt = e => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height]; };
    pad.addEventListener('pointerdown', e => { drawing = true; pad.setPointerCapture(e.pointerId); cx.beginPath(); cx.moveTo(...pt(e)); });
    pad.addEventListener('pointermove', e => { if (!drawing) return; cx.lineTo(...pt(e)); cx.stroke(); drawn = true; });
    ['pointerup', 'pointercancel'].forEach(t => pad.addEventListener(t, () => { drawing = false; }));
    $('#rcClear', ov).addEventListener('click', () => { cx.clearRect(0, 0, pad.width, pad.height); drawn = false; });
  };
  window.receiptPaper = function (id) {
    const s = byId('formSubmissions', id);
    openModal('Signed paper copy – ' + s.formNo, `<p style="margin-top:0">Print the form (Print / PDF), let the employee sign it, then scan or photograph it and upload it here.</p>
      <label class="f" for="rpName">Signed by <span class="req">*</span></label><input class="inp" id="rpName" value="${esc(nameOf(s))}">
      <label class="f" for="rpDate" style="margin-top:8px">Date signed <span class="req">*</span></label><input class="inp" type="date" id="rpDate" value="${today()}">
      <label class="f" for="rpFile" style="margin-top:8px">Scan or photo (PDF / image) <span class="req">*</span></label><input class="inp" type="file" id="rpFile" accept="application/pdf,image/*">`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: async o => {
        try {
          const name = $('#rpName', o).value.trim(), date = $('#rpDate', o).value, fl = $('#rpFile', o).files;
          if (!name || !date || !fl.length) throw new Error('Enter the name, the date and attach the signed copy.');
          if (date > today()) throw new Error('The date cannot be in the future.');
          const prepared = await FileService.prepare(fl, 'ATC-OTHER'), fid = FileService.storeLocal(prepared[0]);
          s.fileIds = (s.fileIds || []).concat([fid]);
          setReceipt(s, { method: 'PAPER', paperFileId: fid, signerName: name, acceptedAt: date + 'T12:00:00.000Z', witnessedBy: CU.id, witnessedByName: CU.name }, `Signed paper copy of ${name} uploaded by ${CU.name}`);
          closeModal(o.id); commit('Signed copy saved – the form is completed.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      }
    }]);
  };
  window.SPAR_FORMS_UI = { ASSIGN, resolve, deptHead, itHead, FILES };
})();
