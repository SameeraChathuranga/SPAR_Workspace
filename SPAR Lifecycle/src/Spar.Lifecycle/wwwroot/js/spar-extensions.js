/* =====================================================================
   SPAR Lifecycle – SPAR extensions
   Loaded after the application and server-adapter.js. Kept outside the
   prototype HTML so these changes survive every prototype update.
     1. Sri Lankan NIC validation (old 9+V/X and new 12-digit), with date of
        birth, gender and age taken from the NIC; old and new numbers of the
        same person are recognised as the same person
     2. Foreign employees registered with a passport (no NIC): the user
        confirms with their password; users without EMP_ID_APPROVE send the
        registration to an administrator for approval
     3. Pop-up windows do not close when you click outside them, and ask
        before throwing away typed data (Esc / ×)
     4. Foreign employee document alerts (passport / visa expiry)
   The server enforces 1 and 2 as well (Security/IdentityRules.cs).
   ===================================================================== */
'use strict';
(function () {
  const APPROVE = 'EMP_ID_APPROVE';
  const MIN_AGE = 16, WARN_AGE = 18, DOC_WARN_DAYS = 60;

  /* =============================================================== 1. NIC */
  const DAYS_BEFORE = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335]; // leap-year calendar, as used on the NIC
  const clean = v => String(v || '').trim().replace(/[\s\-\.\/_,]/g, '').toUpperCase();
  const SLNIC = {
    clean,
    /** → {ok, error, format:'NEW'|'OLD', canonical (12 digits), other (equivalent in the other format), dob, gender, age} */
    parse(raw) {
      const s = clean(raw);
      if (!s) return { ok: false, error: 'Enter the NIC number.' };
      let year, day, canonical, format, other, m;
      if ((m = /^(\d{2})(\d{3})(\d{3})(\d)([VX])$/.exec(s))) {
        year = 1900 + Number(m[1]); day = Number(m[2]); format = 'OLD';
        canonical = '19' + m[1] + m[2] + '0' + m[3] + m[4]; other = canonical;
      } else if ((m = /^(\d{4})(\d{3})(\d{4})(\d)$/.exec(s))) {
        year = Number(m[1]); day = Number(m[2]); format = 'NEW'; canonical = s;
        other = m[1].startsWith('19') && m[3].startsWith('0') ? m[1].slice(2) + m[2] + m[3].slice(1) + m[4] + 'V / X' : '';
      } else return { ok: false, error: `“${s}” is not a Sri Lankan NIC. Enter 12 digits (new format, e.g. 199316600268) or 9 digits followed by V or X (old format, e.g. 931660268V).` };
      let gender = 'Male';
      if (day > 500) { gender = 'Female'; day -= 500; }
      if (day < 1 || day > 366) return { ok: false, error: `NIC ${s} is not valid: the birth-day number must be 001–366 (men) or 501–866 (women).` };
      const thisYear = new Date().getFullYear();
      if (year < 1900 || year > thisYear) return { ok: false, error: `NIC ${s} is not valid: birth year ${year} is not possible.` };
      let mo = 11; while (DAYS_BEFORE[mo] >= day) mo--;
      const d = day - DAYS_BEFORE[mo];
      const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
      if (mo === 1 && d === 29 && !leap) return { ok: false, error: `NIC ${s} is not valid: 29 February ${year} does not exist.` };
      const dob = `${year}-${String(mo + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (dob > today()) return { ok: false, error: `NIC ${s} is not valid: the date of birth is in the future.` };
      return { ok: true, display: s, format, canonical, other, dob, gender, age: ageOn(dob, today()) };
    },
  };
  window.SLNIC = SLNIC;
  function ageOn(dob, on) { const [y, m, d] = dob.split('-').map(Number), [Y, M, D] = on.split('-').map(Number); return Y - y - ((M < m || (M === m && D < d)) ? 1 : 0); }
  const fmtDate = iso => { try { return new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return iso; } };
  function nicSummary(p) {
    return `${p.format === 'NEW' ? 'New format (12 digits)' : 'Old format (9 digits + V/X)'} · born <b>${esc(fmtDate(p.dob))}</b> · ${esc(p.gender)} · age ${p.age}` +
      (p.format === 'OLD' ? ` · new-format number <span class="mono">${esc(p.canonical)}</span>` : p.other ? ` · old-format number <span class="mono">${esc(p.other)}</span>` : '');
  }

  /* normalizeNIC → the 12-digit form for valid NICs, so 931660268V and 199316600268 are the same person */
  const rawNormalize = normalizeNIC;
  normalizeNIC = function (v) { const p = SLNIC.parse(v); return p.ok ? p.canonical : rawNormalize(v); };
  findByNIC = function (nic) {
    const n = normalizeNIC(nic);
    return n ? DB.employeeMasters.filter(m => m.nicNormalized === n || (m.nicOriginal && normalizeNIC(m.nicOriginal) === n)) : [];
  };
  const normPassport = v => clean(v).replace(/[^A-Z0-9]/g, '');
  function findByPassport(no, nationality, exceptId) {
    const n = normPassport(no), nat = String(nationality || '').trim().toLowerCase();
    return n ? DB.employeeMasters.filter(m => m.id !== exceptId && normPassport(m.passportNo) === n && (!nat || !m.nationality || String(m.nationality).toLowerCase() === nat)) : [];
  }

  /* data upgrade (run once by a data administrator – see server-adapter.js): permission, approval list, 12-digit NIC keys */
  const baseMigrateAll = migrateAll;
  migrateAll = function (d) {
    d = baseMigrateAll(d);
    if (!Array.isArray(d.employeeIdApprovals)) d.employeeIdApprovals = [];
    if (!d.permissions.some(p => p.code === APPROVE)) d.permissions.push(mk('PRM', [[APPROVE, 'Approve foreign (passport) employee registrations', { module: 'Employees' }]])[0]);
    const role = d.systemRoles.find(r => r.code === 'SYS_ADMIN'), pid = 'PRM-' + APPROVE;
    if (role && !d.rolePermissions.some(x => x.roleId === role.id && x.permissionId === pid))
      d.rolePermissions.push({ id: 'RPX-SYS_ADMIN-' + APPROVE, roleId: role.id, permissionId: pid, status: 'ACTIVE', createdBy: 'SYSTEM', createdDate: SEEDTS, modifiedBy: 'SYSTEM', modifiedDate: SEEDTS });
    d.employeeMasters.forEach(m => { if (!m.nicOriginal) return; const p = SLNIC.parse(m.nicOriginal); const want = p.ok ? p.canonical : rawNormalize(m.nicOriginal); if (m.nicNormalized !== want) m.nicNormalized = want; });
    return d;
  };
  const approvals = () => (DB.employeeIdApprovals || (DB.employeeIdApprovals = []));
  const isPassportPerson = m => m && (m.idType === 'PASSPORT' || (!m.nicOriginal && !!m.passportNo));

  /* NIC-derived details are stored on the person record */
  const baseRegister = registerEmployee;
  registerEmployee = function (master, emp, opts) {
    const er = baseRegister(master, emp, opts);
    const m = byId('employeeMasters', er.employeeMasterId);
    if (m && !isPassportPerson(m)) {
      const p = SLNIC.parse(m.nicOriginal);
      if (p.ok) Object.assign(m, { idType: 'NIC', nicFormat: p.format, dateOfBirth: p.dob, gender: p.gender, nicNormalized: p.canonical });
    }
    return er;
  };
  /* Excel import: same NIC rules, one clear message per row */
  if (ACTIONS['emp.import']) {
    const baseImport = ACTIONS['emp.import'].local;
    ACTIONS['emp.import'].local = p => { const r = SLNIC.parse(p.nic); if (!r.ok) throw new Error(r.error); if (r.age < MIN_AGE) throw new Error(`NIC ${r.display}: the person is ${r.age} – below the minimum working age of ${MIN_AGE}.`); return baseImport(p); };
  }

  /* =============================================================== password confirmation */
  async function requestToken(password, purpose) {
    let res;
    try {
      res = await fetch('api/auth/confirm', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-SPAR-Request': '1' }, body: JSON.stringify({ password, purpose }) });
    } catch (e) { throw new Error('The server could not be reached.'); }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.message || 'The password could not be confirmed.');
    return j.token;
  }
  /** Asks the signed-in user for their password; resolves with a single-use server token (10 minutes). */
  function confirmWithPassword(title, message, purpose) {
    return new Promise((resolve, reject) => {
      const ov = openModal(title, `<p style="margin-top:0">${message}</p>
        <label class="f" for="cpwIn">Your password <span class="req">*</span></label>
        <input class="inp" type="password" id="cpwIn" autocomplete="current-password">
        <div class="small" id="cpwErr" style="color:var(--red);min-height:18px;margin-top:6px" role="alert"></div>
        <p class="small muted" style="margin-bottom:0">Signed in as <b>${esc(CU.name)}</b> (${esc(CU.code)}). The confirmation is recorded in the audit history.</p>`,
        [{ label: 'Cancel', onClick: () => { reject(new Error('Cancelled.')); } },
         { label: 'Confirm', cls: 'pri', onClick: o => { submit(o); return false; } }], 'narrow');
      const input = $('#cpwIn', ov);
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(ov); } });
      let busy = false;
      async function submit(o) {
        if (busy) return; busy = true;
        $('#cpwErr', o).textContent = '';
        try { const t = await requestToken(input.value, purpose); closeModal(o.id); resolve(t); }
        catch (e) { $('#cpwErr', o).textContent = e.message; input.value = ''; input.focus(); }
        finally { busy = false; }
      }
    });
  }
  window.confirmWithPassword = confirmWithPassword;

  function approverIds() { return DB.users.filter(u => u.status === 'ACTIVE' && hasPermission(APPROVE, u.id)).map(u => u.id); }
  /** In-system notification; `code` is the event the server uses to choose e-mail / SMS / WhatsApp (Notification Channels). */
  function notifyUsers(userIds, subject, body, link, code) {
    [...new Set(userIds)].filter(u => !CU || u !== CU.id).forEach(u => DB.notifications.unshift({ id: uid('NTF'), userId: u, subject, body, ts: nowIso(), read: false, link: link || null, code: code || 'OTHER' }));
  }
  /* company-wide checks on the server (this browser only holds the user's own stores) */
  async function lookup(path) {
    const r = await fetch(path, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) return null;
    return r.json();
  }
  function ensurePermission(d, code, name, module) { if (!d.permissions.some(p => p.code === code)) d.permissions.push(mk('PRM', [[code, name, { module }]])[0]); }
  function grantPermission(d, roleCode, permCode) {
    const role = d.systemRoles.find(r => r.code === roleCode); if (!role) return;
    const pid = 'PRM-' + permCode;
    if (!d.rolePermissions.some(x => x.roleId === role.id && x.permissionId === pid))
      d.rolePermissions.push({ id: 'RPX-' + roleCode + '-' + permCode, roleId: role.id, permissionId: pid, status: 'ACTIVE', createdBy: 'SYSTEM', createdDate: SEEDTS, modifiedBy: 'SYSTEM', modifiedDate: SEEDTS });
  }
  const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 864e5);
  /** Shared by spar-pdpa.js and spar-retail.js */
  window.SPARX = { confirmWithPassword: (...a) => confirmWithPassword(...a), notifyUsers: (...a) => notifyUsers(...a), lookup, ensurePermission, grantPermission, fmtDate: d => fmtDate(d), daysBetween, isPassportPerson: m => isPassportPerson(m), nextEmployeeId: '' };

  /* =============================================================== 2. Register employee */
  const NATIONALITIES = ['India', 'China', 'Pakistan', 'Bangladesh', 'Maldives', 'Nepal', 'Philippines', 'Indonesia', 'Malaysia', 'Thailand', 'Vietnam', 'Myanmar', 'Japan', 'South Korea', 'Singapore', 'Australia', 'United Kingdom', 'United States', 'Germany', 'France', 'Netherlands', 'Italy', 'Russia', 'Ukraine', 'United Arab Emirates', 'Saudi Arabia', 'Qatar', 'South Africa'];
  const PERSON_FIELDS = () => MASTER_FIELDS().filter(f => !['nicOriginal', 'passportNo'].includes(f.k));

  openRegister = function () {
    if (!hasPermission('EMP_CREATE')) return toast('You cannot register employees.', 'err');
    REG = { mode: null, idType: 'NIC' };
    refreshNextEmployeeId();
    openModal('Register employee', `
      <div class="tabs" role="tablist" style="margin-top:-4px">
        <button class="tab" role="tab" aria-selected="true" id="rtNic" onclick="regIdType('NIC')">Sri Lankan – NIC</button>
        <button class="tab" role="tab" aria-selected="false" id="rtPass" onclick="regIdType('PASSPORT')">Foreign national – passport (no NIC)</button>
      </div>
      <div id="regNicPane">
        <p class="muted" style="margin-top:0">Start with the NIC. Both formats are accepted: new <span class="mono">199316600268</span> or old <span class="mono">931660268V</span>. The system checks for former and current employees under either format.</p>
        <div class="fgrid"><div><label class="f" for="regNic">NIC number <span class="req">*</span></label><input class="inp mono" id="regNic" maxlength="14" placeholder="199316600268 or 931660268V" autocomplete="off" onkeydown="if(event.key==='Enter'){event.preventDefault();checkNIC()}"><div class="help" id="regNicN"></div></div>
        <div style="display:flex;align-items:flex-end"><button class="btn" onclick="checkNIC()">Check NIC</button></div></div>
      </div>
      <div id="regPassPane" class="hidden">
        <div class="alert info" style="margin-top:0">Use only for a foreign national who has no Sri Lankan NIC. You will be asked for <b>your password</b>${hasPermission(APPROVE) ? '' : ', and the registration is sent to an <b>administrator for approval</b> before the employee is created'}.</div>
        <div class="fgrid">
          <div><label class="f" for="regPass">Passport number <span class="req">*</span></label><input class="inp mono" id="regPass" maxlength="20" autocomplete="off"></div>
          <div><label class="f" for="regNat">Nationality <span class="req">*</span></label><input class="inp" id="regNat" list="regNatList" autocomplete="off"><datalist id="regNatList">${NATIONALITIES.map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>
          <div><label class="f" for="regPassExp">Passport expiry date <span class="req">*</span></label><input class="inp" type="date" id="regPassExp"></div>
          <div><label class="f" for="regDob">Date of birth <span class="req">*</span></label><input class="inp" type="date" id="regDob"></div>
          <div><label class="f" for="regVisa">Visa / work permit number</label><input class="inp" id="regVisa" autocomplete="off"></div>
          <div><label class="f" for="regVisaExp">Visa / work permit expiry</label><input class="inp" type="date" id="regVisaExp"></div>
        </div>
        <div style="margin-top:10px"><button class="btn" onclick="checkPassport()">Check passport</button></div>
      </div>
      <div id="regStep2" style="margin-top:14px"></div>`,
      [{ label: 'Cancel' }, { label: 'Save employee', cls: 'pri', onClick: saveRegistration }], 'wide');
    const nic = $('#regNic');
    nic.addEventListener('input', () => {
      const v = nic.value, out = $('#regNicN');
      if (!clean(v)) { out.innerHTML = ''; return; }
      const p = SLNIC.parse(v);
      out.innerHTML = p.ok ? `<span style="color:var(--green-d)">✓ ${nicSummary(p)}</span>` : (clean(v).length >= 10 ? `<span style="color:var(--red)">${esc(p.error)}</span>` : 'Keep typing…');
      if (REG.mode && REG.idType === 'NIC' && normalizeNIC(v) !== REG.nicN) { REG.mode = null; $('#regStep2').innerHTML = '<div class="alert warn">The NIC was changed – click <b>Check NIC</b> again.</div>'; }
    });
  };
  window.regIdType = function (t) {
    REG = { mode: null, idType: t };
    $('#rtNic').setAttribute('aria-selected', t === 'NIC'); $('#rtPass').setAttribute('aria-selected', t === 'PASSPORT');
    $('#regNicPane').classList.toggle('hidden', t !== 'NIC'); $('#regPassPane').classList.toggle('hidden', t !== 'PASSPORT');
    $('#regStep2').innerHTML = '';
  };

  const baseCheckNIC = checkNIC;
  checkNIC = function () {
    const raw = $('#regNic').value, p = SLNIC.parse(raw), box = $('#regStep2');
    if (!p.ok) { REG = { mode: null, idType: 'NIC' }; box.innerHTML = `<div class="alert err">${esc(p.error)}</div>`; return; }
    if (p.age < MIN_AGE) { REG = { mode: null, idType: 'NIC' }; box.innerHTML = `<div class="alert err">According to this NIC the person was born on ${esc(fmtDate(p.dob))} and is <b>${p.age}</b> years old – below the minimum working age of ${MIN_AGE}. Check the NIC.</div>`; return; }
    $('#regNic').value = p.display;
    baseCheckNIC();
    REG.idType = 'NIC'; REG.nicInfo = p;
    box.insertAdjacentHTML('afterbegin', `<div class="alert ${p.age < WARN_AGE ? 'warn' : 'info'}"><b>NIC ${esc(p.display)}</b> – ${nicSummary(p)}${p.age < WARN_AGE ? `<br>The person is under ${WARN_AGE}: check the rules for employing young persons (working hours, night work).` : ''}</div>`);
    // this browser only holds the user's own stores: ask the server whether the NIC exists anywhere else
    if (REG.mode === 'NEW') {
      const nicN = REG.nicN;
      lookup('api/lookup/nic?value=' + encodeURIComponent(p.canonical)).then(r => {
        const other = r && r.matches.find(x => !x.visible);
        if (!other || REG.nicN !== nicN) return;
        REG.mode = null;
        box.innerHTML = `<div class="alert err">This NIC is already registered for <b>${esc(other.fullName)}</b>${other.employeeId ? ` (${esc(other.employeeId)}, ${esc(other.location)}, ${other.active ? 'currently employed' : 'former employee'})` : ''} at a location outside your access. Ask HR head office to ${other.active ? 'handle a transfer' : 'register the rejoining employee'}.</div>`;
      });
    }
  };
  /* Employee ID suggestions and checks across all stores */
  const baseSuggestId = suggestEmployeeId;
  suggestEmployeeId = function () { const local = baseSuggestId(); const srv = window.SPARX.nextEmployeeId; return srv && srv > local ? srv : local; };
  function refreshNextEmployeeId() {
    const prefix = (DB.settings && DB.settings.employeeIdPrefix) || 'EMP';
    lookup('api/lookup/employee-id?value=&prefix=' + encodeURIComponent(prefix)).then(r => { if (r && r.next) window.SPARX.nextEmployeeId = r.next; });
  }

  window.checkPassport = function () {
    const box = $('#regStep2');
    const v = readPassportPane();
    if (v.error) { REG.mode = null; box.innerHTML = `<div class="alert err">${esc(v.error)}</div>`; return; }
    const dup = findByPassport(v.passportNo, v.nationality);
    if (dup.length) { REG.mode = null; box.innerHTML = `<div class="alert err">Passport ${esc(v.passportNo)} is already registered for <b>${esc(dup[0].fullName)}</b>. Open that employee instead of creating a new record.</div>`; return; }
    const pend = approvals().find(a => a.status === 'PENDING' && normPassport(a.master.passportNo) === normPassport(v.passportNo));
    if (pend) { REG.mode = null; box.innerHTML = `<div class="alert warn">A registration for passport ${esc(v.passportNo)} (${esc(pend.master.fullName)}) is already waiting for approval.</div>`; return; }
    REG = { mode: 'NEW', idType: 'PASSPORT', passport: v };
    lookup('api/lookup/passport?value=' + encodeURIComponent(v.passportNo)).then(r => {
      const other = r && r.matches.find(x => !x.visible);
      if (!other || !REG.passport || REG.passport.passportNo !== v.passportNo) return;
      REG.mode = null;
      box.innerHTML = `<div class="alert err">Passport ${esc(v.passportNo)} is already registered for <b>${esc(other.fullName)}</b> at a location outside your access. Ask HR head office.</div>`;
    });
    const warns = [];
    if (v.passportExpiry <= addDays(today(), DOC_WARN_DAYS)) warns.push(`the passport expires on ${fmtDate(v.passportExpiry)}`);
    if (v.visaExpiry && v.visaExpiry <= addDays(today(), DOC_WARN_DAYS)) warns.push(`the visa / work permit expires on ${fmtDate(v.visaExpiry)}`);
    box.innerHTML = `<div class="alert ok">No employee has this passport. Complete the details below.</div>` +
      (warns.length ? `<div class="alert warn">Note: ${esc(warns.join(' and '))}.</div>` : '') +
      `<div class="fset"><legend>Person</legend>${formHtml(PERSON_FIELDS())}</div><div class="fset"><legend>Employment</legend>${formHtml(EMPLOYMENT_FIELDS(false))}</div>`;
  };
  function readPassportPane() {
    const passportNo = clean($('#regPass').value), nationality = $('#regNat').value.trim();
    const passportExpiry = $('#regPassExp').value, dob = $('#regDob').value, visaNo = $('#regVisa').value.trim(), visaExpiry = $('#regVisaExp').value;
    if (!/^[A-Z0-9]{6,15}$/.test(normPassport(passportNo))) return { error: 'Enter the passport number (6–15 letters and digits).' };
    if (nationality.length < 3) return { error: 'Enter the nationality.' };
    if (/^sri\s*lank/i.test(nationality)) return { error: 'A Sri Lankan citizen must be registered with the NIC.' };
    if (!passportExpiry) return { error: 'Enter the passport expiry date.' };
    if (passportExpiry < today()) return { error: 'The passport has expired. A valid passport is required.' };
    if (!dob) return { error: 'Enter the date of birth.' };
    const age = ageOn(dob, today());
    if (age < MIN_AGE || age > 100) return { error: `Check the date of birth – the person would be ${age} years old (minimum working age ${MIN_AGE}).` };
    if (visaExpiry && visaExpiry < today()) return { error: 'The visa / work permit has expired.' };
    return { passportNo, nationality, passportExpiry, dateOfBirth: dob, visaNo, visaExpiry, age };
  }

  const baseSaveRegistration = saveRegistration;
  saveRegistration = function (ov) {
    if (REG.idType === 'NIC') {
      const p = SLNIC.parse($('#regNic').value);
      if (!p.ok) throw new Error(p.error);
      if (REG.mode && REG.nicN && normalizeNIC($('#regNic').value) !== REG.nicN) throw new Error('The NIC was changed – click Check NIC again.');
      const idEl = $('.modal-b [name="employeeId"]', ov), empId = idEl ? idEl.value.trim() : '';
      if (!empId) return baseSaveRegistration(ov); // the application reports the missing fields
      lookup('api/lookup/employee-id?value=' + encodeURIComponent(empId)).then(r => {
        if (r && r.taken) { toast(`Employee ID ${empId} is already used (possibly at another store). Choose another Employee ID.`, 'err'); return; }
        try { baseSaveRegistration(ov); closeModal(ov.id); } catch (e) { toast(e.message, 'err'); }
      });
      return false;
    }
    // ---- foreign national (passport)
    if (REG.mode !== 'NEW' || !REG.passport) throw new Error('Click “Check passport” first.');
    const v = readPassportPane();
    if (v.error) throw new Error(v.error);
    if (normPassport(v.passportNo) !== normPassport(REG.passport.passportNo)) throw new Error('The passport number was changed – click “Check passport” again.');
    const root = $('.modal-b', ov);
    const person = readForm(root, PERSON_FIELDS()), emp = readForm(root, EMPLOYMENT_FIELDS(false));
    if (person.personalEmail && !/^\S+@\S+\.\S+$/.test(person.personalEmail)) throw new Error('Enter a valid personal email.');
    if (employeeIdTaken(emp.employeeId)) throw new Error('Employee ID ' + emp.employeeId + ' is already used. Enter a new unique Employee ID.');
    const master = Object.assign(person, { nicOriginal: '', idType: 'PASSPORT', passportNo: v.passportNo, nationality: v.nationality, passportExpiry: v.passportExpiry, dateOfBirth: v.dateOfBirth, visaNo: v.visaNo, visaExpiry: v.visaExpiry });
    const canApprove = hasPermission(APPROVE);
    lookup('api/lookup/employee-id?value=' + encodeURIComponent(emp.employeeId)).then(r => {
    if (r && r.taken) { toast(`Employee ID ${emp.employeeId} is already used (possibly at another store). Choose another Employee ID.`, 'err'); return; }
    confirmWithPassword('Confirm with your password',
      canApprove ? `You are registering <b>${esc(master.fullName)}</b>, a ${esc(v.nationality)} national, with passport <b>${esc(v.passportNo)}</b> instead of an NIC.`
                 : `You are sending the registration of <b>${esc(master.fullName)}</b> (passport <b>${esc(v.passportNo)}</b>, ${esc(v.nationality)}) to an administrator for approval.`,
      'Foreign employee registration').then(token => {
      if (canApprove) {
        Object.assign(master, { identityConfirmation: token, idApprovedBy: CU.id, idApprovedDate: nowIso() });
        const er = registerEmployee(master, emp, {});
        audit('FOREIGN_EMPLOYEE_REGISTERED', 'EmployeeMaster', er.employeeMasterId, `${er.employeeId} ${master.fullName} – passport ${v.passportNo} (${v.nationality}), confirmed with password`, er.locationId);
        closeModal(ov.id);
        commit(`Employee ${er.employeeId} registered.`);
      } else {
        const rq = stamp({ id: uid('IDA'), status: 'PENDING', master, employment: emp, requestedBy: CU.id, requestedDate: nowIso(), requestConfirmation: token, locationId: emp.locationId }, true);
        approvals().push(rq);
        audit('FOREIGN_EMPLOYEE_SUBMITTED', 'EmployeeIdApproval', rq.id, `${master.fullName} – passport ${v.passportNo} (${v.nationality}) sent for approval`, emp.locationId);
        notifyUsers(approverIds(), 'Approval needed: foreign employee', `${CU.name} registered ${master.fullName} (passport ${v.passportNo}, ${v.nationality}) for ${nm('locations', emp.locationId)}. Approve or reject it.`, { m: 'idapprovals', p: {} }, 'ID_APPROVAL_REQUEST');
        closeModal(ov.id);
        commit('Sent to an administrator for approval. The employee is created when it is approved.');
      }
    }).catch(e => { if (e.message !== 'Cancelled.') toast(e.message, 'err'); });
    });
    return false;
  };

  /* =============================================================== approvals list */
  MODULES.push({ k: 'idapprovals', l: 'Identity Approvals', i: 'check', p: [APPROVE, 'EMP_CREATE'], g: 'People' });
  sortModules();
  const pendingCount = () => hasPermission(APPROVE) ? approvals().filter(a => a.status === 'PENDING').length : 0;
  VIEWS.idapprovals = function () {
    const canApprove = hasPermission(APPROVE);
    const rows = approvals().filter(a => canApprove || a.requestedBy === CU.id).slice().sort((a, b) => (a.status === 'PENDING' ? 0 : 1) - (b.status === 'PENDING' ? 0 : 1) || String(b.requestedDate).localeCompare(String(a.requestedDate)));
    const tone = { PENDING: 'amber', APPROVED: 'green', REJECTED: 'red', CANCELLED: '' };
    return pageHead('Identity approvals', canApprove
      ? 'Foreign employees registered with a passport instead of an NIC. They are created only after an administrator approves them.'
      : 'Your registrations of foreign employees (passport instead of NIC) waiting for, or decided by, an administrator.') +
      `<div class="panel">${table([
        { h: 'Requested', f: a => fdt(a.requestedDate) },
        { h: 'Name', f: a => `<b>${esc(a.master.fullName)}</b><div class="small muted">${esc(a.employment.employeeId)} · ${esc(nm('designations', a.employment.designationId))}</div>` },
        { h: 'Passport', f: a => `<span class="mono">${esc(a.master.passportNo)}</span><div class="small muted">${esc(a.master.nationality)} · expires ${fd(a.master.passportExpiry)}</div>` },
        { h: 'Location', f: a => esc(nm('locations', a.employment.locationId)) },
        { h: 'Requested by', f: a => esc(userName(a.requestedBy)) },
        { h: 'Status', f: a => badge(a.status.charAt(0) + a.status.slice(1).toLowerCase(), tone[a.status]) + (a.decidedBy ? `<div class="small muted">${esc(userName(a.decidedBy))} · ${fdt(a.decidedDate)}</div>` : '') + (a.decisionComment ? `<div class="small">${esc(a.decisionComment)}</div>` : '') },
        { h: '', f: a => a.status !== 'PENDING' ? '' : (canApprove ? `<button class="btn sm pri" onclick="idApprove('${a.id}')">Approve</button> <button class="btn sm" onclick="idReject('${a.id}')">Reject</button>` : '') + (a.requestedBy === CU.id ? ` <button class="btn sm" onclick="idCancel('${a.id}')">Withdraw</button>` : '') },
      ], rows, { empty: 'No foreign employee registrations.' })}</div>`;
  };
  window.idApprove = function (id) {
    const a = approvals().find(x => x.id === id); if (!a || a.status !== 'PENDING') return;
    if (!hasPermission(APPROVE)) return toast('Only an administrator can approve this.', 'err');
    const m = a.master, e = a.employment;
    const ov = openModal('Approve foreign employee', `<dl class="kv">
      <dt>Name</dt><dd><b>${esc(m.fullName)}</b> (${esc(m.nameWithInitials)})</dd>
      <dt>Passport</dt><dd class="mono">${esc(m.passportNo)}</dd><dt>Nationality</dt><dd>${esc(m.nationality)}</dd>
      <dt>Passport expiry</dt><dd>${fd(m.passportExpiry)}</dd><dt>Date of birth</dt><dd>${fd(m.dateOfBirth)}</dd>
      <dt>Visa / work permit</dt><dd>${esc(m.visaNo || '—')}${m.visaExpiry ? ' · expires ' + fd(m.visaExpiry) : ''}</dd>
      <dt>Location</dt><dd>${esc(nm('locations', e.locationId))}</dd><dt>Designation</dt><dd>${esc(nm('designations', e.designationId))}</dd>
      <dt>Joined</dt><dd>${fd(e.joinedDate)}</dd><dt>Requested by</dt><dd>${esc(userName(a.requestedBy))}, ${fdt(a.requestedDate)}</dd></dl>
      <div style="margin-top:12px"><label class="f" for="idaEmpId">Employee ID <span class="req">*</span></label><input class="inp" id="idaEmpId" value="${esc(e.employeeId)}"><div class="help">Change it if the ID has been used since the request was made.</div></div>
      ${findByPassport(m.passportNo, m.nationality).length ? '<div class="alert err" style="margin-top:10px">An employee with this passport now exists – reject this request.</div>' : ''}`,
      [{ label: 'Cancel' }, { label: 'Approve and create employee', cls: 'pri', onClick: o => {
        const empId = $('#idaEmpId', o).value.trim().toUpperCase();
        if (!empId) throw new Error('Enter the Employee ID.');
        if (employeeIdTaken(empId)) throw new Error('Employee ID ' + empId + ' is already used.');
        if (findByPassport(m.passportNo, m.nationality).length) throw new Error('An employee with this passport already exists.');
        confirmWithPassword('Confirm with your password', `You are approving <b>${esc(m.fullName)}</b> (passport ${esc(m.passportNo)}).`, 'Approve foreign employee').then(token => {
          const er = registerEmployee(Object.assign({}, m, { identityConfirmation: token, idApprovedBy: CU.id, idApprovedDate: nowIso() }), Object.assign({}, e, { employeeId: empId }), {});
          Object.assign(a, { status: 'APPROVED', decidedBy: CU.id, decidedDate: nowIso(), decisionConfirmation: token, employmentId: er.id }); stamp(a);
          audit('FOREIGN_EMPLOYEE_APPROVED', 'EmployeeIdApproval', a.id, `${er.employeeId} ${m.fullName} – passport ${m.passportNo} approved`, er.locationId);
          notifyUsers([a.requestedBy], 'Approved: ' + m.fullName, `${m.fullName} was approved and registered as ${er.employeeId}.`, { m: 'emp360', p: { id: er.employeeMasterId } }, 'ID_DECISION');
          closeModal(o.id); commit(`Approved – employee ${er.employeeId} created.`);
        }).catch(err => { if (err.message !== 'Cancelled.') toast(err.message, 'err'); });
        return false;
      } }], 'wide');
    return ov;
  };
  window.idReject = function (id) {
    const a = approvals().find(x => x.id === id); if (!a || a.status !== 'PENDING') return;
    confirmDlg(`Reject the registration of <b>${esc(a.master.fullName)}</b> (passport ${esc(a.master.passportNo)})?`, reason => {
      Object.assign(a, { status: 'REJECTED', decidedBy: CU.id, decidedDate: nowIso(), decisionComment: reason }); stamp(a);
      audit('FOREIGN_EMPLOYEE_REJECTED', 'EmployeeIdApproval', a.id, `${a.master.fullName} – ${reason}`, a.locationId);
      notifyUsers([a.requestedBy], 'Rejected: ' + a.master.fullName, `The registration of ${a.master.fullName} was rejected: ${reason}`, { m: 'idapprovals', p: {} }, 'ID_DECISION');
      commit('Registration rejected.');
    }, { danger: 1, yes: 'Reject', reason: 'Reason for rejection', title: 'Reject registration' });
  };
  window.idCancel = function (id) {
    const a = approvals().find(x => x.id === id); if (!a || a.status !== 'PENDING' || a.requestedBy !== CU.id) return;
    confirmDlg(`Withdraw the registration of <b>${esc(a.master.fullName)}</b>?`, () => {
      Object.assign(a, { status: 'CANCELLED', decidedBy: CU.id, decidedDate: nowIso() }); stamp(a);
      audit('FOREIGN_EMPLOYEE_WITHDRAWN', 'EmployeeIdApproval', a.id, a.master.fullName, a.locationId);
      commit('Registration withdrawn.');
    }, { yes: 'Withdraw' });
  };
  const baseRenderNav = renderNav;
  renderNav = function () {
    baseRenderNav();
    const n = pendingCount(), b = document.querySelector(`#sidebar .nav-i[onclick*="go('idapprovals')"]`);
    if (b && n) b.insertAdjacentHTML('beforeend', `<span class="cnt">${n}</span>`);
  };

  /* =============================================================== edit profile */
  editMaster = function (id) {
    const m = byId('employeeMasters', id);
    if (!hasPermission('EMP_EDIT')) return toast('You cannot edit employee profiles.', 'err');
    const passport = isPassportPerson(m);
    const base = [T('fullName', 'Full name', { req: 1 }), T('nameWithInitials', 'Name with initials', { req: 1 }), T('mobile', 'Personal mobile number', { req: 1, ph: '07X XXX XXXX' }), Object.assign(T('personalEmail', 'Personal email address'), { type: 'email' })];
    const idf = passport
      ? [T('passportNo', 'Passport number', { req: 1 }), T('nationality', 'Nationality', { req: 1 }), { k: 'passportExpiry', label: 'Passport expiry', type: 'date', req: 1 }, { k: 'dateOfBirth', label: 'Date of birth', type: 'date', req: 1 }, T('visaNo', 'Visa / work permit number'), { k: 'visaExpiry', label: 'Visa / work permit expiry', type: 'date' }]
      : [T('nicOriginal', 'NIC', { req: 1, help: 'New 12-digit or old 9 digits + V/X. Changes are audited and checked for duplicates.' }), T('passportNo', 'Passport number')];
    const f = base.concat(idf);
    openModal('Edit employee profile', `${passport ? `<div class="alert info" style="margin-top:0">Foreign national – registered with a passport. Changing the passport number or nationality needs ${hasPermission(APPROVE) ? 'your password' : 'an administrator'}.</div>` : ''}${formHtml(f, m)}<div class="help" id="emNicInfo"></div>`,
      [{ label: 'Cancel' }, { label: 'Save changes', cls: 'pri', onClick: ov => {
        const v = readForm($('.modal-b', ov), f);
        if (v.personalEmail && !/^\S+@\S+\.\S+$/.test(v.personalEmail)) throw new Error('Enter a valid personal email.');
        const apply = token => {
          const old = { nic: m.nicOriginal, passport: m.passportNo };
          Object.assign(m, v);
          if (!passport) { const p = SLNIC.parse(v.nicOriginal); Object.assign(m, { nicOriginal: p.display, nicNormalized: p.canonical, idType: 'NIC', nicFormat: p.format, dateOfBirth: p.dob, gender: p.gender }); }
          else { m.passportNo = clean(v.passportNo); m.idType = 'PASSPORT'; if (token) Object.assign(m, { identityConfirmation: token, idApprovedBy: CU.id, idApprovedDate: nowIso() }); }
          stamp(m);
          const what = !passport && old.nic !== m.nicOriginal ? ` (NIC ${old.nic} → ${m.nicOriginal})` : passport && old.passport !== m.passportNo ? ` (passport ${old.passport} → ${m.passportNo})` : '';
          audit('EMPLOYEE_PROFILE_UPDATED', 'EmployeeMaster', m.id, m.fullName + ' profile updated' + what, currentEmployment(m.id)?.locationId);
          closeModal(ov.id); commit('Profile updated.');
        };
        if (!passport) {
          const p = SLNIC.parse(v.nicOriginal);
          if (!p.ok) throw new Error(p.error);
          const dup = DB.employeeMasters.find(x => x.id !== m.id && x.nicOriginal && normalizeNIC(x.nicOriginal) === p.canonical);
          if (dup) throw new Error('Another employee (' + dup.fullName + ') already uses this NIC' + (normalizeNIC(dup.nicOriginal) !== clean(dup.nicOriginal) ? ' (in the other NIC format)' : '') + '.');
          apply(null); return false;
        }
        if (v.passportExpiry < today()) throw new Error('The passport has expired. Enter the new passport details.');
        if (findByPassport(v.passportNo, v.nationality, m.id).length) throw new Error('Another employee already uses this passport.');
        const idChanged = normPassport(v.passportNo) !== normPassport(m.passportNo) || String(v.nationality).trim() !== String(m.nationality || '').trim();
        if (!idChanged) { apply(null); return false; }
        if (!hasPermission(APPROVE)) throw new Error('Only an administrator can change the passport number or nationality. Ask an administrator to make this change.');
        confirmWithPassword('Confirm with your password', `You are changing the identity document of <b>${esc(m.fullName)}</b> to passport <b>${esc(clean(v.passportNo))}</b> (${esc(v.nationality)}).`, 'Change foreign employee passport')
          .then(apply).catch(e => { if (e.message !== 'Cancelled.') toast(e.message, 'err'); });
        return false;
      } }]);
  };

  /* Employees list: NIC or passport */
  VIEWS.employees = function () {
    const ms = DB.employeeMasters.filter(m => canAccessEmployee(m));
    return pageHead('Employees', 'Permanent person records. Each person can hold several employment periods, each with its own Employee ID.', hasPermission('EMP_CREATE') ? `<button class="btn pri" onclick="openRegister()">${ic('plus')}Register employee</button>` : '') + scopeNote() +
      `<div class="panel">${table([
        { h: 'Employee ID', f: m => { const e = currentEmployment(m.id); return `<b>${esc(e ? e.employeeId : '—')}</b>`; } },
        { h: 'Full name', f: m => esc(m.fullName) + `<div class="small muted">${esc(m.nameWithInitials)}</div>` },
        { h: 'NIC / passport', f: m => isPassportPerson(m) ? `<span class="mono">${esc(m.passportNo)}</span> ${badge(m.nationality || 'Passport', 'blue')}` : `<span class="mono">${esc(m.nicOriginal)}</span>` },
        { h: 'Location', f: m => esc(nm('locations', currentEmployment(m.id)?.locationId)) },
        { h: 'Designation', f: m => esc(nm('designations', currentEmployment(m.id)?.designationId)) },
        { h: 'Employment', f: m => { const e = currentEmployment(m.id); return e ? statusBadge('employmentStatuses', e.employmentStatusId) : '—'; } },
        { h: 'Periods', num: 1, f: m => { const n = DB.employments.filter(e => e.employeeMasterId === m.id).length; return n + (n > 1 ? ' ' + badge('Rejoined', 'blue') : ''); } },
        { h: 'Profile', f: m => codeBadge('configStatuses', m.profileStatus) },
      ], ms, { onRow: m => `go('emp360',{id:'${m.id}'})` })}</div>`;
  };

  /* =============================================================== 4. document alerts */
  function documentAlerts() {
    const limit = addDays(today(), DOC_WARN_DAYS), out = [];
    DB.employeeMasters.filter(m => (m.passportExpiry || m.visaExpiry) && canAccessEmployee(m)).forEach(m => {
      const e = currentEmployment(m.id); if (!e || !isActiveEmployment(e)) return;
      [['Passport', m.passportExpiry], ['Visa / work permit', m.visaExpiry]].forEach(([doc, exp]) => { if (exp && exp <= limit) out.push({ m, e, doc, exp, days: Math.round((new Date(exp) - new Date(today())) / 864e5) }); });
    });
    return out.sort((a, b) => a.exp.localeCompare(b.exp));
  }
  const baseDashboard = VIEWS.dashboard;
  VIEWS.dashboard = function () {
    let html = baseDashboard.apply(this, arguments);
    const extra = [];
    const pend = pendingCount();
    if (pend) extra.push(`<div class="alert warn"><b>${pend}</b> foreign employee registration${pend > 1 ? 's are' : ' is'} waiting for your approval. <button class="btn link" onclick="go('idapprovals')">Open Identity Approvals</button></div>`);
    if (hasPermission('EMP_VIEW')) {
      const docs = documentAlerts();
      if (docs.length) extra.push(`<div class="panel"><h3>Foreign employee documents expiring within ${DOC_WARN_DAYS} days</h3>${table([
        { h: 'Employee', f: x => `<b>${esc(x.e.employeeId)}</b> ${esc(x.m.fullName)}` },
        { h: 'Location', f: x => esc(nm('locations', x.e.locationId)) },
        { h: 'Document', f: x => esc(x.doc) },
        { h: 'Expiry', f: x => fd(x.exp) },
        { h: 'Status', f: x => x.days < 0 ? badge('Expired ' + (-x.days) + ' days ago', 'red') : badge(x.days + ' days left', x.days <= 14 ? 'red' : 'amber') },
      ], docs, { noTools: 1, onRow: x => `go('emp360',{id:'${x.m.id}'})` })}</div>`);
    }
    if (!extra.length) return html;
    // place the alerts right after the page header (and its scope line)
    const box = document.createElement('div');
    box.innerHTML = html;
    let anchor = box.querySelector('.page-h');
    if (anchor && anchor.nextElementSibling && anchor.nextElementSibling.classList.contains('scope-bar')) anchor = anchor.nextElementSibling;
    const holder = document.createElement('div');
    holder.innerHTML = extra.join('');
    if (anchor) anchor.after(...holder.childNodes); else box.prepend(...holder.childNodes);
    return box.innerHTML;
  };

  /* =============================================================== 3. pop-up windows */
  const style = document.createElement('style');
  style.textContent = '@keyframes sparNudge{0%,100%{transform:translateX(0)}20%{transform:translateX(-6px)}40%{transform:translateX(6px)}60%{transform:translateX(-4px)}80%{transform:translateX(4px)}}.modal.nudge{animation:sparNudge .35s ease}';
  document.head.appendChild(style);
  let lastHint = 0;
  function nudge(ov) {
    const m = ov.querySelector('.modal'); if (!m) return;
    m.classList.remove('nudge'); void m.offsetWidth; m.classList.add('nudge');
    if (Date.now() - lastHint > 4000) { lastHint = Date.now(); toast('Use the buttons in the window (Save, Cancel or ×) to close it.', 'warn'); }
  }
  function askDiscard(ov) {
    confirmDlg('Close this window? The information you have entered will be lost.', () => { closeModal(ov.id); }, { title: 'Discard changes?', yes: 'Discard and close', danger: 1 });
  }
  const baseOpenModal = openModal;
  openModal = function (title, body, buttons, size) {
    const ov = baseOpenModal(title, body, buttons, size);
    const dirty = () => { ov.dataset.dirty = '1'; };
    ov.addEventListener('input', dirty, true);
    ov.addEventListener('change', dirty, true);
    // runs before the application's own handler: a click beside the window no longer closes it,
    // and × asks before throwing away typed data
    ov.addEventListener('click', e => {
      if (e.target === ov) { e.stopImmediatePropagation(); nudge(ov); return; }
      if (ov.dataset.dirty && e.target.closest('[data-close]')) { e.stopImmediatePropagation(); e.preventDefault(); askDiscard(ov); }
    }, true);
    return ov;
  };
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !_modalStack.length) return;
    const top = document.getElementById(_modalStack[_modalStack.length - 1]);
    if (top && top.dataset.dirty) { e.stopImmediatePropagation(); e.preventDefault(); askDiscard(top); }
  }, true);
})();
