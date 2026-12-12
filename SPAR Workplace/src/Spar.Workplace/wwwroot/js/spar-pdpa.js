/* =====================================================================
   SPAR Workplace – Personal data protection (Sri Lanka PDPA, Act No. 9 of 2022)
   Supports the organisation's compliance; it is not legal advice. Have the
   notice text, retention periods and procedures reviewed by your legal adviser
   / Data Protection Officer.
     • privacy notice every user must acknowledge (transparency)
     • Data Protection workspace: data subject requests, breach register,
       retention review with irreversible anonymisation (password + DPO),
       acknowledgement status, personal data report for access requests
     • permissions: EMP_SENSITIVE_VIEW (full NIC/passport/contact details –
       others see masked values from the server), DATA_PROTECTION_MANAGE
   Store-level visibility and masking are enforced by the server (ScopeFilter.cs).
   ===================================================================== */
'use strict';
(function () {
  const DP = 'DATA_PROTECTION_MANAGE', SENS = 'EMP_SENSITIVE_VIEW';
  const X = window.SPARX;
  const NOTICE = `SPAR Sri Lanka ("SPAR", "we") uses this system to manage employment, system access, company equipment, store operations and IT support. We are the controller of the personal data in it.

What we hold about you: your name, NIC or passport number, date of birth and gender (derived from the NIC), contact details, employment history (Employee ID, location, designation, dates), system accounts and access you are given, company items issued to you, workplace compliance documents (for example health certificates and training records), cashier shift records if you handle cash, support tickets you raise, and records of what you do in this system (audit log).

Why we use it: to manage your employment and work location, give and remove system access, account for company assets and cash, meet health, safety and legal requirements, and keep the system secure. We rely on our employment contract with you, our legal obligations and our legitimate business interests.

Who can see it: only staff who need it for their work – mostly your own store's management and head office HR, IT, asset and finance teams. Full NIC, passport and contact details are shown only to HR and authorised administrators. We do not sell your data.

How long we keep it: while you work for SPAR and for the retention period set by SPAR after you leave; after that your personal details are anonymised.

Your rights under the Personal Data Protection Act, No. 9 of 2022: you may ask for access to your personal data, ask us to correct or complete it, ask us to erase it or stop using it where the law allows, and withdraw consent where we rely on consent. Contact the Data Protection Officer below. You may also complain to the Data Protection Authority of Sri Lanka.

As a user of this system you must use other people's personal data only for your work, never share your password, and report any suspected misuse or data breach to the Data Protection Officer at once.`;

  /* ---------------------------------------------------------------- data upgrade (run once by a data administrator) */
  const baseMigrate = migrateAll;
  migrateAll = function (d) {
    d = baseMigrate(d);
    X.ensurePermission(d, SENS, 'View full NIC, passport and contact details', 'Employees');
    X.ensurePermission(d, DP, 'Manage personal data protection (PDPA)', 'Data protection');
    ['SYS_ADMIN', 'HR_REG'].forEach(r => { X.grantPermission(d, r, SENS); X.grantPermission(d, r, DP); });
    ['dataSubjectRequests', 'dataBreaches', 'privacyAcknowledgements', 'privacyNotices', 'retentionRules'].forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
    if (!d.privacyNotices.length) d.privacyNotices.push(mk('PRN', [['2026-1', 'Staff privacy notice', { body: NOTICE, dpoContact: 'Data Protection Officer, SPAR Sri Lanka – dpo@spar.lk (update this contact in Configuration › Privacy notices)' }]])[0]);
    if (!d.retentionRules.length) d.retentionRules.push(mk('RTR', [['FORMER_EMPLOYEE', 'Former employees – personal details', { years: 7 }]])[0]);
    return d;
  };
  CONFIG_META.push(
    {key:'privacyNotices',label:'Privacy notices',g:'Data protection',perm:'DATA_PROTECTION_MANAGE',fields:[T('body','Notice text',{area:1}),T('dpoContact','Data Protection Officer contact')]},
    {key:'retentionRules',label:'Retention periods',g:'Data protection',perm:'DATA_PROTECTION_MANAGE',fields:[N('years','Keep personal details for (years after the last working day)',{req:1})]}
  );
  const list = k => (DB[k] || (DB[k] = []));

  /* ---------------------------------------------------------------- privacy notice */
  const currentNotice = () => activeList('privacyNotices').slice(-1)[0];
  const acknowledged = (userId, n) => list('privacyAcknowledgements').some(a => a.userId === userId && a.noticeId === n.id);
  function showNotice(readOnly) {
    const n = currentNotice(); if (!n) return;
    const body = `<div style="white-space:pre-wrap;max-height:52vh;overflow:auto;border:1px solid var(--line);border-radius:6px;padding:12px;font-size:13px" data-privacy>${esc(n.body || '')}</div>
      <p class="small" style="margin-bottom:0"><b>Data Protection Officer:</b> ${esc(n.dpoContact || '—')}<br>Notice version ${esc(n.code)}.</p>`;
    if (readOnly) return openModal(n.name || 'Privacy notice', body, [{ label: 'Close' }], 'wide');
    openModal(n.name || 'Privacy notice', `<div class="alert info" style="margin-top:0">Please read how SPAR uses personal data in this system. You need to acknowledge this notice once to continue.</div>` + body,
      [{ label: 'Sign out', onClick: () => { setTimeout(signOut, 0); } },
       { label: 'I have read and understood this notice', cls: 'pri', onClick: () => {
         list('privacyAcknowledgements').push(stamp({ id: uid('PAK'), userId: CU.id, noticeId: n.id, noticeCode: n.code, ackDate: nowIso() }, true));
         audit('PRIVACY_NOTICE_ACKNOWLEDGED', 'User', CU.id, 'Privacy notice ' + n.code + ' acknowledged');
         saveDB(); toast('Thank you.');
       } }], 'wide');
  }
  window.showPrivacyNotice = () => showNotice(true);
  /* Shown once per person and notice version. Not while a temporary password must still be changed: the server
     accepts no saves until then, so the acknowledgement would be lost and the notice would come back. */
  const privacyCheck = () => {
    if (!CU || window.SPAR_MUST_CHANGE || document.querySelector('[data-privacy]')) return;
    const n = currentNotice(); if (n && !acknowledged(CU.id, n)) showNotice(false);
  };
  window.sparPrivacyCheck = privacyCheck;
  const baseChrome = renderChrome;
  renderChrome = function () {
    baseChrome.apply(this, arguments);
    setTimeout(privacyCheck, 800);
  };

  /* ---------------------------------------------------------------- Data Protection workspace */
  MODULES.push({ k: 'dataprotection', l: 'Data Protection (PDPA)', i: 'shield', p: [DP], g: 'Administration' });
  sortModules();
  const TABS = [['overview', 'Overview'], ['requests', 'Data subject requests'], ['breaches', 'Breach register'], ['retention', 'Retention review'], ['acks', 'Notice acknowledgements'], ['report', 'Personal data report']];
  const REQ_TYPES = [['ACCESS', 'Access – copy of personal data'], ['CORRECTION', 'Correction / completion'], ['ERASURE', 'Erasure'], ['OBJECTION', 'Objection to processing'], ['WITHDRAW_CONSENT', 'Withdrawal of consent'], ['OTHER', 'Other']];
  const reqTypeName = c => (REQ_TYPES.find(t => t[0] === c) || [c, c])[1];
  const people = () => DB.employeeMasters.filter(m => !m.anonymised).slice().sort((a, b) => a.fullName.localeCompare(b.fullName));
  const personLabel = m => { const e = currentEmployment(m.id); return m.fullName + (e ? ' – ' + e.employeeId + ', ' + nm('locations', e.locationId) : ''); };
  const retentionYears = () => Number((activeList('retentionRules').find(r => r.code === 'FORMER_EMPLOYEE') || {}).years) || 7;

  function retentionDue() {
    const cut = addDays(today(), -Math.round(retentionYears() * 365.25));
    return DB.employeeMasters.filter(m => !m.anonymised).map(m => {
      const emps = DB.employments.filter(e => e.employeeMasterId === m.id);
      if (!emps.length || emps.some(isActiveEmployment)) return null;
      const last = emps.map(e => e.lastWorkingDate || '').sort().pop();
      return last && last <= cut ? { m, last, emps } : null;
    }).filter(Boolean);
  }

  VIEWS.dataprotection = function () {
    const t = ROUTE.p.t || 'overview';
    const tabs = `<div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${k === t}" onclick="go('dataprotection',{t:'${k}'})">${l}</button>`).join('')}</div>`;
    const head = pageHead('Data protection (PDPA)', 'Personal Data Protection Act, No. 9 of 2022 – requests, breaches, retention and transparency. These tools support compliance; procedures should be confirmed by your legal adviser.');
    return head + tabs + ({ overview: overviewTab, requests: requestsTab, breaches: breachesTab, retention: retentionTab, acks: acksTab, report: reportTab }[t] || overviewTab)();
  };

  function overviewTab() {
    const open = list('dataSubjectRequests').filter(r => !['COMPLETED', 'REJECTED'].includes(r.status));
    const overdue = open.filter(r => r.dueDate && r.dueDate < today());
    const breaches = list('dataBreaches').filter(b => b.status !== 'CLOSED');
    const due = retentionDue();
    const n = currentNotice(), users = DB.users.filter(u => u.status === 'ACTIVE');
    const notAck = n ? users.filter(u => !acknowledged(u.id, n)).length : 0;
    const card = (num, label, tone, tab) => `<button class="card ${tone}" onclick="go('dataprotection',{t:'${tab}'})"><div class="n">${num}</div><div class="l">${label}</div></button>`;
    return `<div class="cards">${card(open.length, 'Open data subject requests', open.length ? 'warn' : 'good', 'requests')}${card(overdue.length, 'Requests past their due date', overdue.length ? 'bad' : 'good', 'requests')}
      ${card(breaches.length, 'Open personal data breaches', breaches.length ? 'bad' : 'good', 'breaches')}${card(due.length, 'Former employees due for anonymisation', due.length ? 'warn' : 'good', 'retention')}${card(notAck, 'Users who have not acknowledged the notice', notAck ? 'warn' : 'good', 'acks')}</div>
      <div class="panel"><h3>How this system protects personal data</h3><div class="pb"><ul style="margin:0;padding-left:18px">
        <li><b>Need to know:</b> the server sends each user only the people and records of the stores, regions or departments in their scope.</li>
        <li><b>Data minimisation:</b> full NIC, passport, date of birth and contact details are masked for everyone without the “View full NIC, passport and contact details” permission.</li>
        <li><b>Security:</b> server sign-in with lockout, encrypted connections (HTTPS), password confirmation for sensitive actions, every change versioned with who, when and from where.</li>
        <li><b>Transparency:</b> every user acknowledges the privacy notice (<button class="btn link" onclick="showPrivacyNotice()">view notice</button>).</li>
        <li><b>Storage limitation:</b> former employees' personal details are anonymised after ${retentionYears()} years (Configuration › Retention periods).</li>
        <li><b>Rights:</b> requests are logged with due dates, and a personal data report can be produced for any person.</li></ul></div></div>`;
  }

  /* ---- data subject requests */
  function requestsTab() {
    const rows = list('dataSubjectRequests').slice().sort((a, b) => String(b.receivedDate).localeCompare(String(a.receivedDate)));
    const tone = { OPEN: 'amber', IN_PROGRESS: 'blue', COMPLETED: 'green', REJECTED: 'red' };
    return `<div class="actions" style="margin-bottom:10px"><button class="btn pri" onclick="dpRequestEdit()">${ic('plus')}Log a request</button></div>
      <div class="panel">${table([
        { h: 'Ref', f: r => `<b>${esc(r.refNo)}</b>` },
        { h: 'Person', f: r => esc(r.personName) },
        { h: 'Request', f: r => esc(reqTypeName(r.requestType)) },
        { h: 'Received', f: r => fd(r.receivedDate) },
        { h: 'Due', f: r => fd(r.dueDate) + (!['COMPLETED', 'REJECTED'].includes(r.status) && r.dueDate < today() ? ' ' + badge('Overdue', 'red') : '') },
        { h: 'Status', f: r => badge(r.status.replace('_', ' ').toLowerCase(), tone[r.status]) },
      ], rows, { empty: 'No requests logged.', onRow: r => `dpRequestEdit('${r.id}')` })}</div>`;
  }
  window.dpRequestEdit = function (id) {
    const r = id ? list('dataSubjectRequests').find(x => x.id === id) : null;
    const ps = people();
    openModal(r ? 'Data subject request ' + r.refNo : 'Log a data subject request', `<div class="fgrid">
      <div class="full"><label class="f" for="dsP">Person <span class="req">*</span></label><select class="inp" id="dsP" ${r ? 'disabled' : ''}><option value="">Select…</option>${ps.map(m => `<option value="${m.id}" ${r && r.employeeMasterId === m.id ? 'selected' : ''}>${esc(personLabel(m))}</option>`).join('')}<option value="__other" ${r && !r.employeeMasterId ? 'selected' : ''}>Someone not in the list (enter the name below)</option></select></div>
      <div class="full"><label class="f" for="dsName">Name as given in the request</label><input class="inp" id="dsName" value="${esc(r ? r.personName : '')}"></div>
      <div><label class="f" for="dsT">Request type <span class="req">*</span></label><select class="inp" id="dsT">${REQ_TYPES.map(t => `<option value="${t[0]}" ${r && r.requestType === t[0] ? 'selected' : ''}>${t[1]}</option>`).join('')}</select></div>
      <div><label class="f" for="dsCh">Received by</label><select class="inp" id="dsCh">${['Letter', 'E-mail', 'In person', 'Phone', 'Other'].map(c => `<option ${r && r.channel === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div><label class="f" for="dsR">Received on <span class="req">*</span></label><input class="inp" type="date" id="dsR" value="${r ? r.receivedDate : today()}"></div>
      <div><label class="f" for="dsD">Reply due by <span class="req">*</span></label><input class="inp" type="date" id="dsD" value="${r ? r.dueDate : addDays(today(), 21)}"><div class="help">Check the time limit that applies under the Act and the Authority's rules.</div></div>
      <div class="full"><label class="f" for="dsDet">What is asked</label><textarea class="inp" id="dsDet">${esc(r ? r.details : '')}</textarea></div>
      <div><label class="f" for="dsS">Status</label><select class="inp" id="dsS">${['OPEN', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'].map(s => `<option value="${s}" ${(r ? r.status : 'OPEN') === s ? 'selected' : ''}>${s.replace('_', ' ').toLowerCase()}</option>`).join('')}</select></div>
      <div class="full"><label class="f" for="dsResp">Action taken / reply given</label><textarea class="inp" id="dsResp">${esc(r ? r.response || '' : '')}</textarea><div class="help">For an access request, produce the <button type="button" class="btn link" onclick="closeAllModals();go('dataprotection',{t:'report'})">personal data report</button>.</div></div></div>`,
      [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', onClick: ov => {
        const pid = $('#dsP', ov).value, m = pid && pid !== '__other' ? byId('employeeMasters', pid) : null;
        const name = $('#dsName', ov).value.trim() || (m ? m.fullName : '');
        if (!r && !pid) throw new Error('Select the person.');
        if (!name) throw new Error('Enter the name given in the request.');
        const v = { requestType: $('#dsT', ov).value, channel: $('#dsCh', ov).value, receivedDate: $('#dsR', ov).value, dueDate: $('#dsD', ov).value, details: $('#dsDet', ov).value.trim(), status: $('#dsS', ov).value, response: $('#dsResp', ov).value.trim(), personName: name };
        if (!v.receivedDate || !v.dueDate) throw new Error('Enter the received and due dates.');
        if (['COMPLETED', 'REJECTED'].includes(v.status) && !v.response) throw new Error('Describe the action taken or the reason for refusal.');
        if (r) { Object.assign(r, v, ['COMPLETED', 'REJECTED'].includes(v.status) && !r.closedDate ? { closedDate: today(), closedBy: CU.id } : {}); stamp(r); audit('DSR_UPDATED', 'DataSubjectRequest', r.id, r.refNo + ' ' + v.status); }
        else { const rec = stamp(Object.assign({ id: uid('DSR'), refNo: nextNo('DSR', 'DSR'), employeeMasterId: m ? m.id : '' }, v), true); list('dataSubjectRequests').push(rec); audit('DSR_LOGGED', 'DataSubjectRequest', rec.id, rec.refNo + ' ' + reqTypeName(v.requestType) + ' – ' + name); }
        commit('Request saved.');
      } }], 'wide');
  };

  /* ---- breach register */
  function breachesTab() {
    const rows = list('dataBreaches').slice().sort((a, b) => String(b.discoveredAt).localeCompare(String(a.discoveredAt)));
    return `<div class="alert info">Record every suspected or confirmed personal data breach (lost device, data sent to the wrong person, unauthorised access…). Check the Data Protection Authority's current rules on when it and the affected people must be notified.</div>
      <div class="actions" style="margin-bottom:10px"><button class="btn pri" onclick="dpBreachEdit()">${ic('plus')}Record a breach</button></div>
      <div class="panel">${table([
        { h: 'Ref', f: b => `<b>${esc(b.refNo)}</b>` }, { h: 'Discovered', f: b => fdt(b.discoveredAt) }, { h: 'What happened', f: b => esc(String(b.summary || '').slice(0, 90)) },
        { h: 'People', num: 1, f: b => esc(b.peopleAffected || '') }, { h: 'Risk', f: b => badge(b.risk || '—', { HIGH: 'red', MEDIUM: 'amber', LOW: 'green' }[b.risk]) },
        { h: 'Authority', f: b => b.authorityNotifiedDate ? fd(b.authorityNotifiedDate) : '—' }, { h: 'Status', f: b => badge(b.status === 'CLOSED' ? 'Closed' : 'Open', b.status === 'CLOSED' ? 'green' : 'red') },
      ], rows, { empty: 'No breaches recorded.', onRow: b => `dpBreachEdit('${b.id}')` })}</div>`;
  }
  window.dpBreachEdit = function (id) {
    const b = id ? list('dataBreaches').find(x => x.id === id) : null;
    const v = b || { discoveredAt: nowIso().slice(0, 16), risk: 'MEDIUM', status: 'OPEN' };
    const fld = (k, l, type, extra) => `<div class="${extra || ''}"><label class="f" for="db_${k}">${l}</label>${type === 'area' ? `<textarea class="inp" id="db_${k}">${esc(v[k] || '')}</textarea>` : `<input class="inp" type="${type || 'text'}" id="db_${k}" value="${esc(v[k] || '')}">`}</div>`;
    openModal(b ? 'Breach ' + b.refNo : 'Record a personal data breach', `<div class="fgrid">
      ${fld('discoveredAt', 'Discovered (date and time) *', 'datetime-local')}${fld('occurredAt', 'Happened (if known)', 'datetime-local')}
      ${fld('summary', 'What happened *', 'area', 'full')}${fld('dataInvolved', 'Personal data involved (e.g. NIC numbers, contact details)', 'area', 'full')}
      ${fld('peopleAffected', 'Number of people affected')}<div><label class="f" for="db_risk">Risk to the people affected</label><select class="inp" id="db_risk">${['LOW', 'MEDIUM', 'HIGH'].map(r => `<option ${v.risk === r ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
      ${fld('containment', 'Containment and recovery actions', 'area', 'full')}
      ${fld('authorityNotifiedDate', 'Data Protection Authority notified on', 'date')}${fld('peopleNotifiedDate', 'Affected people notified on', 'date')}
      ${fld('lessons', 'Lessons learned / prevention', 'area', 'full')}
      <div><label class="f" for="db_status">Status</label><select class="inp" id="db_status"><option value="OPEN" ${v.status !== 'CLOSED' ? 'selected' : ''}>Open</option><option value="CLOSED" ${v.status === 'CLOSED' ? 'selected' : ''}>Closed</option></select></div></div>`,
      [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', onClick: ov => {
        const g = k => $('#db_' + k, ov).value.trim();
        const val = { discoveredAt: g('discoveredAt'), occurredAt: g('occurredAt'), summary: g('summary'), dataInvolved: g('dataInvolved'), peopleAffected: g('peopleAffected'), risk: g('risk'), containment: g('containment'), authorityNotifiedDate: g('authorityNotifiedDate'), peopleNotifiedDate: g('peopleNotifiedDate'), lessons: g('lessons'), status: g('status') };
        if (!val.discoveredAt || !val.summary) throw new Error('Enter when it was discovered and what happened.');
        if (val.status === 'CLOSED' && !val.containment) throw new Error('Describe the containment actions before closing.');
        if (b) { Object.assign(b, val); stamp(b); audit('BREACH_UPDATED', 'DataBreach', b.id, b.refNo + ' ' + val.status); }
        else { const rec = stamp(Object.assign({ id: uid('DBR'), refNo: nextNo('DBR', 'DBR') }, val), true); list('dataBreaches').push(rec); audit('BREACH_RECORDED', 'DataBreach', rec.id, rec.refNo + ' – ' + val.summary.slice(0, 80)); }
        commit('Breach record saved.');
      } }], 'wide');
  };

  /* ---- retention review and anonymisation */
  function retentionTab() {
    const due = retentionDue();
    return `<div class="alert info">Former employees whose last working day was more than <b>${retentionYears()} years</b> ago (Configuration › Retention periods). Anonymising removes their name, NIC/passport, date of birth and contact details permanently; employment periods stay for statistics without identifying the person. Records you are legally required to keep longer must be kept outside this list.</div>
      <div class="panel">${table([
        { h: 'Person', f: x => `<b>${esc(x.m.fullName)}</b>` }, { h: 'Employee IDs', f: x => esc(x.emps.map(e => e.employeeId).join(', ')) },
        { h: 'Last location', f: x => esc(nm('locations', x.emps.slice().sort((a, b) => b.sequence - a.sequence)[0].locationId)) }, { h: 'Last working day', f: x => fd(x.last) },
        { h: '', f: x => `<button class="btn sm dan" onclick="dpAnonymise('${x.m.id}')">Anonymise</button>` },
      ], due, { empty: 'Nobody is due for anonymisation.' })}</div>`;
  }
  window.dpAnonymise = function (id) {
    const m = byId('employeeMasters', id); if (!m) return;
    confirmDlg(`Anonymise <b>${esc(m.fullName)}</b>? Their name, identity numbers, date of birth and contact details are removed permanently. This cannot be undone.`, () => {
      X.confirmWithPassword('Confirm with your password', `You are permanently anonymising <b>${esc(m.fullName)}</b>.`, 'Anonymise former employee').then(token => {
        const label = 'Anonymised person ' + m.id.slice(-6);
        const old = m.fullName;
        Object.assign(m, { fullName: label, nameWithInitials: '—', nicOriginal: '', nicNormalized: '', passportNo: '', nationality: '', mobile: '', personalEmail: '', dateOfBirth: '', gender: '', visaNo: '', visaExpiry: '', passportExpiry: '', nicFormat: '', idType: 'ANONYMISED', anonymised: true, anonymisedDate: nowIso(), anonymisedBy: CU.id, anonymiseConfirmation: token });
        stamp(m);
        list('complianceDocs').filter(d => d.employeeMasterId === id).forEach(d => Object.assign(stamp(d), { docNumber: '', notes: '', issuedBy: '', anonymised: true }));
        audit('PERSON_ANONYMISED', 'EmployeeMaster', id, 'Personal details anonymised under the retention policy (' + retentionYears() + ' years)');
        commit(old + ' has been anonymised.');
      }).catch(e => { if (e.message !== 'Cancelled.') toast(e.message, 'err'); });
    }, { danger: 1, yes: 'Continue', title: 'Anonymise personal data' });
  };

  /* ---- acknowledgements */
  function acksTab() {
    const n = currentNotice();
    if (!n) return '<div class="alert warn">There is no active privacy notice. Add one in Configuration › Privacy notices.</div>';
    const users = DB.users.filter(u => u.status === 'ACTIVE');
    const ack = u => list('privacyAcknowledgements').find(a => a.userId === u.id && a.noticeId === n.id);
    return `<p class="muted">Current notice: <b>${esc(n.name)}</b> (version ${esc(n.code)}) – <button class="btn link" onclick="showPrivacyNotice()">view</button>. Users are asked to acknowledge it at their next sign-in.</p>
      <div class="panel">${table([
        { h: 'User', f: u => `<span class="mono">${esc(u.code)}</span> ${esc(u.name)}` },
        { h: 'Acknowledged', f: u => { const a = ack(u); return a ? badge('Yes – ' + fdt(a.ackDate), 'green') : badge('Not yet', 'amber'); } },
      ], users, { noTools: 0 })}</div>`;
  }

  /* ---- personal data report (right of access) */
  function reportTab() {
    const ps = people();
    return `<div class="panel"><div class="pb"><p style="margin-top:0">Produces everything this system holds about one person – for a data subject access request, or to check what is kept. Producing a report is recorded in the audit history.</p>
      <div class="fgrid"><div><label class="f" for="dpRp">Person</label><select class="inp" id="dpRp"><option value="">Select…</option>${ps.map(m => `<option value="${m.id}">${esc(personLabel(m))}</option>`).join('')}</select></div>
      <div style="display:flex;align-items:flex-end;gap:8px"><button class="btn pri" onclick="dpReport($('#dpRp').value)">Show report</button></div></div></div></div><div id="dpReportOut"></div>`;
  }
  function collectPerson(mid) {
    const m = byId('employeeMasters', mid);
    const emps = DB.employments.filter(e => e.employeeMasterId === mid);
    const eids = new Set(emps.map(e => e.id));
    const byEmp = k => (DB[k] || []).filter(r => eids.has(r.employmentId));
    const users = DB.users.filter(u => u.employeeMasterId === mid);
    const uids = new Set(users.map(u => u.id));
    return {
      generated: nowIso(), generatedBy: CU.name,
      person: m, employments: emps, employmentEvents: DB.employmentEvents.filter(v => v.masterId === mid || eids.has(v.employmentId)),
      systemAccounts: byEmp('accounts'), issuedItems: byEmp('assignments').map(a => Object.assign({}, a, { item: (byId('items', a.itemId) || {}).name || '' })),
      transfers: byEmp('transfers'), separations: byEmp('separations'), accessRequests: byEmp('accessRequests'),
      microsoft365: byEmp('m365Accounts'), doorAccess: byEmp('doorAccess'), complianceDocuments: (DB.complianceDocs || []).filter(d => d.employeeMasterId === mid || eids.has(d.employmentId)),
      cashierShifts: byEmp('cashierShifts'), userAccounts: users.map(u => ({ code: u.code, name: u.name, status: u.status })),
      supportTickets: (DB.helpdeskTickets || []).filter(t => uids.has(t.reporterUserId)).map(t => ({ number: t.ticketNo || t.id, title: t.title, created: t.createdDate })),
      dataSubjectRequests: list('dataSubjectRequests').filter(r => r.employeeMasterId === mid),
    };
  }
  window.dpReport = function (mid) {
    if (!mid) return toast('Select the person.', 'warn');
    const r = collectPerson(mid), m = r.person;
    audit('PERSONAL_DATA_REPORT', 'EmployeeMaster', mid, 'Personal data report produced for ' + m.fullName); saveDB();
    const sec = (title, rows, cols) => `<div class="panel"><h3>${title} (${rows.length})</h3>${rows.length ? table(cols, rows, { noTools: 1 }) : '<div class="pb small muted">None.</div>'}</div>`;
    $('#dpReportOut').innerHTML = `<div class="actions" style="margin:10px 0"><button class="btn" onclick="dpReportDownload('${mid}')">${ic('download')}Download (JSON)</button><button class="btn" onclick="SPAR_ELEMENT_REPORT(document.getElementById('dpReportOut'),'pdf',{title:'Personal data report',subtitle:'${esc(String(m.fullName || '').replace(/['"\\]/g, ''))}',category:'Data Protection',fileName:'SPAR Personal data report'})">PDF / Print</button><button class="btn" onclick="SPAR_ELEMENT_REPORT(document.getElementById('dpReportOut'),'xlsx',{title:'Personal data report',subtitle:'${esc(String(m.fullName || '').replace(/['"\\]/g, ''))}',category:'Data Protection',fileName:'SPAR Personal data report'})">Excel</button></div>
      <div class="panel"><h3>Identity and contact</h3><div class="pb"><dl class="kv">${[['Full name', m.fullName], ['Name with initials', m.nameWithInitials], ['NIC', m.nicOriginal], ['Passport', m.passportNo], ['Nationality', m.nationality], ['Date of birth', m.dateOfBirth], ['Gender', m.gender], ['Mobile', m.mobile], ['Personal e-mail', m.personalEmail], ['Visa / work permit', m.visaNo ? m.visaNo + ' (expires ' + fd(m.visaExpiry) + ')' : '']].filter(x => x[1]).map(x => `<dt>${x[0]}</dt><dd>${esc(x[1])}</dd>`).join('')}</dl>${m.masked ? '<p class="small muted">Some values are masked because you do not have the “View full NIC, passport and contact details” permission.</p>' : ''}</div></div>
      ${sec('Employment periods', r.employments, [{ h: 'Employee ID', f: e => esc(e.employeeId) }, { h: 'Location', f: e => esc(nm('locations', e.locationId)) }, { h: 'Designation', f: e => esc(nm('designations', e.designationId)) }, { h: 'Joined', f: e => fd(e.joinedDate) }, { h: 'Left', f: e => fd(e.lastWorkingDate) }])}
      ${sec('System accounts', r.systemAccounts, [{ h: 'System', f: a => esc(nm('applications', a.applicationId)) }, { h: 'User name', f: a => esc(a.username) }, { h: 'Status', f: a => esc(nm('accountStatuses', a.accountStatusId)) }])}
      ${sec('Company items issued', r.issuedItems, [{ h: 'Item', f: a => esc(a.item) }, { h: 'Issued', f: a => fd(a.issuedDate) }, { h: 'State', f: a => esc(a.state) }])}
      ${sec('Compliance documents', r.complianceDocuments, [{ h: 'Document', f: d => esc(nm('complianceDocTypes', d.docTypeId)) }, { h: 'Number', f: d => esc(d.docNumber || '') }, { h: 'Expires', f: d => fd(d.expiryDate) }])}
      ${sec('Cashier shifts', r.cashierShifts, [{ h: 'Shift', f: s => esc(s.shiftNo) }, { h: 'Opened', f: s => fdt(s.openedAt) }, { h: 'Variance (LKR)', num: 1, f: s => s.variance == null ? '—' : esc(Number(s.variance).toFixed(2)) }])}
      ${sec('Transfers', r.transfers, [{ h: 'Ref', f: t => esc(t.transferNo || t.id) }, { h: 'From', f: t => esc(nm('locations', t.fromLocationId)) }, { h: 'To', f: t => esc(nm('locations', t.toLocationId)) }])}
      ${sec('Separations', r.separations, [{ h: 'Ref', f: s => esc(s.separationNo || s.id) }, { h: 'Last working day', f: s => fd(s.lastWorkingDate) }])}
      ${sec('Sign-in accounts', r.userAccounts, [{ h: 'User name', f: u => esc(u.code) }, { h: 'Status', f: u => esc(u.status) }])}
      ${sec('Support tickets raised', r.supportTickets, [{ h: 'Ticket', f: t => esc(t.number) }, { h: 'Title', f: t => esc(t.title || '') }, { h: 'Created', f: t => fdt(t.created) }])}`;
  };
  window.dpReportDownload = function (mid) {
    const r = collectPerson(mid);
    saveFile('Personal_data_report_' + (r.person.fullName || mid).replace(/[^\w]+/g, '_') + '_' + today() + '.json', JSON.stringify(r, null, 2), 'application/json');
  };

  /* About page: link to the notice */
  const baseAbout = VIEWS.about;
  VIEWS.about = function () { return baseAbout.apply(this, arguments) + `<div class="panel"><h3>Personal data protection</h3><div class="pb"><p style="margin-top:0">This system is operated in line with the Personal Data Protection Act, No. 9 of 2022. <button class="btn link" onclick="showPrivacyNotice()">Read the staff privacy notice</button>.</p></div></div>`; };
})();
