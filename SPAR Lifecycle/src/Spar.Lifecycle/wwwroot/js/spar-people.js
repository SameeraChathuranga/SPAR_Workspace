/* SPAR Lifecycle – People module adjustments (request of 2026-12-04).
   - Person (employee master): the existing fields are renamed – mobile → "Personal mobile number" (required) and
     personalEmail → "Personal email address" (optional). Employees are registered before company resources are issued.
   - Employment: two optional fields on the existing employment record – officeMobile ("Office mobile number") and
     officeEmail ("Office email address") – for those who receive a company number or e-mail. They feed the phone directory
     (Data/PhoneDirectory.cs, for people without a listed company SIM or Microsoft 365 account) and the digital forms.
   - Designation: "+ Create new designation" beside the Designation list in registration and in Update employment. The new
     designation is saved straight into the existing Designations master list (no separate list), and selected.
     Allowed for DESIGNATION_CREATE (given to System Administrator and HR registration) or CONFIG_EDIT_ALL; the server allows
     DESIGNATION_CREATE to add designations only, not to change or remove them (Security/AccessRules.cs).
   - Contact numbers and e-mail addresses are checked wherever these forms are saved.
   The field lists themselves are patched in index.html by tools/Apply-ServerPatch.ps1 ($people). Compliance documents are no
   longer shown or maintained in SPAR Lifecycle (spar-retail.js, COMPLIANCE_IN_LIFECYCLE); their data is kept. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const X = window.SPARX || {};
  const list = k => (DB[k] || (DB[k] = []));

  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) {
      d = base(d);
      safe(() => {
        X.ensurePermission(d, 'DESIGNATION_CREATE', 'Create designations (e.g. while registering an employee)', 'Employees');
        ['SYS_ADMIN', 'HR_REG'].forEach(r => safe(() => X.grantPermission(d, r, 'DESIGNATION_CREATE')));
      });
      return d;
    };
  }

  /* ------------------------------------------------------------------ "+ Create new designation" */
  const canCreate = () => hasPermission('DESIGNATION_CREATE') || hasPermission('CONFIG_EDIT_ALL');
  window.SPAR_PEOPLE = {
    designationHelp: () => canCreate() ? '<button type="button" class="btn link small" onclick="pplNewDesignation(this)">+ Create new designation</button>' : ''
  };
  const codeFor = name => {
    const words = String(name).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    let base = (words.length > 1 ? words.map(w => w[0]).join('') : (words[0] || 'DES').slice(0, 4)).slice(0, 6) || 'DES', code = base, n = 2;
    while (list('designations').some(x => String(x.code).toUpperCase() === code)) code = base + n++;
    return code;
  };
  window.pplNewDesignation = function (btn) {
    if (!canCreate()) return toast('You cannot create designations.', 'err');
    const form = btn.closest('.modal-b'), sel = form && form.querySelector('select[name="designationId"]');
    const depSel = form && form.querySelector('select[name="departmentId"]'), dep = depSel ? depSel.value : '';
    const deps = list('departments').filter(x => x.status !== 'INACTIVE').sort((a, b) => String(a.name).localeCompare(b.name));
    openModal('Create new designation', `<p class="small muted" style="margin-top:0">It is added to Master data › Designations and selected here – you stay in the registration.</p>
      <div class="fgrid"><div class="full"><label class="f" for="pdName">Designation name <span class="req">*</span></label><input class="inp" id="pdName" maxlength="80" placeholder="e.g. Senior Accounts Executive"></div>
      <div><label class="f" for="pdDep">Department</label><select class="inp" id="pdDep"><option value="">All departments</option>${deps.map(x => `<option value="${esc(x.id)}" ${x.id === dep ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
      <div><label class="f" for="pdDesc">Description</label><input class="inp" id="pdDesc" maxlength="200"></div></div>`, [{ label: 'Cancel' }, {
      label: 'Save designation', cls: 'pri', onClick: o => {
        const name = $('#pdName', o).value.trim().replace(/\s+/g, ' '), depId = $('#pdDep', o).value;
        if (name.length < 2) throw new Error('Enter the designation name.');
        const pick = id => { if (!sel) return; if (![...sel.options].some(x => x.value === id)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(id)}">${esc(nm('designations', id))}</option>`); sel.value = id; sel.dispatchEvent(new Event('change', { bubbles: true })); };
        const dup = list('designations').find(x => x.status === 'ACTIVE' && String(x.name).trim().toLowerCase() === name.toLowerCase());
        if (dup) { pick(dup.id); closeModal(o.id); toast(`“${dup.name}” already exists – it is selected.`); return false; }
        const order = list('designations').reduce((m, x) => Math.max(m, Number(x.order) || 0), 0) + 10;
        const rec = stamp({ id: uid('DSG'), code: codeFor(name), name, description: $('#pdDesc', o).value.trim(), status: 'ACTIVE', order, effFrom: today(), effTo: '', departmentId: depId }, true);
        list('designations').push(rec);
        audit('DESIGNATION_CREATED', 'Designation', rec.id, `${rec.name} (${rec.code}) created while registering an employee`);
        pick(rec.id);
        closeModal(o.id);
        commit(`Designation “${rec.name}” added and selected.`);
        return false;
      } }]);
    setTimeout(() => { const i = document.getElementById('pdName'); if (i) i.focus(); }, 40);
  };

  /* ------------------------------------------------------------------ contact checks wherever a form is read */
  const LABEL = { mobile: 'Personal mobile number', officeMobile: 'Office mobile number', personalEmail: 'Personal email address', officeEmail: 'Office email address' };
  const masked = v => String(v).includes('•');   // unchanged value the server masked for this user
  const phoneOk = v => { const c = v.replace(/[\s\-()]/g, ''); return /^\+?\d{9,15}$/.test(c) && !(/^0/.test(c) && c.length !== 10); };
  const baseRead = readForm;
  readForm = function (root, fields) {
    const out = baseRead.apply(this, arguments);
    (fields || []).forEach(f => {
      const v = out[f.k]; if (!LABEL[f.k] || v === undefined || v === '' || masked(v)) return;
      const bad = /mobile/i.test(f.k) ? !phoneOk(v) : !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
      if (bad) { const el = root.querySelector(`[name="${f.k}"]`); if (el) el.classList.add('err'); throw new Error(/mobile/i.test(f.k) ? `${LABEL[f.k]}: enter a valid number, e.g. 0771234567 or +94771234567.` : `${LABEL[f.k]}: enter a valid e-mail address.`); }
      if (/mobile/i.test(f.k)) out[f.k] = v.replace(/[\s\-()]/g, '');
      if (/Email$|email$/.test(f.k)) out[f.k] = v.toLowerCase();
    });
    return out;
  };

  /* ------------------------------------------------------------------ employee page: contact details */
  safe(() => {
    const base = VIEWS.emp360; if (!base || base.__ppl) return;
    VIEWS.emp360 = function () {
      let html = base.apply(this, arguments);
      const m = ROUTE.p.id && byId('employeeMasters', ROUTE.p.id); if (!m) return html;
      const er = safe(() => currentEmployment(m.id), null) || {};
      const row = (l, v, link) => `<dt>${esc(l)}</dt><dd>${v ? (link ? `<a href="${link}${esc(v)}">${esc(v)}</a>` : esc(v)) : '<span class="muted">—</span>'}</dd>`;
      return html + `<div class="panel"><h3>Contact details</h3><div class="pb" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px">
        <div><div class="small muted" style="font-weight:600;margin-bottom:4px">Personal</div><dl class="kv">${row('Personal mobile number', m.mobile, masked(m.mobile || '') ? '' : 'tel:')}${row('Personal email address', m.personalEmail, masked(m.personalEmail || '') ? '' : 'mailto:')}</dl></div>
        <div><div class="small muted" style="font-weight:600;margin-bottom:4px">Office (issued by SPAR)</div><dl class="kv">${row('Office mobile number', er.officeMobile, 'tel:')}${row('Office email address', er.officeEmail, 'mailto:')}</dl></div></div></div>`;
    };
    VIEWS.emp360.__ppl = true;
  });
})();
