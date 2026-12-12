/* SPAR – Request approval workflows (Administration › Request Approval Workflows).
   The approval route of a request type (CAPEX, OPEX, recruitment …) can be set per department, and optionally per location,
   without changing the form: e.g. "IT department CAPEX": Head of Department (Head of IT) → Director – Commercial → Head of Finance → CEO.
   A workflow is a list of stages: an approval (by an approval position, the department head, the reporting manager, a named person
   or a role), or one of the form's own task stages (e.g. the Head of Finance filling in "Finance department use only").
   When a request is raised, the most specific active workflow for its request type is used: department and location, then department,
   then location, then "all departments"; with none, the form design's own stages are used.
   Every CAPEX is signed by the CEO: a CAPEX workflow must end with the CEO, and the CEO stage is added if a route ever lacks it.
   Records: requestWorkflows { id, name, formKey, departmentIds[], locationIds[], stages[], status, note }.
   Server: AccessRules (REQUEST_WORKFLOW_MANAGE or CONFIG_EDIT_ALL). Loaded after spar-reqtypes.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || !window.SPAR_FORMS) return;
  const F = window.SPAR_FORMS, X = window.SPARX || {};
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = k => (DB[k] || (DB[k] = []));
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur == null ? '' : cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  const WHO = { POSITION: 'An approval position', DEPT_HEAD: 'Head of the department', REPORTING_MANAGER: 'Reporting manager', USER: 'A named person', ROLE: 'Everyone with a role' };
  const isCapex = m => !!m && (m.ceoAlways || m.category === 'CAPEX');
  const CEO = 'POS-CEO';
  const hasCeo = stages => stages.some(x => x.assign && x.assign.type === 'POSITION' && x.assign.positionId === CEO);
  const canManage = () => hasPermission('REQUEST_WORKFLOW_MANAGE') || hasPermission('CONFIG_EDIT_ALL');

  /* ------------------------------------------------------------------ data */
  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) {
      d = base(d);
      safe(() => {
        if (!Array.isArray(d.requestWorkflows)) d.requestWorkflows = [];
        X.ensurePermission(d, 'REQUEST_WORKFLOW_MANAGE', 'Set up request approval workflows (per request type and department)', 'Administration');
        X.grantPermission(d, 'SYS_ADMIN', 'REQUEST_WORKFLOW_MANAGE');
        d.settings.seeds = d.settings.seeds || {};
        if (d.settings.seeds.reqwf1) return;
        const now = new Date().toISOString(), it = (d.departments || []).find(x => x.id === 'DEP-IT') || (d.departments || []).find(x => /^(it|information tech)/i.test(x.name || ''));
        if (it && !d.requestWorkflows.some(w => w.formKey === 'REQ_CAPEX' && (w.departmentIds || []).includes(it.id)))
          d.requestWorkflows.push({ id: 'RWF-CAPEX-IT', name: 'IT department CAPEX', formKey: 'REQ_CAPEX', departmentIds: [it.id], locationIds: [], status: 'ACTIVE',
            note: 'The Head of Department of IT is the Head of IT, so there is no separate IT recommendation stage.',
            stages: [{ id: 'W1', kind: 'APPROVAL', name: 'Head of Department (Head of IT)', assign: { type: 'DEPT_HEAD' }, allowChange: true, remindAfterHours: 24 },
              { id: 'W2', kind: 'APPROVAL', name: 'Director – Commercial', assign: { type: 'POSITION', positionId: 'POS-DIR_COMM' }, remindAfterHours: 24 },
              { id: 'S4', kind: 'FORM_TASK', name: 'Head of Finance (incl. adequacy of funds)', remindAfterHours: 24 },
              { id: 'W3', kind: 'APPROVAL', name: 'CEO', assign: { type: 'POSITION', positionId: CEO }, remindAfterHours: 24 }],
            createdBy: 'SYSTEM', createdDate: now, modifiedBy: 'SYSTEM', modifiedDate: now });
        d.settings.seeds.reqwf1 = now.slice(0, 10);
      });
      return d;
    };
  }

  /* ------------------------------------------------------------------ which stages a request uses */
  const designTasks = m => F.activeStages(m).filter(x => x.type === 'TASK');
  /** Stages of one workflow in the shape the forms engine uses. */
  function toStages(w, m) {
    const tasks = designTasks(m);
    return (w.stages || []).map(x => {
      if (x.kind === 'FORM_TASK') { const t = tasks.find(y => y.id === x.id); return t ? Object.assign({}, t, { name: x.name || t.name, remindAfterHours: x.remindAfterHours != null ? x.remindAfterHours : t.remindAfterHours, assign: x.assign && x.assign.type ? x.assign : t.assign }) : null; }
      return { id: x.id, name: x.name, type: 'APPROVAL', assign: x.assign || {}, allowChange: !!x.allowChange, cond: x.cond && x.cond.k ? x.cond : undefined, remindAfterHours: Number(x.remindAfterHours) || 0, escalateAfterHours: Number(x.escalateAfterHours) || 0, escalateToRoleId: x.escalateToRoleId || '', sections: [] };
    }).filter(Boolean);
  }
  /** Every CAPEX is signed by the CEO. */
  function withCeo(stages, m) {
    if (!isCapex(m) || hasCeo(stages)) return stages;
    const d = F.activeStages(m).find(x => x.assign && x.assign.positionId === CEO);
    return stages.concat([d ? Object.assign({}, d, { cond: undefined }) : { id: 'CEO', name: 'CEO', type: 'APPROVAL', assign: { type: 'POSITION', positionId: CEO }, remindAfterHours: 24, sections: [] }]);
  }
  function matchOf(formKey, dep, loc) {
    const score = w => { const ds = w.departmentIds || [], ls = w.locationIds || []; if (ds.length && !ds.includes(dep)) return -1; if (ls.length && !ls.includes(loc)) return -1; return (ds.length ? 2 : 0) + (ls.length ? 1 : 0); };
    return list('requestWorkflows').filter(w => w.status === 'ACTIVE' && w.formKey === formKey).map(w => ({ w, n: score(w) })).filter(x => x.n >= 0).sort((a, b) => b.n - a.n)[0];
  }
  function stagesFor(m, dep, loc) {
    const hit = m && matchOf(m.key, dep || '', loc || '');
    if (!hit) return { id: '', name: '', stages: withCeo(F.activeStages(m), m) };
    return { id: hit.w.id, name: hit.w.name, stages: withCeo(toStages(hit.w, m), m) };
  }

  /* ------------------------------------------------------------------ Administration › Request Approval Workflows */
  // reached from Administration › Workflows (one place for all approval workflows); kept as a route for the advanced editor
  MODULES.push({ k: 'req-workflows', l: 'Request Approval Workflows', i: 'swap', p: ['REQUEST_WORKFLOW_MANAGE', 'CONFIG_EDIT_ALL'], g: 'Administration', nav: false });
  if (typeof sortModules === 'function') sortModules();
  const forms = () => F.keys().map(k => F.def(k)).filter(m => m && F.activeStages(m).length).sort((a, b) => String(a.title).localeCompare(b.title));
  const whoText = a => !a || !a.type ? '—' : a.type === 'POSITION' ? nm('approvalPositions', a.positionId) : a.type === 'USER' ? userName(a.userId) : a.type === 'ROLE' ? nm('systemRoles', a.roleId) + ' (role)' : WHO[a.type] || a.type;
  const route = (w, m) => (m ? withCeo(toStages(w, m), m) : []).map(x => esc(x.name) + (x.cond && x.cond.k ? '*' : '')).join(' → ');
  const deptText = w => (w.departmentIds || []).length ? w.departmentIds.map(id => nm('departments', id)).join(', ') : 'All departments';
  const locText = w => (w.locationIds || []).length ? w.locationIds.map(id => nm('locations', id)).join(', ') : '';
  let FK = '';
  window.rwfForm = v => { FK = v; render(); };
  VIEWS['req-workflows'] = function () {
    const fs = forms(), mgr = canManage(), shown = fs.filter(m => !FK || m.key === FK);
    const rows = list('requestWorkflows').filter(w => !FK || w.formKey === FK).sort((a, b) => (a.status === 'ACTIVE' ? 0 : 1) - (b.status === 'ACTIVE' ? 0 : 1) || String(a.name).localeCompare(b.name));
    return pageHead('Request approval workflows', 'The approval route of each request type, per department (and location if needed). The most specific active workflow is used; with none, the form’s own route. Every CAPEX is signed by the CEO.',
      mgr ? `<button class="btn pri" onclick="rwfEdit()">${ic('plus')}New workflow</button>` : '') +
      `<div class="t-tools"><select class="inp" style="max-width:340px" aria-label="Request type" onchange="rwfForm(this.value)"><option value="">All request types</option>${opt(fs.map(m => [m.key, m.title]), FK)}</select></div>
      <div class="panel"><h3>Workflows</h3>${table([
        { h: 'Workflow', f: w => `<b>${esc(w.name)}</b>${w.note ? `<div class="small muted">${esc(w.note)}</div>` : ''}` },
        { h: 'Request type', f: w => esc((F.def(w.formKey) || {}).title || w.formKey) },
        { h: 'Applies to', f: w => esc(deptText(w)) + (locText(w) ? `<div class="small muted">${esc(locText(w))}</div>` : '') },
        { h: 'Approval route', f: w => route(w, F.def(w.formKey)) },
        { h: 'Status', f: w => badge(w.status === 'ACTIVE' ? 'In use' : 'Not used', w.status === 'ACTIVE' ? 'green' : '') },
        { h: '', f: w => mgr ? `<span style="display:inline-flex;gap:4px"><button class="btn sm" onclick="event.stopPropagation();rwfEdit('${w.id}')">Edit</button><button class="btn sm" onclick="event.stopPropagation();rwfEdit('${w.id}',true)">Copy</button></span>` : '' }],
        rows, { empty: 'No workflows yet – every request uses its form’s own route.', onRow: mgr ? w => `rwfEdit('${w.id}')` : null })}</div>
      <div class="panel"><h3>Default route of each request type (when no workflow matches)</h3>${table([
        { h: 'Request type', f: m => `<b>${esc(m.title)}</b><div class="small muted">${esc(m.docNo)}</div>` },
        { h: 'Route (from the form design)', f: m => withCeo(F.activeStages(m), m).map(x => esc(x.name) + (x.cond && x.cond.k ? '*' : '')).join(' → ') },
        { h: 'Workflows', f: m => list('requestWorkflows').filter(w => w.formKey === m.key && w.status === 'ACTIVE').map(w => esc(w.name)).join(', ') || '—' }], shown, { empty: 'No request types.', noTools: 1 })}
      <p class="small muted" style="padding:0 12px">* only for some requests (e.g. Head of IT only for IT equipment). Change the default route in Digital Forms › Design forms.</p></div>`;
  };

  /* ------------------------------------------------------------------ editor */
  let ED = null;
  const condKeys = m => (m.sections || []).flatMap(s => (s.fields || []).flatMap(f => f.t === 'table' ? [[f.k + '_total', f.l + ' – total']].concat(f.vat != null && f.vat !== '' ? [[f.k + '_gross', f.l + ' – incl. VAT']] : []) : f.t === 'quotes' ? [[f.k + '_chosen', f.l + ' – chosen amount']] : ['file'].includes(f.t) ? [] : [[f.k, f.l]]));
  const OPS = [['>', 'is more than'], ['>=', 'is at least'], ['<', 'is less than'], ['=', 'is'], ['!=', 'is not']];
  function stageRow(x, i, m) {
    const tasks = designTasks(m), a = x.assign || {}, c = x.cond || {};
    const positions = list('approvalPositions').filter(p => p.status === 'ACTIVE').map(p => [p.id, p.name]);
    const kindSel = `<select class="inp" aria-label="Stage kind" onchange="rwfSet(${i},'kind',this.value)">${opt([['APPROVAL', 'Approval']].concat(tasks.map(t => ['TASK:' + t.id, 'Form task: ' + t.name])), x.kind === 'FORM_TASK' ? 'TASK:' + x.id : 'APPROVAL')}</select>`;
    const who = x.kind === 'FORM_TASK' ? `<div class="small muted" style="margin-top:8px">${esc(whoText((tasks.find(t => t.id === x.id) || {}).assign))} – fills “${esc(((m.sections || []).filter(s => s.stage === x.id).map(s => s.title)).join(', '))}”</div>`
      : `<select class="inp" aria-label="Who approves" onchange="rwfSet(${i},'assign',{type:this.value})">${opt(Object.entries(WHO), a.type || 'POSITION')}</select>
        ${(a.type || 'POSITION') === 'POSITION' ? `<select class="inp" style="margin-top:4px" aria-label="Position" onchange="rwfSet(${i},'assign',{type:'POSITION',positionId:this.value})"><option value="">Select position…</option>${opt(positions, a.positionId)}</select>`
        : a.type === 'USER' ? `<select class="inp" style="margin-top:4px" aria-label="Person" onchange="rwfSet(${i},'assign',{type:'USER',userId:this.value})"><option value="">Select…</option>${opt(DB.users.filter(u => u.status === 'ACTIVE').map(u => [u.id, u.name]).sort((p, q) => p[1].localeCompare(q[1])), a.userId)}</select>`
        : a.type === 'ROLE' ? `<select class="inp" style="margin-top:4px" aria-label="Role" onchange="rwfSet(${i},'assign',{type:'ROLE',roleId:this.value})"><option value="">Select…</option>${opt(list('systemRoles').map(r => [r.id, r.name]), a.roleId)}</select>`
        : `<label class="chk" style="margin-top:4px"><input type="checkbox" ${x.allowChange ? 'checked' : ''} onchange="rwfSet(${i},'allowChange',this.checked)"> Requester may change the person</label>`}`;
    const cond = x.kind === 'FORM_TASK' ? '' : `<select class="inp" aria-label="Only when" onchange="rwfSet(${i},'cond',this.value?{k:this.value,op:'>',v:''}:null)"><option value="">Always</option>${opt(condKeys(m), c.k || '')}</select>
      ${c.k ? `<div style="display:flex;gap:4px;margin-top:4px"><select class="inp" aria-label="Condition" onchange="rwfSet(${i},'cond.op',this.value)">${opt(OPS, c.op || '>')}</select><input class="inp" aria-label="Value" value="${esc(c.v || '')}" placeholder="value" onchange="rwfSet(${i},'cond.v',this.value)"></div>` : ''}`;
    return `<tr><td style="width:24px">${i + 1}.</td><td><input class="inp" aria-label="Stage name" value="${esc(x.name || '')}" onchange="rwfSet(${i},'name',this.value)"><div style="margin-top:4px">${kindSel}</div></td><td>${who}</td><td>${cond}</td>
      <td style="width:90px"><input class="inp" type="number" min="0" aria-label="Remind after hours" value="${esc(x.remindAfterHours == null ? 24 : x.remindAfterHours)}" onchange="rwfSet(${i},'remindAfterHours',Number(this.value)||0)"></td>
      <td style="white-space:nowrap"><button type="button" class="btn sm" aria-label="Move up" onclick="rwfMove(${i},-1)">↑</button><button type="button" class="btn sm" aria-label="Move down" onclick="rwfMove(${i},1)">↓</button><button type="button" class="btn sm dan" aria-label="Remove stage" onclick="rwfDel(${i})">✕</button></td></tr>`;
  }
  function drawStages() {
    const box = document.getElementById('rwfStages'); if (!box || !ED) return;
    const m = F.def(ED.formKey);
    box.innerHTML = !m ? '<p class="small muted">Choose the request type first.</p>' : `<table class="tbl" style="width:100%"><thead><tr><th></th><th>Stage</th><th>Who acts</th><th>Only when</th><th>Remind after (h)</th><th></th></tr></thead><tbody>${ED.stages.map((x, i) => stageRow(x, i, m)).join('')}</tbody></table>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"><button type="button" class="btn sm" onclick="rwfAdd()">${ic('plus')}Add approval</button><button type="button" class="btn sm" onclick="rwfFromForm()">Start from the form’s route</button></div>
      ${isCapex(m) ? `<div class="alert ${hasCeo(toStages(ED, m)) ? 'info' : 'warn'}" style="margin-top:8px">Every CAPEX is signed by the CEO${hasCeo(toStages(ED, m)) ? '.' : ' – add a CEO stage (position CEO), otherwise it is added at the end automatically.'}</div>` : ''}`;
  }
  window.rwfSet = (i, k, v) => {
    const x = ED.stages[i];
    if (k === 'kind') { if (v === 'APPROVAL') { x.kind = 'APPROVAL'; x.id = nextId(); x.assign = { type: 'POSITION' }; } else { const t = designTasks(F.def(ED.formKey)).find(y => y.id === v.slice(5)); Object.assign(x, { kind: 'FORM_TASK', id: t.id, name: x.name || t.name, assign: undefined, cond: undefined }); } }
    else if (k === 'cond.op' || k === 'cond.v') x.cond = Object.assign({}, x.cond, { [k.slice(5)]: v });
    else x[k] = v;
    if (k !== 'name' && k !== 'remindAfterHours' && k !== 'cond.v') drawStages();
  };
  const nextId = () => { let n = 1; while (ED.stages.some(x => x.id === 'W' + n)) n++; return 'W' + n; };
  window.rwfAdd = () => { ED.stages.push({ id: nextId(), kind: 'APPROVAL', name: '', assign: { type: 'POSITION' }, remindAfterHours: 24 }); drawStages(); };
  window.rwfDel = i => { ED.stages.splice(i, 1); drawStages(); };
  window.rwfMove = (i, d) => { const j = i + d; if (j < 0 || j >= ED.stages.length) return; [ED.stages[i], ED.stages[j]] = [ED.stages[j], ED.stages[i]]; drawStages(); };
  window.rwfFromForm = () => { const m = F.def(ED.formKey); if (!m) return; ED.stages = F.activeStages(m).map(x => x.type === 'TASK' ? { id: x.id, kind: 'FORM_TASK', name: x.name, remindAfterHours: x.remindAfterHours } : { id: x.id, kind: 'APPROVAL', name: x.name, assign: JSON.parse(JSON.stringify(x.assign || {})), allowChange: !!x.allowChange, cond: x.cond ? Object.assign({}, x.cond) : undefined, remindAfterHours: x.remindAfterHours }); drawStages(); };
  window.rwfFormChange = v => { ED.formKey = v; ED.stages = []; if (v) rwfFromForm(); else drawStages(); };
  function problems(w) {
    const m = F.def(w.formKey), p = [];
    if (!w.name) p.push('Enter the name of the workflow.');
    if (!m) { p.push('Choose the request type.'); return p; }
    if (!w.stages.length) p.push('Add at least one stage.');
    w.stages.forEach((x, i) => {
      if (!x.name) p.push(`Stage ${i + 1} needs a name.`);
      const a = x.assign || {};
      if (x.kind !== 'FORM_TASK') { if (a.type === 'POSITION' && !a.positionId) p.push(`Stage ${i + 1}: choose the position.`); if (a.type === 'USER' && !a.userId) p.push(`Stage ${i + 1}: choose the person.`); if (a.type === 'ROLE' && !a.roleId) p.push(`Stage ${i + 1}: choose the role.`);
        if (x.cond && x.cond.k && x.cond.v === '') p.push(`Stage ${i + 1}: enter the value of “Only when”.`); }
    });
    designTasks(m).filter(t => (m.sections || []).some(s => s.stage === t.id && (s.fields || []).some(f => f.req))).forEach(t => { if (!w.stages.some(x => x.kind === 'FORM_TASK' && x.id === t.id)) p.push(`Include the form task “${t.name}” – it fills required parts of the form.`); });
    if (new Set(w.stages.map(x => x.id)).size !== w.stages.length) p.push('A form task is used twice.');
    if (isCapex(m) && !hasCeo(toStages(w, m))) p.push('Every CAPEX must be signed by the CEO – add a stage for the CEO position.');
    if (w.status === 'ACTIVE') { const same = list('requestWorkflows').find(o => o.id !== w.id && o.status === 'ACTIVE' && o.formKey === w.formKey && JSON.stringify((o.departmentIds || []).slice().sort()) === JSON.stringify(w.departmentIds.slice().sort()) && JSON.stringify((o.locationIds || []).slice().sort()) === JSON.stringify(w.locationIds.slice().sort()));
      if (same) p.push(`“${same.name}” already applies to the same request type and departments – change it, or set one of them to Not used.`); }
    return p;
  }
  window.rwfEdit = function (id, copy) {
    if (!canManage()) return toast('You cannot change request workflows.', 'err');
    const cur = id ? list('requestWorkflows').find(w => w.id === id) : null;
    ED = cur ? JSON.parse(JSON.stringify(cur)) : { id: '', name: '', formKey: FK || 'REQ_CAPEX', departmentIds: [], locationIds: [], stages: [], status: 'ACTIVE', note: '' };
    if (copy) { ED.id = ''; ED.name = ED.name + ' (copy)'; ED.status = 'INACTIVE'; }
    if (!cur && ED.formKey && F.def(ED.formKey)) rwfFromForm();
    const deps = list('departments').filter(x => x.status !== 'INACTIVE').map(x => [x.id, x.name]).sort((a, b) => a[1].localeCompare(b[1])), locs = list('locations').filter(x => x.status === 'ACTIVE').map(x => [x.id, x.name]).sort((a, b) => a[1].localeCompare(b[1]));
    const multi = (idp, arr, sel, lbl) => `<select class="inp" id="${idp}" multiple size="6" aria-label="${lbl}" data-nosearch>${opt(arr, '')}</select>`.replace(/<option value="([^"]*)" >/g, (s0, v) => `<option value="${v}" ${sel.includes(v) ? 'selected' : ''}>`);
    openModal((cur && !copy ? 'Edit' : 'New') + ' request approval workflow', `<div class="fgrid">
      <div><label class="f" for="rwfName">Name <span class="req">*</span></label><input class="inp" id="rwfName" value="${esc(ED.name)}" placeholder="e.g. IT department CAPEX"></div>
      <div><label class="f" for="rwfForm">Request type <span class="req">*</span></label><select class="inp" id="rwfForm" onchange="rwfFormChange(this.value)"><option value="">Select…</option>${opt(forms().map(m => [m.key, m.title]), ED.formKey)}</select></div>
      <div><label class="f" for="rwfDeps">Departments (none selected = all)</label>${multi('rwfDeps', deps, ED.departmentIds, 'Departments')}<div class="small muted">Hold Ctrl to choose several.</div></div>
      <div><label class="f" for="rwfLocs">Locations (none selected = all)</label>${multi('rwfLocs', locs, ED.locationIds, 'Locations')}</div>
      <div><label class="f" for="rwfStatus">Status</label><select class="inp" id="rwfStatus">${opt([['ACTIVE', 'In use'], ['INACTIVE', 'Not used']], ED.status)}</select></div>
      <div><label class="f" for="rwfNote">Note</label><input class="inp" id="rwfNote" value="${esc(ED.note || '')}"></div>
      <div class="full"><label class="f" for="rwfRec">Recommendation authority (CAPEX – recommendation and justification if not the lowest quotation)</label><select class="inp" id="rwfRec" style="max-width:420px"><option value="">Head of the department (e.g. Head of IT for IT)</option>${opt(list('approvalPositions').filter(p => p.status === 'ACTIVE').map(p => [p.id, p.name]).sort((a, b) => a[1].localeCompare(b[1])), (ED.recommender || {}).positionId || '')}</select><div class="small muted">This person fills in and signs that part of the CAPEX; nobody else can.</div></div>
      <div class="full"><label class="f">Approval stages, in order</label><div id="rwfStages"></div></div></div>`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: o => {
        try {
          Object.assign(ED, { name: $('#rwfName', o).value.trim(), formKey: $('#rwfForm', o).value, departmentIds: [...$('#rwfDeps', o).selectedOptions].map(x => x.value), locationIds: [...$('#rwfLocs', o).selectedOptions].map(x => x.value), status: $('#rwfStatus', o).value, note: $('#rwfNote', o).value.trim() });
          const rp = $('#rwfRec', o) ? $('#rwfRec', o).value : ''; ED.recommender = rp ? { type: 'POSITION', positionId: rp } : { type: 'DEPT_HEAD' };
          ED.stages.forEach(x => { if (x.cond && !x.cond.k) delete x.cond; });
          const pr = problems(ED); if (pr.length) throw new Error(pr.join(' '));
          let rec = ED.id && list('requestWorkflows').find(w => w.id === ED.id);
          if (rec) { Object.assign(rec, ED); stamp(rec); } else { rec = stamp(Object.assign({}, ED, { id: uid('RWF') }), true); list('requestWorkflows').push(rec); }
          audit('REQUEST_WORKFLOW_SAVED', 'RequestWorkflow', rec.id, `${rec.name}: ${toStages(rec, F.def(rec.formKey)).map(x => x.name).join(' → ')} (${deptText(rec)})`);
          closeModal(o.id); commit('Workflow saved – new requests use it.');
        } catch (e) { toast(e.message, 'err'); }
        return false;
      } }], 'wide');
    drawStages();
  };

  /* ------------------------------------------------------------------ one place for all approval workflows: Administration › Workflows
     The access-request workflow editor (spar-workflow.js) also lists the business request types; ticking them keeps a request
     workflow per request type (sourceWorkflowId = the workflow) with the same steps, for the chosen departments. */
  const bizForms = () => forms().filter(m => m.category || /^REQ_/.test(m.key));
  const linkedOf = wid => list('requestWorkflows').filter(r => wid && r.sourceWorkflowId === wid);
  function usageHtml(w) {
    const linked = linkedOf(w && w.id).filter(r => r.status === 'ACTIVE'), on = new Set(linked.map(r => r.formKey)), deps = (linked[0] || {}).departmentIds || [];
    const depOpts = list('departments').filter(x => x.status !== 'INACTIVE').map(x => [x.id, x.name]).sort((a, b) => a[1].localeCompare(b[1]));
    return `<div class="full" style="border-top:1px solid var(--line);padding-top:8px"><span class="f">Business requests (raised in the Request Catalogue)</span>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:0 12px">${bizForms().map(m => `<label class="chk"><input type="checkbox" name="wfBr" value="${esc(m.key)}" ${on.has(m.key) ? 'checked' : ''}> ${esc(m.title)}</label>`).join('')}</div>
      <label class="f" for="wfBrDeps" style="margin-top:6px">For these departments (none selected = all departments)</label>
      <select class="inp" id="wfBrDeps" multiple size="5" data-nosearch aria-label="Departments">${depOpts.map(([v, l]) => `<option value="${esc(v)}" ${deps.includes(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <div class="help">Hold Ctrl to choose several. The form’s own tasks (e.g. Head of Finance – Finance department use only) are added before the CEO, and every CAPEX is signed by the CEO – added at the end if you leave it out. Different departments can have different workflows: make one workflow per department (e.g. IT, Development).</div></div>`;
  }
  const readUsage = o => ({ forms: $$('input[name=wfBr]:checked', o).map(x => x.value), deps: [...(($('#wfBrDeps', o) || {}).selectedOptions || [])].map(x => x.value) });
  const assignOf = s => s.approverType === 'POSITION' ? { type: 'POSITION', positionId: s.positionId } : s.approverType === 'ROLE' ? { type: 'ROLE', roleId: s.roleId } : { type: s.approverType };
  function stagesFromSteps(steps, m) {
    const st = steps.map((s, i) => ({ id: 'W' + (i + 1), kind: 'APPROVAL', name: s.name.trim(), assign: assignOf(s), allowChange: s.approverType === 'DEPT_HEAD' || s.approverType === 'REPORTING_MANAGER',
      remindAfterHours: Number(s.remindAfterHours) || 0, escalateAfterHours: Number(s.escalateAfterHours) || 0, escalateToRoleId: s.escalateToRoleId || '' }));
    // the form's own tasks that fill required parts (e.g. Finance department use only) go before the CEO, else at the end
    designTasks(m).filter(t => (m.sections || []).some(x => x.stage === t.id)).forEach(t => {
      const at = st.findIndex(x => x.assign && x.assign.positionId === CEO);
      st.splice(at < 0 ? st.length : at, 0, { id: t.id, kind: 'FORM_TASK', name: t.name, remindAfterHours: t.remindAfterHours || 24 });
    });
    if (isCapex(m) && !st.some(x => x.assign && x.assign.positionId === CEO)) st.push({ id: 'W' + (steps.length + 1), kind: 'APPROVAL', name: 'CEO', assign: { type: 'POSITION', positionId: CEO }, remindAfterHours: 24 });
    return st;
  }
  function check(wid, name, steps, biz) {
    if (!biz.forms.length) return;
    if (!steps.length) throw new Error('Add the approval steps for the business requests.');
    biz.forms.forEach(k => {
      const m = F.def(k); if (!m) throw new Error('Request type ' + k + ' was not found.');
      const same = list('requestWorkflows').find(o => o.status === 'ACTIVE' && o.formKey === k && (!wid || o.sourceWorkflowId !== wid) && JSON.stringify((o.departmentIds || []).slice().sort()) === JSON.stringify(biz.deps.slice().sort()) && !(o.locationIds || []).length);
      if (same) throw new Error(`“${same.name}” already sets the approval of ${m.title} for the same departments – choose other departments, or set that one to Not used.`);
    });
  }
  function sync(wf, steps, biz) {
    const now = linkedOf(wf.id);
    biz.forms.forEach(k => {
      const m = F.def(k); let r = now.find(x => x.formKey === k);
      const data = { name: wf.name, formKey: k, departmentIds: biz.deps, locationIds: [], stages: stagesFromSteps(steps, m), status: wf.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE', note: wf.description || '', sourceWorkflowId: wf.id };
      if (r) { Object.assign(r, data); stamp(r); } else { r = stamp(Object.assign({ id: uid('RWF') }, data), true); list('requestWorkflows').push(r); }
    });
    now.filter(r => !biz.forms.includes(r.formKey) && r.status === 'ACTIVE').forEach(r => { r.status = 'INACTIVE'; stamp(r); });
  }
  // "Used by" on the Workflows cards
  window.SPAR_WF_USAGE = wid => linkedOf(wid).filter(r => r.status === 'ACTIVE').map(r => 'Business request: ' + ((F.def(r.formKey) || {}).title || r.formKey) + ' – ' + deptText(r) + ' (route: ' + withCeo(toStages(r, F.def(r.formKey)), F.def(r.formKey)).map(x => x.name).join(' → ') + ')');
  /** Business workflows made with conditions (advanced editor) – listed on the Workflows page too. */
  function listHtml() {
    const rows = list('requestWorkflows').filter(r => !r.sourceWorkflowId);
    return `<div class="panel"><h3><span>Business request workflows with conditions</span>${canManage() ? `<span><button class="btn sm" onclick="rwfEdit()">${ic('plus')}New with conditions</button></span>` : ''}</h3>
      <div class="pb small muted" style="padding-bottom:0">For routes that need “only when …” stages (e.g. Head of IT only for IT items) or form tasks in a special place. Simple routes can be made with New workflow above.</div>${table([
      { h: 'Workflow', f: w => `<b>${esc(w.name)}</b>${w.note ? `<div class="small muted">${esc(w.note)}</div>` : ''}` },
      { h: 'Request type', f: w => esc((F.def(w.formKey) || {}).title || w.formKey) }, { h: 'Departments', f: w => esc(deptText(w)) + (locText(w) ? `<div class="small muted">${esc(locText(w))}</div>` : '') },
      { h: 'Approval route', f: w => route(w, F.def(w.formKey)) }, { h: 'Status', f: w => badge(w.status === 'ACTIVE' ? 'In use' : 'Not used', w.status === 'ACTIVE' ? 'green' : '') }],
      rows, { empty: 'None.', noTools: 1, onRow: canManage() ? w => `rwfEdit('${w.id}')` : null })}</div>`;
  }

  window.SPAR_WF = { stagesFor, matchOf, withCeo, usageHtml, readUsage, check, sync, listHtml };
})();
