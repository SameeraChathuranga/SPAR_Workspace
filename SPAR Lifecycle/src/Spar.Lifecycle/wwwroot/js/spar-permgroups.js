/* spar-permgroups.js - Administration › Permission Groups.
   A permission group is a set of single permissions; people get exactly what their groups give.
   Groups are the existing roles (systemRoles + rolePermissions + userRoleAssignments), so every server rule keeps working.
   What a person sees is further limited to the locations they are tagged to (user account › Roles and locations).
   Custom permissions for one person stay available as a special option (User Permissions). Loaded after spar-userperms.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || typeof defAction !== 'function') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const activeRoles = () => DB.systemRoles.filter(r => r.status === 'ACTIVE').sort((a, b) => String(a.name).localeCompare(b.name));
  const permsOfRole = rid => new Set(DB.rolePermissions.filter(x => x.roleId === rid && x.status === 'ACTIVE').map(x => String(x.permissionId).replace(/^PRM-/, '')));
  const membersOf = rid => DB.userRoleAssignments.filter(a => a.roleId === rid && a.status === 'ACTIVE').map(a => byId('users', a.userId)).filter(u => u && u.status === 'ACTIVE');
  const slug = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30);
  const reset = () => { _permCache = {}; if (typeof _scopeCache !== 'undefined') _scopeCache = {}; };

  /* ------------------------------------------------------------------ actions */
  defAction('pgroup.save', p => ['PUT', '/api/v1/permission-groups/' + (p.id || 'new')], p => {
    AZ.require('USER_ACCOUNTS_MANAGE');
    const name = String(p.name || '').trim(); if (name.length < 3) throw new Error('Give the group a name (at least 3 letters).');
    if (activeRoles().some(r => r.id !== p.id && r.name.toLowerCase() === name.toLowerCase())) throw new Error('Another group already has this name.');
    const codes = [...new Set(p.permCodes || [])];
    codes.forEach(c => { if (!DB.permissions.some(x => x.code === c && x.status === 'ACTIVE')) throw new Error('Unknown permission ' + c + '.'); });
    let role = p.id && byId('systemRoles', p.id), created = false;
    const had = role ? permsOfRole(role.id) : new Set();
    if (codes.includes('DATA_ADMIN') && !had.has('DATA_ADMIN') && !hasPermission('DATA_ADMIN')) throw new Error('Only a data administrator can put the data administrator permission in a group.');
    if (!role) {
      let code = 'G_' + slug(name), n = 2; while (DB.systemRoles.some(r => r.code === code)) code = 'G_' + slug(name) + '_' + n++;
      role = stamp({ id: 'ROL-' + code, code, name, description: String(p.description || '').trim(), status: 'ACTIVE', order: 900, custom: true }, true);
      DB.systemRoles.push(role); created = true;
    } else { role.name = name; role.description = String(p.description || '').trim(); stamp(role); }
    const undo = [];
    const want = new Set(codes);
    DB.rolePermissions.filter(x => x.roleId === role.id).forEach(x => {
      const c = String(x.permissionId).replace(/^PRM-/, ''), on = want.has(c);
      if ((x.status === 'ACTIVE') !== on) { undo.push([x, x.status]); x.status = on ? 'ACTIVE' : 'INACTIVE'; stamp(x); }
      want.delete(c);
    });
    want.forEach(c => { const r = stamp({ id: 'RPX-' + role.code + '-' + c, roleId: role.id, permissionId: 'PRM-' + c, status: 'ACTIVE' }, true); DB.rolePermissions.push(r); undo.push([r, null]); });
    reset();
    if (adminsLeft() < 1) {   // never lock everyone out of user management
      undo.forEach(([r, st]) => { if (st === null) DB.rolePermissions.splice(DB.rolePermissions.indexOf(r), 1); else r.status = st; });
      if (created) DB.systemRoles.splice(DB.systemRoles.indexOf(role), 1);
      reset(); throw new Error('At least one active user must keep the right to manage user accounts.');
    }
    const added = codes.filter(c => !had.has(c)), removed = [...had].filter(c => !codes.includes(c));
    AuditService.log(created ? 'PERMISSION_GROUP_CREATED' : 'PERMISSION_GROUP_UPDATED', 'Role', role.id, `${role.name}: ${codes.length} permissions${added.length ? ' +' + added.join(', +') : ''}${removed.length ? ' −' + removed.join(', −') : ''}`);
    return role;
  }, true);

  defAction('pgroup.members', p => ['PUT', '/api/v1/permission-groups/' + p.roleId + '/members'], p => {
    AZ.require('USER_ACCOUNTS_MANAGE');
    const role = byId('systemRoles', p.roleId); if (!role) throw new Error('Group not found.');
    const changes = [];
    (p.add || []).forEach(uid_ => {
      const u = byId('users', uid_); if (!u) throw new Error('User not found.');
      if (u.accountType === 'VENDOR' && role.code !== 'VENDOR') throw new Error(u.name + ' is a supplier account and can only be in the supplier group.');
      if (!DB.userRoleAssignments.some(a => a.userId === u.id && a.roleId === role.id && a.status === 'ACTIVE')) {
        DB.userRoleAssignments.push(stamp({ id: uid('URA'), userId: u.id, roleId: role.id, status: 'ACTIVE' }, true)); changes.push('+' + u.code);
      }
    });
    (p.remove || []).forEach(uid_ => {
      const u = byId('users', uid_); if (!u) return;
      const mine = DB.userRoleAssignments.filter(a => a.userId === u.id && a.status === 'ACTIVE');
      const a = mine.find(x => x.roleId === role.id); if (!a) return;
      if (mine.length < 2) throw new Error(u.name + ' is in no other group. Put them in another group first, or deactivate the account.');
      a.status = 'INACTIVE'; stamp(a); changes.push('−' + u.code);
    });
    if (!changes.length) throw new Error('Nothing was changed.');
    reset();
    if (adminsLeft() < 1) throw new Error('At least one active user must keep the right to manage user accounts.');
    AuditService.log('PERMISSION_GROUP_MEMBERS', 'Role', role.id, role.name + ': ' + changes.join(', '));
    return role;
  }, true);

  defAction('pgroup.retire', p => ['DELETE', '/api/v1/permission-groups/' + p.roleId], p => {
    AZ.require('USER_ACCOUNTS_MANAGE');
    const role = byId('systemRoles', p.roleId); if (!role) throw new Error('Group not found.');
    if (membersOf(role.id).length) throw new Error('Remove everyone from the group first.');
    role.status = 'INACTIVE'; stamp(role);
    AuditService.log('PERMISSION_GROUP_RETIRED', 'Role', role.id, role.name);
    return role;
  }, true);

  /* ------------------------------------------------------------------ screen */
  MODULES.push({ k: 'permgroups', l: 'Permission Groups', i: 'users', p: ['USER_ACCOUNTS_MANAGE'], g: 'Administration' });
  if (typeof sortModules === 'function') sortModules();
  let draft = null;   // the group being edited: {id, name, description, codes:Set}
  window.pgOpen = id => { draft = null; go('permgroups', { id }); };
  window.pgNew = from => { const r = from && byId('systemRoles', from); draft = { id: '', name: r ? r.name + ' (copy)' : '', description: r ? r.description || '' : '', codes: r ? permsOfRole(r.id) : new Set() }; go('permgroups', { id: 'new' }); };
  window.pgTick = (code, on) => { draft.codes[on ? 'add' : 'delete'](code); const n = document.getElementById('pgN'); if (n) n.textContent = draft.codes.size; };
  window.pgModule = (mod, on) => { document.querySelectorAll(`#pgPerms input[data-mod="${CSS.escape(mod)}"]`).forEach(c => { if (c.closest('tr').hidden) return; c.checked = on; pgTick(c.value, on); }); };
  window.pgFilter = v => {
    const s = String(v || '').trim().toLowerCase();
    document.querySelectorAll('#pgPerms tr[data-s]').forEach(r => { r.hidden = !!s && !r.dataset.s.includes(s); });
    document.querySelectorAll('#pgPerms tbody.pg-mod').forEach(b => { b.hidden = ![...b.querySelectorAll('tr[data-s]')].some(r => !r.hidden); });
  };
  window.pgSave = () => {
    draft.name = document.getElementById('pgName').value; draft.description = document.getElementById('pgDesc').value;
    run('pgroup.save', { id: draft.id || undefined, name: draft.name, description: draft.description, permCodes: [...draft.codes] }, 'Permission group saved.', r => { draft = null; go('permgroups', { id: r && r.id ? r.id : ROUTE.p.id }); });
  };
  window.pgAdd = rid => { const v = document.getElementById('pgAddUser').value; if (!v) return toast('Choose a person to add.', 'warn'); run('pgroup.members', { roleId: rid, add: [v] }, 'Added to the group.', () => render()); };
  window.pgRetire = rid => confirmDlg('Deactivate this permission group? It has nobody in it, and it can be switched back on in Configuration › System roles.', () => run('pgroup.retire', { roleId: rid }, 'Group deactivated.', () => go('permgroups')), { yes: 'Deactivate' });
  window.pgRemove =(rid, u) => confirmDlg(`Remove <b>${esc(userName(u))}</b> from this group?`, () => run('pgroup.members', { roleId: rid, remove: [u] }, 'Removed from the group.', () => render()), { yes: 'Remove' });

  VIEWS.permgroups = function () {
    const id = ROUTE.p.id;
    if (!id) {
      const rows = activeRoles();
      return pageHead('Permission groups', 'Build a group from single permissions, then put people in it. A person gets only what their groups give, and only for the locations tagged on their account. For an emergency, give one person a custom permission on User Permissions.',
        `<button class="btn pri" onclick="pgNew()">${ic('plus')}New group</button>`) +
        `<div class="panel">${table([
          { h: 'Group', f: r => `<b>${esc(r.name)}</b>${r.description ? `<div class="small muted">${esc(r.description)}</div>` : ''}` },
          { h: 'Permissions', num: 1, f: r => permsOfRole(r.id).size },
          { h: 'People', num: 1, f: r => membersOf(r.id).length },
          { h: '', f: r => `<button class="btn sm pri" onclick="pgOpen('${r.id}')">Open</button> <button class="btn sm" onclick="pgNew('${r.id}')">Copy</button>` }], rows)}</div>`;
    }
    const role = id === 'new' ? null : byId('systemRoles', id);
    if (id !== 'new' && !role) return pageHead('Permission group', '') + '<div class="alert err">Group not found.</div>';
    if (!draft || (role && draft.id !== role.id)) draft = role ? { id: role.id, name: role.name, description: role.description || '', codes: permsOfRole(role.id) } : (draft || { id: '', name: '', description: '', codes: new Set() });
    const tab = ROUTE.p.tab || 'perms';
    const perms = DB.permissions.filter(p => p.status === 'ACTIVE');
    const mods = [...new Set(perms.map(p => p.module || 'Other'))].sort();
    const permHtml = `<div class="panel"><div class="panel-h"><span><b id="pgN">${draft.codes.size}</b> permissions in this group</span><input class="inp" type="search" style="max-width:280px" placeholder="Search permissions" oninput="pgFilter(this.value)" aria-label="Search permissions"></div>
      <div class="tbl-wrap" style="max-height:62vh;overflow:auto"><table class="t" id="pgPerms">${mods.map(m => { const ps = perms.filter(p => (p.module || 'Other') === m).sort((a, b) => a.code.localeCompare(b.code)); const all = ps.every(p => draft.codes.has(p.code));
        return `<tbody class="pg-mod"><tr class="pg-h"><th colspan="2"><label class="chk"><input type="checkbox" ${all ? 'checked' : ''} onchange="pgModule('${esc(m)}',this.checked)"> ${esc(m)}</label> <span class="small muted">${ps.length}</span></th></tr>
          ${ps.map(p => `<tr data-s="${esc((p.code + ' ' + p.name + ' ' + m).toLowerCase())}"><td style="width:36px"><input type="checkbox" value="${esc(p.code)}" data-mod="${esc(m)}" ${draft.codes.has(p.code) ? 'checked' : ''} onchange="pgTick(this.value,this.checked)" aria-label="${esc(p.code)}"></td><td><b class="mono small">${esc(p.code)}</b><div class="small muted">${esc(p.name)}</div></td></tr>`).join('')}</tbody>`; }).join('')}</table></div></div>`;
    const mem = role ? membersOf(role.id) : [];
    const others = DB.users.filter(u => u.status === 'ACTIVE' && !mem.includes(u)).sort((a, b) => String(a.name).localeCompare(b.name));
    const memHtml = role ? `<div class="panel"><div class="panel-h"><span>${mem.length} people in this group</span><span style="display:flex;gap:6px"><select class="inp" id="pgAddUser" style="max-width:280px"><option value="">Add a person…</option>${others.map(u => `<option value="${u.id}">${esc(u.name)} (${esc(u.code)})</option>`).join('')}</select><button class="btn pri" onclick="pgAdd('${role.id}')">Add</button></span></div>
      ${table([{ h: 'Person', f: u => `<b>${esc(u.name)}</b><div class="small muted mono">${esc(u.code)}</div>` },
        { h: 'Tagged locations', f: u => esc(safe(() => scopeOf(u.id).label, '')) },
        { h: 'Other groups', f: u => esc(safe(() => rolesOf(u.id).filter(r => r.id !== role.id).map(r => r.name).join(', '), '')) || '<span class="muted">—</span>' },
        { h: '', f: u => `<button class="btn sm" onclick="uiUserEdit('${u.id}')">Locations</button> <button class="btn sm" onclick="go('userperms',{id:'${u.id}'})">Custom</button> <button class="btn sm dan" onclick="pgRemove('${role.id}','${u.id}')">Remove</button>` }], mem)}
      <div class="pb small muted">What each person sees is limited to their tagged locations: a store user sees only their store, a regional manager only their region. Change it with <b>Locations</b>.</div></div>` : '<div class="alert info">Save the group first, then add people to it.</div>';
    return pageHead(role ? role.name : 'New permission group', 'Tick the permissions this group gives. Everyone in the group gets exactly these.', `<button class="btn" onclick="go('permgroups')">Back to groups</button>${role && !mem.length ? `<button class="btn dan" onclick="pgRetire('${role.id}')">Deactivate group</button>` : ''}<button class="btn pri" onclick="pgSave()">Save group</button>`) +
      `<div class="panel"><div class="pb fgrid"><div><label class="f" for="pgName">Group name <span class="req">*</span></label><input class="inp" id="pgName" maxlength="60" placeholder="e.g. Store helpdesk reporter" value="${esc(draft.name)}"></div>
        <div><label class="f" for="pgDesc">What it is for</label><input class="inp" id="pgDesc" maxlength="160" placeholder="e.g. Store managers: report issues and approve dispatches" value="${esc(draft.description)}"></div></div></div>` +
      `<div class="tabs" role="tablist"><button class="tab" role="tab" aria-selected="${tab === 'perms'}" onclick="go('permgroups',{id:'${id}',tab:'perms'})">Permissions (${draft.codes.size})</button>${role ? `<button class="tab" role="tab" aria-selected="${tab === 'people'}" onclick="go('permgroups',{id:'${id}',tab:'people'})">People (${mem.length})</button>` : ''}</div>` +
      (tab === 'people' ? memHtml : permHtml);
  };
  // keep ticked boxes when switching tabs (the draft survives until saved or another group is opened)
  const baseGo = go;
  go = function (m, p) { if (m !== 'permgroups') draft = null; else if (draft && document.getElementById('pgName')) { draft.name = document.getElementById('pgName').value; draft.description = document.getElementById('pgDesc').value; } return baseGo.apply(this, arguments); };

  /* ------------------------------------------------------------------ new permissions and screens to put in groups
     permissionReviews › PRV-STATE remembers every permission and screen already reviewed. The first data-administrator
     sign-in after this update records what exists now; anything added by a later update shows as "new" to account managers
     until it is added to the right groups or marked as reviewed. */
  const STATE_ID = 'PRV-STATE';
  const screens = () => MODULES.filter(m => m.nav !== false && !m.custom && m.k !== 'ws' && !String(m.k).startsWith('cm-'));
  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) {
      d = base(d);
      safe(() => {
        if (!Array.isArray(d.permissionReviews)) d.permissionReviews = [];
        if (d.permissionReviews.some(x => x.id === STATE_ID)) return;
        d.permissionReviews.push({ id: STATE_ID, seenPerms: d.permissions.map(p => p.code), seenScreens: screens().map(m => m.k), baselineAt: new Date().toISOString(),
          status: 'ACTIVE', createdBy: 'SYSTEM', createdDate: new Date().toISOString(), modifiedBy: 'SYSTEM', modifiedDate: new Date().toISOString() });
      });
      return d;
    };
  }
  const state = () => (DB.permissionReviews || []).find(x => x.id === STATE_ID);
  function pendingReview() {
    const st = state(); if (!st) return { perms: [], screens: [], n: 0 };
    const sp = new Set(st.seenPerms || []), ss = new Set(st.seenScreens || []);
    const perms = DB.permissions.filter(p => p.status === 'ACTIVE' && !sp.has(p.code));
    const scr = screens().filter(m => !ss.has(m.k));
    return { perms, screens: scr, n: perms.length + scr.length };
  }
  window.SPAR_PERM_REVIEW = pendingReview;
  defAction('preview.ack', () => ['PUT', '/api/v1/permission-groups/reviewed'], p => {
    AZ.require('USER_ACCOUNTS_MANAGE');
    const st = state(); if (!st) throw new Error('A data administrator must sign in once to start the review list.');
    st.seenPerms = [...new Set((st.seenPerms || []).concat(p.perms || []))];
    st.seenScreens = [...new Set((st.seenScreens || []).concat(p.screens || []))];
    stamp(st);
    AuditService.log('PERMISSIONS_REVIEWED', 'Role', STATE_ID, [].concat(p.perms || [], (p.screens || []).map(k => 'screen ' + k)).join(', '));
    return st;
  }, true);
  const groupsHaving = code => activeRoles().filter(r => permsOf_role(r.id).has(code));
  const permsOf_role = rid => permsOfRole(rid);
  window.pgReviewed = (perms, screensK) => run('preview.ack', { perms: perms || [], screens: screensK || [] }, 'Marked as reviewed.', () => render());
  // choose the groups that should get these permissions; saving also marks the item as reviewed
  window.pgAddTo = (codesCsv, screenK) => {
    const codes = String(codesCsv || '').split(',').filter(Boolean);
    openModal('Add to permission groups', `<p class="small muted" style="margin-top:0">Tick the groups that should get ${codes.length === 1 ? `<b class="mono">${esc(codes[0])}</b>` : `these ${codes.length} permissions`}. Everyone in a ticked group gets ${codes.length === 1 ? 'it' : 'them'}.</p>
      <div style="max-height:50vh;overflow:auto">${activeRoles().map(r => { const has = codes.every(c => permsOfRole(r.id).has(c));
        return `<label class="chk" style="display:flex;justify-content:space-between;gap:8px;padding:4px 0"><span><input type="checkbox" class="pgAddG" value="${r.id}" ${has ? 'checked disabled' : ''}> ${esc(r.name)}</span><span class="small muted">${membersOf(r.id).length} people${has ? ' · already has it' : ''}</span></label>`; }).join('')}</div>`,
      [{ label: 'Cancel' }, { label: 'Add and mark reviewed', cls: 'pri', onClick: ov => {
        const ids = [...ov.querySelectorAll('.pgAddG:checked:not([disabled])')].map(x => x.value);
        (async () => {
          for (const rid of ids) { const r = byId('systemRoles', rid); const ok = await run('pgroup.save', { id: rid, name: r.name, description: r.description || '', permCodes: [...new Set([...permsOfRole(rid), ...codes])] }, null); if (!ok) return; }
          await run('preview.ack', { perms: codes, screens: screenK ? [screenK] : [] }, ids.length ? `Added to ${ids.length} group${ids.length === 1 ? '' : 's'}.` : 'Marked as reviewed.');
          render();
        })().catch(e => toast(e.message, 'err'));
      } }]);
  };
  function reviewPanel() {
    if (!hasPermission('USER_ACCOUNTS_MANAGE')) return '';
    const pr = pendingReview(); if (!pr.n) return '';
    const permRow = p => { const gs = groupsHaving(p.code);
      return `<tr><td>${badge('New permission', 'amber')}</td><td><b class="mono small">${esc(p.code)}</b><div class="small muted">${esc(p.name)}${p.module ? ' · ' + esc(p.module) : ''}</div></td><td class="small">${gs.length ? esc(gs.map(r => r.name).join(', ')) : '<span class="muted">In no group yet</span>'}</td>
        <td style="white-space:nowrap"><button class="btn sm pri" onclick="pgAddTo('${esc(p.code)}')">Add to groups…</button> <button class="btn sm" onclick="pgReviewed(['${esc(p.code)}'])">Mark reviewed</button></td></tr>`; };
    const scrRow = m => { const need = (m.p || []).filter(c => DB.permissions.some(x => x.code === c));
      return `<tr><td>${badge('New screen', 'blue')}</td><td><b>${esc(m.l)}</b><div class="small muted">${esc(m.g || '')} · needs ${need.length ? need.map(c => `<span class="mono">${esc(c)}</span>`).join(' or ') : 'no permission'}</div></td><td class="small">${need.length ? esc([...new Set(need.flatMap(c => groupsHaving(c).map(r => r.name)))].join(', ')) || '<span class="muted">In no group yet</span>' : '—'}</td>
        <td style="white-space:nowrap">${need.length ? `<button class="btn sm pri" onclick="pgAddTo('${esc(need.join(','))}','${esc(m.k)}')">Add to groups…</button> ` : ''}<button class="btn sm" onclick="pgReviewed([],['${esc(m.k)}'])">Mark reviewed</button></td></tr>`; };
    return `<div class="panel pg-review"><div class="panel-h"><span>${ic('bell')} ${pr.n} new ${pr.n === 1 ? 'item needs' : 'items need'} a decision</span><button class="btn sm" onclick="pgReviewed(${esc(JSON.stringify(pr.perms.map(p => p.code)))},${esc(JSON.stringify(pr.screens.map(m => m.k)))})">Mark all reviewed</button></div>
      <div class="pb small muted" style="padding-bottom:0">A system update added these. Put them in the permission groups that should have them, or mark them reviewed if nobody should get them yet.</div>
      <div class="tbl-wrap"><table class="t"><thead><tr><th></th><th>What</th><th>Groups that have it</th><th></th></tr></thead><tbody>${pr.perms.map(permRow).join('')}${pr.screens.map(scrRow).join('')}</tbody></table></div></div>`;
  }
  // the list sits at the top of Permission Groups
  const baseList = VIEWS.permgroups;
  VIEWS.permgroups = function () {
    const html = baseList.apply(this, arguments);
    if (ROUTE.p.id) {   // in a group, new permissions carry a NEW label
      const pr = pendingReview(); if (!pr.perms.length) return html;
      const tpl = document.createElement('template'); tpl.innerHTML = html;
      pr.perms.forEach(p => { const c = tpl.content.querySelector(`#pgPerms input[value="${CSS.escape(p.code)}"]`); if (c) c.closest('tr').querySelector('td:last-child b').insertAdjacentHTML('afterend', ' <span class="badge b-amber">NEW</span>'); });
      return tpl.innerHTML;
    }
    const at = html.indexOf('<div class="panel">');
    return at < 0 ? html + reviewPanel() : html.slice(0, at) + reviewPanel() + html.slice(at);
  };
  // badge on the menu (Administration › Permission Groups) and a banner on the dashboard for account managers
  const baseNav = renderNav;
  renderNav = function () {
    const r = baseNav.apply(this, arguments);
    safe(() => {
      if (!CU || !hasPermission('USER_ACCOUNTS_MANAGE')) return;
      const n = pendingReview().n; if (!n) return;
      const b = document.querySelector(`#sidebar .nav-i[onclick*="go('permgroups')"]`);
      if (b && !b.querySelector('.cnt')) b.insertAdjacentHTML('beforeend', `<span class="cnt">${n}</span>`);
    });
    return r;
  };
  const baseRender2 = render;
  render = function () {
    const out = baseRender2.apply(this, arguments);
    safe(() => {
      if (ROUTE.m !== 'dashboard' || !hasPermission('USER_ACCOUNTS_MANAGE')) return;
      const pr = pendingReview(); if (!pr.n) return;
      const c = document.getElementById('content'); if (!c || c.querySelector('.pg-banner')) return;
      const what = [pr.perms.length ? `${pr.perms.length} new permission${pr.perms.length === 1 ? '' : 's'}` : '', pr.screens.length ? `${pr.screens.length} new screen${pr.screens.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
      const h = `<div class="alert warn pg-banner" role="status"><b>${what}</b> ${pr.n === 1 ? 'was' : 'were'} added by a system update. Decide which permission groups should get ${pr.n === 1 ? 'it' : 'them'}. <button class="btn sm pri" onclick="go('permgroups')">Review now</button></div>`;
      const anchor = c.querySelector('.page-h'); if (anchor) anchor.insertAdjacentHTML('afterend', h); else c.insertAdjacentHTML('afterbegin', h);
    });
    return out;
  };

  const css = document.createElement('style');
  css.textContent = `.pg-review{border-color:var(--amber,#B7791F)}.pg-review .panel-h svg{width:16px;height:16px;vertical-align:-3px}
  #pgPerms .pg-h th{background:var(--nav,rgba(0,0,0,.04));text-align:left;position:sticky;top:0;z-index:1}#pgPerms td{vertical-align:top}`;
  document.head.appendChild(css);
})();
