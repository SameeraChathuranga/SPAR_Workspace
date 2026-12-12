/* SPAR Workplace – CAPEX on the existing Digital Forms, workflow, People, budget, files and asset components (2026-12-06).
   One CAPEX form for every department (REQ_CAPEX v1.5, spar-reqtypes.js); only the approval route differs (Request Approval
   Workflows per department, spar-reqwf.js).
   • Approvers: the requester chooses the department only. Every step is filled from People – department head (Digital Forms ›
     Department heads / head designation), approval positions (designations, acting, backups, delegations) and the reporting
     hierarchy – with employee number, name, designation and digital signature; nobody is chosen by hand. A requester who heads
     the department goes to their own reporting manager.
   • Recommendation authority: from the department's workflow (default: head of the department). When the recommended supplier is
     not the lowest quotation, only that person writes and signs “Recommendation and justification for the purchase if not the
     lowest quotation”; approvals wait until it is done (server: Security/AccessRules.cs FormRule).
   • Budget: budgeted CAPEX is checked against an approved budget line (department, category and annual budget, utilised,
     approved, remaining, requested; ✅ / ⚠ / ❌). An exceeded budget can still be submitted, marked Budget exception, with a
     justification. Non-budgeted CAPEX needs the CEO / management / budget exception approval attached (PDF, JPG, PNG).
   • Quotations: supplier, contact person, amount, quotation file and recommended supplier; three or more, or the reason why not.
     Approvers open the quotation files from the CAPEX screen. Supporting documents by category (quotations, BOQ, technical
     specifications, drawings, vendor proposals, approval e-mails …) are kept in the platform's file store; the form keeps ids.
   • Finance stage: only Finance (REQUEST_CLOSE) records purchase order details, CAPEX category, depreciation rate, payment
     information and payments; Finance is notified after the final approval (spar-reqtypes.js).
   • Assets: after closure the asset records are created from the line items (asset type, quantity, unit cost, supplier, warranty,
     location, purchase order) in Asset Management, linked to the CAPEX.
   • Global search: CAPEX records by number, item, supplier, department; the result opens the CAPEX.
   • Print / PDF: the CAPEX in two pages – page 1 request, justification, budget, quotations, approval flow; page 2 documents,
     Finance stage, payment summary, approval history and digital signatures. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || !window.SPAR_FORMS) return;
  const F = window.SPAR_FORMS, X = window.SPARX || {};
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = k => (DB[k] || (DB[k] = []));
  const num = v => Number(v) || 0;
  const money = v => 'LKR ' + num(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const D = () => window.SPAR_DOCS || {};
  const defOf = s => F.def(s.formKey, s.formVersion) || F.def(s.formKey);
  const is = s => !!s && (s.formKey === 'REQ_CAPEX' || safe(() => { const m = defOf(s); return !!(m && m.auto && m.category === 'CAPEX'); }, false));
  const fileName = id => ((Q.get('files', id) || {}).name) || 'File';
  const fileUrl = id => { const u = safe(() => FileService.url(id), ''); return !u || u.startsWith('data:') ? u : location.origin + '/' + u.replace(/^\//, ''); };
  const fileLink = id => `<a href="${esc(fileUrl(id))}" target="_blank" rel="noopener">📎 ${esc(fileName(id))}</a>`;
  const myEmp = () => { const er = DB.employments.filter(e => e.employeeMasterId === CU.employeeMasterId && safe(() => isActiveEmployment(e), true)); return er.length ? er[er.length - 1].id : ''; };

  /* ------------------------------------------------------------------ people: employee number, name, designation */
  const person = uid => ({ userId: uid, empNo: safe(() => D().empNoOf(uid), ''), name: userName(uid), designation: safe(() => D().desigOf(uid), '') });
  const card = (uid, src) => { const p = person(uid);
    return `<div class="cx-person"><b>${esc(p.name)}</b>${p.empNo ? ` <span class="mono small">${esc(p.empNo)}</span>` : ''}<div class="small muted">${esc(p.designation || '—')}${src ? ' · ' + esc(src) : ''}</div><div class="small cx-sig">✓ Signs digitally</div></div>`; };
  const warn = t => `<div class="small" style="color:var(--red)">${esc(t)}</div>`;

  /** Who acts at a step – from People only (no manual choice). */
  function resolveAuto(st, ctx) {
    const a = st.assign || {}, R = D().resolve;
    if (!R) return null;
    if (a.type === 'POSITION' || a.type === 'ROLE' || a.type === 'PERM') return R(st, { departmentId: ctx.departmentId, employmentId: '', picks: {} });
    let r = R(Object.assign({}, st, { allowChange: false, assign: a.type === 'PICK' ? { type: 'DEPT_HEAD' } : a }), { departmentId: ctx.departmentId, employmentId: a.type === 'REPORTING_MANAGER' ? myEmp() : '', picks: {} });
    if (r && r.userId === CU.id) { const rm = D().reportingManager(myEmp()); r = rm ? { userId: rm.userId, source: 'your reporting manager – you head ' + nm('departments', ctx.departmentId) } : null; }
    return r && (r.userId || r.roleId || r.perm || r.positionId) ? r : null;
  }
  /** Recommendation authority of the department's CAPEX route (workflow setting, default: head of the department). */
  function recommenderFor(m, dep, loc) {
    const hit = safe(() => window.SPAR_WF.matchOf(m.key, dep || '', loc || ''), null), a = (hit && hit.w.recommender) || { type: 'DEPT_HEAD' };
    let uid = '', source = '';
    if (a.type === 'POSITION' && a.positionId && window.SPAR_POS) {
      const h = SPAR_POS.holders(a.positionId, SPAR_POS.ctxOf({ departmentId: dep, locationId: loc, requesterId: CU.id })); uid = [...h.keys()][0] || ''; source = nm('approvalPositions', a.positionId);
    } else { const r = safe(() => D().deptHead(dep, ''), null); if (r && r.userId) { uid = r.userId; source = r.source; } }
    if (uid && uid === CU.id) { const rm = D().reportingManager(myEmp()); if (rm) { uid = rm.userId; source = 'your reporting manager – you are the ' + (source || 'department head'); } }
    return uid ? Object.assign(person(uid), { source, rule: a.type === 'POSITION' ? nm('approvalPositions', a.positionId) : 'Head of ' + nm('departments', dep) }) : null;
  }
  /** Fills the “Workflow after you submit” box of the form (spar-docs.js formEdit). */
  function fillApprovers(root, m, stages, ctx) {
    const dep = ctx.departmentId;
    $$('[data-auto]', root).forEach(el => {
      const st = stages.find(x => x.id === el.dataset.auto); if (!st) return;
      if (!dep) { el.innerHTML = '<span class="small muted">Choose the department to load the approver.</span>'; return; }
      const r = resolveAuto(st, ctx);
      el.innerHTML = r && r.userId ? card(r.userId, r.source) : r && r.roleId ? `<span class="small">Everyone with the ${esc(nm('systemRoles', r.roleId))} role</span>` : warn('Nobody found – ask HR to set the head of ' + nm('departments', dep) + ' (Digital Forms › Department heads).');
    });
    $$('[data-pos]', root).forEach(el => {
      const P = window.SPAR_POS; if (!P) return;
      const h = P.holders(el.dataset.pos, P.ctxOf({ departmentId: dep, locationId: ctx.locationId, requesterId: CU.id }));
      el.innerHTML = h.size ? [...h.entries()].slice(0, 3).map(([u, via]) => card(u, via && via !== 'holder' ? via : '')).join('') : warn('Nobody holds this position – ask HR to set the designation or a backup (Approval Positions).');
    });
    const rec = root.querySelector('[data-rec]');
    if (rec) { if (!dep) { rec.innerHTML = '<span class="small muted">Choose the department.</span>'; return; } const rc = recommenderFor(m, dep, ctx.locationId); rec.innerHTML = rc ? card(rc.userId, /reporting manager/.test(rc.source || '') ? rc.source : rc.rule) : warn('No recommendation authority found – ask HR to set the head of ' + nm('departments', dep) + '.'); }
  }

  /* ------------------------------------------------------------------ validations at submit */
  function validate(m, d) {
    if (d.budgeted === 'YES') {
      if (!d.budget) throw new Error('Budgeted CAPEX: choose the approved CAPEX budget line of your department.');
      const c = d.budget_check;
      if (c && c.status === 'EXCEEDED') {
        if (!String(d.budgetExceptionWhy || '').trim()) throw new Error(`Budget exception: this CAPEX is ${money(-c.after)} more than the remaining budget. Give the budget exception justification.`);
        d.budgetException = true;
      } else d.budgetException = false;
      d.budgetStatus = c ? c.status : '';
    } else if (d.budgeted === 'NO') {
      if (!(d.nbApproval || []).length) throw new Error('Non-budgeted CAPEX: attach the CEO approval, management approval or budget exception approval (PDF, JPG or PNG).');
      d.budgetException = true; d.budgetStatus = 'NON_BUDGETED';
    }
  }
  const needRec = s => { const d = s.data || {}; return num(d.quotes_lowest) > 0 && d.quotes_chosen !== '' && num(d.quotes_chosen) > num(d.quotes_lowest); };
  function afterSubmit(s) {
    if (!needRec(s) || !s.recommenderUserId) return;
    X.notifyUsers([s.recommenderUserId], `Recommendation needed: ${s.formNo}`, `${(s.data || {}).quotes_chosenSupplier || 'The recommended supplier'} is not the lowest quotation. As recommendation authority, write and sign the recommendation and justification on ${s.formNo}.`, { m: 'eforms', p: { id: s.id } }, 'FORM_APPROVAL');
  }

  /* ------------------------------------------------------------------ the recommendation (only the recommendation authority) */
  function recWrite(id, then) {
    const s = byId('formSubmissions', id); if (!s) return;
    if (s.recommenderUserId !== CU.id) return toast('Only ' + userName(s.recommenderUserId) + ' (recommendation authority) can write this recommendation.', 'err');
    if (s.recommendation) return toast('The recommendation has already been signed.', 'warn');
    const d = s.data || {}, rows = d.quotes || [];
    openModal('Recommendation and justification – ' + s.formNo, `<p class="small muted" style="margin-top:0">The recommended supplier is not the lowest quotation. Your recommendation is signed with your name, employee number, designation and the date, and cannot be changed afterwards.</p>
      <table class="tbl" style="width:100%;margin-bottom:8px"><thead><tr><th>Supplier</th><th class="num">Amount</th><th></th></tr></thead><tbody>${rows.map(q => `<tr${q.chosen ? ' style="font-weight:700"' : ''}><td>${esc(q.supplier || '')}</td><td class="num">${esc(money(q.amount))}</td><td>${[q.chosen ? 'Recommended' : '', num(q.amount) === num(d.quotes_lowest) ? 'Lowest' : ''].filter(Boolean).join(', ')}</td></tr>`).join('')}</tbody></table>
      <label class="f" for="cxRec">Recommendation and justification for the purchase if not the lowest quotation <span class="req">*</span></label><textarea class="inp" id="cxRec" rows="5" maxlength="2000"></textarea>
      <div style="margin-top:8px">${card(CU.id, 'recommendation authority')}</div>`, [{ label: 'Cancel' }, {
      label: 'Sign recommendation', cls: 'pri', onClick: o => {
        const text = $('#cxRec', o).value.trim(); if (text.length < 10) { toast('Write the recommendation and justification.', 'err'); return false; }
        const at = nowIso();
        s.recommendation = Object.assign(person(CU.id), { text, at, signatureRef: safe(() => D().sigRef(s.formNo, 'RECOMMENDATION', CU.id, at), '') });
        stamp(s); audit('CAPEX_RECOMMENDED', 'FormSubmission', s.id, `${s.formNo}: recommendation signed by ${CU.name}`, s.locationId);
        closeModal(o.id); commit('Recommendation signed.');
        if (then) setTimeout(then, 150);
        return false;
      } }], 'wide');
  }
  window.cxRecommend = id => recWrite(id);
  // approvals wait for the recommendation when it is needed
  if (typeof window.formDecide === 'function') {
    const baseDecide = window.formDecide;
    window.formDecide = function (id, ok) {
      const s = byId('formSubmissions', id);
      if (ok && s && is(s) && s.recommenderUserId && needRec(s) && !s.recommendation) {
        if (s.recommenderUserId === CU.id) { toast('First write and sign your recommendation – the recommended supplier is not the lowest quotation.'); return recWrite(id, () => baseDecide(id, ok)); }
        return toast(`Waiting for the recommendation of ${userName(s.recommenderUserId)} (recommendation authority) – the recommended supplier is not the lowest quotation.`, 'warn');
      }
      return baseDecide.apply(this, arguments);
    };
    safe(() => { formDecide = window.formDecide; });
  }

  /* ------------------------------------------------------------------ Finance details (Finance only) */
  const CAT_OPTS = [['IT', 'IT equipment and software'], ['FURN', 'Furniture, fixtures and fittings'], ['PLANT', 'Plant, machinery and equipment'], ['VEH', 'Motor vehicles'], ['BLDG', 'Buildings and improvements'], ['OTHER', 'Other']];
  const optHtml = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur || '') ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  const isFinance = () => hasPermission('REQUEST_CLOSE');
  function finDialog(id) {
    const s = byId('formSubmissions', id); if (!s || !isFinance()) return toast('Only Finance can change the Finance stage.', 'err');
    const d = s.data || {}, f = s.finance || {}, po = safe(() => SPAR_REQ.poInfo(s), null) || {}, chosen = (d.quotes || []).find(q => q.chosen) || {};
    const sups = list('suppliers').filter(x => x.status !== 'INACTIVE').map(x => [x.id, x.name]).sort((a, b) => String(a[1]).localeCompare(b[1]));
    openModal('Finance stage – ' + s.formNo, `<p class="small muted" style="margin-top:0">Finance department use only. Payments and payment documents are recorded with “Record payment” and “Payment documents”.</p><div class="fgrid">
      <div><label class="f" for="cfPo">Purchase order number</label><input class="inp" id="cfPo" value="${esc(f.poNumber || po.po || '')}"></div>
      <div><label class="f" for="cfPoDate">Purchase order date</label><input class="inp" type="date" id="cfPoDate" value="${esc(f.poDate || (po.issued ? String(po.issued).slice(0, 10) : ''))}"></div>
      <div><label class="f" for="cfVendor">Vendor</label><select class="inp" id="cfVendor"><option value="">${esc(chosen.supplier || 'Select…')}</option>${optHtml(sups, f.vendorId || chosen.supplierId)}</select></div>
      <div><label class="f" for="cfCat">CAPEX category <span class="req">*</span></label><select class="inp" id="cfCat"><option value="">Select…</option>${optHtml(CAT_OPTS, f.capexCategory || d.capexCategory || d.itemType)}</select></div>
      <div><label class="f" for="cfDepr">Depreciation rate (% a year) <span class="req">*</span></label><input class="inp" type="number" min="0" max="100" step="0.01" id="cfDepr" value="${esc(f.deprRate != null ? f.deprRate : d.deprRate || '')}"></div>
      <div><label class="f" for="cfPayMode">Payment method</label><select class="inp" id="cfPayMode">${optHtml([['', 'Select…'], ['CHEQUE', 'Cheque'], ['TRANSFER', 'Bank transfer'], ['LC', 'Letter of credit'], ['ADVANCE', 'Advance + balance']], f.payMode)}</select></div>
      <div class="full"><label class="f" for="cfPayInfo">Payment information</label><textarea class="inp" id="cfPayInfo" rows="2" placeholder="instalments, advance, retention, bank">${esc(f.payInfo || '')}</textarea></div></div>`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: o => {
        const cat = $('#cfCat', o).value, depr = $('#cfDepr', o).value;
        if (!cat || depr === '') { toast('Choose the CAPEX category and enter the depreciation rate.', 'err'); return false; }
        if (num(depr) < 0 || num(depr) > 100) { toast('The depreciation rate is a percentage between 0 and 100.', 'err'); return false; }
        const v = $('#cfVendor', o).value;
        s.finance = { poNumber: $('#cfPo', o).value.trim(), poDate: $('#cfPoDate', o).value, vendorId: v, vendorName: v ? nm('suppliers', v) : (chosen.supplier || ''), capexCategory: cat, deprRate: num(depr), payMode: $('#cfPayMode', o).value, payInfo: $('#cfPayInfo', o).value.trim(), by: CU.id, byName: CU.name, at: nowIso() };
        stamp(s); audit('CAPEX_FINANCE_SAVED', 'FormSubmission', s.id, `${s.formNo}: PO ${s.finance.poNumber || '—'}, category ${cat}, depreciation ${depr}%`, s.locationId);
        closeModal(o.id); commit('Finance stage saved.'); return false;
      } }], 'wide');
  }
  window.cxFinance = finDialog;

  /* ------------------------------------------------------------------ asset records from the CAPEX line items */
  function createAssets(id) {
    const s = byId('formSubmissions', id); if (!s) return;
    if (!hasPermission('ASSET_LIFECYCLE_MANAGE')) return toast('Asset records are created by the asset team (asset lifecycle permission).', 'err');
    if ((s.assetIds || []).length) return toast('Asset records were already created for ' + s.formNo + '.', 'warn');
    const d = s.data || {}, items = d.items || [], chosen = (d.quotes || []).find(q => q.chosen) || {}, f = s.finance || {};
    const types = safe(() => activeList('assetTypes'), list('assetTypes')).map(t => [t.id, t.name]).sort((a, b) => String(a[1]).localeCompare(b[1]));
    const guess = txt => { const t = String(txt || '').toLowerCase(), hit = types.find(([, n]) => t.includes(String(n).toLowerCase().split(' ')[0])); return hit ? hit[0] : ''; };
    const prefix = 'CPX' + String(s.formNo || '').replace(/\D/g, '') + '-';
    openModal('Create asset records – ' + s.formNo, `<p class="small muted" style="margin-top:0">One asset record per unit, in Asset Management, linked to this CAPEX: supplier, purchase order, cost, warranty and location are filled in. Untick lines that are not assets (services, installation).</p>
      <div style="overflow-x:auto"><table class="tbl" style="width:100%"><thead><tr><th></th><th>Line item</th><th>Asset type</th><th class="num">Units</th><th class="num">Unit cost (excl. VAT)</th><th>Tag prefix</th></tr></thead><tbody>
      ${items.map((r, i) => `<tr data-ai="${i}"><td><input type="checkbox" checked aria-label="Create assets for line ${i + 1}"></td><td>${esc(r.item || '')}</td><td><select class="inp" data-at aria-label="Asset type"><option value="">Select…</option>${optHtml(types, guess(r.item))}</select></td>
        <td><input class="inp" data-qty type="number" min="1" max="200" value="${esc(Math.max(1, Math.round(num(r.qty) || 1)))}" style="width:80px"></td><td><input class="inp" data-cost type="number" min="0" step="0.01" value="${esc(num(r.price) || num(r.amount))}" style="width:130px"></td>
        <td><input class="inp" data-pre value="${esc(prefix + (i + 1) + '-')}" style="width:150px"></td></tr>`).join('')}</tbody></table></div>
      <div class="fgrid" style="margin-top:8px"><div><label class="f" for="caLoc">Location</label><select class="inp" id="caLoc">${optHtml(safe(() => activeList('locations'), []).map(l => [l.id, l.name]), s.locationId)}</select></div>
      <div><label class="f" for="caSup">Supplier</label><select class="inp" id="caSup"><option value="">${esc(chosen.supplier || '—')}</option>${optHtml(list('suppliers').filter(x => x.status !== 'INACTIVE').map(x => [x.id, x.name]), f.vendorId || chosen.supplierId)}</select></div>
      <div><label class="f" for="caWar">Warranty end</label><input class="inp" type="date" id="caWar"></div><div><label class="f" for="caInv">Invoice number</label><input class="inp" id="caInv"></div></div>`, [{ label: 'Cancel' }, {
      label: 'Create asset records', cls: 'pri', onClick: o => {
        try {
          const rows = $$('tr[data-ai]', o).filter(tr => tr.querySelector('input[type=checkbox]').checked);
          if (!rows.length) throw new Error('Tick at least one line.');
          rows.forEach(tr => { if (!tr.querySelector('[data-at]').value) throw new Error('Choose the asset type of every ticked line.'); });
          const loc = $('#caLoc', o).value, sup = $('#caSup', o).value || chosen.supplierId || '', made = [];
          rows.forEach(tr => {
            const r = items[Number(tr.dataset.ai)], n = Math.max(1, Math.min(200, Math.round(num(tr.querySelector('[data-qty]').value) || 1)));
            const out = ACTIONS['asset.bulkCreate'].local({ count: n, tagPrefix: tr.querySelector('[data-pre]').value.trim() || prefix, startNo: 1, pad: 2, serials: '', stageId: Q.id('assetLifecycleStages', 'AVAILABLE'),
              template: { name: String(r.item || 'CAPEX item').slice(0, 120), typeId: tr.querySelector('[data-at]').value, assetClass: 'Fixed', locationId: loc, owningLocationId: loc, owningDepartmentId: s.departmentId || '', supplierId: sup,
                purchaseDate: f.poDate || today(), receivedDate: today(), acquisitionCost: num(tr.querySelector('[data-cost]').value), vatPct: num(d.items_vatRate), invoiceNumber: $('#caInv', o).value.trim(), purchaseOrder: f.poNumber || '',
                warrantyEnd: $('#caWar', o).value, currency: DB.settings.currency || 'LKR', condition: 'New', capexId: s.id, capexNo: s.formNo } });
            (out || []).forEach(a => made.push(a));
          });
          s.assetIds = made.map(a => a.id); s.links = (s.links || []).concat([{ type: 'ASSETS', id: s.id, no: made.length + ' assets', at: nowIso(), by: CU.id }]); stamp(s);
          audit('CAPEX_ASSETS_CREATED', 'FormSubmission', s.id, `${s.formNo}: ${made.length} asset record(s) – ${made.map(a => a.tag).join(', ')}`.slice(0, 480), s.locationId);
          closeModal(o.id); commit(`${made.length} asset record(s) created from ${s.formNo}.`);
        } catch (e) { toast(e.message, 'err'); }
        return false;
      } }], 'wide');
  }
  window.cxAssets = createAssets;
  function afterClose(s) {
    if (hasPermission('ASSET_LIFECYCLE_MANAGE')) return createAssets(s.id);
    const team = DB.users.filter(u => u.status === 'ACTIVE' && hasPermission('ASSET_LIFECYCLE_MANAGE', u.id) && !hasPermission('DATA_ADMIN', u.id)).map(u => u.id);
    X.notifyUsers(team, `Register assets: ${s.formNo}`, `${s.formNo} (${(s.data || {}).subject || 'CAPEX'}) is closed. Open it and create the asset records from its line items.`.slice(0, 400), { m: 'eforms', p: { id: s.id } }, 'FORM_TODO');
    toast('The asset team is asked to create the asset records.');
  }

  /* ------------------------------------------------------------------ the CAPEX panel on the request screen (approvers see it all) */
  const optLabel = (m, k, v) => { const f = (m.sections || []).flatMap(x => x.fields || []).find(x => x.k === k); const o = f && (f.opts || []).find(x => x[0] === v); return o ? o[1] : v || ''; };
  const BS = () => (window.SPAR_FX && SPAR_FX.BSTATUS) || {};
  function panel(s, m, act) {
    const d = s.data || {}, c = d.budget_check, parts = [], cats = (window.SPAR_FX && SPAR_FX.DOC_CATS) || [];
    if (d.budgeted === 'YES' && c) parts.push(`<div><b>Budget:</b> ${esc(d.budget_name || '')} · ${badge(...(BS()[c.status] || [c.status || '—']))}${d.budgetException ? ' ' + badge('Budget exception', 'red') : ''}
      <div class="small muted">Department ${esc(money(c.department))} · category ${esc(money(c.category))} · annual ${esc(money(c.allocated))} · utilised ${esc(money(c.utilised))} · approved ${esc(money(c.approved))} · remaining ${esc(money(c.remaining))} · requested ${esc(money(c.amount))} (checked ${esc(c.at || '')})</div>${d.budgetExceptionWhy ? `<div class="small">Justification: ${esc(d.budgetExceptionWhy)}</div>` : ''}</div>`);
    if (d.budgeted === 'NO') parts.push(`<div><b>Non-budgeted</b> ${badge('Budget exception', 'red')} – approval attached: ${(d.nbApproval || []).map(fileLink).join(' ') || '<span style="color:var(--red)">missing</span>'}</div>`);
    const qs = d.quotes || [];
    if (qs.length) parts.push(`<div style="margin-top:4px"><b>Quotations (${qs.length})</b>${qs.length < 3 ? ' ' + badge('Fewer than 3', 'amber') : ''}<table class="tbl" style="width:100%;margin-top:4px"><thead><tr><th>Supplier</th><th>Contact</th><th class="num">Amount</th><th>Quotation</th><th></th></tr></thead><tbody>${qs.map(q => `<tr${q.chosen ? ' style="font-weight:700"' : ''}><td>${esc(q.supplier || '')}</td><td>${esc(q.contact || '')}</td><td class="num">${esc(money(q.amount))}</td><td>${(q.fileIds || []).map(fileLink).join(' ') || '—'}</td><td>${[q.chosen ? 'Recommended' : '', num(q.amount) === num(d.quotes_lowest) && num(q.amount) ? 'Lowest' : ''].filter(Boolean).join(', ')}</td></tr>`).join('')}</tbody></table>
      ${d.quotes_why ? `<div class="small">Fewer than three quotations: ${esc(d.quotes_why)}</div>` : ''}${(d.quoteDocs || []).length ? `<div class="small">Comparison: ${(d.quoteDocs || []).map(fileLink).join(' ')}</div>` : ''}</div>`);
    if (s.recommenderUserId) {
      const r = s.recommendation, need = needRec(s);
      parts.push(`<div style="margin-top:4px"><b>Recommendation if not the lowest quotation</b> – authority: ${esc(userName(s.recommenderUserId))}${s.recommender && s.recommender.empNo ? ' (' + esc(s.recommender.empNo) + ', ' + esc(s.recommender.designation || '') + ')' : ''}
        ${r ? `<div class="small" style="white-space:pre-wrap;margin:2px 0">${esc(r.text)}</div><div class="small cx-sig">✓ Digitally signed by ${esc(r.name)} ${esc(r.empNo || '')}, ${esc(r.designation || '')} – ${esc(fdt(r.at))} · ${esc(r.signatureRef || '')}</div>`
          : need ? `<div class="small" style="color:var(--amber,#b26b00)">Needed – the recommended supplier is not the lowest. Approvals wait for it.</div>` : '<div class="small muted">Not needed – the recommended supplier is the lowest quotation.</div>'}</div>`);
      if (!r && need && s.status === 'PENDING' && s.recommenderUserId === CU.id) act('Write recommendation', () => recWrite(s.id), 'pri');
    }
    const docs = d.supportDocs || [];
    if (docs.length) parts.push(`<div style="margin-top:4px"><b>Supporting documents</b><div class="small">${docs.map(x => `${badge((cats.find(cc => cc[0] === x.cat) || [x.cat, x.cat])[1])} ${fileLink(x.fileId)}`).join('<br>')}</div></div>`);
    const f = s.finance;
    if (f) parts.push(`<div style="margin-top:4px"><b>Finance stage</b> – PO ${esc(f.poNumber || '—')}${f.poDate ? ' of ' + esc(fd(f.poDate)) : ''} · vendor ${esc(f.vendorName || '—')} · category ${esc(optLabel(m, 'capexCategory', f.capexCategory) || f.capexCategory)} · depreciation ${esc(f.deprRate)}% <span class="small muted">(${esc(f.byName || '')}, ${esc(fd(f.at))})</span>${f.payInfo ? `<div class="small">${esc(f.payInfo)}</div>` : ''}</div>`);
    if ((s.assetIds || []).length) parts.push(`<div style="margin-top:4px"><b>Asset records</b> <span class="small">${s.assetIds.map(id => { const a = Q.get('items', id); return a ? `<a href="#" onclick="event.preventDefault();closeAllModals();go('as-asset',{id:'${esc(id)}'})">${esc(a.tag)}</a>` : ''; }).join(', ')}</span></div>`);
    if (s.status === 'COMPLETED') {
      if (isFinance() && !(s.closure && s.closure.status === 'CLOSED')) act('Finance details', () => finDialog(s.id));
      if (hasPermission('ASSET_LIFECYCLE_MANAGE') && !(s.assetIds || []).length && (d.items || []).length) act('Create asset records', () => createAssets(s.id));
    }
    return parts.length ? `<div class="fset cx-panel" style="margin:0 0 8px"><legend>CAPEX</legend>${parts.join('')}</div>` : '';
  }
  const hookView = () => {
    if (!window.SPAR_REQ || SPAR_REQ.__cx) return; const base = SPAR_REQ.view;
    SPAR_REQ.view = function (s, m, act) { const html = base.apply(this, arguments); return is(s) ? safe(() => panel(s, m, act), '') + html : html; };
    SPAR_REQ.__cx = true;
  };
  hookView();

  /* ------------------------------------------------------------------ global search: CAPEX records */
  const words = q => String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const textOf = s => { const d = s.data || {}, m = defOf(s) || {};
    return ['capex', s.formNo, d.subject, optLabel(m, 'itemType', d.itemType), d.quotes_chosenSupplier, (d.quotes || []).map(q => q.supplier).join(' '), (d.items || []).map(r => r.item).join(' '), nm('departments', s.departmentId), nm('locations', s.locationId), userName(s.requesterId)].join(' ').toLowerCase(); };
  function searchCapex(q) { const ws = words(q).filter(w => w !== 'capex' || words(q).length === 1); return list('formSubmissions').filter(s => is(s) && s.status !== 'DRAFT' && ws.every(w => textOf(s).includes(w))); }
  if (typeof globalSearch === 'function') {
    const baseSearch = globalSearch;
    globalSearch = function (q) {
      baseSearch.apply(this, arguments);
      safe(() => {
        const box = $('#gsearchRes'), t = String(q || '').trim(); if (!box || t.length < 2) return;
        const hits = searchCapex(t).sort((a, b) => String(b.submittedAt || '').localeCompare(a.submittedAt || '')).slice(0, 5); if (!hits.length) return;
        const st = s => safe(() => D().FORM_ST[s.status][0], s.status);
        const html = hits.map(s => `<button onclick="$('#gsearchRes').classList.add('hidden');$('#gsearch').value='';formView('${esc(s.id)}')"><span class="badge" style="margin-right:6px">CAPEX</span><b>${esc(s.formNo)} ${esc(String((s.data || {}).subject || '').slice(0, 60))}</b> <span class="small muted">${esc(nm('departments', s.departmentId) || '')} · ${esc(st(s))} · ${esc(money((s.data || {}).items_total))}</span></button>`).join('');
        const empty = box.querySelector('.empty'); if (empty) empty.remove();
        const all = box.querySelector('.ux-all'); if (all) all.insertAdjacentHTML('beforebegin', html); else box.insertAdjacentHTML('beforeend', html);
        box.classList.remove('hidden');
      });
    };
  }

  /* ------------------------------------------------------------------ PDF: two pages in the company format */
  function pdf(s) {
    const m = defOf(s) || {}, d = s.data || {}, e = v => esc(v == null ? '' : String(v)), R = window.SPAR_REQ || {};
    const logo = new URL('img/spar-logo-print.jpg', location.href).href, steps = s.steps || [], c = d.budget_check, f = s.finance || {}, po = safe(() => R.poInfo(s), null) || {};
    const fin = safe(() => R.finalValue(s, m), num(d.items_gross || d.items_total)), paid = safe(() => R.paidOf(s), 0);
    const hod = steps.find(x => x.stageId === 'S1' || /head of department/i.test(x.name || '')) || {};
    const P = id => id ? person(id) : { name: '', empNo: '', designation: '' };
    const who = st => st.actedBy ? { name: st.actedByName || userName(st.actedBy), empNo: st.actedEmpNo || P(st.actedBy).empNo, designation: st.actedDesignation || P(st.actedBy).designation }
      : st.userId ? P(st.userId) : st.positionId && window.SPAR_POS ? (() => { const h = [...SPAR_POS.holders(st.positionId, SPAR_POS.ctxOf(s)).keys()][0]; return h ? Object.assign(P(h), { designation: (P(h).designation || '') + ' – ' + (st.positionName || '') }) : { name: st.positionName || '', empNo: '', designation: 'position' }; })() : { name: '—', empNo: '', designation: '' };
    const cell = (n, l, v, w) => `<td style="width:${w || 33}%"><span class="n">${n ? n + '.' : ''}</span> ${e(l)}<div class="v">${v}</div></td>`;
    const pm = (l, v) => `<tr><td>${e(l)}</td><td class="r">${e(money(v))}</td></tr>`;
    const items = d.items || [], shown = items.slice(0, 7);
    const qs = d.quotes || [], cats = (window.SPAR_FX && SPAR_FX.DOC_CATS) || [];
    const stLabel = st => st.state === 'APPROVED' ? 'Approved' : st.state === 'DONE' ? 'Done' : st.state === 'REJECTED' ? 'Rejected' : st.state === 'SKIPPED' ? 'Skipped' : (s.status === 'PENDING' && steps.indexOf(st) === (s.currentIndex || 0) ? 'Waiting' : 'Pending');
    const sigs = steps.filter(st => st.actedBy && st.state !== 'REJECTED').map(st => ({ role: st.name, w: who(st), at: st.actedDate, ref: st.signatureRef || safe(() => D().sigRef(s.formNo, st.stageId || st.name, st.actedBy, st.actedDate), '') }));
    if (s.recommendation) sigs.splice(Math.min(1, sigs.length), 0, { role: 'Recommendation authority', w: s.recommendation, at: s.recommendation.at, ref: s.recommendation.signatureRef });
    const appDocs = (m.sections || []).flatMap(x => x.fields || []).find(x => x.k === 'appDocs'), payDocs = [['CAPEX_FORM', 'Capex form'], ['QUOTES', 'Quotation comparison'], ['PROFORMA', 'Proforma invoice'], ['BANK_GUARANTEE', 'Bank guarantee'], ['WORKMEN', 'Workmen compensation cover'], ['LIABILITY', 'Public liability cover'], ['PO', 'Purchase order'], ['IPC', 'IPC(s)'], ['POD', 'Proof of delivery'], ['GRV', 'GRV / take-over certificates'], ['INVOICE', 'Final invoices'], ['WARRANTY', 'Warranty certificates'], ['RELEASE', 'Final payment release (CEO)'], ['OTHER', 'Other supporting documents']];
    const pdi = (s.paymentDocs || {}).items || [];
    let bal = fin; const pays = (s.payments || []).slice().sort((a, b) => String(a.voucherDate).localeCompare(b.voucherDate)).map(p => { bal -= num(p.amount); return [fd(p.voucherDate), p.ipcNo || '', money(p.amount), p.bank, p.ref, money(bal)]; });
    const genBy = safe(() => CU.name, ''), genAt = safe(() => fdt(nowIso()), '');
    const head = (pg) => `<header><img src="${e(logo)}" alt="SPAR"><div class="t"><b>CAPITAL EXPENDITURE AUTHORIZATION FORM</b><span>${e(DB.settings.orgName || 'SPAR Sri Lanka')} · Annexure 01</span></div><div class="d">${e(m.docNo || 'FIN-F-101')} · v${e(s.formVersion || m.version || '')}<br><b>${e(s.formNo || 'Draft')}</b><br>Page ${pg} of 2</div></header>`;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${e(s.formNo)} – CAPEX</title><style>
      @page{size:A4;margin:9mm 10mm 12mm}
      body{font:8pt/1.3 Arial,Helvetica,sans-serif;color:#111;margin:0}
      header{display:grid;grid-template-columns:150px 1fr 150px;align-items:center;border-bottom:2.5px solid #E4253A;padding-bottom:5px;margin-bottom:6px}
      header img{height:26px}header .t{text-align:center}header .t b{display:block;font-size:11pt;letter-spacing:.02em}header .t span{font-size:7.5pt;color:#444}header .d{text-align:right;font-size:7.5pt}
      h2{font-size:8.5pt;background:#00843D;color:#fff;margin:6px 0 0;padding:2px 6px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      table{width:100%;border-collapse:collapse}td,th{border:1px solid #333;padding:2px 4px;vertical-align:top;font-size:7.6pt}th{background:#eef2ef;text-align:left;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      .n{font-weight:700}.v{font-weight:700;font-size:8pt;margin-top:1px;white-space:pre-wrap}.r{text-align:right}.box{border:1px solid #333;padding:3px 5px;white-space:pre-wrap;min-height:22px}
      .two{display:grid;grid-template-columns:1fr 1fr;gap:6px;align-items:start}.page2{break-before:page;page-break-before:always}
      .sig{border:1px solid #333;padding:4px;font-size:7.4pt}.sig b{font-size:8pt}.ok{color:#00843D;font-weight:700}.bad{color:#B42318;font-weight:700}.muted{color:#555}
      footer{margin-top:6px;border-top:1px solid #999;padding-top:3px;font-size:7pt;color:#555;display:flex;justify-content:space-between}
    </style></head><body>
    ${head(1)}
    <table><tr>${cell(1, 'Reference no. (Finance)', e(f.ref || d.financeRef || s.formNo))}${cell(2, 'Application date', e(s.submittedAt ? fd(s.submittedAt) : ''))}${cell(3, 'Location', e(nm('locations', s.locationId)))}</tr>
      <tr>${cell(4, 'Department', e(nm('departments', s.departmentId)))}${cell(5, 'Originator', e(userName(s.requesterId)) + `<span class="muted"> ${e(P(s.requesterId).empNo)} · ${e(P(s.requesterId).designation)}</span>`)}${cell(6, 'Head of Department', e(who(hod).name || '') + (who(hod).empNo ? `<span class="muted"> ${e(who(hod).empNo)}</span>` : ''))}</tr></table>
    <h2>Request details and justification</h2>
    <table><tr>${cell(7, 'Capex item', e(d.subject), 50)}${cell(8, 'Type of capex item', e(optLabel(m, 'itemType', d.itemType)), 25)}${cell(11, 'New / replacement', e(optLabel(m, 'replacement', d.replacement)) + (d.replacesAsset_name ? ' – ' + e(d.replacesAsset_name) : ''), 25)}</tr>
      <tr>${cell(13, 'The capex will', e((d.reasonType || []).map(x => optLabel(m, 'reasonType', x)).join(', ')), 50)}${cell(15, 'Needed by', e(d.neededBy ? fd(d.neededBy) : ''), 25)}${cell(16, 'Payback (months)', e(d.payback || ''), 25)}</tr>
      <tr><td colspan="3"><span class="n">14.</span> Justification for capex<div class="v">${e(d.justification)}</div></td></tr></table>
    <h2>Budget information</h2>
    ${d.budgeted === 'YES' ? `<table><tr><td style="width:50%"><span class="n">9.</span> Budgeted – line ${e(d.budget_name || '')}<br><span class="n">10.</span> Budgeted value (excl. VAT): <b>${e(money(d.budgetedValue))}</b>
      <br>Status: <b class="${c && c.status === 'EXCEEDED' ? 'bad' : 'ok'}">${e(c ? (BS()[c.status] || [c.status])[0] : '—')}</b>${d.budgetException ? ' <b class="bad">· BUDGET EXCEPTION</b>' : ''}${d.budgetExceptionWhy ? `<div class="box" style="margin-top:2px">Justification: ${e(d.budgetExceptionWhy)}</div>` : ''}</td>
      <td style="padding:0"><table>${c ? pm('Department budget', c.department) + pm('Category budget', c.category) + pm('Annual budget (line)', c.allocated) + pm('Utilised', c.utilised) + pm('Approved / committed', c.approved) + pm('Remaining', c.remaining) + pm('Requested', c.amount) : '<tr><td>No budget check recorded</td></tr>'}</table></td></tr></table>`
      : `<table><tr><td><span class="n">9.</span> <b>Non-budgeted</b> – budget exception. Approval attached: ${e((d.nbApproval || []).map(fileName).join(', ') || 'none')}</td></tr></table>`}
    <h2>Competitive quotations</h2>
    <table><tr><th>#</th><th>Supplier and address</th><th>Contact</th><th class="r">Amount</th><th>Quotation file</th><th></th></tr>
      ${(qs.length ? qs : [{}, {}, {}]).map((q, i) => `<tr${q.chosen ? ' style="font-weight:700"' : ''}><td>${i + 1}</td><td>${e(q.supplier || '')}${q.address ? `<div class="muted" style="font-weight:400">${e(q.address)}</div>` : ''}</td><td>${e(q.contact || '')}</td><td class="r">${q.amount !== undefined && q.amount !== '' ? e(money(q.amount)) : ''}</td><td>${e((q.fileIds || []).map(fileName).join(', '))}</td><td>${[q.chosen ? 'RECOMMENDED' : '', num(q.amount) && num(q.amount) === num(d.quotes_lowest) ? 'lowest' : ''].filter(Boolean).join(', ')}</td></tr>`).join('')}</table>
    <div class="two" style="margin-top:3px"><div class="box"><span class="n">18.</span> Reasons why three quotations have not been obtained<br>${e(d.quotes_why || '')}</div>
      <div class="box"><span class="n">19.</span> Recommendation and justification if not the lowest quotation<br>${s.recommendation ? e(s.recommendation.text) + `<div class="muted">Digitally signed: ${e(s.recommendation.name)} ${e(s.recommendation.empNo || '')}, ${e(s.recommendation.designation || '')} – ${e(fdt(s.recommendation.at))}</div>` : needRec(s) ? `<span class="muted">Recommendation authority: ${e(userName(s.recommenderUserId))} – pending</span>` : '<span class="muted">Not required – the recommended supplier is the lowest.</span>'}</div></div>
    <h2>Final value for approval and payment terms</h2>
    <table><tr><th>Item / description</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Amount (excl. VAT)</th></tr>
      ${shown.map(r => `<tr><td>${e(r.item || '')}</td><td class="r">${e(r.qty || '')}</td><td class="r">${e(money(r.price))}</td><td class="r">${e(money(r.amount))}</td></tr>`).join('')}${items.length > shown.length ? `<tr><td colspan="4" class="muted">+ ${items.length - shown.length} more line(s) – see the CAPEX record</td></tr>` : ''}
      <tr><td colspan="3" class="r"><b>21. Total excluding VAT</b></td><td class="r"><b>${e(money(d.items_total))}</b></td></tr><tr><td colspan="3" class="r">VAT ${e(d.items_vatRate == null ? '' : d.items_vatRate)}%</td><td class="r">${e(money(d.items_vat))}</td></tr><tr><td colspan="3" class="r"><b>Total including VAT</b></td><td class="r"><b>${e(money(d.items_gross))}</b></td></tr>
      <tr><td colspan="4"><span class="n">22.</span> Payment terms and conditions: <b>${e(d.paymentTerms || '')}</b></td></tr></table>
    <h2>Approval flow</h2>
    <table><tr><th>#</th><th>Stage</th><th>Approver</th><th>Employee no.</th><th>Designation</th><th>Status</th><th>Date</th></tr>
      ${steps.map((st, i) => { const w = who(st); return `<tr><td>${i + 1}</td><td>${e(st.name)}</td><td>${e(w.name)}</td><td>${e(w.empNo)}</td><td>${e(w.designation)}</td><td>${e(stLabel(st))}</td><td>${e(st.actedDate ? fd(st.actedDate) : '')}</td></tr>`; }).join('') || '<tr><td colspan="7" class="muted">Not submitted yet</td></tr>'}</table>
    <footer><span>Generated ${e(genAt)} by ${e(genBy)} · SPAR Workplace</span><span>${e(s.formNo)} · page 1 of 2</span></footer>

    <div class="page2">${head(2)}
    <h2>Required documents</h2>
    <div class="two"><table><tr><th colspan="2">Application stage</th></tr>${(appDocs ? appDocs.opts : []).map(o => `<tr><td>${e(o[1])}</td><td style="width:22px;text-align:center">${(d.appDocs || []).includes(o[0]) ? '✓' : ''}</td></tr>`).join('')}
      ${(d.supportDocs || []).length ? `<tr><th colspan="2">Supporting documents on file</th></tr>${d.supportDocs.map(x => `<tr><td colspan="2">${e((cats.find(cc => cc[0] === x.cat) || [x.cat, x.cat])[1])}: ${e(fileName(x.fileId))}</td></tr>`).join('')}` : ''}</table>
      <table><tr><th colspan="4">Payment stage</th></tr>${payDocs.filter((_, i) => i % 2 === 0).map((o, i) => { const o2 = payDocs[i * 2 + 1]; return `<tr><td>${e(o[1])}</td><td style="width:16px;text-align:center">${pdi.includes(o[0]) ? '✓' : ''}</td><td>${o2 ? e(o2[1]) : ''}</td><td style="width:16px;text-align:center">${o2 && pdi.includes(o2[0]) ? '✓' : ''}</td></tr>`; }).join('')}
      <tr><td colspan="4" class="muted">Prepared by: ${e((s.paymentDocs || {}).preparedByName || '')}${(s.paymentDocs || {}).preparedAt ? ', ' + e(fd(s.paymentDocs.preparedAt)) : ''}</td></tr></table></div>
    <h2>Finance department use only</h2>
    <table><tr>${cell('', 'Reference no.', e(d.financeRef || ''))}${cell('', 'Budget line (confirmed)', e(d.budget_name || ''))}${cell('', 'Adequacy of funds', e(optLabel(m, 'funds', d.funds)))}</tr>
      <tr>${cell('', 'CAPEX category', e(optLabel(m, 'capexCategory', f.capexCategory || d.capexCategory)))}${cell('', 'Depreciation rate', e(f.deprRate != null ? f.deprRate + '% a year' : d.deprRate ? d.deprRate + '% a year' : ''))}${cell('', 'Vendor', e(f.vendorName || d.quotes_chosenSupplier || ''))}</tr>
      <tr>${cell('', 'PO request received', e(po.received ? fd(po.received) : ''))}${cell('', 'Purchase order number', e(f.poNumber || po.po || ''))}${cell('', 'Purchase order date', e(f.poDate ? fd(f.poDate) : po.issued ? fd(po.issued) : ''))}</tr>
      <tr><td colspan="3">Payment information: <b>${e([f.payMode, f.payInfo].filter(Boolean).join(' – '))}</b>${d.financeNote ? `<div>Finance comment: ${e(d.financeNote)}</div>` : ''}</td></tr></table>
    <h2>Payment control summary</h2>
    <table><tr><td>Final value including VAT <b>${e(money(fin))}</b></td><td>Paid <b>${e(money(paid))}</b></td><td>Balance <b>${e(money(fin - paid))}</b></td></tr></table>
    <table style="margin-top:-1px"><tr>${['Voucher date', 'IPC no.', 'Amount', 'Bank', 'Cheque / online ref.', 'Balance'].map(h => `<th>${h}</th>`).join('')}</tr>${(pays.length ? pays : [['', '', '', '', '', ''], ['', '', '', '', '', '']]).slice(-4).map(r => `<tr>${r.map((v, i) => `<td${i === 2 || i === 5 ? ' class="r"' : ''} style="height:11px">${e(v)}</td>`).join('')}</tr>`).join('')}${pays.length > 4 ? `<tr><td colspan="6" class="muted">The last 4 of ${pays.length} payments – all are on the CAPEX record.</td></tr>` : ''}</table>
    <h2>Approval history</h2>
    <table><tr><th>Stage</th><th>Decision</th><th>By</th><th>Date and time</th><th>Comment</th></tr>
      <tr><td>Submitted</td><td>Submitted</td><td>${e(userName(s.requesterId))}</td><td>${e(s.submittedAt ? fdt(s.submittedAt) : '')}</td><td></td></tr>
      ${s.recommendation ? `<tr><td>Recommendation</td><td>Recommended</td><td>${e(s.recommendation.name)}</td><td>${e(fdt(s.recommendation.at))}</td><td>${e(String(s.recommendation.text).slice(0, 90) + (String(s.recommendation.text).length > 90 ? '…' : ''))}</td></tr>` : ''}
      ${steps.filter(st => st.actedBy).map(st => `<tr><td>${e(st.name)}</td><td>${e(stLabel(st))}</td><td>${e(st.actedByName || userName(st.actedBy))}${st.actedVia ? ` <span class="muted">(${e(st.actedVia)})</span>` : ''}</td><td>${e(fdt(st.actedDate))}</td><td>${e(String(st.comment || '').slice(0, 90) + (String(st.comment || '').length > 90 ? '…' : ''))}</td></tr>`).join('')}
      ${s.closure ? `<tr><td>Closure</td><td>${s.closure.outcome === 'CANCELLED' ? 'Not going ahead' : 'Closed'}</td><td>${e(s.closure.closedByName || '')}</td><td>${e(fdt(s.closure.closedAt))}</td><td>${e(s.closure.outcome === 'CANCELLED' ? s.closure.note : 'Actual ' + money(s.closure.actualCost))}</td></tr>` : ''}</table>
    <h2>Digital signatures</h2>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:4px;margin-top:3px">${sigs.map(g => `<div class="sig"><div class="muted">${e(g.role)}</div><b>${e(g.w.name)}</b> ${e(g.w.empNo || '')}<div>${e(g.w.designation || '')}</div><div class="ok">✓ Digitally signed ${e(fdt(g.at))}</div><div class="muted">${e(g.ref || '')}</div></div>`).join('') || '<div class="muted">No signatures yet.</div>'}</div>
    <p class="muted" style="margin:4px 0 0">Approved electronically in SPAR Workplace. Each digital signature records the signer's name, employee number, designation, date and time and replaces a handwritten signature.</p>
    <footer><span>Generated ${e(genAt)} by ${e(genBy)} · SPAR Workplace</span><span>${e(s.formNo)} · page 2 of 2</span></footer></div>
    </body></html>`;
  }

  const css = document.createElement('style');
  css.textContent = `.cx-person{padding:4px 0}.cx-person+.cx-person{border-top:1px dashed var(--line)}.cx-sig{color:var(--green)}
  .cx-panel .tbl td,.cx-panel .tbl th{font-size:13px}`;
  document.head.appendChild(css);

  window.SPAR_CAPEX = { is, person, card, resolveAuto, recommenderFor, fillApprovers, validate, needRec, afterSubmit, afterClose, recWrite, finDialog, createAssets, searchCapex, pdf };
})();
