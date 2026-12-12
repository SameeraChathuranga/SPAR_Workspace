/* =====================================================================
   SPAR Workplace – My profile and forgotten passwords
     • My profile (every signed-in person): profile picture, preferred
       name, work phone / extension, short "about"; change password;
       notification settings; privacy notice; own roles, scope and
       employment. Collection userProfiles (id UPR-<userId>), one record
       per person, which only that person may change (server AccessRules).
     • Personal details held by HR (mobile, personal e-mail, address,
       emergency contact) are not changed directly: the person asks and
       HR (EMP_EDIT) approves or rejects (profileChangeRequests). On
       approval the employee profile is updated and the change audited.
     • Password reset requests (account managers): the "Forgot password?"
       link on the sign-in page records a request on the server
       (POST /api/auth/forgot) and notifies everyone with
       USER_ACCOUNTS_MANAGE. Issuing a new temporary password closes it.
     • The profile picture replaces the initials in the top bar.
   ===================================================================== */
'use strict';
(function () {
  const list = k => (DB[k] || (DB[k] = []));
  const profileOf = userId => list('userProfiles').find(p => p.userId === userId);
  const PERSONAL = [['mobile', 'Mobile number'], ['personalEmail', 'Personal e-mail'], ['address', 'Home address'], ['emergencyContactName', 'Emergency contact – name'], ['emergencyContactPhone', 'Emergency contact – phone']];
  const userOf = id => byId('users', id);
  const masterOf = u => u && u.employeeMasterId ? byId('employeeMasters', u.employeeMasterId) : null;

  IC.camera = IC.camera || '<path d="M4 7h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13" r="4"/>';
  IC.key = IC.key || '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>';
  MODULES.push({ k: 'myprofile', l: 'My profile', i: 'user', p: [], g: 'Overview', all: true });
  MODULES.push({ k: 'pwrequests', l: 'Password Reset Requests', i: 'key', p: ['USER_ACCOUNTS_MANAGE'], g: 'Administration' });
  sortModules();
  const baseCanSee = canSeeModule;
  canSeeModule = function (m) { return m && m.all ? !!CU : baseCanSee.apply(this, arguments); };

  const style = document.createElement('style');
  style.textContent = `.avatar.has-photo{background-size:cover;background-position:center;color:transparent}
  .prof-head{display:flex;gap:18px;align-items:center;flex-wrap:wrap}.prof-pic{width:112px;height:112px;border-radius:50%;background:var(--green-l);color:var(--green-d);display:grid;place-items:center;font-size:38px;font-weight:700;background-size:cover;background-position:center;flex:none;border:3px solid var(--panel);box-shadow:0 0 0 1px var(--line)}
  .prof-head h2{margin:0 0 2px}.prof-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;margin-top:14px}
  .mp-p{padding:14px 16px}.prof-grid .mp-p{margin:0}.prof-grid h3{margin:0 0 10px;font-size:15px}`;
  document.head.appendChild(style);

  /* ---------------------------------------------------------------- top-bar avatar */
  const photoCss = url => `background-image:url('${String(url).replace(/'/g, '')}')`;
  window.sparAvatar = function (userId, cls) {
    const p = profileOf(userId), u = userOf(userId);
    return p && p.photo ? `<span class="${cls || 'avatar'} has-photo" style="${photoCss(p.photo)}" aria-hidden="true">${initials(u ? u.name : '')}</span>` : `<span class="${cls || 'avatar'}">${initials(u ? u.name : '?')}</span>`;
  };
  const baseChrome = renderChrome;
  renderChrome = function () {
    baseChrome.apply(this, arguments);
    const p = CU && profileOf(CU.id), a = document.querySelector('#whoBox .avatar');
    if (a && p && p.photo) { a.classList.add('has-photo'); a.style.backgroundImage = `url('${p.photo}')`; }
    if (p && p.preferredName) { const b = document.querySelector('#whoBox .meta b'); if (b) b.textContent = p.preferredName; }
  };
  const baseUserMenu = userMenu;
  userMenu = function () {
    baseUserMenu();
    const f = document.querySelector('#modalRoot .overlay:last-child .modal-f');
    if (f && !f.querySelector('[data-mp]')) { const b = document.createElement('button'); b.className = 'btn'; b.dataset.mp = '1'; b.textContent = 'My profile'; b.onclick = () => { closeModal(); go('myprofile'); }; f.prepend(b); }
  };

  /* ---------------------------------------------------------------- actions */
  function saveProfile(changes) {
    let p = profileOf(CU.id);
    if (!p) { p = stamp({ id: 'UPR-' + CU.id, userId: CU.id }, true); list('userProfiles').push(p); }
    Object.assign(p, changes); stamp(p);
    saveDB(); renderChrome(); render();
  }
  /** Square-crops and shrinks the picture in the browser (256 × 256 JPEG, usually 15–40 KB). */
  function shrink(file) {
    return new Promise((ok, bad) => {
      if (!/^image\/(jpeg|png|webp|gif|bmp)$/i.test(file.type)) return bad(new Error('Choose a picture (JPEG or PNG).'));
      if (file.size > 15 * 1024 * 1024) return bad(new Error('The picture is too large (over 15 MB).'));
      const r = new FileReader();
      r.onerror = () => bad(new Error('The picture could not be read.'));
      r.onload = () => {
        const img = new Image();
        img.onerror = () => bad(new Error('The picture could not be opened.'));
        img.onload = () => {
          const s = Math.min(img.width, img.height), c = document.createElement('canvas'); c.width = c.height = 256;
          const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
          g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 256, 256);
          let q = 0.86, out = c.toDataURL('image/jpeg', q);
          while (out.length > 190000 && q > 0.4) { q -= 0.12; out = c.toDataURL('image/jpeg', q); }
          ok(out);
        };
        img.src = r.result;
      };
      r.readAsDataURL(file);
    });
  }
  window.mpPhoto = function () {
    const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/jpeg,image/png,image/webp';
    i.onchange = () => { const f = i.files && i.files[0]; if (!f) return; shrink(f).then(photo => { saveProfile({ photo }); audit('PROFILE_PHOTO_CHANGED', 'User', CU.id, 'Profile picture changed'); saveDB(); toast('Profile picture saved.'); }).catch(e => toast(e.message, 'err')); };
    i.click();
  };
  window.mpPhotoRemove = function () { saveProfile({ photo: '' }); toast('Profile picture removed.'); };
  window.mpSave = function () {
    const v = k => (document.getElementById('mp_' + k) || {}).value || '';
    saveProfile({ preferredName: v('preferredName').trim(), jobTitle: v('jobTitle').trim(), workPhone: v('workPhone').trim(), extension: v('extension').trim(), about: v('about').trim() });
    audit('PROFILE_UPDATED', 'User', CU.id, 'Own profile details updated'); saveDB();
    toast('Your profile was saved.');
  };
  window.mpRequest = function () {
    const m = masterOf(CU);
    const field = ([k, l]) => `<div class="full"><label class="f" for="pc_${k}">${esc(l)}</label><input class="inp" id="pc_${k}" placeholder="${esc(m && m[k] && !String(m[k]).includes('•') ? m[k] : '')}"></div>`;
    openModal('Ask HR to update my personal details', `<p class="small muted" style="margin-top:0">Fill in only what has changed. HR checks the change and updates your employee profile; you are told when it is done.</p>
      <div class="fgrid">${PERSONAL.map(field).join('')}<div class="full"><label class="f" for="pc_reason">Reason / note for HR</label><input class="inp" id="pc_reason" maxlength="300"></div></div>`,
    [{ label: 'Cancel' }, { label: 'Send to HR', cls: 'pri', onClick: ov => {
      const changes = {}; PERSONAL.forEach(([k]) => { const x = $('#pc_' + k, ov).value.trim(); if (x) changes[k] = x; });
      if (!Object.keys(changes).length) { toast('Enter at least one new value.', 'warn'); return false; }
      if (changes.personalEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(changes.personalEmail)) { toast('The e-mail address is not valid.', 'err'); return false; }
      const e = m ? currentEmployment(m.id) : null;
      const r = stamp({ id: uid('PCR'), userId: CU.id, userName: CU.name, employeeMasterId: m ? m.id : '', locationId: e ? e.locationId : null, changes, reason: $('#pc_reason', ov).value.trim(), status: 'PENDING', requestedAt: nowIso() }, true);
      list('profileChangeRequests').push(r);
      const hr = usersWithPerm('EMP_EDIT', r.locationId || undefined).filter(u => u.id !== CU.id);
      hr.forEach(u => list('notifications').unshift({ id: uid('NTF'), userId: u.id, subject: 'Personal details change: ' + CU.name, body: CU.name + ' asked to update ' + Object.keys(changes).map(k => (PERSONAL.find(p => p[0] === k) || [k, k])[1].toLowerCase()).join(', ') + '. Approve or reject it in My profile › Requests to approve.', ts: nowIso(), read: false, link: { m: 'myprofile', p: { tab: 'approve' } } }));
      audit('PROFILE_CHANGE_REQUESTED', 'User', CU.id, 'Asked HR to update: ' + Object.keys(changes).join(', '));
      saveDB(); toast('Sent to HR (' + hr.length + ' notified).'); render();
    } }], 'narrow');
  };
  window.mpCancel = function (id) {
    const r = list('profileChangeRequests').find(x => x.id === id); if (!r || r.status !== 'PENDING') return;
    r.status = 'CANCELLED'; r.decidedAt = nowIso(); stamp(r); saveDB(); render();
  };
  window.mpDecide = function (id, approve) {
    const r = list('profileChangeRequests').find(x => x.id === id); if (!r || r.status !== 'PENDING') return;
    if (r.userId === CU.id) return toast('You cannot approve changes to your own details.', 'err');
    const go2 = note => {
      if (approve) {
        const m = byId('employeeMasters', r.employeeMasterId);
        if (!m) return toast('The employee profile is not available to you.', 'err');
        const before = {}; Object.keys(r.changes || {}).forEach(k => { before[k] = m[k]; m[k] = r.changes[k]; });
        stamp(m);
        audit('EMPLOYEE_PROFILE_UPDATED', 'EmployeeMaster', m.id, 'Self-service request ' + r.id + ' approved: ' + Object.keys(r.changes).join(', '), r.locationId);
      }
      Object.assign(r, { status: approve ? 'APPROVED' : 'REJECTED', decidedBy: CU.id, decidedAt: nowIso(), decisionNote: note || '' }); stamp(r);
      list('notifications').unshift({ id: uid('NTF'), userId: r.userId, subject: approve ? 'Your personal details were updated' : 'Your change request was not approved', body: approve ? 'HR updated your employee profile.' : 'HR did not approve the change' + (note ? ': ' + note : '.'), ts: nowIso(), read: false, link: { m: 'myprofile', p: {} } });
      saveDB(); toast(approve ? 'Approved and the employee profile updated.' : 'Rejected.'); render();
    };
    if (approve) return go2('');
    openModal('Reject change request', `<label class="f" for="rjNote">Reason (sent to the person)</label><input class="inp" id="rjNote" maxlength="300">`,
      [{ label: 'Cancel' }, { label: 'Reject', cls: 'dan', onClick: ov => { const n = $('#rjNote', ov).value.trim(); if (!n) { toast('Give a reason.', 'warn'); return false; } setTimeout(() => go2(n), 0); } }], 'narrow');
  };

  /* ---------------------------------------------------------------- My profile page */
  const fld = (k, l, v, full, ph) => `<div class="${full ? 'full' : ''}"><label class="f" for="mp_${k}">${esc(l)}</label>${k === 'about' ? `<textarea class="inp" id="mp_${k}" rows="3" maxlength="500">${esc(v || '')}</textarea>` : `<input class="inp" id="mp_${k}" value="${esc(v || '')}" maxlength="120" placeholder="${esc(ph || '')}">`}</div>`;
  const reqRow = (r, mine) => `<tr><td class="small">${fdt(r.requestedAt)}</td>${mine ? '' : `<td>${esc(r.userName || userName(r.userId))}</td>`}<td class="small">${Object.entries(r.changes || {}).map(([k, v]) => `<b>${esc((PERSONAL.find(p => p[0] === k) || [k, k])[1])}:</b> ${esc(v)}`).join('<br>')}${r.reason ? `<div class="muted">${esc(r.reason)}</div>` : ''}</td>
    <td>${badge(r.status, STATUS_TONES[r.status] || (r.status === 'REJECTED' ? 'red' : ''))}${r.decisionNote ? `<div class="small muted">${esc(r.decisionNote)}</div>` : ''}</td>
    <td style="white-space:nowrap">${r.status === 'PENDING' ? (mine ? `<button class="btn sm" onclick="mpCancel('${r.id}')">Cancel</button>` : `<button class="btn sm pri" onclick="mpDecide('${r.id}',true)">Approve</button> <button class="btn sm" onclick="mpDecide('${r.id}',false)">Reject</button>`) : (r.decidedBy ? `<span class="small muted">${esc(userName(r.decidedBy))} · ${fd(r.decidedAt)}</span>` : '')}</td></tr>`;

  VIEWS.myprofile = function () {
    const p = profileOf(CU.id) || {}, m = masterOf(CU), e = m ? currentEmployment(m.id) : null;
    const st = list('authState').find(x => x.userId === CU.id) || {};
    const canApprove = hasPermission('EMP_EDIT');
    const tab = ROUTE.p.tab === 'approve' && canApprove ? 'approve' : 'me';
    const pending = list('profileChangeRequests').filter(r => r.status === 'PENDING' && r.userId !== CU.id);
    const head = pageHead('My profile', 'Your picture, contact details and password. Personal details held by HR are changed through a request.');
    const tabsHtml = canApprove ? `<div class="tabs" role="tablist" style="margin-bottom:12px"><button class="tab" role="tab" aria-selected="${tab === 'me'}" onclick="go('myprofile',{})">My profile</button><button class="tab" role="tab" aria-selected="${tab === 'approve'}" onclick="go('myprofile',{tab:'approve'})">Requests to approve${pending.length ? ` <span class="badge b-amber">${pending.length}</span>` : ''}</button></div>` : '';
    if (tab === 'approve') {
      const rows = list('profileChangeRequests').filter(r => r.userId !== CU.id).sort((a, b) => (a.status === 'PENDING' ? 0 : 1) - (b.status === 'PENDING' ? 0 : 1) || String(b.requestedAt).localeCompare(String(a.requestedAt))).slice(0, 200);
      return head + tabsHtml + `<div class="panel mp-p"><p class="small muted" style="margin-top:0">Approving updates the person's employee profile and is recorded in the audit trail. You cannot approve your own request.</p>${rows.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Asked</th><th>Person</th><th>New values</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(r => reqRow(r, false)).join('')}</tbody></table></div>` : '<div class="empty">No change requests.</div>'}</div>`;
    }
    const roles = rolesOf(CU.id).map(r => r.name).join(', ') || '—';
    const mine = list('profileChangeRequests').filter(r => r.userId === CU.id).sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt))).slice(0, 20);
    const shown = (k) => m && m[k] ? esc(m[k]) : '<span class="muted">—</span>';
    return head + tabsHtml + `<div class="panel mp-p"><div class="prof-head">${sparAvatar(CU.id, 'prof-pic')}
      <div style="flex:1;min-width:220px"><h2>${esc(p.preferredName || CU.name)}</h2><div class="muted">${esc(p.jobTitle || (e ? nm('designations', e.designationId) : ''))}${e ? ' · ' + esc(nm('departments', e.departmentId)) + ' · ' + esc(nm('locations', e.locationId)) : ''}</div>
        <div class="small muted" style="margin-top:4px">User name <span class="mono">${esc(CU.code)}</span>${st.lastSignIn ? ' · last sign-in ' + fdt(st.lastSignIn) : ''}</div></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn" onclick="mpPhoto()">${ic('camera')} ${p.photo ? 'Change picture' : 'Add picture'}</button>${p.photo ? '<button class="btn" onclick="mpPhotoRemove()">Remove</button>' : ''}<button class="btn pri" onclick="uiSetPassword(CU.id)">${ic('key')} Change password</button></div></div></div>
    <div class="prof-grid">
      <div class="panel mp-p"><h3>Work contact details</h3><div class="fgrid">${fld('preferredName', 'Preferred name', p.preferredName, false, CU.name)}${fld('jobTitle', 'Job title shown', p.jobTitle, false, e ? nm('designations', e.designationId) : '')}${fld('workPhone', 'Work phone', p.workPhone)}${fld('extension', 'Extension', p.extension)}${fld('about', 'About me / what I look after', p.about, true)}</div>
        <div style="margin-top:10px"><button class="btn pri" onclick="mpSave()">Save</button></div></div>
      <div class="panel mp-p"><h3>Access and settings</h3><dl class="kv"><dt>Roles</dt><dd>${esc(roles)}</dd><dt>Scope</dt><dd>${esc(getCurrentUserScope().label)}</dd><dt>Password set</dt><dd>${CU.passwordSetDate ? fd(CU.passwordSetDate) : '—'}</dd></dl>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">${typeof myNotificationSettings === 'function' ? '<button class="btn" onclick="myNotificationSettings()">Notification settings</button>' : ''}${typeof showPrivacyNotice === 'function' ? '<button class="btn" onclick="showPrivacyNotice()">Privacy notice</button>' : ''}</div>
        <p class="small muted">Roles and scope are given by the system administrator. Ask IT if you need more access.</p></div>
      <div class="panel mp-p"><h3>Employment</h3>${e ? `<dl class="kv"><dt>Employee no.</dt><dd class="mono">${esc(e.employeeId)}</dd><dt>Department</dt><dd>${esc(nm('departments', e.departmentId))}</dd><dt>Designation</dt><dd>${esc(nm('designations', e.designationId))}</dd><dt>Location</dt><dd>${esc(nm('locations', e.locationId))}</dd><dt>Joined</dt><dd>${fd(e.joinedDate)}</dd></dl>` : '<div class="empty">No employment record is linked to your user account.</div>'}</div>
      <div class="panel mp-p"><h3>Personal details (kept by HR)</h3><dl class="kv">${PERSONAL.map(([k, l]) => `<dt>${esc(l)}</dt><dd>${shown(k)}</dd>`).join('')}</dl>
        <div style="margin-top:10px"><button class="btn" onclick="mpRequest()">Request a change</button></div>
        ${mine.length ? `<div class="tbl-wrap" style="margin-top:10px"><table class="t"><thead><tr><th>Asked</th><th>New values</th><th>Status</th><th></th></tr></thead><tbody>${mine.map(r => reqRow(r, true)).join('')}</tbody></table></div>` : ''}</div>
    </div>`;
  };

  /* ---------------------------------------------------------------- password reset requests (account managers) */
  window.pwrIssue = function (id) {
    const q = list('passwordResetRequests').find(x => x.id === id); if (!q) return;
    const u = userOf(q.userId); if (!u) return toast('The user account no longer exists.', 'err');
    confirmDlg(`Only do this after you have checked it is really <b>${esc(u.name)}</b> (${esc(u.code)}) asking – for example by calling them back on a number you already know. Their current password stops working.`, () => {
      prepareSecret().then(sec => exec('useracct.reset', { userId: u.id, hash: sec.hash, salt: sec.salt, iterations: sec.iterations }).then(r => { render(); showSecret('New temporary password', u.code, sec.pw || r.temporaryPassword || '(issued by the server)'); }))
        .catch(e => toast(e.message, 'err'));
    }, { title: 'Issue a new temporary password', yes: 'Issue password' });
  };
  window.pwrDismiss = function (id) {
    const q = list('passwordResetRequests').find(x => x.id === id); if (!q || q.status !== 'OPEN') return;
    openModal('Close request without a new password', `<label class="f" for="pwrNote">Reason</label><input class="inp" id="pwrNote" maxlength="200" placeholder="e.g. not requested by the person / remembered the password">`,
      [{ label: 'Cancel' }, { label: 'Close request', cls: 'pri', onClick: ov => {
        const n = $('#pwrNote', ov).value.trim(); if (!n) { toast('Give a reason.', 'warn'); return false; }
        Object.assign(q, { status: 'DISMISSED', closedBy: CU.id, closedAt: nowIso(), outcome: n });
        audit('PASSWORD_RESET_REQUEST_CLOSED', 'User', q.userId, 'Closed without reset: ' + n); saveDB(); render();
      } }], 'narrow');
  };
  VIEWS.pwrequests = function () {
    const tab = ROUTE.p.tab || 'open';
    const all = list('passwordResetRequests').slice().sort((a, b) => String(b.lastAskedAt || b.requestedAt).localeCompare(String(a.lastAskedAt || a.requestedAt)));
    const rows = all.filter(q => tab === 'open' ? q.status === 'OPEN' : q.status !== 'OPEN').slice(0, 300);
    const open = all.filter(q => q.status === 'OPEN').length;
    return pageHead('Password reset requests', 'People who used “Forgot password?” on the sign-in page. Check it is really them, then issue a new temporary password – the request closes automatically.') +
      `<div class="tabs" role="tablist" style="margin-bottom:12px"><button class="tab" role="tab" aria-selected="${tab === 'open'}" onclick="go('pwrequests',{tab:'open'})">Open${open ? ` <span class="badge b-amber">${open}</span>` : ''}</button><button class="tab" role="tab" aria-selected="${tab === 'closed'}" onclick="go('pwrequests',{tab:'closed'})">Closed</button></div>
      <div class="panel mp-p">${rows.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Person</th><th>Asked</th><th>Contact note</th><th>From</th><th>${tab === 'open' ? '' : 'Outcome'}</th></tr></thead><tbody>${rows.map(q => {
        const u = userOf(q.userId);
        return `<tr${ROUTE.p.id === q.id ? ' style="outline:2px solid var(--green)"' : ''}><td><div style="display:flex;gap:8px;align-items:center">${sparAvatar(q.userId)}<div><b>${esc(q.userName || (u && u.name) || q.userId)}</b><div class="small mono muted">${esc(q.userCode || '')}${u && u.status !== 'ACTIVE' ? ' · ' + esc(u.status) : ''}</div></div></div></td>
        <td class="small">${fdt(q.lastAskedAt || q.requestedAt)}${q.times > 1 ? `<div class="muted">asked ${q.times} times</div>` : ''}</td><td class="small">${esc(q.note || '—')}</td><td class="small mono">${esc(q.ip || '')}</td>
        <td style="white-space:nowrap">${q.status === 'OPEN' ? `<button class="btn sm pri" onclick="pwrIssue('${q.id}')">Issue temporary password</button> <button class="btn sm" onclick="pwrDismiss('${q.id}')">Close</button>` : `${badge(q.status, q.status === 'DONE' ? 'green' : '')}<div class="small muted">${esc(q.outcome || '')}${q.closedBy ? ' · ' + esc(userName(q.closedBy)) : ''} · ${fdt(q.closedAt)}</div>`}</td></tr>`;
      }).join('')}</tbody></table></div>` : `<div class="empty">${tab === 'open' ? 'No open requests.' : 'No closed requests yet.'}</div>`}</div>`;
  };
  // "Forgot password" notifications open the request list
  const baseRenderNav = renderNav;
  renderNav = function () {
    baseRenderNav.apply(this, arguments);
    const n = hasPermission('USER_ACCOUNTS_MANAGE') ? list('passwordResetRequests').filter(q => q.status === 'OPEN').length : 0;
    const b = n && document.querySelector('#sidebar .nav-i[onclick="go(\'pwrequests\')"]');
    if (b && !b.querySelector('.cnt')) b.insertAdjacentHTML('beforeend', `<span class="cnt">${n}</span>`);
  };
})();
