/* =====================================================================
   SPAR Workplace – workflows and notification channels
     1. Workflows module: design approval chains (steps, approver roles,
        reminder / escalation after N hours), see where each workflow is used
        and assign it, and monitor pending approvals
     2. Notification channels (administrators): e-mail (SMTP / Microsoft 365),
        SMS (any HTTP gateway) and WhatsApp (Meta Cloud API or provider), which
        events go by which channel, test messages and the delivery log
     3. Personal notification settings for every user (address, mobile,
        WhatsApp number, channels, consent)
   Sending, retries, reminders and escalations run on the server
   (Notify/NotificationService.cs); passwords and API keys never reach browsers.
   ===================================================================== */
'use strict';
(function () {
  const X = window.SPARX;
  const list = k => (DB[k] || (DB[k] = []));
  const CH = [['EMAIL', 'E-mail'], ['SMS', 'SMS'], ['WHATSAPP', 'WhatsApp']];
  const EXTRA_EVENTS = [['ID_APPROVAL_REQUEST', 'Foreign employee registration needs approval'], ['ID_DECISION', 'Foreign employee registration approved / rejected'], ['CASH_VARIANCE', 'Cash variance needs sign-off'], ['WF_REMINDER', 'Approval reminder'], ['WF_ESCALATION', 'Approval escalated']];
  async function api(method, path, body) {
    const r = await fetch(path, { method, credentials: 'same-origin', headers: Object.assign({ Accept: 'application/json' }, method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-SPAR-Request': '1' }), body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message || 'The server refused the request (' + r.status + ').');
    return j;
  }

  /* ---------------------------------------------------------------- data upgrade */
  const baseMigrate = migrateAll;
  migrateAll = function (d) {
    d = baseMigrate(d);
    X.ensurePermission(d, 'NOTIFY_ADMIN', 'Manage e-mail, SMS and WhatsApp notifications', 'Administration');
    ['SYS_ADMIN', 'IT_ADMIN'].forEach(r => X.grantPermission(d, r, 'NOTIFY_ADMIN'));
    ['notificationPreferences', 'workflowEscalations'].forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
    return d;
  };
  // workflow steps get reminder and escalation settings (also editable in Configuration)
  (function () { const m = metaOf('workflowSteps'); if (m && !m.fields.some(f => f.k === 'remindAfterHours')) m.fields = m.fields.concat([N('remindAfterHours', 'Remind approvers after (hours, 0 = never)'), N('escalateAfterHours', 'Escalate after (hours, 0 = never)'), R('escalateToRoleId', 'Escalate to role', 'systemRoles')]); })();

  /* every notification carries its event code, so the server knows which channels to use */
  notify = function (code, vars, userIds, link) {
    const t = byCode('notificationTemplates', code); if (!t || t.status !== 'ACTIVE') return;
    [...new Set(userIds)].forEach(u => { if (CU && u === CU.id) return; DB.notifications.unshift({ id: uid('NTF'), userId: u, subject: fillTpl(t.subject, vars), body: fillTpl(t.body, vars), ts: nowIso(), read: false, link: link || null, code }); });
    if (DB.notifications.length > 800) DB.notifications.length = 800;
  };

  /* =============================================================== 1. Workflows */
  MODULES.push({ k: 'workflows', l: 'Workflows', i: 'swap', p: ['CONFIG_EDIT_ALL'], g: 'Administration' });
  MODULES.push({ k: 'notifychannels', l: 'Notification Channels', i: 'bell', p: ['NOTIFY_ADMIN', 'DATA_ADMIN'], g: 'Administration' });
  sortModules();
  const stepsOf = wid => list('workflowSteps').filter(s => s.workflowId === wid && s.status === 'ACTIVE').sort((a, b) => a.seq - b.seq);
  /** Approver of a step: a role (access requests and business requests), or – for business requests only – an approval position,
      the head of the requester's department or the requester's reporting manager. */
  const APPROVER_TYPES = { DEPT_HEAD: 'Head of the requester’s department', REPORTING_MANAGER: 'Requester’s reporting manager' };
  const approverOf = s => s.approverType === 'POSITION' ? 'POS:' + s.positionId : APPROVER_TYPES[s.approverType] ? s.approverType : s.roleId ? 'ROLE:' + s.roleId : '';
  const approverText = s => { const a = approverOf(s); return a.startsWith('POS:') ? nm('approvalPositions', a.slice(4)) + ' (position)' : APPROVER_TYPES[a] || (s.roleId ? nm('systemRoles', s.roleId) : '—'); };
  function usageOf(wid) {
    const u = [];
    list('requestTypes').filter(r => r.workflowId === wid && r.status === 'ACTIVE').forEach(r => u.push('Request type: ' + r.name));
    list('accountTypes').filter(a => a.approvalWorkflowId === wid && a.status === 'ACTIVE').forEach(a => u.push('Account type: ' + a.name));
    list('accountRoles').filter(a => a.additionalWorkflowId === wid && a.status === 'ACTIVE').forEach(a => u.push('Account role (extra approval): ' + a.name));
    if (DB.settings.transferWorkflowId === wid) u.push('Location transfers');
    if (DB.settings.limitExceptionWorkflowId === wid) u.push('Account limit exceptions');
    if (window.SPAR_WF_USAGE) u.push(...window.SPAR_WF_USAGE(wid));
    return u;
  }
  VIEWS.workflows = function () {
    const t = ROUTE.p.t || 'designs';
    const tabs = [['designs', 'Approval workflows'], ['monitor', 'Approval monitor'], ['events', 'Notifications']];
    const head = pageHead('Workflows', 'All approval chains in one place: access requests, transfers, limit exceptions, account roles and business requests (CAPEX, OPEX, recruitment …). Approvers are notified in the system and – as set in Notification Channels – by e-mail, SMS or WhatsApp; reminders and escalations are sent automatically.',
      t === 'designs' ? `<button class="btn pri" onclick="wfEdit()">${ic('plus')}New workflow</button>` : '') +
      `<div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${k === t}" onclick="go('workflows',{t:'${k}'})">${l}</button>`).join('')}</div>`;
    if (t === 'monitor') return head + monitorTab();
    if (t === 'events') return head + `<div class="panel"><div class="pb"><p style="margin-top:0">Approvers receive the events <b>Approval required</b> (access requests) and <b>Transfer approval</b>, plus <b>Approval reminder</b> and <b>Approval escalated</b> from the settings on each step. Choose which of these go by e-mail, SMS or WhatsApp in Notification Channels.</p><button class="btn pri" onclick="go('notifychannels')">Open Notification Channels</button></div></div>`;
    const wfs = list('approvalWorkflows').slice().sort((a, b) => (a.status === 'ACTIVE' ? 0 : 1) - (b.status === 'ACTIVE' ? 0 : 1) || String(a.name).localeCompare(b.name));
    return head + wfs.map(w => {
      const steps = stepsOf(w.id), used = usageOf(w.id);
      return `<div class="panel"><h3><span>${esc(w.name)} <span class="small muted mono">${esc(w.code)}</span> ${w.status === 'ACTIVE' ? '' : badge('Inactive', '')}</span><span><button class="btn sm" onclick="wfEdit('${w.id}')">Edit</button></span></h3><div class="pb">
        ${w.description ? `<p class="muted" style="margin-top:0">${esc(w.description)}</p>` : ''}
        <div class="steps">${steps.length ? steps.map((s, i) => `<div class="step"><b>${i + 1}. ${esc(s.name)}</b><div class="small muted">${esc(approverText(s))}${s.remindAfterHours ? ' · reminder ' + s.remindAfterHours + ' h' : ''}${s.escalateAfterHours ? ' · escalate ' + s.escalateAfterHours + ' h → ' + esc(nm('systemRoles', s.escalateToRoleId)) : ''}</div></div>`).join('<span aria-hidden="true" style="align-self:center;color:var(--muted)">→</span>') : '<span class="small muted">No approval steps – requests using it are approved at once.</span>'}</div>
        <p class="small" style="margin-bottom:0"><b>Used by:</b> ${used.length ? used.map(esc).join(' · ') : '<span class="muted">not used yet</span>'}</p></div></div>`;
    }).join('') + (window.SPAR_WF && window.SPAR_WF.listHtml ? window.SPAR_WF.listHtml() : '');
  };
  function monitorTab() {
    const rows = list('workflowInstances').filter(w => w.state === 'PENDING' && (getCurrentUserScope().all || canAccessLocation(w.locationId)));
    const since = w => { const i = w.currentIndex || 0; return i > 0 && w.steps[i - 1] ? w.steps[i - 1].actedDate : w.createdDate; };
    const marks = w => list('workflowEscalations').filter(m => m.workflowInstanceId === w.id && m.stepIndex === w.currentIndex);
    return `<div class="panel">${table([
      { h: 'Item', f: w => `<b>${esc(w.entityType.replace(/_/g, ' ').toLowerCase())}</b><div class="small muted">${esc(w.entityId)}</div>` },
      { h: 'Location', f: w => esc(nm('locations', w.locationId)) },
      { h: 'Waiting at', f: w => { const s = w.steps[w.currentIndex] || {}; return esc(s.name || '') + `<div class="small muted">${esc(nm('systemRoles', s.roleId))}</div>`; } },
      { h: 'Requested by', f: w => esc(userName(w.requesterId)) },
      { h: 'Waiting for', f: w => { const h = Math.floor((Date.now() - new Date(since(w))) / 36e5); return h >= 48 ? badge(Math.floor(h / 24) + ' days', 'red') : h >= 24 ? badge(h + ' h', 'amber') : h + ' h'; } },
      { h: 'Reminders / escalation', f: w => marks(w).map(m => badge(m.type === 'WF_ESCALATION' ? 'Escalated' : 'Reminded', m.type === 'WF_ESCALATION' ? 'red' : 'amber') + ' <span class="small muted">' + fdt(m.at) + '</span>').join('<br>') || '—' },
    ], rows, { empty: 'Nothing is waiting for approval.' })}</div>`;
  }
  window.wfEdit = function (id) {
    const w = id ? byId('approvalWorkflows', id) : null;
    const roles = activeList('systemRoles');
    const roleOpts = sel => `<option value="">—</option>` + roles.map(r => `<option value="${r.id}" ${r.id === sel ? 'selected' : ''}>${esc(r.name)}</option>`).join('');
    const positions = list('approvalPositions').filter(p => p.status === 'ACTIVE');
    const approverOpts = cur => `<option value="">—</option><optgroup label="Department of the requester (business requests)">${Object.entries(APPROVER_TYPES).map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</optgroup>
      <optgroup label="Approval positions from People (business requests)">${positions.map(p => `<option value="POS:${p.id}" ${cur === 'POS:' + p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>
      <optgroup label="Roles">${roles.map(r => `<option value="ROLE:${r.id}" ${cur === 'ROLE:' + r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</optgroup>`;
    let steps = (w ? stepsOf(w.id) : []).map(s => ({ id: s.id, name: s.name, approver: approverOf(s), roleId: s.roleId, remindAfterHours: s.remindAfterHours || 0, escalateAfterHours: s.escalateAfterHours || 0, escalateToRoleId: s.escalateToRoleId || '' }));
    const rts = activeList('requestTypes'), ats = activeList('accountTypes');
    const ov = openModal(w ? 'Workflow – ' + w.name : 'New approval workflow', `<div class="fgrid">
        <div><label class="f" for="wfName">Name <span class="req">*</span></label><input class="inp" id="wfName" value="${esc(w ? w.name : '')}"></div>
        <div><label class="f" for="wfCode">Code <span class="req">*</span></label><input class="inp mono" id="wfCode" value="${esc(w ? w.code : '')}" ${w ? 'disabled' : ''} placeholder="e.g. WF_CASH_EXC"></div>
        <div class="full"><label class="f" for="wfDesc">Description</label><input class="inp" id="wfDesc" value="${esc(w ? w.description || '' : '')}"></div>
        <div><label class="chk"><input type="checkbox" id="wfActive" ${!w || w.status === 'ACTIVE' ? 'checked' : ''}> Active</label></div></div>
      <div class="fset" style="margin-top:12px"><legend>Approval steps (in order)</legend><div id="wfSteps"></div><button class="btn sm" id="wfAdd" type="button">${ic('plus')}Add step</button>
        <div class="help">A role step is approved by any user holding the role at the request's location. Business requests can also use approval positions (CEO, Finance Manager …, worked out from People) and the head of the requester's department. Reminders go to the same approvers; escalation notifies the chosen role.</div></div>
      <div class="fset"><legend>Use this workflow for</legend><div class="fgrid">
        <div><span class="f">Request types</span>${rts.map(r => `<label class="chk"><input type="checkbox" name="wfRt" value="${r.id}" ${w && r.workflowId === w.id ? 'checked' : ''}> ${esc(r.name)}</label>`).join('')}</div>
        <div><span class="f">Account types (approval of new accounts)</span>${ats.map(a => `<label class="chk"><input type="checkbox" name="wfAt" value="${a.id}" ${w && a.approvalWorkflowId === w.id ? 'checked' : ''}> ${esc(a.name)}</label>`).join('')}</div>
        <div><label class="chk"><input type="checkbox" id="wfTrf" ${w && DB.settings.transferWorkflowId === w.id ? 'checked' : ''}> Location transfers</label><label class="chk"><input type="checkbox" id="wfLex" ${w && DB.settings.limitExceptionWorkflowId === w.id ? 'checked' : ''}> Account limit exceptions</label></div>
        ${window.SPAR_WF && window.SPAR_WF.usageHtml ? window.SPAR_WF.usageHtml(w) : ''}</div></div>`,
      [{ label: 'Cancel' }, { label: 'Save workflow', cls: 'pri', onClick: o => save(o) }], 'wide');
    const box = $('#wfSteps', ov);
    const draw = () => {
      box.innerHTML = steps.length ? steps.map((s, i) => `<div class="irow" style="display:grid;grid-template-columns:28px 1.3fr 1.2fr .8fr .8fr 1.2fr auto;gap:8px;align-items:end;margin-bottom:8px">
        <b style="padding-bottom:8px">${i + 1}.</b>
        <div><label class="f">Step name</label><input class="inp" data-i="${i}" data-k="name" value="${esc(s.name)}"></div>
        <div><label class="f">Approver</label><select class="inp" data-i="${i}" data-k="approver">${approverOpts(s.approver)}</select></div>
        <div><label class="f">Remind (h)</label><input class="inp" type="number" min="0" data-i="${i}" data-k="remindAfterHours" value="${s.remindAfterHours || 0}"></div>
        <div><label class="f">Escalate (h)</label><input class="inp" type="number" min="0" data-i="${i}" data-k="escalateAfterHours" value="${s.escalateAfterHours || 0}"></div>
        <div><label class="f">Escalate to</label><select class="inp" data-i="${i}" data-k="escalateToRoleId">${roleOpts(s.escalateToRoleId)}</select></div>
        <div style="display:flex;gap:4px;padding-bottom:2px"><button type="button" class="btn sm" data-up="${i}" title="Move up" ${i ? '' : 'disabled'}>↑</button><button type="button" class="btn sm" data-down="${i}" title="Move down" ${i < steps.length - 1 ? '' : 'disabled'}>↓</button><button type="button" class="btn sm" data-del="${i}" title="Remove">✕</button></div></div>`).join('')
        : '<p class="small muted">No steps yet.</p>';
    };
    box.addEventListener('input', e => { const el = e.target; if (el.dataset.k) { const v = el.type === 'number' ? Number(el.value) || 0 : el.value; steps[+el.dataset.i][el.dataset.k] = v; } });
    box.addEventListener('change', e => { const el = e.target; if (el.dataset.k) steps[+el.dataset.i][el.dataset.k] = el.type === 'number' ? Number(el.value) || 0 : el.value; });
    box.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      const i = +(b.dataset.up ?? b.dataset.down ?? b.dataset.del);
      if (b.dataset.up !== undefined) [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]];
      else if (b.dataset.down !== undefined) [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]];
      else if (b.dataset.del !== undefined) steps.splice(i, 1);
      draw();
    });
    $('#wfAdd', ov).addEventListener('click', () => { steps.push({ id: '', name: 'Approval ' + (steps.length + 1), approver: '', roleId: '', remindAfterHours: 24, escalateAfterHours: 0, escalateToRoleId: '' }); draw(); });
    draw();
    function save(o) {
      const name = $('#wfName', o).value.trim(), code = ($('#wfCode', o).value || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
      if (!name) throw new Error('Enter the workflow name.');
      if (!w && !code) throw new Error('Enter a code for the workflow.');
      if (!w && list('approvalWorkflows').some(x => x.code === code)) throw new Error('The code ' + code + ' is already used.');
      steps.forEach(s => { const a = s.approver || ''; s.roleId = a.startsWith('ROLE:') ? a.slice(5) : ''; s.positionId = a.startsWith('POS:') ? a.slice(4) : ''; s.approverType = a.startsWith('ROLE:') ? 'ROLE' : a.startsWith('POS:') ? 'POSITION' : a; });
      const rtSel0 = $$('input[name=wfRt]:checked', o), atSel0 = $$('input[name=wfAt]:checked', o), accessUse = rtSel0.length || atSel0.length || $('#wfTrf', o).checked || $('#wfLex', o).checked;
      steps.forEach((s, i) => { if (!s.name.trim()) throw new Error('Step ' + (i + 1) + ' needs a name.'); if (!s.approverType) throw new Error('Choose the approver of step ' + (i + 1) + '.');
        if (accessUse && s.approverType !== 'ROLE') throw new Error('Step ' + (i + 1) + ': access requests, account types, transfers and limit exceptions are approved by roles – choose a role, or use this workflow only for business requests.'); if (s.escalateAfterHours && !s.escalateToRoleId) throw new Error('Choose who step ' + (i + 1) + ' escalates to.'); if (s.escalateAfterHours && s.remindAfterHours && s.escalateAfterHours <= s.remindAfterHours) throw new Error('Step ' + (i + 1) + ': escalation should come after the reminder.'); });
      const biz = window.SPAR_WF && window.SPAR_WF.readUsage ? window.SPAR_WF.readUsage(o) : null;
      if (biz && window.SPAR_WF.check) window.SPAR_WF.check(w ? w.id : '', name, steps, biz);   // e.g. every CAPEX is signed by the CEO
      const wf = w || stamp(mk('WFL', [[code, name]])[0], true);
      Object.assign(wf, { name, description: $('#wfDesc', o).value.trim(), status: $('#wfActive', o).checked ? 'ACTIVE' : 'INACTIVE' }); stamp(wf);
      if (!w) list('approvalWorkflows').push(wf);
      // steps: keep ids where possible, re-sequence, deactivate removed ones (history stays intact)
      const keep = new Set(steps.map(s => s.id).filter(Boolean));
      list('workflowSteps').filter(s => s.workflowId === wf.id && s.status === 'ACTIVE' && !keep.has(s.id)).forEach(s => { s.status = 'INACTIVE'; stamp(s); });
      steps.forEach((s, i) => {
        let rec = s.id && byId('workflowSteps', s.id);
        if (!rec) { rec = stamp({ id: uid('WFS'), code: wf.code + '_' + (i + 1) + '_' + Date.now().toString(36).slice(-3).toUpperCase(), workflowId: wf.id, description: '', status: 'ACTIVE', effFrom: today(), effTo: '' }, true); list('workflowSteps').push(rec); }
        Object.assign(rec, { name: s.name.trim(), roleId: s.roleId, approverType: s.approverType, positionId: s.positionId || '', seq: i + 1, order: (i + 1) * 10, remindAfterHours: Number(s.remindAfterHours) || 0, escalateAfterHours: Number(s.escalateAfterHours) || 0, escalateToRoleId: s.escalateToRoleId || '', status: 'ACTIVE' }); stamp(rec);
      });
      // usage
      const rtSel = new Set($$('input[name=wfRt]:checked', o).map(x => x.value)), atSel = new Set($$('input[name=wfAt]:checked', o).map(x => x.value));
      list('requestTypes').forEach(r => { const want = rtSel.has(r.id); if (want && r.workflowId !== wf.id) { r.workflowId = wf.id; stamp(r); } else if (!want && r.workflowId === wf.id) { r.workflowId = ''; stamp(r); } });
      list('accountTypes').forEach(a => { const want = atSel.has(a.id); if (want && a.approvalWorkflowId !== wf.id) { a.approvalWorkflowId = wf.id; stamp(a); } else if (!want && a.approvalWorkflowId === wf.id) { a.approvalWorkflowId = ''; stamp(a); } });
      if ($('#wfTrf', o).checked) DB.settings.transferWorkflowId = wf.id; else if (DB.settings.transferWorkflowId === wf.id) DB.settings.transferWorkflowId = '';
      if ($('#wfLex', o).checked) DB.settings.limitExceptionWorkflowId = wf.id; else if (DB.settings.limitExceptionWorkflowId === wf.id) DB.settings.limitExceptionWorkflowId = '';
      if (biz && window.SPAR_WF.sync) window.SPAR_WF.sync(wf, steps, biz);
      audit(w ? 'WORKFLOW_UPDATED' : 'WORKFLOW_CREATED', 'ApprovalWorkflow', wf.id, `${wf.name}: ${steps.map(s => approverText(s)).join(' → ') || 'no steps'}`);
      commit('Workflow saved. New requests use it straight away; requests already waiting keep their original steps.');
    }
  };

  /* =============================================================== 2. Notification channels (administrators) */
  let NS = null, NLOG = null;
  VIEWS.notifychannels = function () {
    const t = ROUTE.p.t || 'channels';
    const head = pageHead('Notification channels', 'Send notifications by e-mail, SMS and WhatsApp in addition to the in-system bell. Passwords and keys are stored encrypted on the server and never shown again.') +
      `<div class="tabs" role="tablist">${[['channels', 'Channels'], ['events', 'Which events'], ['log', 'Delivery log']].map(([k, l]) => `<button class="tab" role="tab" aria-selected="${k === t}" onclick="go('notifychannels',{t:'${k}'})">${l}</button>`).join('')}</div>`;
    if (!NS) { api('GET', 'api/notify/settings').then(s => { NS = s; render(); }).catch(e => toast(e.message, 'err')); return head + '<p class="muted">Loading…</p>'; }
    if (t === 'log') { if (!NLOG) api('GET', 'api/notify/log?top=300').then(r => { NLOG = r; render(); }).catch(e => toast(e.message, 'err')); return head + logTab(); }
    if (t === 'events') return head + eventsTab();
    const f = (path, label, type, help, extra) => { const v = path.split('.').reduce((o, k) => o && o[k], NS); return `<div class="${extra || ''}"><label class="f" for="nc_${path}">${label}</label>${type === 'area' ? `<textarea class="inp mono" id="nc_${path}" data-p="${path}" style="min-height:64px">${esc(v ?? '')}</textarea>` : type === 'bool' ? `<label class="chk"><input type="checkbox" id="nc_${path}" data-p="${path}" ${v ? 'checked' : ''}> ${help || ''}</label>` : `<input class="inp" id="nc_${path}" data-p="${path}" type="${type || 'text'}" value="${type === 'password' ? '' : esc(v ?? '')}" ${type === 'password' ? 'autocomplete="new-password" placeholder="' + (v ? 'saved – leave as is to keep' : '') + '"' : ''}>`}${help && type !== 'bool' ? `<div class="help">${help}</div>` : ''}</div>`; };
    const test = ch => `<div style="display:flex;gap:6px;align-items:flex-end;margin-top:8px"><input class="inp" id="nt_${ch}" placeholder="${ch === 'EMAIL' ? 'your e-mail address' : 'mobile number, e.g. 0771234567'}" style="max-width:280px"><button class="btn sm" onclick="ncTest('${ch}')">Send test</button></div>`;
    return head + `<div class="panel"><div class="pb">${f('publicUrl', 'Address of the system shown in messages', 'url', 'e.g. https://elm.spar.lk – used for the “Open SPAR” link.')}</div></div>
      <div class="panel"><h3>E-mail</h3><div class="pb"><div class="fgrid">${f('email.enabled', '', 'bool', 'Send e-mails', 'full')}
        ${f('email.host', 'SMTP server', 'text', 'Microsoft 365: smtp.office365.com (SMTP AUTH must be allowed for the mailbox)')}${f('email.port', 'Port', 'number', '587 with TLS')}
        ${f('email.useTls', '', 'bool', 'Use TLS (STARTTLS)')}${f('email.user', 'User name')}${f('email.password', 'Password', 'password')}
        ${f('email.fromAddress', 'Sender address', 'email', 'e.g. notifications@spar.lk')}${f('email.fromName', 'Sender name')}
        ${f('useProfileEmail', '', 'bool', 'If a person has not set up their own notification settings, e-mail them at the address on their employee profile', 'full')}</div>${test('EMAIL')}</div></div>
      <div class="panel"><h3>SMS gateway</h3><div class="pb"><div class="fgrid">${f('sms.enabled', '', 'bool', 'Send SMS', 'full')}
        ${f('sms.provider', 'Provider', 'text', 'e.g. Dialog, Mobitel, Hutch – for your reference')}${f('sms.method', 'Method (GET or POST)')}
        ${f('sms.url', 'Gateway address', 'text', 'Placeholders: {to} {message} {from} {apiKey}. Example: https://sms.provider.lk/send?key={apiKey}&to={to}&from={from}&text={message} – use the format in your provider’s API document.', 'full')}
        ${f('sms.body', 'POST body (if POST)', 'area', 'e.g. {"to":"{to}","message":"{message}","sender":"{from}"}', 'full')}${f('sms.contentType', 'Content type (POST)')}
        ${f('sms.headers', 'Headers (one “Name: value” per line)', 'area', 'e.g. Authorization: Bearer {apiKey}', 'full')}${f('sms.apiKey', 'API key / password', 'password')}
        ${f('sms.senderId', 'Sender ID / mask')}${f('sms.numberFormat', 'Number format', 'text', '94 → 9477…, 0 → 077…, +94 → +9477…')}${f('sms.successContains', 'Reply must contain (optional)', 'text', 'Text the gateway returns on success, e.g. "success"')}</div>${test('SMS')}</div></div>
      <div class="panel"><h3>WhatsApp</h3><div class="pb"><div class="fgrid">${f('whatsApp.enabled', '', 'bool', 'Send WhatsApp messages', 'full')}
        ${f('whatsApp.mode', 'Mode', 'text', '“Meta” = WhatsApp Business Cloud API, “Generic” = provider HTTP API (fields as for SMS)')}${f('whatsApp.apiVersion', 'Graph API version')}
        ${f('whatsApp.phoneNumberId', 'Phone number ID (Meta)')}${f('whatsApp.accessToken', 'Access token', 'password')}
        ${f('whatsApp.templateName', 'Approved template name', 'text', 'Template body must have 3 variables: {{1}} subject, {{2}} message, {{3}} link')}${f('whatsApp.templateLanguage', 'Template language code', 'text', 'e.g. en')}
        ${f('whatsApp.url', 'Provider address (Generic)', 'text', '', 'full')}${f('whatsApp.body', 'Provider body (Generic)', 'area', 'Placeholders {to} {message} {subject} {link} {apiKey}', 'full')}${f('whatsApp.headers', 'Provider headers (Generic)', 'area', '', 'full')}</div>${test('WHATSAPP')}</div></div>
      <div class="actions"><button class="btn pri" onclick="ncSave()">Save settings</button></div>
      <div class="alert info" style="margin-top:12px">People choose their own address, mobile and channels in <b>their initials › Notification settings</b>. A message is sent only if the event uses the channel (tab “Which events”), the channel is switched on here, and the person has turned it on. SMS and WhatsApp are only ever sent to people who switched them on themselves.</div>`;
  };
  function eventsTab() {
    const events = activeList('notificationTemplates').map(t => [t.code, t.name]).concat(EXTRA_EVENTS).concat(window.SPAR_EXTRA_EVENTS || []).concat([['*', 'Any other notification']]);
    const rules = NS.rules || {};
    return `<div class="panel">${table([{ h: 'Event', f: e => `<b>${esc(e[1])}</b> <span class="small muted mono">${esc(e[0])}</span>` }].concat(CH.map(([c, l]) => ({ h: l, f: e => `<input type="checkbox" class="ncRule" data-ev="${esc(e[0])}" data-ch="${c}" ${((rules[e[0]] ?? (e[0] === '*' ? [] : rules['*'])) || []).includes(c) ? 'checked' : ''} aria-label="${esc(e[1])} by ${l}">` }))), events, { noTools: 1 })}
      <div class="pb"><p class="small muted" style="margin-top:0">In-system notifications are always sent. Events without their own row use “Any other notification”.</p><button class="btn pri" onclick="ncSaveRules()">Save</button></div></div>`;
  }
  function logTab() {
    if (!NLOG) return '<p class="muted">Loading…</p>';
    const tone = { SENT: 'green', PENDING: 'amber', FAILED: 'red' };
    return `<div class="actions" style="margin-bottom:8px"><button class="btn sm" onclick="NLOG_reset()">Refresh</button></div><div class="panel">${table([
      { h: 'When', f: m => fdt(m.createdAt + 'Z') }, { h: 'Channel', f: m => esc(m.channel) }, { h: 'To', f: m => `<span class="mono">${esc(m.recipient)}</span><div class="small muted">${esc(userName(m.userId))}</div>` },
      { h: 'Message', f: m => esc(m.subject || '') + `<div class="small muted mono">${esc(m.eventCode || '')}</div>` },
      { h: 'Status', f: m => badge(m.status, tone[m.status]) + (m.attempts > 1 ? ` <span class="small muted">${m.attempts} tries</span>` : '') + (m.lastError ? `<div class="small" style="color:var(--red)">${esc(m.lastError)}</div>` : '') },
      { h: '', f: m => m.status === 'FAILED' ? `<button class="btn sm" onclick="ncRetry(${m.id})">Send again</button>` : '' },
    ], NLOG, { empty: 'No messages sent yet.' })}</div>`;
  }
  window.NLOG_reset = () => { NLOG = null; render(); };
  function readSettings() {
    const s = JSON.parse(JSON.stringify(NS));
    $$('[data-p]').forEach(el => { const path = el.dataset.p.split('.'); let o = s; path.slice(0, -1).forEach(k => { o = o[k] = o[k] || {}; }); const k = path[path.length - 1]; o[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) || 0 : (el.type === 'password' && el.value === '' && NS[path[0]] && NS[path[0]][k] ? '(saved)' : el.value.trim()); });
    return s;
  }
  window.ncSave = function () { const s = readSettings(); api('PUT', 'api/notify/settings', s).then(r => { NS = r; toast('Notification settings saved.'); render(); }).catch(e => toast(e.message, 'err')); };
  window.ncSaveRules = function () {
    const s = JSON.parse(JSON.stringify(NS)); s.rules = {};
    $$('.ncRule').forEach(el => { const ev = el.dataset.ev; (s.rules[ev] = s.rules[ev] || []); if (el.checked) s.rules[ev].push(el.dataset.ch); });
    api('PUT', 'api/notify/settings', s).then(r => { NS = r; toast('Saved.'); render(); }).catch(e => toast(e.message, 'err'));
  };
  window.ncTest = function (ch) { const to = $('#nt_' + ch).value.trim(); if (!to) return toast('Enter where to send the test message.', 'warn'); api('POST', 'api/notify/test', { channel: ch, to }).then(() => toast('Test message queued – see the Delivery log tab in a moment.')).catch(e => toast(e.message, 'err')); };
  window.ncRetry = function (id) { api('POST', 'api/notify/retry/' + id, {}).then(() => { toast('Queued again.'); NLOG = null; render(); }).catch(e => toast(e.message, 'err')); };

  /* =============================================================== 3. personal notification settings */
  window.myNotificationSettings = async function () {
    let avail = { email: false, sms: false, whatsapp: false };
    try { avail = await api('GET', 'api/notify/channels'); } catch (_) { }
    const id = 'NPR-' + CU.id, p = list('notificationPreferences').find(x => x.userId === CU.id) || {};
    const on = (c, d) => p.channels && p.channels[c] !== undefined ? !!p.channels[c] : d;
    const none = !avail.email && !avail.sms && !avail.whatsapp;
    openModal('Notification settings', `${none ? '<div class="alert info" style="margin-top:0">E-mail, SMS and WhatsApp are not set up yet by the administrator. You will still see notifications under the bell.</div>' : ''}
      <p style="margin-top:0" class="muted">Choose how SPAR may contact you besides the bell. Your contact details are used only for system notifications.</p>
      <div class="fgrid"><div><label class="f" for="npE">E-mail address</label><input class="inp" type="email" id="npE" value="${esc(p.email || '')}"></div>
      <div><label class="f" for="npM">Mobile number (SMS)</label><input class="inp" type="tel" id="npM" value="${esc(p.mobile || '')}" placeholder="0771234567"></div>
      <div><label class="f" for="npW">WhatsApp number (if different)</label><input class="inp" type="tel" id="npW" value="${esc(p.whatsapp || '')}"></div></div>
      <div class="fset" style="margin-top:12px"><legend>Send me</legend>
        <label class="chk"><input type="checkbox" id="npcE" ${on('EMAIL', true) ? 'checked' : ''} ${avail.email ? '' : 'disabled'}> E-mails${avail.email ? '' : ' (not available yet)'}</label>
        <label class="chk"><input type="checkbox" id="npcS" ${on('SMS', false) ? 'checked' : ''} ${avail.sms ? '' : 'disabled'}> SMS messages${avail.sms ? '' : ' (not available yet)'}</label>
        <label class="chk"><input type="checkbox" id="npcW" ${on('WHATSAPP', false) ? 'checked' : ''} ${avail.whatsapp ? '' : 'disabled'}> WhatsApp messages${avail.whatsapp ? '' : ' (not available yet)'}</label></div>
      <label class="chk"><input type="checkbox" id="npOk" ${p.consentDate ? 'checked' : ''}> I agree that SPAR uses these contact details to send me work notifications (I can change this at any time).</label>`,
      [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', onClick: ov => {
        const v = { email: $('#npE', ov).value.trim(), mobile: $('#npM', ov).value.trim(), whatsapp: $('#npW', ov).value.trim() };
        if (v.email && !/^\S+@\S+\.\S+$/.test(v.email)) throw new Error('Enter a valid e-mail address.');
        if (v.mobile && v.mobile.replace(/\D/g, '').length < 9) throw new Error('Enter a valid mobile number.');
        const channels = { EMAIL: $('#npcE', ov).checked, SMS: $('#npcS', ov).checked, WHATSAPP: $('#npcW', ov).checked };
        const any = (channels.EMAIL && v.email) || ((channels.SMS || channels.WHATSAPP) && (v.mobile || v.whatsapp));
        if (any && !$('#npOk', ov).checked) throw new Error('Tick the consent box to receive messages outside the system.');
        let rec = list('notificationPreferences').find(x => x.userId === CU.id);
        if (!rec) { rec = stamp({ id, userId: CU.id }, true); list('notificationPreferences').push(rec); }
        Object.assign(rec, v, { channels, consentDate: $('#npOk', ov).checked ? (rec.consentDate || nowIso()) : '' }); stamp(rec);
        audit('NOTIFICATION_PREFERENCES_CHANGED', 'User', CU.id, Object.entries(channels).filter(x => x[1]).map(x => x[0]).join(', ') || 'only in the system');
        commit('Notification settings saved.');
      } }]);
  };
  // add it to the menu under your initials
  const baseUserMenu = userMenu;
  userMenu = function () {
    baseUserMenu();
    const f = document.querySelector('#modalRoot .overlay:last-child .modal-f');
    if (f && !f.querySelector('[data-np]')) { const b = document.createElement('button'); b.className = 'btn'; b.dataset.np = '1'; b.textContent = 'Notification settings'; b.onclick = () => { closeModal(); myNotificationSettings(); }; f.prepend(b); }
  };
})();
