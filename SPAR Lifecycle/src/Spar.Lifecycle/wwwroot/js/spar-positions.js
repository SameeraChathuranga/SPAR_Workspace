/* spar-positions.js - approval positions and delegations (Documents › Approval Positions).
   Approvers are not kept as lists of people. A position (Finance Manager, Regional Manager, CEO …) is a rule over the
   People module: the active employees with one of its designations (optionally in one department), within the
   requester's region / location / department when it is scoped. A form stage that names a position is worked out
   again every time it is shown, notified or acted on, so when a holder leaves, moves or becomes inactive the next
   holder takes over with no change to the workflow. Acting appointments replace the holders for their dates;
   delegations add a delegate for their dates; backups are used when nobody holds the position.
   The server applies exactly the same rules (Data/ApprovalPositions.cs) in AccessRules, ScopeFilter and the reminders.
   Loaded after spar-docs.js and spar-formdesign.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || typeof defAction !== 'function') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const X = window.SPARX || {};
  const list = k => (DB[k] || (DB[k] = []));
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const SCOPES = { COMPANY: 'Whole company', REGION: 'Requester’s region', LOCATION: 'Requester’s location', DEPARTMENT: 'Requester’s department' };
  const KINDS = { DELEGATE: 'Delegate (both may approve)', ACTING: 'Acting appointment (replaces the holder)', TEMPORARY: 'Temporary approver for a person' };

  /* ------------------------------------------------------------------ data */
  const SEED = [
    ['FIN_MGR', 'Finance Manager', /finance manager|chief financial|\bcfo\b|head of finance/i, 'COMPANY', []],
    ['HR_MGR', 'HR Manager', /\bhr manager|human resources manager|head of (hr|human)/i, 'COMPANY', []],
    ['REG_MGR', 'Regional Manager', /regional manager/i, 'REGION', ['OPS_MGR', 'HOO']],
    ['OPS_MGR', 'Operations Manager', /^operations manager/i, 'COMPANY', ['HOO']],
    ['HOO', 'Head of Operations', /head of operations/i, 'COMPANY', []],
    ['IT_MGR', 'IT Manager', /\bit manager|head of it/i, 'COMPANY', []],
    ['PROC_MGR', 'Procurement Manager', /procurement|purchasing manager/i, 'COMPANY', ['FIN_MGR']],
    ['COO', 'COO', /chief operating|\bcoo\b/i, 'COMPANY', ['HOO']],
    ['CEO', 'CEO', /chief executive|\bceo\b|managing director/i, 'COMPANY', []],
    ['STORE_MGR', 'Store Manager', /^store manager/i, 'LOCATION', ['REG_MGR']]
  ];
  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) {
      d = base(d);
      safe(() => {
        ['approvalPositions', 'approverDelegations'].forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
        X.ensurePermission(d, 'APPROVAL_POSITION_MANAGE', 'Manage approval positions (who approves, from People)', 'Documents');
        X.ensurePermission(d, 'DELEGATION_MANAGE', 'Make acting appointments and delegations for others', 'Documents');
        ['SYS_ADMIN'].forEach(r => { X.grantPermission(d, r, 'APPROVAL_POSITION_MANAGE'); X.grantPermission(d, r, 'DELEGATION_MANAGE'); });
        d.settings.seeds = d.settings.seeds || {};
        if (d.settings.seeds.positions1) return;
        const now = new Date().toISOString();
        SEED.forEach(([code, name, re, scope], i) => {
          if (d.approvalPositions.some(p => p.code === code)) return;
          d.approvalPositions.push({ id: 'POS-' + code, code, name, designationIds: d.designations.filter(x => re.test(x.name)).map(x => x.id), departmentId: '', scope, backups: [], status: 'ACTIVE', order: (i + 1) * 10,
            createdBy: 'SYSTEM', createdDate: now, modifiedBy: 'SYSTEM', modifiedDate: now });
        });
        SEED.forEach(([code, , , , backs]) => { const p = d.approvalPositions.find(x => x.code === code); if (p && !p.backups.length) p.backups = backs.map(b => ({ positionId: 'POS-' + b })); });
        // head of department from People: the department's head designation (where no named head is set yet)
        const HEAD = { 'DEP-OPS': /head of operations/i, 'DEP-IT': /\bit manager|head of it/i, 'DEP-FIN': /finance manager|head of finance/i, 'DEP-HR': /\bhr manager|head of (hr|human)/i };
        d.departments.forEach(dep => { if (dep.headDesignationId || dep.headUserId || !HEAD[dep.id]) return; const ds = d.designations.find(x => HEAD[dep.id].test(x.name)); if (ds) { dep.headDesignationId = ds.id; dep.modifiedDate = now; } });
        d.settings.seeds.positions1 = today();
      });
      return d;
    };
  }
  safe(() => { const m = CONFIG_META.find(x => x.key === 'departments'); if (m) { m.fields = m.fields || []; if (!m.fields.some(f => f.k === 'headDesignationId')) m.fields.push(R('headDesignationId', 'Head of department – designation (from People; used before the named head)', 'designations')); } });

  /* ------------------------------------------------------------------ rules (same as Data/ApprovalPositions.cs) */
  const activeStatus = new Set(); const refreshStatus = () => { activeStatus.clear(); list('employmentStatuses').forEach(s => { if (s.isActive) activeStatus.add(s.id); }); };
  const validDel = (x, t) => x.status === 'ACTIVE' && (!x.from || x.from <= t) && (!x.to || x.to >= t);
  const curEmp = masterId => { if (!masterId) return null; const mine = list('employments').filter(e => e.employeeMasterId === masterId).sort((a, b) => (b.sequence || 0) - (a.sequence || 0)); return mine.find(e => activeStatus.has(e.employmentStatusId)) || mine[0] || null; };
  /** Context of a form: the employee it is about (else the requester), its department and location. */
  function ctxOf(s) {
    refreshStatus();
    let emp = s.employmentId || '';
    if (!emp) { const u = byId('users', s.requesterId); const e = u && curEmp(u.employeeMasterId); emp = e ? e.id : ''; }
    return { employmentId: emp, departmentId: s.departmentId || '', locationId: s.locationId || '', requesterId: s.requesterId || '' };
  }
  /** Who may act for the position: Map userId → how ('holder' | 'acting' | 'backup' | 'delegate'). */
  /* A store user's browser holds only that store's people, so head-office positions look empty there. Then the server is asked
     (GET api/lookup/position-holders – names only) and the answer is kept for the session; open request forms are updated. */
  const REMOTE = new Map(), NAMES = new Map(), ASKED = new Set();
  const keyOf = (pid, c) => [pid, c.locationId || '', c.departmentId || '', c.employmentId || ''].join('|');
  function remote(positionId, ctx) {
    const k = keyOf(positionId, ctx); if (REMOTE.has(k)) return REMOTE.get(k);
    if (!ASKED.has(k) && typeof fetch === 'function') {
      ASKED.add(k);
      const q = new URLSearchParams({ positionId, locationId: ctx.locationId || '', departmentId: ctx.departmentId || '', employmentId: ctx.employmentId || '' });
      fetch('api/lookup/position-holders?' + q, { credentials: 'include' }).then(r => r.ok ? r.json() : []).then(rows => {
        const m = new Map(); (rows || []).forEach(x => { if (x.id !== ctx.requesterId) { m.set(x.id, 'holder'); NAMES.set(x.id, x.name); } }); REMOTE.set(k, m);
        document.querySelectorAll(`.modal [data-pos="${positionId}"]`).forEach(el => { el.textContent = m.size ? 'Today: ' + holderText(m) : 'Nobody holds this position – ask HR to set it up'; });
      }).catch(() => ASKED.delete(k));
    }
    return null;
  }
  function holders(positionId, ctx, depth) {
    const m = localHolders(positionId, ctx, depth);
    if (m.size || depth) return m;
    const r = remote(positionId, ctx || {});
    return r ? new Map(r) : m;
  }
  function localHolders(positionId, ctx, depth) {
    depth = depth || 0; const res = new Map(); if (depth > 3) return res;
    refreshStatus();
    const pos = list('approvalPositions').find(p => p.id === positionId && p.status === 'ACTIVE'); if (!pos) return res;
    const t = today(), reqEmp = byId('employments', ctx.employmentId);
    const loc = ctx.locationId || (reqEmp && reqEmp.locationId) || '', dept = ctx.departmentId || (reqEmp && reqEmp.departmentId) || '';
    const region = safe(() => byId('locations', loc).regionId, '');
    const des = new Set(pos.designationIds || []), users = DB.users.filter(u => u.status === 'ACTIVE');
    let hold = new Map();
    list('employments').forEach(e => {
      if (!des.has(e.designationId) || !activeStatus.has(e.employmentStatusId)) return;
      if (pos.departmentId && e.departmentId !== pos.departmentId) return;
      // regional managers usually sit at head office: a REGION scope on their user account counts as well
      if (pos.scope === 'REGION' && !(region && safe(() => byId('locations', e.locationId).regionId, '') === region)
        && !(region && users.some(u => u.employeeMasterId === e.employeeMasterId && list('userScopeAssignments').some(a => a.userId === u.id && a.status === 'ACTIVE' && a.scopeType === 'REGION' && a.regionId === region)))) return;
      if (pos.scope === 'LOCATION' && e.locationId !== loc) return;
      if (pos.scope === 'DEPARTMENT' && e.departmentId !== dept) return;
      users.filter(u => u.employeeMasterId && u.employeeMasterId === e.employeeMasterId).forEach(u => hold.set(u.id, 'holder'));
    });
    const dels = list('approverDelegations').filter(x => validDel(x, t));
    const acting = dels.filter(x => x.kind === 'ACTING' && x.fromPositionId === positionId && x.toUserId);
    if (acting.length) { hold = new Map(); acting.forEach(x => hold.set(x.toUserId, 'acting')); }
    hold.delete(ctx.requesterId);
    if (!hold.size) for (const b of (pos.backups || [])) {
      if (b.positionId) holders(b.positionId, ctx, depth + 1).forEach((v, k) => { if (v !== 'delegate') hold.set(k, 'backup'); });
      else if (b.userId && users.some(u => u.id === b.userId)) hold.set(b.userId, 'backup');
      hold.delete(ctx.requesterId);
      if (hold.size) break;
    }
    hold.forEach((v, k) => res.set(k, v));
    dels.filter(x => x.kind !== 'ACTING').forEach(x => { if ((x.fromPositionId === positionId || (x.fromUserId && hold.has(x.fromUserId))) && x.toUserId && users.some(u => u.id === x.toUserId) && !res.has(x.toUserId)) res.set(x.toUserId, 'delegate'); });
    res.delete(ctx.requesterId);
    return res;
  }
  const posName = id => safe(() => byId('approvalPositions', id).name, 'position');
  const VIA = { holder: '', acting: 'acting', backup: 'backup', delegate: 'delegate' };
  const holderText = m => [...m].map(([u, v]) => (NAMES.get(u) || userName(u)) + (VIA[v] ? ' (' + VIA[v] + ')' : '')).join(', ');
  window.SPAR_POS = {
    ctxOf, holders, posName, holderText,
    canAct: (positionId, s, userId) => holders(positionId, ctxOf(s)).has(userId || CU.id),
    /** What to record when someone acts on a position stage. */
    actedAs: (positionId, s, userId) => { const m = holders(positionId, ctxOf(s)), v = m.get(userId || CU.id); const hs = [...m].filter(([, w]) => w !== 'delegate').map(([u]) => userName(u));
      return { actedAs: posName(positionId), actedVia: v || '', actingFor: v === 'delegate' || v === 'backup' ? hs.join(', ') || posName(positionId) : '' }; },
    /** Holder of a department's head designation (Configuration › Departments). */
    deptHeadByDesignation: (departmentId) => { refreshStatus(); const dep = byId('departments', departmentId); if (!dep || !dep.headDesignationId) return null;
      const e = list('employments').find(x => x.departmentId === departmentId && x.designationId === dep.headDesignationId && activeStatus.has(x.employmentStatusId));
      const u = e && DB.users.find(x => x.status === 'ACTIVE' && x.employeeMasterId === e.employeeMasterId); return u ? u.id : null; },
    list: () => list('approvalPositions').filter(p => p.status === 'ACTIVE').sort((a, b) => (a.order || 0) - (b.order || 0))
  };

  /* ------------------------------------------------------------------ actions */
  defAction('pos.save', p => ['PUT', '/api/v1/approval-positions/' + (p.id || 'new')], p => {
    if (!hasPermission('APPROVAL_POSITION_MANAGE') && !hasPermission('CONFIG_EDIT_ALL')) throw new Error('Only position administrators can change approval positions.');
    const name = String(p.name || '').trim(); if (name.length < 2) throw new Error('Give the position a name.');
    if (!(p.designationIds || []).length) throw new Error('Choose at least one designation from People.');
    if (!SCOPES[p.scope]) throw new Error('Choose where the holder is looked for.');
    if (list('approvalPositions').some(x => x.id !== p.id && x.status === 'ACTIVE' && x.name.toLowerCase() === name.toLowerCase())) throw new Error('Another position has this name.');
    let r = p.id && byId('approvalPositions', p.id);
    const backups = (p.backups || []).filter(b => b && (b.positionId || b.userId) && b.positionId !== p.id).slice(0, 3);
    if (!r) { const code = name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'POS'; r = stamp({ id: 'POS-' + code + (byId('approvalPositions', 'POS-' + code) ? '_' + Date.now().toString(36).toUpperCase() : ''), code, order: 900 }, true); list('approvalPositions').push(r); }
    Object.assign(r, { name, designationIds: p.designationIds, departmentId: p.departmentId || '', scope: p.scope, backups, status: p.active === false ? 'INACTIVE' : 'ACTIVE' });
    stamp(r); audit('APPROVAL_POSITION_SAVED', 'ApprovalPosition', r.id, name + ': ' + p.designationIds.map(x => nm('designations', x)).join(', ') + ' · ' + SCOPES[p.scope]);
    return r;
  }, true);
  defAction('dlg.save', p => ['POST', '/api/v1/delegations'], p => {
    const mgr = hasPermission('DELEGATION_MANAGE');
    const kind = KINDS[p.kind] ? p.kind : 'DELEGATE';
    if (!p.toUserId) throw new Error('Choose who acts.');
    if (!p.from || !p.to || p.from > p.to) throw new Error('Give a valid start and end date.');
    if (p.to < today()) throw new Error('The end date is in the past.');
    if (!mgr) { if (kind === 'ACTING' || p.fromPositionId) throw new Error('Only HR can make acting appointments or delegate a position.'); p.fromUserId = CU.id; }
    if (kind === 'ACTING' && !p.fromPositionId) throw new Error('Choose the position for the acting appointment.');
    if (!p.fromPositionId && !p.fromUserId) throw new Error('Choose whose approvals are delegated.');
    if (p.toUserId === p.fromUserId) throw new Error('A person cannot delegate to themselves.');
    const r = stamp({ id: uid('DLG'), kind, fromPositionId: p.fromPositionId || '', fromUserId: p.fromUserId || '', toUserId: p.toUserId, from: p.from, to: p.to, reason: String(p.reason || '').trim(), status: 'ACTIVE' }, true);
    list('approverDelegations').push(r);
    audit('DELEGATION_CREATED', 'Delegation', r.id, `${KINDS[kind]}: ${p.fromPositionId ? posName(p.fromPositionId) : userName(p.fromUserId)} → ${userName(p.toUserId)}, ${p.from} to ${p.to}${r.reason ? ' – ' + r.reason : ''}`);
    X.notifyUsers && X.notifyUsers([p.toUserId], 'You can now approve for ' + (p.fromPositionId ? posName(p.fromPositionId) : userName(p.fromUserId)), `From ${p.from} to ${p.to}. Waiting approvals appear in Digital Forms › My tasks.`, { m: 'eforms', p: {} }, 'DELEGATION');
    return r;
  }, true);
  defAction('dlg.cancel', p => ['DELETE', '/api/v1/delegations/' + p.id], p => {
    const r = byId('approverDelegations', p.id); if (!r) throw new Error('Not found.');
    if (!hasPermission('DELEGATION_MANAGE') && r.fromUserId !== CU.id) throw new Error('You can only cancel your own delegations.');
    r.status = 'CANCELLED'; stamp(r); audit('DELEGATION_CANCELLED', 'Delegation', r.id, `${r.fromPositionId ? posName(r.fromPositionId) : userName(r.fromUserId)} → ${userName(r.toUserId)}`);
    return r;
  }, true);

  /* ------------------------------------------------------------------ screen */
  MODULES.push({ k: 'positions', l: 'Approval Positions', i: 'users', p: ['APPROVAL_POSITION_MANAGE', 'DELEGATION_MANAGE', 'FORM_DESIGN', 'FORM_APPROVE'], g: 'Documents' });
  if (typeof sortModules === 'function') sortModules();
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur == null ? '' : cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  const usersOpt = () => DB.users.filter(u => u.status === 'ACTIVE' && u.accountType !== 'VENDOR').sort((a, b) => String(a.name).localeCompare(b.name)).map(u => [u.id, u.name]);
  // holders across the company: for a scoped position, one line per region / location that has a holder
  function holdersEverywhere(p) {
    if (p.scope === 'COMPANY' || p.scope === 'DEPARTMENT') { const m = holders(p.id, { employmentId: '', departmentId: '', locationId: '', requesterId: '' }); return m.size ? [['', holderText(m)]] : []; }
    const rows = [];
    if (p.scope === 'REGION') list('regions').filter(r => r.status !== 'INACTIVE').forEach(r => { const l = DB.locations.find(x => x.regionId === r.id); if (!l) return; const m = holders(p.id, { employmentId: '', departmentId: '', locationId: l.id, requesterId: '' }); rows.push([r.name, m.size ? holderText(m) : '']); });
    else DB.locations.filter(l => l.status !== 'INACTIVE').forEach(l => { const m = holders(p.id, { employmentId: '', departmentId: '', locationId: l.id, requesterId: '' }); if (m.size) rows.push([l.name, holderText(m)]); });
    return rows;
  }
  window.posEdit = id => {
    const p = id ? byId('approvalPositions', id) : null;
    const des = list('designations').filter(x => x.status !== 'INACTIVE').sort((a, b) => String(a.name).localeCompare(b.name));
    const posOpts = SPAR_POS.list().filter(x => !p || x.id !== p.id).map(x => ['P:' + x.id, 'Position: ' + x.name]), uOpts = usersOpt().map(([k, l]) => ['U:' + k, 'Person: ' + l]);
    const b = (p && p.backups) || [];
    const bSel = i => `<select class="inp" id="posB${i}"><option value="">—</option>${opt(posOpts.concat(uOpts), b[i] ? (b[i].positionId ? 'P:' + b[i].positionId : 'U:' + b[i].userId) : '')}</select>`;
    openModal(p ? 'Edit ' + p.name : 'New approval position', `<div class="fgrid">
      <div><label class="f" for="posName">Position name <span class="req">*</span></label><input class="inp" id="posName" value="${esc(p ? p.name : '')}" placeholder="e.g. Finance Manager"></div>
      <div><label class="f" for="posScope">Look for the holder in <span class="req">*</span></label><select class="inp" id="posScope">${opt(Object.entries(SCOPES), p ? p.scope : 'COMPANY')}</select></div>
      <div class="full"><span class="f" style="display:block;font-size:12.5px;font-weight:600;color:var(--muted);margin-bottom:4px">Designations from People <span class="req">*</span></span><div class="pos-des">${des.map(x => `<label class="chk"><input type="checkbox" class="posDes" value="${x.id}" ${p && (p.designationIds || []).includes(x.id) ? 'checked' : ''}> ${esc(x.name)} <span class="small muted">${esc(nm('departments', x.departmentId) || '')}</span></label>`).join('')}</div></div>
      <div><label class="f" for="posDept">Only in this department (optional)</label><select class="inp" id="posDept"><option value="">Any department</option>${opt(activeList('departments').map(x => [x.id, x.name]), p ? p.departmentId : '')}</select></div>
      <div><label class="chk" style="margin-top:22px"><input type="checkbox" id="posActive" ${!p || p.status === 'ACTIVE' ? 'checked' : ''}> In use</label></div>
      <div class="full"><span class="f" style="display:block;font-size:12.5px;font-weight:600;color:var(--muted)">Backups when nobody holds it (in order)</span><div class="fgrid">${bSel(0)}${bSel(1)}${bSel(2)}</div></div></div>`,
      [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', onClick: o => {
        const backups = [0, 1, 2].map(i => o.querySelector('#posB' + i).value).filter(Boolean).map(v => v[0] === 'P' ? { positionId: v.slice(2) } : { userId: v.slice(2) });
        return modalRun(o, 'pos.save', () => ({ id: p && p.id, name: o.querySelector('#posName').value, scope: o.querySelector('#posScope').value, departmentId: o.querySelector('#posDept').value,
          designationIds: [...o.querySelectorAll('.posDes:checked')].map(x => x.value), backups, active: o.querySelector('#posActive').checked }), 'Position saved.', () => render());
      } }], 'wide');
  };
  window.dlgNew = mine => {
    const mgr = hasPermission('DELEGATION_MANAGE') && !mine;
    openModal(mine ? 'Delegate my approvals' : 'New delegation or acting appointment', `<div class="fgrid">
      ${mgr ? `<div class="full"><label class="f" for="dlgKind">Type <span class="req">*</span></label><select class="inp" id="dlgKind" onchange="document.getElementById('dlgFromWrap').dataset.k=this.value">${opt(Object.entries(KINDS), 'DELEGATE')}</select></div>
      <div class="full" id="dlgFromWrap"><label class="f" for="dlgFrom">For <span class="req">*</span></label><select class="inp" id="dlgFrom"><option value="">Select…</option>${opt(SPAR_POS.list().map(x => ['P:' + x.id, 'Position: ' + x.name]).concat(usersOpt().map(([k, l]) => ['U:' + k, 'Person: ' + l])), '')}</select><div class="help">An acting appointment must be for a position.</div></div>`
      : `<div class="full alert info" style="margin:0">While you are away, the person you choose can approve everything that would come to you. You can still approve too.</div>`}
      <div class="full"><label class="f" for="dlgTo">Who acts <span class="req">*</span></label><select class="inp" id="dlgTo"><option value="">Select…</option>${opt(usersOpt().filter(([k]) => k !== CU.id || mgr), '')}</select></div>
      <div><label class="f" for="dlgA">From <span class="req">*</span></label><input class="inp" type="date" id="dlgA" value="${today()}"></div>
      <div><label class="f" for="dlgB">To <span class="req">*</span></label><input class="inp" type="date" id="dlgB"></div>
      <div class="full"><label class="f" for="dlgWhy">Reason</label><input class="inp" id="dlgWhy" placeholder="e.g. annual leave"></div></div>`,
      [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', onClick: o => {
        const fr = mgr ? o.querySelector('#dlgFrom').value : 'U:' + CU.id;
        return modalRun(o, 'dlg.save', () => ({ kind: mgr ? o.querySelector('#dlgKind').value : 'DELEGATE', fromPositionId: fr && fr[0] === 'P' ? fr.slice(2) : '', fromUserId: fr && fr[0] === 'U' ? fr.slice(2) : '',
          toUserId: o.querySelector('#dlgTo').value, from: o.querySelector('#dlgA').value, to: o.querySelector('#dlgB').value, reason: o.querySelector('#dlgWhy').value }), 'Delegation saved.', () => render());
      } }]);
  };
  window.dlgCancel = id => confirmDlg('Cancel this delegation? It stops at once.', () => run('dlg.cancel', { id }, 'Delegation cancelled.'), { yes: 'Cancel delegation' });
  let WHO = '';
  window.posWho = v => { WHO = v; render(); };

  VIEWS.positions = function () {
    const mgr = hasPermission('APPROVAL_POSITION_MANAGE') || hasPermission('CONFIG_EDIT_ALL'), dmgr = hasPermission('DELEGATION_MANAGE');
    const tab = ROUTE.p.tab || 'positions', t = today();
    const head = pageHead('Approval positions', 'Who approves comes from People: each position is a designation, looked for in the requester’s region, location or department. When people change jobs, workflows follow automatically.',
      `<button class="btn" onclick="dlgNew(true)">${ic('users')}Delegate my approvals</button>${mgr ? `<button class="btn pri" onclick="posEdit()">${ic('plus')}New position</button>` : ''}`) +
      `<div class="tabs" role="tablist">${[['positions', 'Positions'], ['delegations', 'Delegations and acting'], ['who', 'Who approves?']].map(([k, l]) => `<button class="tab" role="tab" aria-selected="${tab === k}" onclick="go('positions',{tab:'${k}'})">${l}</button>`).join('')}</div>`;
    if (tab === 'delegations') {
      const rows = list('approverDelegations').filter(x => dmgr || x.fromUserId === CU.id || x.toUserId === CU.id).sort((a, b) => String(b.from).localeCompare(a.from));
      const state = x => x.status !== 'ACTIVE' ? badge('Cancelled', '') : x.to < t ? badge('Ended', '') : x.from > t ? badge('Starts ' + x.from, 'blue') : badge('Active now', 'green');
      return head + `<div class="panel">${dmgr ? `<div class="pb"><button class="btn pri" onclick="dlgNew(false)">${ic('plus')}New delegation or acting appointment</button></div>` : ''}${table([
        { h: 'For', f: x => `<b>${esc(x.fromPositionId ? posName(x.fromPositionId) : userName(x.fromUserId))}</b><div class="small muted">${esc(KINDS[x.kind] || x.kind)}</div>` },
        { h: 'Who acts', f: x => esc(userName(x.toUserId)) }, { h: 'Dates', f: x => `${esc(x.from)} – ${esc(x.to)}` }, { h: 'Reason', f: x => esc(x.reason || '—') }, { h: 'Status', f: state },
        { h: '', f: x => x.status === 'ACTIVE' && x.to >= t && (dmgr || x.fromUserId === CU.id) ? `<button class="btn sm" onclick="dlgCancel('${x.id}')">Cancel</button>` : '' }], rows, { empty: 'No delegations.' })}</div>`;
    }
    if (tab === 'who') {
      const emps = safe(() => scopedEmployments(true), []).map(er => [er.id, (er.employeeId || '') + ' ' + safe(() => byId('employeeMasters', er.employeeMasterId).fullName, '') + ' – ' + nm('locations', er.locationId)]).sort((a, b) => a[1].localeCompare(b[1]));
      const er = byId('employments', WHO);
      const ctx = er ? { employmentId: er.id, departmentId: er.departmentId, locationId: er.locationId, requesterId: '' } : null;
      return head + `<div class="panel"><div class="pb"><label class="f" for="posWho">A request from (or about) this employee</label><select class="inp" id="posWho" style="max-width:520px" onchange="posWho(this.value)"><option value="">Choose an employee…</option>${opt(emps, WHO)}</select></div>
        ${ctx ? table([{ h: 'Position', f: p => `<b>${esc(p.name)}</b><div class="small muted">${esc(SCOPES[p.scope])}</div>` }, { h: 'Would go to', f: p => { const m = holders(p.id, ctx); return m.size ? esc(holderText(m)) : '<span class="badge b-red">Nobody – no holder or backup</span>'; } }], SPAR_POS.list())
          + (er.departmentId ? `<div class="pb small">Head of department (${esc(nm('departments', er.departmentId))}): <b>${esc(userName(SPAR_POS.deptHeadByDesignation(er.departmentId) || safe(() => byId('departments', er.departmentId).headUserId, '')) || '—')}</b></div>` : '') : ''}</div>`;
    }
    const ps = list('approvalPositions').slice().sort((a, b) => (a.order || 0) - (b.order || 0));
    const empty = ps.filter(p => p.status === 'ACTIVE' && !holdersEverywhere(p).some(r => r[1]));
    return head + (empty.length ? `<div class="alert warn"><b>${empty.length} position${empty.length === 1 ? ' has' : 's have'} nobody:</b> ${esc(empty.map(p => p.name).join(', '))}. Choose the designation in People, or set a backup, before using ${empty.length === 1 ? 'it' : 'them'} in a workflow.</div>` : '') +
      `<div class="panel">${table([
        { h: 'Position', f: p => `<b>${esc(p.name)}</b>${p.status !== 'ACTIVE' ? ' ' + badge('Not used', '') : ''}<div class="small muted">${esc(SCOPES[p.scope] || p.scope)}${p.departmentId ? ' · ' + esc(nm('departments', p.departmentId)) : ''}</div>` },
        { h: 'Designations (People)', f: p => esc((p.designationIds || []).map(x => nm('designations', x)).join(', ') || '—') },
        { h: 'Held by today', f: p => { const r = holdersEverywhere(p); return r.length ? r.map(([w, h]) => `<div class="small">${w ? '<span class="muted">' + esc(w) + ':</span> ' : ''}${h ? esc(h) : '<span class="badge b-red">nobody</span>'}</div>`).join('') : '<span class="badge b-red">Nobody</span>'; } },
        { h: 'Backups', f: p => esc((p.backups || []).map(b => b.positionId ? posName(b.positionId) : userName(b.userId)).join(' → ') || '—') },
        { h: '', f: p => mgr ? `<button class="btn sm" onclick="posEdit('${p.id}')">Edit</button>` : '' }], ps, { empty: 'No positions yet.' })}</div>`;
  };

  const css = document.createElement('style');
  css.textContent = `.pos-des{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:0 12px;max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:6px;padding:6px 10px}`;
  document.head.appendChild(css);
})();
