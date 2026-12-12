/* =====================================================================
   SPAR Workplace – form designer (Digital Forms › Design forms)
   System administrators change any digital form without coding: form
   details, sections, fields (add / remove / reorder, type, required,
   options, auto-fill from the employee or asset, show only when…), the
   declaration, and the workflow stages (approvals and tasks, who acts,
   reminders and escalation). Changes are kept as a draft until
   published as a new version; earlier versions are kept so records
   always print with the fields they were filled in with.
   Server rule: Security/AccessRules.cs (formDefinitions – FORM_DESIGN).
   ===================================================================== */
'use strict';
(function () {
  const F = window.SPAR_FORMS, U = window.SPAR_FORMS_UI;
  const list = k => (DB[k] || (DB[k] = []));
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur == null ? '' : cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  const TYPES = [['text', 'Text'], ['date', 'Date (calendar)'], ['tel', 'Phone number'], ['textarea', 'Long text'], ['radio', 'Choose one'], ['checks', 'Tick boxes (several)'], ['check', 'Single tick box'], ['user', 'Person (system user)']].concat(window.SPAR_FX ? window.SPAR_FX.TYPES : []);
  const SRC = [['', '— none —'], ['employeeId', 'Employee ID'], ['fullName', 'Full name'], ['firstName', 'First name'], ['lastName', 'Last name'], ['joinDate', 'Date joined'], ['company', 'Company'], ['designation', 'Designation'],
    ['department', 'Department'], ['location', 'Location'], ['deptLoc', 'Department / location'], ['mobile', 'Personal mobile number'], ['officeMobile', 'Office mobile number'], ['officeEmail', 'Office email address'], ['asset.tag', 'Asset code'], ['asset.model', 'Asset model'], ['asset.serial', 'Asset serial / IMEI'], ['asset.type', 'Asset type'],
    ['sim.number', 'SIM mobile number'], ['sim.iccid', 'SIM number (ICCID)'], ['sim.provider', 'SIM provider'], ['sim.plan', 'SIM package']];
  const DEFAULTS = [['', '— none —'], ['today', 'Today'], ['me', 'The signed-in user']];
  const PERMS = [['FORM_SUBMIT', 'Everyone who may submit forms'], ['FORM_PROCESS', 'IT staff (process forms)'], ['FORM_APPROVE', 'Approvers'], ['DOC_MANAGE', 'Document controllers']];
  let FD = null; // { key, d: working copy, dirty }

  const keyOk = k => /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(k);
  const slug = s => String(s || '').normalize('NFKD').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean).map((w, i) => i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase()).join('').slice(0, 30);
  const bump = v => { const m = String(v || '1.0').match(/^(\d+)\.(\d+)$/); return m ? m[1] + '.' + (+m[2] + 1) : '1.0'; };
  function load(key) {
    const rec = F.recOf(key);
    FD = { key, d: F.clone(rec && rec.draft ? rec.draft : F.def(key)), dirty: !!(rec && rec.draft) };
    FD.d.sections = FD.d.sections || []; FD.d.stages = FD.d.stages || [];
    // the section filled at each task is shown on the section; keep both in step
    FD.d.stages.forEach(st => (st.sections || []).forEach(id => { const s = FD.d.sections.find(x => x.id === id); if (s && !s.stage) s.stage = st.id; }));
  }
  const at = path => path.split('.').reduce((o, k) => o == null ? o : o[/^\d+$/.test(k) ? +k : k], FD.d);
  function setPath(path, v) { const ks = path.split('.'), last = ks.pop(); const o = ks.length ? at(ks.join('.')) : FD.d; o[/^\d+$/.test(last) ? +last : last] = v; FD.dirty = true; }
  const re = () => render();

  window.SPAR_FORM_DESIGNER = function () {
    const key = ROUTE.p.k;
    if (!key) return designList();
    if (!F.def(key) && !(F.recOf(key) && F.recOf(key).draft)) return '<div class="alert err">Form not found.</div>';
    if (!FD || FD.key !== key) load(key);
    return designEditor();
  };
  function designList() {
    return `<div class="actions" style="margin-bottom:8px"><button class="btn pri" onclick="fdNewForm()">${ic('plus')}New form</button><button class="btn" onclick="go('eforms',{t:'heads'})">Department heads</button></div>
      <div class="panel">${table([{ h: 'Form', f: k => { const m = F.def(k) || (F.recOf(k) || {}).draft || {}; return `<b>${esc(m.title || k)}</b> <span class="small muted mono">${esc(m.docNo || '')}</span><div class="small muted">${esc(m.purpose || '')}</div>`; } },
        { h: 'Version', f: k => 'v' + esc((F.def(k) || {}).version || '—') }, { h: 'Fields', num: 1, f: k => ((F.def(k) || {}).sections || []).reduce((n, s) => n + (s.fields || []).length, 0) },
        { h: 'Workflow', f: k => { const st = F.activeStages(F.def(k) || {}); return st.length ? `<span class="small">${st.map(x => esc(x.name)).join(' → ')}</span>` : '<span class="small muted">No approval</span>'; } },
        { h: 'Status', f: k => [F.isCustomised(k) ? badge('Changed by SPAR', 'blue') : F.STANDARD[k] ? badge('Standard', '') : '', F.recOf(k) && F.recOf(k).draft ? badge('Unpublished draft', 'amber') : ''].join(' ') }],
        F.keys().concat(list('formDefinitions').filter(r => r.status === 'ACTIVE' && !r.def && r.draft).map(r => r.key)), { onRow: k => `go('eforms',{t:'design',k:'${k}'})`, noTools: 1 })}
      <div class="pb"><p class="small muted" style="margin:0">Click a form to change its fields, sections and workflow. Changes are saved as a draft and only used after you publish them as a new version; records already filled in keep their version.</p></div></div>`;
  }
  function designEditor() {
    const d = FD.d, rec = F.recOf(FD.key), pub = F.def(FD.key);
    const secOpts = [['', 'When the form is started']].concat(d.stages.filter(s => s.type === 'TASK').map(s => [s.id, 'At task: ' + s.name]));
    const fieldKeys = d.sections.flatMap(s => (s.fields || []).map(f => [f.k, f.l || f.k]));
    const roles = activeList('systemRoles').map(r => [r.id, r.name]), users = DB.users.filter(u => u.status === 'ACTIVE').map(u => [u.id, u.name]).sort((a, b) => a[1].localeCompare(b[1]));
    const inp = (path, v, attrs) => `<input class="inp" value="${esc(v == null ? '' : v)}" onchange="fdSet('${path}',this.value)" ${attrs || ''}>`;
    const head = `<div class="actions" style="margin-bottom:8px;flex-wrap:wrap;justify-content:flex-start">
      <button class="btn" onclick="fdBack()">← All forms</button><button class="btn" onclick="fdPreview()">Preview / print</button>
      <button class="btn" onclick="fdSaveDraft()">Save draft</button><button class="btn pri" onclick="fdPublish()">Publish as new version</button>
      ${FD.dirty || (rec && rec.draft) ? `<button class="btn dan" onclick="fdDiscard()">Discard changes</button>` : ''}${F.STANDARD[FD.key] ? `<button class="btn" onclick="fdReset()">Load the SPAR standard design</button>` : ''}
      <span class="small muted" style="align-self:center">Published: v${esc(pub ? pub.version : '—')}${FD.dirty ? ' · ' + badge('unsaved changes', 'amber') : rec && rec.draft ? ' · ' + badge('draft saved', 'amber') : ''}</span></div>`;
    const details = `<div class="panel"><h3>Form details</h3><div class="pb"><div class="fgrid">
      <div><label class="f">Document number</label>${inp('docNo', d.docNo)}</div><div><label class="f">Title</label>${inp('title', d.title)}</div>
      <div><label class="f">Form number prefix (e.g. ITR → ITR-00012)</label>${inp('prefix', d.prefix, 'maxlength="6"')}</div><div><label class="f">Classification</label><select class="inp" onchange="fdSet('classification',this.value)">${opt([['Public', 'Public'], ['Internal', 'Internal'], ['Confidential', 'Confidential'], ['Restricted', 'Restricted']], d.classification)}</select></div>
      ${window.SPAR_FX ? `<div><label class="f">Request category (Request Catalogue)</label><select class="inp" onchange="fdSet('category',this.value)">${opt(window.SPAR_FX.CATEGORIES, d.category || '')}</select></div>` : ''}
      ${window.SPAR_REQ ? window.SPAR_REQ.designer(d) : ''}
      <div><label class="f">Owner</label>${inp('owner', d.owner)}</div><div><label class="f">Who can start it</label><select class="inp" onchange="fdSet('startPerm',this.value)">${opt(PERMS, d.startPerm)}</select></div>
      <div class="full"><label class="f">Purpose / instructions (printed under the title)</label><textarea class="inp" onchange="fdSet('purpose',this.value)">${esc(d.purpose || '')}</textarea></div>
      <div><label class="chk"><input type="checkbox" ${d.employee ? 'checked' : ''} onchange="fdSet('employee',this.checked)"> Choose the employee (fills employee fields)</label></div>
      <div><label class="f">Choose from the asset register</label><select class="inp" onchange="fdSet('asset',this.value)">${opt([['', 'No'], ['IT', 'IT asset'], ['PHONE', 'Mobile phone (+ SIM)'], ['SIM', 'SIM card']], d.asset || '')}</select></div>
      <div class="full"><label class="chk"><input type="checkbox" ${d.receipt ? 'checked' : ''} onchange="fdSet('receipt',this.checked);fdRe()"> The receiver confirms receipt and signs (issued by / received by)</label></div>
      ${d.receipt || (d.declaration || []).length ? `<div><label class="f">Declaration heading</label>${inp('declarationTitle', d.declarationTitle)}</div>
      <div class="full"><label class="f">Declaration / conditions – one point per line ({name} = employee’s name)</label><textarea class="inp" style="min-height:110px" onchange="fdLines('declaration',this.value)">${esc((d.declaration || []).join('\n'))}</textarea></div>` : ''}
      <div class="full"><label class="f">Note printed at the end (optional)</label>${inp('note', d.note)}</div></div></div></div>`;
    const sections = d.sections.map((s, si) => `<div class="panel"><h3 style="flex-wrap:wrap;gap:6px"><span style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">Section <input class="inp" style="width:56px" value="${esc(s.id)}" onchange="fdSet('sections.${si}.id',this.value.trim().toUpperCase())" aria-label="Section letter">
        <input class="inp" style="min-width:220px" value="${esc(s.title)}" onchange="fdSet('sections.${si}.title',this.value)" aria-label="Section title">
        <select class="inp" style="max-width:260px" onchange="fdSet('sections.${si}.stage',this.value)" aria-label="Filled in">${opt(secOpts, s.stage || '')}</select></span>
        <span><button class="btn sm" title="Move up" onclick="fdMove('sections',${si},-1)">↑</button><button class="btn sm" title="Move down" onclick="fdMove('sections',${si},1)">↓</button><button class="btn sm dan" onclick="fdDel('sections',${si})">Remove section</button></span></h3>
      <div class="pb">${(s.fields || []).map((f, fi) => fieldRow(si, fi, f, fieldKeys)).join('')}<button class="btn sm" onclick="fdAddField(${si})">${ic('plus')}Add field</button></div></div>`).join('');
    const stages = `<div class="panel"><h3><span>Workflow after the form is submitted</span><span><button class="btn sm" onclick="fdAddStage()">${ic('plus')}Add stage</button></span></h3><div class="pb">
      <p class="small muted" style="margin-top:0">Stages run in this order. An <b>approval</b> is approved or rejected; a <b>task</b> is done by the person / team and fills in the sections set to “At task …”. No stages = the form is completed when submitted (or when the receiver confirms).</p>
      ${d.stages.map((st, i) => { const a = st.assign || {};
        return `<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin-bottom:8px;${st.enabled === false ? 'opacity:.6' : ''}"><div class="fgrid">
        <div><label class="f">${i + 1}. Stage name</label><input class="inp" value="${esc(st.name)}" onchange="fdSet('stages.${i}.name',this.value)"></div>
        <div><label class="f">Type</label><select class="inp" onchange="fdSet('stages.${i}.type',this.value);fdRe()">${opt([['APPROVAL', 'Approval'], ['TASK', 'Task (fills sections)']], st.type)}</select></div>
        <div><label class="f">Who acts</label><select class="inp" onchange="fdSet('stages.${i}.assign',{type:this.value});fdRe()">${opt(Object.entries(U.ASSIGN), a.type)}</select></div>
        <div>${a.type === 'ROLE' ? `<label class="f">Role</label><select class="inp" onchange="fdSet('stages.${i}.assign.roleId',this.value)"><option value="">Select…</option>${opt(roles, a.roleId)}</select>`
          : a.type === 'PERM' ? `<label class="f">Permission</label><select class="inp" onchange="fdSet('stages.${i}.assign.perm',this.value)">${opt(PERMS.concat([['HELPDESK_ASSIGN', 'Helpdesk dispatchers']]), a.perm)}</select>`
          : a.type === 'USER' ? `<label class="f">Person</label><select class="inp" onchange="fdSet('stages.${i}.assign.userId',this.value)"><option value="">Select…</option>${opt(users, a.userId)}</select>`
          : a.type === 'POSITION' ? `<label class="f">Position</label><select class="inp" onchange="fdSet('stages.${i}.assign.positionId',this.value)"><option value="">Select…</option>${opt((window.SPAR_POS ? window.SPAR_POS.list() : []).map(p => [p.id, p.name]), a.positionId)}</select><div class="small muted">Worked out from People when the form reaches this stage</div>`
          : a.type === 'IT_HEAD' ? `<label class="f">If no IT head is set</label><select class="inp" onchange="fdSet('stages.${i}.assign.roleId',this.value)">${opt(roles, a.roleId || 'ROL-IT_ADMIN')}</select>`
          : `<label class="chk" style="margin-top:22px"><input type="checkbox" ${st.allowChange ? 'checked' : ''} onchange="fdSet('stages.${i}.allowChange',this.checked)"> Requester may change the person</label>`}</div>
        <div><label class="f">Remind after (hours, 0 = never)</label><input class="inp" type="number" min="0" value="${esc(st.remindAfterHours || 0)}" onchange="fdSet('stages.${i}.remindAfterHours',Number(this.value)||0)"></div>
        <div><label class="f">Escalate after (hours, 0 = never)</label><input class="inp" type="number" min="0" value="${esc(st.escalateAfterHours || 0)}" onchange="fdSet('stages.${i}.escalateAfterHours',Number(this.value)||0)"></div>
        <div><label class="f">Escalate to role</label><select class="inp" onchange="fdSet('stages.${i}.escalateToRoleId',this.value)"><option value="">—</option>${opt(roles, st.escalateToRoleId)}</select></div>
        <div style="display:flex;gap:4px;align-items:flex-end;flex-wrap:wrap"><label class="chk"><input type="checkbox" ${st.enabled !== false ? 'checked' : ''} onchange="fdSet('stages.${i}.enabled',this.checked);fdRe()"> In use</label>
          <button class="btn sm" onclick="fdMove('stages',${i},-1)">↑</button><button class="btn sm" onclick="fdMove('stages',${i},1)">↓</button><button class="btn sm dan" onclick="fdDel('stages',${i})">Remove</button></div>
        ${window.SPAR_FX ? window.SPAR_FX.condUi(i, st, d) : ''}
        ${st.type === 'TASK' ? `<div class="full small muted">Fills: ${d.sections.filter(x => x.stage === st.id).map(x => esc(x.id + '. ' + x.title)).join(', ') || 'no section yet – set a section to “At task: ' + esc(st.name) + '”'}</div>` : ''}</div></div>`; }).join('')}</div></div>`;
    return head + details + sections + `<div class="actions" style="margin:0 0 12px;justify-content:flex-start"><button class="btn" onclick="fdAddSection()">${ic('plus')}Add section</button></div>` + stages + head;
  }
  function fieldRow(si, fi, f, fieldKeys) {
    const p = `sections.${si}.fields.${fi}`, choice = f.t === 'radio' || f.t === 'checks';
    return `<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin-bottom:8px"><div class="fgrid">
      <div><label class="f">Label</label><input class="inp" value="${esc(f.l)}" onchange="fdLabel(${si},${fi},this.value)"></div>
      <div><label class="f">Type</label><select class="inp" onchange="fdSet('${p}.t',this.value==='text'?undefined:this.value);fdRe()">${opt(TYPES, f.t || 'text')}</select></div>
      <div><label class="f">Fill automatically from</label><select class="inp" onchange="fdSet('${p}.src',this.value)">${opt(SRC, f.src || '')}</select></div>
      <div><label class="f">Default value</label><select class="inp" onchange="fdSet('${p}.def',this.value)">${opt(DEFAULTS, f.def || '')}</select></div>
      <div><label class="f">Show only when</label><div style="display:flex;gap:4px"><select class="inp" onchange="fdShow(${si},${fi},'k',this.value)"><option value="">Always shown</option>${opt(fieldKeys.filter(x => x[0] !== f.k), (f.showIf || {}).k || '')}</select>
        ${(f.showIf || {}).k ? `<input class="inp" style="max-width:120px" placeholder="has value" value="${esc((f.showIf || {}).v || '')}" onchange="fdShow(${si},${fi},'v',this.value)" title="The code of the option, e.g. DOOR">` : ''}</div></div>
      <div><label class="f">Data key</label><input class="inp mono" value="${esc(f.k)}" onchange="fdSet('${p}.k',this.value.trim())" title="Internal name – do not change once forms have been filled in"></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end"><label class="chk"><input type="checkbox" ${f.req ? 'checked' : ''} onchange="fdSet('${p}.req',this.checked?1:0)"> Required</label>
        <label class="chk"><input type="checkbox" ${f.w === 'full' ? 'checked' : ''} onchange="fdSet('${p}.w',this.checked?'full':'')"> Full width</label>
        ${f.t === 'checks' ? `<label class="chk"><input type="checkbox" ${f.cols === 1 ? 'checked' : ''} onchange="fdSet('${p}.cols',this.checked?1:0)"> One per line (checklist)</label>` : ''}</div>
      <div style="display:flex;gap:4px;align-items:flex-end;justify-content:flex-end"><button class="btn sm" title="Move up" onclick="fdMove('sections.${si}.fields',${fi},-1)">↑</button><button class="btn sm" title="Move down" onclick="fdMove('sections.${si}.fields',${fi},1)">↓</button><button class="btn sm dan" onclick="fdDel('sections.${si}.fields',${fi})">Remove</button></div>
      ${window.SPAR_FX ? window.SPAR_FX.designer(p, f) : ''}
      ${choice ? `<div class="full"><label class="f">Options – one per line, “CODE | Label” (or just the label)</label><textarea class="inp mono" style="min-height:70px" onchange="fdOpts(${si},${fi},this.value)">${esc((f.opts || []).map(o => o[0] + ' | ' + o[1]).join('\n'))}</textarea></div>` : ''}
    </div></div>`;
  }
  /* ---- editing */
  window.fdSet = function (path, v) { setPath(path, v); if (/\.(id|title|stage|k)$/.test(path)) re(); };
  window.fdRe = re;
  window.fdLines = function (path, text) { setPath(path, String(text).split('\n').map(x => x.trim()).filter(Boolean)); };
  window.fdLabel = function (si, fi, v) { const f = FD.d.sections[si].fields[fi]; f.l = v; if (!f.k || f._new) { const base = slug(v) || 'field'; let k = base, i = 1; while (FD.d.sections.some(s => s.fields.some(x => x !== f && x.k === k))) k = base + (++i); f.k = k; } FD.dirty = true; re(); };
  window.fdOpts = function (si, fi, text) {
    const used = new Set();
    FD.d.sections[si].fields[fi].opts = String(text).split('\n').map(x => x.trim()).filter(Boolean).map(line => {
      let [c, l] = line.includes('|') ? line.split('|').map(x => x.trim()) : ['', line];
      c = (c || l).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'OPT'; let k = c, i = 1; while (used.has(k)) k = c + '_' + (++i); used.add(k); return [k, l || c];
    }); FD.dirty = true; re();
  };
  window.fdShow = function (si, fi, part, v) { const f = FD.d.sections[si].fields[fi]; f.showIf = Object.assign({}, f.showIf || {}, { [part]: v }); if (!f.showIf.k) delete f.showIf; FD.dirty = true; re(); };
  window.fdMove = function (path, i, dir) { const arr = at(path), j = i + dir; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; FD.dirty = true; re(); };
  window.fdDel = function (path, i) {
    const arr = at(path), what = path === 'stages' ? 'stage' : path === 'sections' ? 'section and all its fields' : 'field';
    openModal('Remove ' + what, `<p style="margin-top:0">Remove “${esc(arr[i].name || arr[i].title || arr[i].l)}”? Forms already filled in keep it; new forms will not have it once you publish.</p>`, [{ label: 'Cancel' }, { label: 'Remove', cls: 'dan', onClick: o => { if (path === 'stages') FD.d.sections.forEach(s => { if (s.stage === arr[i].id) s.stage = ''; }); arr.splice(i, 1); FD.dirty = true; closeModal(o.id); re(); return false; } }]);
  };
  window.fdAddField = function (si) { FD.d.sections[si].fields.push({ k: '', l: 'New field', _new: true }); window.fdLabel(si, FD.d.sections[si].fields.length - 1, 'New field'); };
  window.fdAddSection = function () { const used = FD.d.sections.map(s => s.id); let c = 65; while (used.includes(String.fromCharCode(c))) c++; FD.d.sections.push({ id: String.fromCharCode(c), title: 'New section', stage: '', fields: [] }); FD.dirty = true; re(); };
  window.fdAddStage = function () { let n = FD.d.stages.length + 1; while (FD.d.stages.some(s => s.id === 'S' + n)) n++; FD.d.stages.push({ id: 'S' + n, name: 'New approval', type: 'APPROVAL', assign: { type: 'DEPT_HEAD' }, allowChange: true, remindAfterHours: 24, escalateAfterHours: 0, escalateToRoleId: '', enabled: true }); FD.dirty = true; re(); };
  window.fdBack = function () { if (FD && FD.dirty && !confirm('Leave without saving your changes?')) return; FD = null; go('eforms', { t: 'design' }); };
  window.fdPreview = function () { const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to preview.', 'warn'); w.document.open(); w.document.write(F.render(clean(FD.d), {}, { blank: true, base: location.origin + '/' })); w.document.close(); };
  /* ---- checks, draft, publish */
  function clean(d) {
    const c = F.clone(d);
    c.sections.forEach(s => { s.stage = s.stage || ''; s.fields.forEach(f => { delete f._new; if (!f.t) delete f.t; if (f.showIf && !f.showIf.k) delete f.showIf; if (!f.src) delete f.src; if (!f.def) delete f.def; }); });
    c.stages.forEach(st => { st.sections = c.sections.filter(s => s.stage === st.id).map(s => s.id); });
    return c;
  }
  function problems(d) {
    const p = [], keys = new Set(), ids = new Set();
    if (!d.docNo || !d.title) p.push('Enter the document number and title.');
    if (!/^[A-Z]{2,6}$/.test(String(d.prefix || ''))) p.push('The form number prefix must be 2–6 capital letters.');
    if (!d.sections.length) p.push('Add at least one section.');
    d.sections.forEach(s => {
      if (!s.id || ids.has(s.id)) p.push(`Section letters must be unique (${s.id || 'empty'}).`); ids.add(s.id);
      if (!s.fields.length) p.push(`Section ${s.id} has no fields.`);
      if (s.stage && !d.stages.some(x => x.id === s.stage && x.type === 'TASK' && x.enabled !== false)) p.push(`Section ${s.id} is filled at a task that is not in use.`);
      s.fields.forEach(f => {
        if (!keyOk(f.k)) p.push(`Field “${f.l}” needs a data key of letters and numbers.`); else if (keys.has(f.k)) p.push(`The data key “${f.k}” is used twice.`); keys.add(f.k);
        if ((f.t === 'radio' || f.t === 'checks') && !(f.opts || []).length) p.push(`“${f.l}” needs options.`);
        if (window.SPAR_FX) window.SPAR_FX.problems(f).forEach(x => p.push(x));
      });
    });
    d.stages.filter(st => st.enabled !== false).forEach(st => {
      const a = st.assign || {};
      if (!st.name) p.push('Every stage needs a name.');
      if (a.type === 'ROLE' && !a.roleId) p.push(`Choose the role for “${st.name}”.`);
      if (a.type === 'USER' && !a.userId) p.push(`Choose the person for “${st.name}”.`);
      if (a.type === 'PERM' && !a.perm) p.push(`Choose the permission for “${st.name}”.`);
      if (st.type === 'TASK' && !d.sections.some(s => s.stage === st.id)) p.push(`Task “${st.name}” has no section to fill in – set a section to “At task: ${st.name}” or make it an approval.`);
    });
    return [...new Set(p)];
  }
  function recFor(key) {
    let r = F.recOf(key);
    if (!r) { r = stamp({ id: 'FDEF-' + key, key, def: null, draft: null, history: [], customised: false, status: 'ACTIVE' }, true); list('formDefinitions').push(r); }
    return r;
  }
  window.fdSaveDraft = function () { const r = recFor(FD.key); r.draft = clean(FD.d); stamp(r); FD.dirty = false; audit('FORM_DESIGN_DRAFT', 'FormDefinition', r.id, `${FD.d.docNo} draft saved`); commit('Draft saved – it is not used until you publish it.'); };
  window.fdDiscard = function () {
    openModal('Discard changes', '<p style="margin-top:0">Throw away the unpublished changes and go back to the published design?</p>', [{ label: 'Cancel' }, {
      label: 'Discard', cls: 'dan', onClick: o => { const r = F.recOf(FD.key); if (r && r.draft) { r.draft = null; stamp(r); if (!r.def) r.status = 'DELETED'; } closeModal(o.id); const k = FD.key; FD = null; commit('Changes discarded.'); go('eforms', r && !r.def ? { t: 'design' } : { t: 'design', k }); return false; }
    }]);
  };
  window.fdReset = function () { const v = FD.d.version; FD.d = F.clone(F.STANDARD[FD.key]); FD.d.version = v; FD.dirty = true; re(); toast('The SPAR standard design is loaded. Publish it to use it.'); };
  window.fdPublish = function () {
    const d = clean(FD.d), pr = problems(d);
    if (pr.length) return openModal('Please fix these first', `<ul style="margin-top:0">${pr.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`, [{ label: 'OK' }]);
    const cur = F.def(FD.key), next = cur ? bump(cur.version) : '1.0';
    openModal('Publish ' + d.docNo, `<p style="margin-top:0">New forms will use this design from now on. Forms already filled in keep version ${esc(cur ? cur.version : '—')}.</p><div class="fgrid">
      <div><label class="f" for="fdVer">New version</label><input class="inp" id="fdVer" value="${esc(next)}"></div><div><label class="f" for="fdEff">Effective from</label><input class="inp" type="date" id="fdEff" value="${today()}"></div>
      <div class="full"><label class="f" for="fdNote">What changed <span class="req">*</span></label><textarea class="inp" id="fdNote" placeholder="e.g. removed USB access, added Wi-Fi password field"></textarea></div></div>`, [{ label: 'Cancel' }, {
      label: 'Publish', cls: 'pri', onClick: o => {
        const ver = $('#fdVer', o).value.trim(), eff = $('#fdEff', o).value, note = $('#fdNote', o).value.trim();
        if (!/^\d+\.\d+$/.test(ver)) { toast('Use a version like 2.1.', 'err'); return false; }
        if (cur && (cur.version === ver || (F.recOf(FD.key) && (F.recOf(FD.key).history || []).some(h => h.version === ver)))) { toast('Version ' + ver + ' already exists.', 'err'); return false; }
        if (!note) { toast('Describe what changed.', 'err'); return false; }
        const r = recFor(FD.key);
        if (r.def) r.history.push({ version: r.def.version, def: r.def, publishedBy: r.modifiedBy, publishedDate: r.modifiedDate });
        else if (F.STANDARD[FD.key]) r.history.push({ version: F.STANDARD[FD.key].version, def: F.clone(F.STANDARD[FD.key]), publishedBy: 'SYSTEM', publishedDate: '' });
        Object.assign(d, { version: ver, effective: eff, key: FD.key });
        Object.assign(r, { def: d, draft: null, customised: true, status: 'ACTIVE', changeNote: note }); stamp(r);
        // the library entry follows the form: new version, and the blank form is printed from the new design
        list('libraryDocs').filter(x => x.digitalForm === FD.key && x.status !== 'ARCHIVED').forEach(x => {
          (x.history = x.history || []).push({ version: x.version, fileId: x.fileId || '', fileName: x.fileName || '', effectiveDate: x.effectiveDate, changeNote: x.changeNote || '' });
          Object.assign(x, { version: ver, effectiveDate: eff, changeNote: note, title: d.title, docNo: d.docNo }); stamp(x);
        });
        audit('FORM_DESIGN_PUBLISHED', 'FormDefinition', r.id, `${d.docNo} v${ver}: ${note}`);
        FD = null; closeModal(o.id); commit(`${d.docNo} v${ver} published.`); go('eforms', { t: 'design', k: r.key }); return false;
      }
    }]);
  };
  window.fdNewForm = function () {
    openModal('New digital form', `<div class="fgrid"><div class="full"><label class="f" for="nfTitle">Title <span class="req">*</span></label><input class="inp" id="nfTitle" placeholder="e.g. Leave Request Form"></div>
      <div><label class="f" for="nfNo">Document number <span class="req">*</span></label><input class="inp" id="nfNo" placeholder="e.g. HR-F-004"></div><div><label class="f" for="nfPre">Form number prefix <span class="req">*</span></label><input class="inp" id="nfPre" maxlength="6" placeholder="e.g. LVR"></div>
      <div class="full"><label class="f" for="nfCopy">Start from</label><select class="inp" id="nfCopy"><option value="">An empty form with employee details</option>${opt(F.keys().map(k => [k, 'A copy of ' + F.def(k).docNo + ' ' + F.def(k).title]), '')}</select></div></div>`, [{ label: 'Cancel' }, {
      label: 'Create', cls: 'pri', onClick: o => {
        const title = $('#nfTitle', o).value.trim(), no = $('#nfNo', o).value.trim(), pre = $('#nfPre', o).value.trim().toUpperCase(), copy = $('#nfCopy', o).value;
        if (!title || !no || !/^[A-Z]{2,6}$/.test(pre)) { toast('Enter the title, document number and a 2–6 letter prefix.', 'err'); return false; }
        const key = ('F_' + no.toUpperCase().replace(/[^A-Z0-9]+/g, '_')).slice(0, 30);
        if (F.def(key) || F.recOf(key)) { toast('A form with this number exists.', 'err'); return false; }
        const base = copy ? F.clone(F.def(copy)) : { classification: 'Internal', owner: '', startPerm: 'FORM_SUBMIT', employee: true, asset: '', receipt: false, purpose: '', stages: [{ id: 'S1', name: 'Head of Department approval', type: 'APPROVAL', assign: { type: 'DEPT_HEAD' }, allowChange: true, remindAfterHours: 24, escalateAfterHours: 0, enabled: true }],
          sections: [{ id: 'A', title: 'Employee details', stage: '', fields: [{ k: 'name', l: 'Name', req: 1, src: 'fullName' }, { k: 'employeeId', l: 'Employee number', req: 1, src: 'employeeId' }, { k: 'designation', l: 'Designation', src: 'designation' }, { k: 'department', l: 'Department', src: 'department' }] }] };
        const d = Object.assign(base, { key, docNo: no, title, prefix: pre, version: '1.0', effective: today() });
        const r = stamp({ id: 'FDEF-' + key, key, def: null, draft: d, history: [], customised: true, status: 'ACTIVE' }, true); list('formDefinitions').push(r);
        audit('FORM_DESIGN_CREATED', 'FormDefinition', r.id, `${no} ${title}`); closeModal(o.id); FD = null; commit('Form created as a draft – add its fields and publish it.'); go('eforms', { t: 'design', k: key }); return false;
      }
    }]);
  };
})();
