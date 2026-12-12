/* spar-userperms.js - permissions for one person, on top of their roles (Administration › User Permissions).
   - Helpdesk division: IT, Maintenance, or both (top management).
   - Support groups the person works in, and the issue types they handle in each (blank = all of that group's issue types).
   - Any permission given to or taken from this person only (userPermissions: GRANT / DENY; a removal wins over a role).
   The server applies the same personal permissions (RecordStore.ComputePerms) and only account managers may change them,
   never for themselves (AccessRules). Loaded after spar-hddiv.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || typeof defAction !== 'function' || typeof permsOf !== 'function') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = () => DB.userPermissions || [];
  const DIV_CODES = ['HD_DIV_IT', 'HD_DIV_FM', 'HD_DIV_ALL'];

  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) { d = base(d); if (!Array.isArray(d.userPermissions)) d.userPermissions = []; return d; };
  }

  // personal permissions apply on top of the roles
  const basePerms = permsOf;
  permsOf = function (userId) {
    const s = basePerms.apply(this, arguments);
    if (s && !s.__own) {
      const own = list().filter(x => x.status === 'ACTIVE' && x.userId === userId && DB.permissions.some(p => p.code === x.permissionCode && p.status === 'ACTIVE'));
      own.filter(x => x.effect !== 'DENY').forEach(x => s.add(x.permissionCode));
      own.filter(x => x.effect === 'DENY').forEach(x => s.delete(x.permissionCode));
      try { Object.defineProperty(s, '__own', { value: true }); } catch (e) { /* frozen */ }
    }
    return s;
  };
  // what the roles alone give (for the screen)
  const rolePerms = userId => {
    const ids = new Set(safe(() => rolesOf(userId).map(r => r.id), [])), out = new Set();
    DB.rolePermissions.forEach(rp => { if (rp.status === 'ACTIVE' && ids.has(rp.roleId)) { const p = byId('permissions', rp.permissionId); if (p && p.status === 'ACTIVE') out.add(p.code); } });
    return out;
  };
  const ownOf = (userId, code) => list().find(x => x.userId === userId && x.permissionCode === code && x.status === 'ACTIVE');

  /* ------------------------------------------------------------------ actions */
  defAction('uperm.save', p => ['PUT', '/api/v1/users/' + p.userId + '/permissions'], p => {
    AZ.require('USER_ACCOUNTS_MANAGE');
    const u = byId('users', p.userId); if (!u) throw new Error('User not found.');
    if (u.id === CU.id) throw new Error('You cannot change your own permissions. Ask another account manager.');
    if (!Array.isArray(DB.userPermissions)) DB.userPermissions = [];
    const want = Object.assign({}, p.perms || {});
    if (p.division !== undefined) {   // the division choice is three personal permissions
      const D = { '': {}, IT: { HD_DIV_IT: 'GRANT', HD_DIV_FM: 'DENY', HD_DIV_ALL: 'DENY' }, FM: { HD_DIV_FM: 'GRANT', HD_DIV_IT: 'DENY', HD_DIV_ALL: 'DENY' }, ALL: { HD_DIV_ALL: 'GRANT' } }[p.division];
      if (!D) throw new Error('Choose a helpdesk division.');
      DIV_CODES.forEach(c => { want[c] = D[c] || ''; });
    }
    const changes = [];
    Object.entries(want).forEach(([code, eff]) => {
      if (!DB.permissions.some(x => x.code === code)) throw new Error('Unknown permission ' + code + '.');
      if (eff && !['GRANT', 'DENY'].includes(eff)) throw new Error('Unknown choice for ' + code + '.');
      if (code === 'DATA_ADMIN' && eff === 'GRANT' && !hasPermission('DATA_ADMIN')) throw new Error('Only a data administrator can give the data administrator permission.');
      const id = 'UPM-' + u.id + '-' + code;
      let r = DB.userPermissions.find(x => x.id === id);
      const now = r && r.status === 'ACTIVE' ? r.effect : '';
      if (now === eff) return;
      if (!r) { r = stamp({ id, userId: u.id, permissionCode: code, effect: eff || 'GRANT', status: eff ? 'ACTIVE' : 'INACTIVE' }, true); DB.userPermissions.push(r); }
      else { r.effect = eff || r.effect; r.status = eff ? 'ACTIVE' : 'INACTIVE'; stamp(r); }
      changes.push((eff === 'GRANT' ? '+' : eff === 'DENY' ? '−' : '±') + code);
    });
    if (!changes.length) throw new Error('Nothing was changed.');
    _permCache = {}; if (typeof _scopeCache !== 'undefined') _scopeCache = {};
    AuditService.log('USER_PERMISSIONS_CHANGED', 'User', u.id, u.code + ': ' + changes.join(', '));
    return u;
  }, true);

  defAction('utech.save', p => ['PUT', '/api/v1/users/' + p.userId + '/support-groups'], p => {
    if (!hasPermission('HELPDESK_MANAGE_CATALOGUE') && !hasPermission('CONFIG_EDIT_ALL')) throw new Error('Only helpdesk configuration managers can change support groups.');
    const u = byId('users', p.userId); if (!u) throw new Error('User not found.');
    const changes = [];
    Object.entries(p.groups || {}).forEach(([gid, g]) => {
      if (!byId('supportGroups', gid)) throw new Error('Unknown support group.');
      let r = DB.technicianAssignments.find(x => x.userId === u.id && x.supportGroupId === gid && x.status === 'ACTIVE') || DB.technicianAssignments.find(x => x.userId === u.id && x.supportGroupId === gid);
      const types = (g.issueTypeIds || []).filter(id => byId('ticketSubcategories', id));
      if (g.member) {
        if (!r) { r = stamp({ id: uid('TAS'), userId: u.id, supportGroupId: gid, status: 'ACTIVE', issueTypeIds: types }, true); DB.technicianAssignments.push(r); changes.push('+' + nm('supportGroups', gid)); }
        else if (r.status !== 'ACTIVE' || JSON.stringify(r.issueTypeIds || []) !== JSON.stringify(types)) { r.status = 'ACTIVE'; r.issueTypeIds = types; stamp(r); changes.push(nm('supportGroups', gid) + ' (' + (types.length || 'all') + ' issue types)'); }
      } else if (r && r.status === 'ACTIVE') { r.status = 'INACTIVE'; stamp(r); changes.push('−' + nm('supportGroups', gid)); }
    });
    if (!changes.length) throw new Error('Nothing was changed.');
    AuditService.log('TECHNICIAN_GROUPS_CHANGED', 'User', u.id, u.code + ': ' + changes.join(', '));
    return u;
  }, true);

  /* ------------------------------------------------------------------ screen */
  MODULES.push({ k: 'userperms', l: 'User Permissions', i: 'key', p: ['USER_ACCOUNTS_MANAGE'], g: 'Administration' });
  if (typeof sortModules === 'function') sortModules();
  let Q_ = '';
  window.upFilter = v => { Q_ = String(v || ''); const s = Q_.trim().toLowerCase(); document.querySelectorAll('#upPerms tr[data-s]').forEach(r => { r.hidden = !!s && !r.dataset.s.includes(s); }); };
  window.upPick = id => go('userperms', { id });
  const divNow = uId => { const g = c => (ownOf(uId, c) || {}).effect; return g('HD_DIV_ALL') === 'GRANT' ? 'ALL' : g('HD_DIV_IT') === 'GRANT' ? 'IT' : g('HD_DIV_FM') === 'GRANT' ? 'FM' : ''; };
  const subName = s => { const c = byId('ticketCategories', s.categoryId); return s.issueArea === 'FM' && c ? (c.code === 'FMG_BH' ? c.name + ' ' + s.name : c.name + '-' + s.name) : s.name; };

  VIEWS.userperms = function () {
    const users = DB.users.filter(u => u.status === 'ACTIVE').sort((a, b) => String(a.name).localeCompare(b.name));
    const u = byId('users', ROUTE.p.id);
    const picker = `<div class="panel"><div class="pb"><label class="f" for="upUser">Person</label><select class="inp" id="upUser" onchange="upPick(this.value)"><option value="">Choose a user…</option>${users.map(x => `<option value="${x.id}" ${u && u.id === x.id ? 'selected' : ''}>${esc(x.name)} (${esc(x.code)})</option>`).join('')}</select></div></div>`;
    const head = pageHead('User permissions', 'What one person may do, on top of their roles: helpdesk division, support groups and issue types, and any extra permission given or taken away.');
    if (!u) return head + picker;
    const self = u.id === CU.id, canTech = hasPermission('HELPDESK_MANAGE_CATALOGUE') || hasPermission('CONFIG_EDIT_ALL');
    const roles = safe(() => rolesOf(u.id), []), fromRoles = rolePerms(u.id), eff = permsOf(u.id);
    const divs = safe(() => SPAR_HDDIV.userDivs(u.id), ['IT', 'FM']);
    const dn = divNow(u.id);
    const divTxt = divs.length === 2 ? 'IT and Maintenance' : divs[0] === 'IT' ? 'IT only' : 'Maintenance only';

    const divHtml = `<div class="panel"><div class="panel-h"><span>Helpdesk division</span><span class="small muted">Now: <b>${divTxt}</b></span></div><div class="pb">
      <p class="small muted" style="margin-top:0">IT tickets go only to IT people and maintenance tickets only to maintenance people. Top management sees both, including in reports.</p>
      <div class="up-divs" role="radiogroup" aria-label="Helpdesk division">${[['', 'From roles', 'Use what the person’s roles give'], ['IT', 'IT', 'IT department: IT tickets only'], ['FM', 'Maintenance', 'Development department: maintenance tickets only'], ['ALL', 'Both (top management)', 'Sees IT and maintenance tickets and reports']]
        .map(([v, l, d]) => `<label class="up-div ${dn === v ? 'on' : ''}"><input type="radio" name="upDiv" value="${v}" ${dn === v ? 'checked' : ''} ${self ? 'disabled' : ''}><span><b>${esc(l)}</b><small>${esc(d)}</small></span></label>`).join('')}</div></div></div>`;

    const groups = Q.active('supportGroups');
    const subsFor = g => Q.active('ticketSubcategories', s => (s.issueArea === 'FM' || s.issueArea === 'IT') && (!g.division || s.issueArea === g.division)).sort((a, b) => (a.issueArea || '').localeCompare(b.issueArea || '') || (a.order || 0) - (b.order || 0));
    const techHtml = `<div class="panel"><div class="panel-h"><span>Support groups and issue types</span>${canTech && !self ? `<button class="btn sm pri" onclick="upSaveTech('${u.id}')">Save groups</button>` : ''}</div><div class="pb">
      <p class="small muted" style="margin-top:0">Tickets are sent to the members of the issue’s support group. Tick the issue types this person handles in a group; leave all unticked to handle every issue type of that group.</p>
      ${groups.map(g => { const m = Q.active('technicianAssignments', x => x.userId === u.id && x.supportGroupId === g.id)[0], subs = subsFor(g), sel = new Set((m && m.issueTypeIds) || []);
        return `<details class="up-grp" ${m ? 'open' : ''} data-g="${g.id}"><summary><label class="chk" onclick="event.stopPropagation()"><input type="checkbox" class="upMem" ${m ? 'checked' : ''} ${canTech && !self ? '' : 'disabled'}> <b>${esc(g.name)}</b></label> <span class="small muted">${g.division === 'FM' ? 'Maintenance' : g.division === 'IT' ? 'IT' : 'Both'}${m ? ' · ' + (sel.size ? sel.size + ' issue types' : 'all issue types') : ''}</span></summary>
          ${subs.length ? `<div class="up-subs">${subs.map(s => `<label class="chk"><input type="checkbox" class="upSub" value="${s.id}" ${sel.has(s.id) ? 'checked' : ''} ${canTech && !self ? '' : 'disabled'}> ${esc(subName(s))}</label>`).join('')}</div>` : '<div class="small muted" style="padding:6px 0">This group has no Report Issue issue types.</div>'}</details>`; }).join('')}
      ${canTech ? '' : '<div class="small muted">Only helpdesk configuration managers can change support groups.</div>'}</div></div>`;

    const perms = DB.permissions.filter(p => p.status === 'ACTIVE').sort((a, b) => String(a.module || '').localeCompare(b.module || '') || a.code.localeCompare(b.code));
    const permHtml = `<div class="panel"><div class="panel-h"><span>Custom permissions for this person <span class="small muted">(special cases only – normally use Permission Groups)</span></span><input class="inp" type="search" style="max-width:260px" placeholder="Search permissions" value="${esc(Q_)}" oninput="upFilter(this.value)" aria-label="Search permissions"></div>
      <div class="tbl-wrap" style="max-height:60vh;overflow:auto"><table class="t" id="upPerms"><thead><tr><th>Permission</th><th>Area</th><th>From roles</th><th>For this person</th><th>Result</th></tr></thead><tbody>
      ${perms.map(p => { const o = ownOf(u.id, p.code), v = o ? o.effect : '';
        return `<tr data-s="${esc((p.code + ' ' + p.name + ' ' + (p.module || '')).toLowerCase())}"><td><b class="mono small">${esc(p.code)}</b><div class="small muted">${esc(p.name)}</div></td><td class="small">${esc(p.module || '')}</td><td>${fromRoles.has(p.code) ? badge('Yes', 'green') : '<span class="muted">—</span>'}</td>
          <td><select class="inp upPerm" data-code="${esc(p.code)}" data-was="${v}" ${self || DIV_CODES.includes(p.code) ? 'disabled' : ''}><option value="" ${!v ? 'selected' : ''}>As roles</option><option value="GRANT" ${v === 'GRANT' ? 'selected' : ''}>Give</option><option value="DENY" ${v === 'DENY' ? 'selected' : ''}>Take away</option></select></td>
          <td>${eff.has(p.code) ? badge('Allowed', 'green') : '<span class="muted small">Not allowed</span>'}</td></tr>`; }).join('')}</tbody></table></div></div>`;

    return head + picker + `<div class="panel"><div class="pb" style="display:flex;gap:16px;flex-wrap:wrap;align-items:center"><div style="flex:1;min-width:220px"><b style="font-size:16px">${esc(u.name)}</b><div class="small muted">${esc(u.code)} · Groups: ${roles.map(r => `<a href="#" onclick="event.preventDefault();go('permgroups',{id:'${r.id}'})">${esc(r.name)}</a>`).join(', ') || 'none'} · Locations: ${esc(safe(() => scopeOf(u.id).label, ''))}</div></div>
      ${self ? '<div class="alert warn" style="margin:0">You cannot change your own permissions. Ask another account manager.</div>' : `<button class="btn pri" onclick="upSave('${u.id}')">Save permissions</button>`}<button class="btn" onclick="uiUserEdit('${u.id}')">Roles and locations</button></div></div>`
      + divHtml + techHtml + permHtml;
  };
  window.upSave = id => {
    const perms = {};
    document.querySelectorAll('#upPerms select.upPerm:not([disabled])').forEach(s => { if (s.value !== s.dataset.was) perms[s.dataset.code] = s.value; });
    const r = document.querySelector('input[name=upDiv]:checked'), was = divNow(id);
    const p = { userId: id, perms }; if (r && r.value !== was) p.division = r.value;
    if (!Object.keys(perms).length && p.division === undefined) return toast('Nothing was changed.', 'warn');
    run('uperm.save', p, 'Permissions saved.', () => render());
  };
  window.upSaveTech = id => {
    const groups = {};
    document.querySelectorAll('.up-grp').forEach(d => { groups[d.dataset.g] = { member: d.querySelector('.upMem').checked, issueTypeIds: [...d.querySelectorAll('.upSub:checked')].map(x => x.value) }; });
    run('utech.save', { userId: id, groups }, 'Support groups saved.', () => render());
  };
  document.addEventListener('change', e => { if (e.target && e.target.name === 'upDiv') document.querySelectorAll('.up-div').forEach(l => l.classList.toggle('on', l.contains(e.target))); });

  // Configuration › Technician assignments › Add: one technician, several support groups at once
  if (typeof openCfg === 'function') {
    const baseCfg = openCfg;
    openCfg = function (key, id) {
      if (key !== 'technicianAssignments' || id) return baseCfg.apply(this, arguments);
      if (!hasPermission('HELPDESK_MANAGE_CATALOGUE') && !hasPermission('CONFIG_EDIT_ALL')) return toast('You can view but not edit this list.', 'err');
      const users = DB.users.filter(u => u.status === 'ACTIVE' && u.accountType !== 'VENDOR').sort((a, b) => String(a.name).localeCompare(b.name));
      const groups = Q.active('supportGroups');
      const divL = g => g.division === 'FM' ? 'Maintenance' : g.division === 'IT' ? 'IT' : 'Both';
      openModal('Add technician assignments', `<div class="fgrid"><div class="full"><label class="f" for="taUser">Technician <span class="req">*</span></label><select class="inp" id="taUser" onchange="taSync()"><option value="">Select…</option>${users.map(u => `<option value="${u.id}">${esc(u.name)} (${esc(u.code)})</option>`).join('')}</select></div>
        <div class="full"><span class="f" style="display:block;font-size:12.5px;font-weight:600;color:var(--muted);margin-bottom:4px">Support groups <span class="req">*</span></span>
        <div role="group" aria-label="Support groups" class="ta-groups">${groups.map(g => `<label class="chk"><input type="checkbox" class="taG" value="${g.id}"> <span><b>${esc(g.name)}</b> <span class="small muted">${divL(g)}</span></span></label>`).join('')}</div>
        <div class="help">Tick every group this technician works in. Groups they are already in are ticked and greyed out. Limit the issue types they handle on User Permissions.</div></div></div>`,
        [{ label: 'Cancel' }, { label: 'Add to groups', cls: 'pri', onClick: ov => {
          const u = ov.querySelector('#taUser').value, gs = [...ov.querySelectorAll('.taG:checked:not([disabled])')].map(x => x.value);
          if (!u) throw new Error('Choose the technician.');
          if (!gs.length) throw new Error('Tick at least one support group.');
          const map = {}; gs.forEach(g => { map[g] = { member: true, issueTypeIds: [] }; });
          return modalRun(ov, 'utech.save', () => ({ userId: u, groups: map }), `Added to ${gs.length} support group${gs.length === 1 ? '' : 's'}.`, () => render());
        } }], 'wide');
      window.taSync = () => {
        const u = document.getElementById('taUser').value;
        const mine = new Set(Q.active('technicianAssignments', x => x.userId === u).map(x => x.supportGroupId));
        document.querySelectorAll('.taG').forEach(c => { const has = !!u && mine.has(c.value); c.checked = has; c.disabled = has; });
      };
    };
  }

  // a "Permissions" button next to each user on User accounts
  const baseRender = render;
  render = function () {
    const out = baseRender.apply(this, arguments);
    safe(() => {
      if (ROUTE.m !== 'users' || !hasPermission('USER_ACCOUNTS_MANAGE')) return;
      document.querySelectorAll('#content [onclick^="uiUserEdit("]').forEach(b => {
        if (b.nextElementSibling && b.nextElementSibling.classList.contains('up-link')) return;
        const id = (/uiUserEdit\('([^']+)'/.exec(b.getAttribute('onclick')) || [])[1]; if (!id) return;
        b.insertAdjacentHTML('afterend', ` <button class="btn sm up-link" onclick="go('userperms',{id:'${id}'})">Permissions</button>`);
      });
    });
    return out;
  };

  const css = document.createElement('style');
  css.textContent = `.up-divs{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px}
  .up-div{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1.5px solid var(--line);border-radius:10px;cursor:pointer}
  .up-div.on{border-color:var(--green);background:var(--green-l)}.up-div small{display:block;color:var(--muted);font-size:12px}
  .up-grp{border:1px solid var(--line);border-radius:8px;padding:6px 10px;margin-bottom:6px}.up-grp summary{cursor:pointer;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .ta-groups{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:2px 12px;border:1px solid var(--line);border-radius:6px;padding:6px 10px;max-height:300px;overflow:auto}
  .up-subs{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:0 10px;padding:6px 0 4px 26px;max-height:260px;overflow:auto}`;
  document.head.appendChild(css);
})();
