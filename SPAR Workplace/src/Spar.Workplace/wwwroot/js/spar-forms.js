/* =====================================================================
   SPAR Workplace – controlled form definitions and print layout
   The standard SPAR forms are defined below. A System Administrator can
   change any form (sections, fields, options, workflow stages) in
   Digital Forms › Design forms; published designs are stored in the
   formDefinitions list with every earlier version kept, so old records
   always print with the fields they were filled in with.
   forms/print.html renders the standard blank forms that
   tools/Build-Forms.ps1 publishes as PDF.
   Document control follows ISO 9001 / ISO/IEC 27001 practice: number,
   version, effective date, owner and classification on every page.

   Definition: { key, docNo, title, version, effective, classification, owner, prefix, purpose,
     startPerm, employee (bool), asset ('' | IT | PHONE | SIM), receipt (bool), declarationTitle, declaration [..], note,
     sections: [{ id, title, stage ('' = filled when the form is started, else the id of a task stage),
       fields: [{ k, l, t (text|date|tel|textarea|radio|checks|check|user), req, w ('full'), opts [[code,label]], cols,
                  src (auto-fill), def ('today'|'me'), showIf {k, v} }] }],
     stages: [{ id, name, type (APPROVAL|TASK), assign {type: DEPT_HEAD|REPORTING_MANAGER|IT_HEAD|ROLE|PERM|USER|PICK, roleId, perm, userId},
                sections [ids filled at a task], remindAfterHours, escalateAfterHours, escalateToRoleId, allowChange, enabled }] }
   ===================================================================== */
'use strict';
window.SPAR_FORMS = (function () {
  const has = (v, x) => Array.isArray(v) ? v.includes(x) : v === x;
  const clone = o => JSON.parse(JSON.stringify(o));
  const PDPA = 'Personal data on this form is processed by SPAR Sri Lanka only to provide, secure and account for IT services, under the Personal Data Protection Act No. 9 of 2022, and is kept according to the company retention schedule.';
  const EMP = (extra) => ({ id: 'A', title: 'Employee', stage: '', fields: [
    { k: 'name', l: 'Name and surname', req: 1, w: 'full', src: 'fullName' }, { k: 'employeeId', l: 'Employee number', req: 1, src: 'employeeId' },
    { k: 'designation', l: 'Designation', src: 'designation' }, { k: 'department', l: 'Department', src: 'department' },
    { k: 'location', l: 'Location', src: 'location' }].concat(extra || []) });
  const DECL_ASSET = [
    'I, {name}, confirm that the asset described above is in my possession and under my personal care, and I accept responsibility for it.',
    'I will use it for SPAR business in line with the IT Acceptable Use Policy, keep it secure, not lend it to others, and not install unauthorised software or alter it in any way.',
    'I will inform the IT department immediately – and in any case within 24 hours – if the asset is lost, stolen, damaged, not working, altered (authorised or not) or has reduced functionality.',
    'I will return the asset with all its accessories when I leave the company, change role, or when the company asks for it.',
    'I understand that I may be held personally responsible for the cost of repair or replacement if the asset is lost, stolen or damaged through my negligence or misuse, as decided by the company in line with company policy and applicable law.'];
  const PIN_NOTE = 'SIM PIN and PUK codes are not written on this form. The PUK code is kept securely by the IT department and given on request.';
  const STANDARD = {
    IT_REQUEST: {
      key: 'IT_REQUEST', docNo: 'IT-F-001', title: 'Employee IT Request Form', version: '2.0', effective: '2026-10-15', classification: 'Internal', owner: 'IT Department', prefix: 'ITR',
      purpose: 'Raised by HR (or the manager) for a new joiner or a change. The Head of Department approves, IT creates the e-mail and domain account, the IT Department Head approves, and the IT team checks and fulfils the request. Equipment is then issued with the handover checklist.',
      startPerm: 'FORM_SUBMIT', employee: true, asset: '', receipt: false,
      sections: [
        { id: 'A', title: 'Employee details', stage: '', fields: [
          { k: 'employeeId', l: 'Employee ID', req: 1, src: 'employeeId' }, { k: 'joinDate', l: 'Date joined SPAR SL', t: 'date', src: 'joinDate' },
          { k: 'firstName', l: 'First name', req: 1, src: 'firstName' }, { k: 'lastName', l: 'Last name', req: 1, src: 'lastName' },
          { k: 'company', l: 'Company', src: 'company' }, { k: 'designation', l: 'Designation', src: 'designation' },
          { k: 'department', l: 'Department / branch', src: 'department' }, { k: 'location', l: 'Location', src: 'location' },
          { k: 'officePhone', l: 'Office phone', t: 'tel', src: 'officeMobile' }, { k: 'mobile', l: 'Mobile', t: 'tel', src: 'mobile' }] },
        { id: 'B', title: 'Type of request', stage: '', fields: [
          { k: 'requestType', l: 'Request type', t: 'radio', req: 1, w: 'full', opts: [['NEW', 'New joiner'], ['CHANGE', 'Change to existing access'], ['TRANSFER', 'Transfer / new role'], ['TEMP', 'Temporary access']] },
          { k: 'requiredBy', l: 'Required by', t: 'date' }, { k: 'tempUntil', l: 'Temporary access until', t: 'date', showIf: { k: 'requestType', v: 'TEMP' } }] },
        { id: 'C', title: 'Accounts and access requested', stage: '', fields: [
          { k: 'access', l: 'Accounts and access', t: 'checks', w: 'full', opts: [['DOMAIN', 'Domain ID (Windows sign-in)'], ['EMAIL', 'E-mail ID'], ['O365', 'Microsoft 365 licence'], ['EMAIL_GROUP', 'E-mail group(s)'], ['DOOR', 'Door access'], ['USB', 'USB storage access']] },
          { k: 'emailGroups', l: 'E-mail group(s)', showIf: { k: 'access', v: 'EMAIL_GROUP' } },
          { k: 'doorZones', l: 'Door access – doors / zones', showIf: { k: 'access', v: 'DOOR' } },
          { k: 'usbReason', l: 'USB access – business reason', w: 'full', showIf: { k: 'access', v: 'USB' } },
          { k: 'systems', l: 'Business systems', t: 'checks', w: 'full', opts: [['RETAIL_24X7', '24x7 Retail System'], ['HRIS', 'HRIS'], ['OTHER', 'Other']] },
          { k: 'systemsOther', l: 'Other system(s)', w: 'full', showIf: { k: 'systems', v: 'OTHER' } }] },
        { id: 'D', title: 'Equipment requested', stage: '', fields: [
          { k: 'equipment', l: 'Equipment', t: 'checks', w: 'full', opts: [['LAPTOP', 'Laptop'], ['DESKTOP', 'Desktop'], ['DONGLE', 'Wi-Fi dongle'], ['SIM', 'Mobile SIM'], ['PHONE', 'Mobile phone'], ['OTHER', 'Other']] },
          { k: 'equipmentOther', l: 'Other equipment', w: 'full', showIf: { k: 'equipment', v: 'OTHER' } },
          { k: 'remarks', l: 'Business justification / remarks', t: 'textarea', w: 'full' }] },
        { id: 'E', title: 'E-mail and domain account (IT)', stage: 'S2', fields: [
          { k: 'domainId', l: 'Domain ID created' }, { k: 'emailId', l: 'E-mail ID created' },
          { k: 'emailGroupsAdded', l: 'Added to e-mail groups', w: 'full' }, { k: 'accountNotes', l: 'Notes', t: 'textarea', w: 'full' }] },
        { id: 'F', title: 'IT fulfilment', stage: 'S4', fields: [
          { k: 'doorGranted', l: 'Door access granted (doors / zones)' }, { k: 'systemsGranted', l: 'System access granted' },
          { k: 'equipmentReady', l: 'Equipment prepared', t: 'checks', w: 'full', opts: [['LAPTOP', 'Laptop'], ['DESKTOP', 'Desktop'], ['DONGLE', 'Wi-Fi dongle'], ['SIM', 'Mobile SIM'], ['PHONE', 'Mobile phone'], ['OTHER', 'Other']] },
          { k: 'itNotes', l: 'IT notes', t: 'textarea', w: 'full' }] },
      ],
      stages: [
        { id: 'S1', name: 'Head of Department approval', type: 'APPROVAL', assign: { type: 'DEPT_HEAD' }, allowChange: true, remindAfterHours: 24, escalateAfterHours: 72, escalateToRoleId: 'ROL-HOO', enabled: true },
        { id: 'S2', name: 'E-mail and domain account creation', type: 'TASK', assign: { type: 'ROLE', roleId: 'ROL-IT_USER' }, sections: ['E'], remindAfterHours: 8, escalateAfterHours: 24, escalateToRoleId: 'ROL-IT_ADMIN', enabled: true },
        { id: 'S3', name: 'IT Department Head approval', type: 'APPROVAL', assign: { type: 'IT_HEAD' }, allowChange: false, remindAfterHours: 24, escalateAfterHours: 48, escalateToRoleId: 'ROL-SYS_ADMIN', enabled: true },
        { id: 'S4', name: 'IT team – check requirements and fulfil', type: 'TASK', assign: { type: 'PERM', perm: 'FORM_PROCESS' }, sections: ['F'], remindAfterHours: 24, escalateAfterHours: 72, escalateToRoleId: 'ROL-IT_ADMIN', enabled: true },
      ],
    },
    IT_CHECKLIST: {
      key: 'IT_CHECKLIST', docNo: 'IT-F-002', title: 'IT Equipment Handover and Systems Checklist', version: '2.0', effective: '2026-10-15', classification: 'Internal', owner: 'IT Department', prefix: 'ITC',
      purpose: 'Completed by IT for every item issued, transferred or returned from repair, and signed by the person who receives it.',
      startPerm: 'FORM_PROCESS', employee: true, asset: 'IT', receipt: true,
      sections: [
        { id: 'A', title: 'Recipient', stage: '', fields: [
          { k: 'name', l: 'Name', req: 1, src: 'fullName' }, { k: 'employeeId', l: 'Company / EMP No.', req: 1, src: 'employeeId' },
          { k: 'designation', l: 'Designation', src: 'designation' }, { k: 'department', l: 'Department / location', src: 'deptLoc' },
          { k: 'issueDate', l: 'Issue date', t: 'date', req: 1, def: 'today' }] },
        { id: 'B', title: 'Purpose', stage: '', fields: [
          { k: 'purpose', l: 'Purpose', t: 'radio', req: 1, w: 'full', opts: [['NEW', 'New item'], ['TRANSFER', 'Transfer'], ['REPAIR', 'Return from repair'], ['REPLACEMENT', 'Replacement']] }] },
        { id: 'C', title: 'Equipment', stage: '', fields: [
          { k: 'assetTag', l: 'Asset code', src: 'asset.tag' }, { k: 'model', l: 'Equipment model', req: 1, src: 'asset.model' },
          { k: 'serialNo', l: 'Serial no.', src: 'asset.serial' }, { k: 'os', l: 'Operating system' },
          { k: 'ipAddress', l: 'IP address' }, { k: 'imei', l: 'IMEI (phones / tablets)' }] },
        { id: 'D', title: 'Configuration checklist', stage: '', fields: [
          { k: 'software', l: 'Software installation', t: 'checks', cols: 1, opts: [['DEFENDER', 'Microsoft Defender (antivirus)'], ['O365', 'Microsoft 365 Apps'], ['CHROME', 'Google Chrome'], ['ADOBE', 'Adobe Acrobat Reader'], ['WINRAR', 'WinRAR / 7-Zip'], ['SHARE', 'Shared folder mapped'], ['HELPDESK', 'IT Helpdesk shortcut'], ['TEAMVIEWER', 'TeamViewer'], ['ANYDESK', 'AnyDesk'], ['ULTRAVNC', 'UltraVNC'], ['EMAIL', 'E-mail profile configured'], ['OTHER', 'Other']] },
          { k: 'hardware', l: 'Hardware', t: 'checks', cols: 1, opts: [['LAPTOP', 'Laptop'], ['DESKTOP', 'Desktop'], ['DONGLE', 'Dongle'], ['SIM', 'Mobile SIM'], ['PHONE', 'Mobile phone'], ['TAB', 'Tablet'], ['CHARGER', 'Charger / power adapter'], ['BAG', 'Carry bag'], ['OTHER', 'Other']] },
          { k: 'systems', l: 'Systems', t: 'checks', cols: 1, opts: [['RETAIL_24X7', '24x7 Retail'], ['METABASE', 'Metabase'], ['MYLEDGER', 'myLedger'], ['HRIS', 'HRIS'], ['OTHER', 'Other']] },
          { k: 'security', l: 'Security baseline', t: 'checks', cols: 1, opts: [['BITLOCKER', 'Disk encryption (BitLocker) on'], ['UPDATES', 'Windows / security updates applied'], ['NOADMIN', 'User is not a local administrator'], ['TAG', 'Asset tag label fixed'], ['BACKUP', 'OneDrive / backup configured']] },
          { k: 'checklistOther', l: '“Other” items – details', w: 'full' }] },
        { id: 'E', title: 'Inventory management system (IMS)', stage: '', fields: [
          { k: 'imsUpdated', l: 'Item updated in IMS', t: 'check' }, { k: 'imsUpdatedDate', l: 'Date', t: 'date' },
          { k: 'imsAssigned', l: 'Item assigned in IMS', t: 'check' }, { k: 'imsAssignedDate', l: 'Date', t: 'date' }] },
      ],
      stages: [],
      declarationTitle: 'Conditions and acceptance',
      declaration: [
        'The receiver is responsible for the equipment. If it is lost or damaged through negligence or misuse, the cost may be recovered from the receiver’s salary in line with company policy and applicable law.',
        'Responsibility for the equipment cannot be transferred to another person without informing the IT and Finance departments.',
        'The receiver confirms that the equipment was received in good working condition and will be used in line with the IT Acceptable Use Policy.'],
    },
    ASSET_RECEIPT: {
      key: 'ASSET_RECEIPT', docNo: 'IT-F-003', title: 'IT Asset Receipt and Acceptance', version: '2.0', effective: '2026-10-15', classification: 'Internal', owner: 'IT Department', prefix: 'ARF',
      purpose: 'Record that an employee has received a company IT asset and accepts responsibility for it. Completed by IT; the employee confirms in the system, signs on screen or signs the printed form.',
      startPerm: 'FORM_PROCESS', employee: true, asset: 'IT', receipt: true,
      sections: [EMP([{ k: 'contactMobile', l: 'Contact mobile number', t: 'tel', src: 'mobile' }]),
        { id: 'B', title: 'Asset received', stage: '', fields: [
          { k: 'assetType', l: 'Asset type', src: 'asset.type' }, { k: 'assetTag', l: 'Asset code', src: 'asset.tag' },
          { k: 'model', l: 'Brand and model', req: 1, src: 'asset.model' }, { k: 'serialNo', l: 'Serial number', req: 1, src: 'asset.serial' },
          { k: 'accessories', l: 'Accessories', w: 'full' },
          { k: 'condition', l: 'Condition', t: 'radio', w: 'full', opts: [['NEW', 'New'], ['GOOD', 'Good – used'], ['FAIR', 'Fair – minor marks']] },
          { k: 'receiptDate', l: 'Date of receipt', t: 'date', req: 1, def: 'today' }] }],
      stages: [], declarationTitle: 'Declaration by the employee', declaration: DECL_ASSET,
    },
    MOBILE_RECEIPT: {
      key: 'MOBILE_RECEIPT', docNo: 'IT-F-004', title: 'Mobile Phone Receipt and Acceptance', version: '2.0', effective: '2026-10-15', classification: 'Internal', owner: 'IT Department', prefix: 'MPR',
      purpose: 'Record that an employee has received a company mobile phone (with or without a SIM) and accepts responsibility for it. No approval is needed; the employee confirms receipt.',
      startPerm: 'FORM_PROCESS', employee: true, asset: 'PHONE', receipt: true,
      sections: [EMP(),
        { id: 'B', title: 'Phone received', stage: '', fields: [
          { k: 'assetTag', l: 'Asset code', src: 'asset.tag' }, { k: 'model', l: 'Handset brand and model', req: 1, src: 'asset.model' },
          { k: 'imei', l: 'IMEI number', req: 1, src: 'asset.serial' }, { k: 'mobileNumber', l: 'Mobile number (if a SIM is in the phone)', t: 'tel', src: 'sim.number' },
          { k: 'accessories', l: 'Accessories (charger, cover…)', w: 'full' },
          { k: 'condition', l: 'Condition', t: 'radio', w: 'full', opts: [['NEW', 'New'], ['GOOD', 'Good – used'], ['FAIR', 'Fair – minor marks']] },
          { k: 'receiptDate', l: 'Date of receipt', t: 'date', req: 1, def: 'today' }] }],
      stages: [], declarationTitle: 'Declaration by the employee', declaration: DECL_ASSET, note: PIN_NOTE,
    },
    SIM_RECEIPT: {
      key: 'SIM_RECEIPT', docNo: 'IT-F-005', title: 'SIM Card Issue and Acceptance', version: '2.0', effective: '2026-10-15', classification: 'Internal', owner: 'IT Department', prefix: 'SIM',
      purpose: 'Record that a company SIM card has been issued to an employee. No approval is needed; the employee confirms receipt.',
      startPerm: 'FORM_PROCESS', employee: true, asset: 'SIM', receipt: true,
      sections: [EMP(),
        { id: 'B', title: 'SIM card issued', stage: '', fields: [
          { k: 'mobileNumber', l: 'Mobile number', t: 'tel', req: 1, src: 'sim.number' }, { k: 'simNumber', l: 'SIM card number (ICCID)', req: 1, src: 'sim.iccid' },
          { k: 'provider', l: 'Network provider', src: 'sim.provider' }, { k: 'plan', l: 'Package / plan', src: 'sim.plan' },
          { k: 'usage', l: 'Use', t: 'radio', w: 'full', opts: [['VOICE_DATA', 'Voice and data (phone)'], ['DATA', 'Data only (device / router)'], ['VOICE', 'Voice only']] },
          { k: 'device', l: 'Used in device (if not a phone)' }, { k: 'monthlyLimit', l: 'Monthly limit / allowance' },
          { k: 'receiptDate', l: 'Date of issue', t: 'date', req: 1, def: 'today' }] }],
      stages: [], declarationTitle: 'Declaration by the employee',
      declaration: [
        'I, {name}, confirm that I have received the SIM card described above and accept responsibility for it.',
        'The SIM is for SPAR business use. Charges above the company package, or for personal use, may be recovered from me in line with company policy.',
        'I will not give the SIM to another person or move it to another device without informing IT, and I will not change its package or services.',
        'I will inform IT immediately if the SIM is lost or stolen so that it can be blocked, and I will return it when I leave the company or when asked.'],
      note: PIN_NOTE,
    },
    SIM_CONNECTION: {
      key: 'SIM_CONNECTION', docNo: 'IT-F-006', title: 'Mobile Connection Request – Voice & Data', version: '1.0', effective: '2026-10-16', classification: 'Internal', owner: 'IT Department', prefix: 'MCR',
      purpose: 'Request a new company mobile connection, or a change to one – voice, data or both on the same SIM, package change, replacement, transfer or disconnection. IT activates the connection and records the details; the employee confirms receipt. No approval is needed.',
      startPerm: 'FORM_SUBMIT', employee: true, asset: '', receipt: true,
      sections: [EMP(),
        { id: 'B', title: 'Request', stage: '', fields: [
          { k: 'requestType', l: 'Request type', t: 'radio', req: 1, w: 'full', opts: [['NEW', 'New connection'], ['ADD', 'Add voice or data to an existing SIM'], ['PACKAGE', 'Package change'], ['REPLACE', 'SIM replacement (lost / damaged)'], ['TRANSFER', 'Transfer to another person'], ['DISCONNECT', 'Disconnection']] },
          { k: 'existingNumber', l: 'Existing mobile number (if any)', t: 'tel' }, { k: 'requiredBy', l: 'Required by', t: 'date' },
          { k: 'reason', l: 'Business reason', t: 'textarea', req: 1, w: 'full' }] },
        { id: 'C', title: 'Services required', stage: '', fields: [
          { k: 'services', l: 'Services on this SIM', t: 'checks', req: 1, w: 'full', opts: [['VOICE', 'Voice (calls and SMS)'], ['DATA', 'Data (mobile internet)']] },
          { k: 'voicePackage', l: 'Voice package / plan', showIf: { k: 'services', v: 'VOICE' } }, { k: 'dataPackage', l: 'Data package (GB / month)', showIf: { k: 'services', v: 'DATA' } },
          { k: 'extras', l: 'Additional services', t: 'checks', w: 'full', opts: [['IDD', 'International calls (IDD)'], ['ROAMING', 'International roaming'], ['SMS', 'SMS bundle'], ['HOTSPOT', 'Hotspot / tethering']] },
          { k: 'device', l: 'Used in (phone, router, tablet, POS…)' }, { k: 'monthlyLimit', l: 'Monthly limit (LKR)' }] },
        { id: 'D', title: 'Connection details (IT)', stage: 'S1', fields: [
          { k: 'connectionType', l: 'Connection type', t: 'radio', req: 1, w: 'full', opts: [['VOICE', 'Voice'], ['DATA', 'Data'], ['VOICE_DATA', 'Voice and data']] },
          { k: 'mobileNumber', l: 'Mobile number', t: 'tel', req: 1 }, { k: 'simNumber', l: 'SIM number (ICCID)' },
          { k: 'provider', l: 'Network provider' }, { k: 'package', l: 'Package activated' },
          { k: 'activatedDate', l: 'Activated date', t: 'date' }, { k: 'deactivatedDate', l: 'Deactivated date (disconnection)', t: 'date' },
          { k: 'itNotes', l: 'IT notes', t: 'textarea', w: 'full' }] }],
      stages: [
        { id: 'S0', name: 'Head of Department approval (optional)', type: 'APPROVAL', assign: { type: 'DEPT_HEAD' }, allowChange: true, remindAfterHours: 24, escalateAfterHours: 72, escalateToRoleId: 'ROL-HOO', enabled: false },
        { id: 'S1', name: 'IT – activate / change the connection', type: 'TASK', assign: { type: 'PERM', perm: 'FORM_PROCESS' }, sections: ['D'], remindAfterHours: 24, escalateAfterHours: 72, escalateToRoleId: 'ROL-IT_ADMIN', enabled: true },
      ],
      declarationTitle: 'Declaration by the employee',
      declaration: [
        'I, {name}, confirm that the mobile connection described above (voice, data or both) has been provided to me and I accept responsibility for it.',
        'The connection is for SPAR business use. Charges above the company package, international calls or roaming not approved, and personal use may be recovered from me in line with company policy.',
        'I will not give the SIM to another person, move it to another device or change its package or services without informing IT.',
        'I will inform IT immediately if the SIM is lost or stolen so that it can be blocked, and I will return it when I leave the company or when asked.'],
      note: PIN_NOTE,
    },
  };
  const STANDARD_KEYS = Object.keys(STANDARD);

  /* --------------------------------------------------------------- definitions in use */
  // DB is the application's top-level data (absent on the stand-alone print page)
  const store = () => (typeof DB !== 'undefined' && DB && Array.isArray(DB.formDefinitions)) ? DB.formDefinitions : [];
  const recOf = key => store().find(r => r.key === key && r.status !== 'DELETED');
  /** The definition of a form: the published design (or the version a record was filled in with), else the SPAR standard. */
  function def(key, version) {
    const r = recOf(key);
    if (r && r.def) {
      if (!version || r.def.version === version) return r.def;
      const h = (r.history || []).find(x => x.version === version && x.def); if (h) return h.def;
      if (STANDARD[key] && STANDARD[key].version === version) return STANDARD[key];
      return r.def;
    }
    return STANDARD[key] || null;
  }
  const keys = () => [...new Set(STANDARD_KEYS.concat(store().filter(r => r.status === 'ACTIVE' && r.def).map(r => r.key)))];
  const isCustomised = key => !!(recOf(key) && recOf(key).customised);
  const fieldsOf = sec => sec.fields || [];
  /** Standard request layout (m.std): items 1–6 are the printed header (reference, date, location, department, originator, head of department);
      the requester's fields follow from 7, then the approvals, then the sections filled in later (e.g. Finance department use only). */
  function numbers(m) {
    const r = { on: !!(m && m.std), f: {}, ap: 0 }; if (!r.on) return r;
    let n = 7; const late = s => s.afterWf || !!s.stage;
    // a field shown again at a later stage (e.g. the budget line Finance confirms) keeps its number; nonum fields have none
    const num = f => { if (f.nonum || r.f[f.k]) return; r.f[f.k] = n++; if (f.t === 'quotes') { r.f[f.k + '_why'] = n++; r.f[f.k + '_not'] = n++; } };
    (m.sections || []).filter(s => !late(s)).forEach(s => fieldsOf(s).forEach(num));
    r.ap = n++;
    (m.sections || []).filter(late).sort((a, b) => (b.stage ? 1 : 0) - (a.stage ? 1 : 0)).forEach(s => fieldsOf(s).forEach(num));
    return r;
  }
  const visible = (f, d) => !f.showIf || !f.showIf.k || has(d[f.showIf.k], f.showIf.v);
  const activeStages = dfn => (dfn.stages || []).filter(s => s.enabled !== false);

  /* --------------------------------------------------------------- print layout */
  const e = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // dates as dd/mm/yyyy; stored UTC timestamps are shown in the computer's local time (date and time together)
  const p2 = n => String(n).padStart(2, '0');
  const fdate = s => { if (!s) return ''; const d = String(s);
    if (/^\d{4}-\d{2}-\d{2}T\d\d:\d\d/.test(d)) { const x = new Date(d); if (!isNaN(x)) return `${p2(x.getDate())}/${p2(x.getMonth() + 1)}/${x.getFullYear()} ${p2(x.getHours())}:${p2(x.getMinutes())}`; }
    return /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : d; };
  // Print style: black text and dark rules so forms stay crisp on office printers and photocopies; a frame round
  // every page, each section in a ruled box and every field in its own cell.
  const INK = '#000', RULE = '#333', SOFT = '#666', GREEN = '#00612E';
  const CSS = `@page{size:A4;margin:9mm 10mm 13mm}*{box-sizing:border-box}body{font:9.5pt/1.35 "Segoe UI",Arial,sans-serif;color:${INK};margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact;-webkit-font-smoothing:antialiased}
    .page{border:1.6px solid ${INK};padding:4mm 4.5mm;-webkit-box-decoration-break:clone;box-decoration-break:clone}
    .hd{display:grid;grid-template-columns:130px 1fr 190px;border:1.4px solid ${INK};overflow:hidden}.hd .logo{display:flex;align-items:center;justify-content:center;padding:8px;border-right:1px solid ${RULE}}.hd .logo img{max-width:112px;max-height:42px}
    .hd .ttl{padding:8px 12px;display:flex;flex-direction:column;justify-content:center}.hd .ttl h1{margin:0;font-size:15pt;font-weight:700;color:${GREEN};letter-spacing:.2px}.hd .ttl div{font-size:8.5pt;color:${INK};font-weight:500}
    .hd table{border-collapse:collapse;width:100%;height:100%;font-size:8pt}.hd td{border-left:1px solid ${RULE};border-bottom:1px solid ${RULE};padding:2px 6px;color:${INK}}.hd td:first-child{width:46%;font-weight:600}.hd tr:last-child td{border-bottom:0}
    .bar{height:3px;background:linear-gradient(90deg,#E4253A 0 22%,#00843E 22%);margin:6px 0 8px}
    .purpose{font-size:8.5pt;color:${INK};margin:0 0 6px}.meta{display:flex;justify-content:space-between;font-size:8.5pt;margin-bottom:5px}.meta b{color:${INK}}
    .sec{border:1.2px solid ${INK};margin:7px 0 0;break-inside:auto}
    h2{font-size:10pt;font-weight:700;margin:8px 0 0;padding:3px 8px;background:#DCEFE3;border:1.2px solid ${INK};color:${INK};break-after:avoid}.sec>h2{margin:0;border:0;border-bottom:1.2px solid ${INK}}h2 small{font-weight:500;color:${INK}}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:1px;background:${RULE}}.full{grid-column:1/-1}
    .f{break-inside:avoid;background:#fff;padding:3px 7px 4px}.f .l{font-size:7.5pt;font-weight:700;color:${INK};text-transform:uppercase;letter-spacing:.3px}.f .v{min-height:19px;padding:1px 0 0;font-weight:600;font-size:10pt;color:${INK}}.f .v.ta{min-height:64px;font-weight:500;white-space:pre-wrap}
    .opts{display:flex;flex-wrap:wrap;gap:3px 16px;padding-top:2px}.opts.c1{display:grid;grid-template-columns:1fr;gap:2px}.opt{white-space:nowrap;color:${INK}}.box{display:inline-block;width:12px;height:12px;border:1.4px solid ${INK};border-radius:1px;margin-right:5px;vertical-align:-2px;text-align:center;font-size:10px;line-height:10px;font-weight:800;color:${INK}}
    .cl{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));gap:1px;background:${RULE};border-bottom:1px solid ${RULE}}.cl>.f{padding:4px 7px}.opts.c1 .opt{white-space:normal;display:flex;align-items:flex-start}.opts.c1 .box{flex:none;margin-top:2px}.cl .f .l{color:${GREEN};margin-bottom:2px}
    table.ap{width:100%;border-collapse:collapse;font-size:8.5pt;border:1.2px solid ${INK}}table.ap th,table.ap td{border:1px solid ${RULE};padding:4px 6px;text-align:left;vertical-align:top;color:${INK}}table.ap th{background:#DCEFE3;font-weight:700}table.ap td{height:30px}
    .ok{color:${GREEN};font-weight:700}.no{color:#B0101E;font-weight:700}.decl{border:1.2px solid ${INK};border-top:0;padding:6px 10px;font-size:8.5pt;color:${INK}}.decl ol{margin:2px 0;padding-left:16px}.decl li{margin:2px 0}
    .sig{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px}.sig>div{border:1.2px solid ${INK};padding:6px 10px;break-inside:avoid}.sig h3{margin:0 0 4px;font-size:8.5pt;font-weight:700;text-transform:uppercase;color:${INK}}
    .sig .line{display:grid;grid-template-columns:70px 1fr;gap:4px;align-items:end;margin:6px 0}.sig .line span:first-child{font-size:7.5pt;font-weight:700;color:${INK};text-transform:uppercase}.sig .line span:last-child{border-bottom:1px solid ${INK};min-height:20px;font-weight:600}.sig img{max-height:46px;max-width:100%}
    .note{font-size:8pt;color:${INK};margin-top:6px}.esig{font-size:7.5pt;font-weight:600;color:${GREEN}}
    .foot{display:flex;justify-content:space-between;font-size:7pt;color:${SOFT};border-top:1px solid ${RULE};padding-top:3px;margin-top:14px}@media print{.foot{display:none}}
    .stamp{display:inline-block;border:1.5px solid currentColor;border-radius:3px;padding:0 6px;font-weight:700;font-size:8pt;letter-spacing:.5px}
    @media screen{body{background:#eef2ef}.page{background:#fff;max-width:210mm;margin:12px auto;padding:10mm 11mm 16mm;box-shadow:0 2px 12px rgba(0,0,0,.15);position:relative}}`;
  /** Field cells for the ruled grid: a half-width cell left alone before a full-width one (or at the end) gets an empty partner cell. */
  const cells = (fs, cell) => { let out = '', pos = 0; fs.forEach(f => { const full = f.w === 'full' || f.t === 'textarea' || f.t === 'checks' || f.t === 'radio' || (window.SPAR_FX && window.SPAR_FX.FULL.includes(f.t)); if (full && pos === 1) { out += '<div class="f"></div>'; pos = 0; } out += cell(f, full); if (!full) pos = 1 - pos; }); if (pos === 1) out += '<div class="f"></div>'; return out; };
  function val(f, d, blank, users) {
    if (window.SPAR_FX && window.SPAR_FX.print[f.t]) return window.SPAR_FX.print[f.t](f, d, blank, e);   // number, money, line items, look-up, files
    const v = d[f.k], opts = f.opts || [];
    if (f.t === 'checks') return `<div class="opts ${f.cols === 1 ? 'c1' : ''}">${opts.map(([k, l]) => `<span class="opt"><span class="box">${!blank && has(v, k) ? '✓' : ''}</span>${e(l)}</span>`).join('')}</div>`;
    if (f.t === 'radio') return `<div class="opts">${opts.map(([k, l]) => `<span class="opt"><span class="box">${!blank && v === k ? '✓' : ''}</span>${e(l)}</span>`).join('')}</div>`;
    if (f.t === 'check') return `<div class="opts"><span class="opt"><span class="box">${!blank && v ? '✓' : ''}</span>${!blank && v ? 'Yes' : ''}</span></div>`;
    if (blank) return `<div class="v ${f.t === 'textarea' ? 'ta' : ''}"></div>`;
    const text = f.t === 'date' ? fdate(v) : f.t === 'user' ? (users && users(v)) || v : v;
    return `<div class="v ${f.t === 'textarea' ? 'ta' : ''}">${e(text)}</div>`;
  }
  /** Full HTML document for printing / PDF. keyOrDef: form key or definition; sub: { data, formNo, status, steps, receipt, issuedByName, issuedAt, formVersion, submittedAt };
      o: { blank, base, printedBy, users(id)->name, fileUrl(id) } */
  function render(keyOrDef, sub, o) {
    o = o || {}; sub = sub || {};
    const m = typeof keyOrDef === 'string' ? def(keyOrDef, sub.formVersion) : keyOrDef; if (!m) return '';
    const blank = !!o.blank, d = sub.data || {}, base = o.base || '';
    const stageName = id => ((m.stages || []).find(s => s.id === id) || {}).name;
    const NUM = numbers(m), std = NUM.on, late = s => s.afterWf || (std && !!s.stage), no = f => NUM.f[f.k] ? NUM.f[f.k] + '. ' : '';
    const sections = (m.sections || []).map(s => Object.assign({ s }, { html: (() => {
      const fs = fieldsOf(s).filter(f => blank || visible(f, d));
      if (!fs.length) return '';
      const checksCol = fs.filter(f => f.t === 'checks' && f.cols === 1);
      const cell = (f, full) => `<div class="f ${full ? 'full' : ''}"><div class="l">${e(no(f) + f.l)}</div>${val(std ? Object.assign({}, f, { _nos: NUM.f }) : f, d, blank, o.users)}</div>`;
      const rest = checksCol.length >= 2 ? fs.filter(f => !checksCol.includes(f)) : fs;
      const body = (checksCol.length >= 2 ? `<div class="cl" style="--n:${checksCol.length}">${checksCol.map(f => `<div class="f"><div class="l">${e(no(f) + f.l)}</div>${val(f, d, blank)}</div>`).join('')}</div>` : '')
        + (rest.length ? `<div class="grid">${cells(rest, cell)}</div>` : '');
      return `<div class="sec"><h2>${s.num === false || std ? '' : e(s.id) + '. '}${e(s.title)}${s.stage && stageName(s.stage) ? ` <small>– completed at: ${e(stageName(s.stage))}</small>` : ''}</h2>${body}</div>`;
    })() }));
    const before = sections.filter(x => !late(x.s)).map(x => x.html), after = sections.filter(x => late(x.s)).sort((a, b) => (b.s.stage ? 1 : 0) - (a.s.stage ? 1 : 0)).map(x => x.html);
    // workflow and approvals
    const empOf = id => { const n = id && o.empNo ? o.empNo(id) : ''; return n ? ` <span class="esig">EMP ${e(n)}</span>` : ''; };
    const steps = !blank && sub.steps && sub.steps.length ? sub.steps : activeStages(m).map(s => ({ name: s.name, type: s.type }));
    let wf = '';
    if (steps.length) {
      wf = `<h2>${e(std ? NUM.ap + '. Approval' : m.wfTitle || 'Workflow and approvals')}</h2><table class="ap"><tr><th style="width:28%">Stage</th><th style="width:22%">Name</th><th style="width:18%">Decision</th><th style="width:14%">Date</th><th>Signature</th></tr>${steps.map(s => {
        const done = ['APPROVED', 'REJECTED', 'DONE'].includes(s.state);
        const dec = s.state === 'APPROVED' ? '<span class="ok">Approved</span>' : s.state === 'REJECTED' ? '<span class="no">Rejected</span>' : s.state === 'DONE' ? '<span class="ok">Done</span>' : '';
        return `<tr><td><b>${e(s.name)}</b></td><td>${done ? e(s.actedByName || '') + ((s.actingFor && s.actingFor !== s.actedByName) || (s.actedVia && s.actedVia !== 'holder') ? ' <span class="esig">(' + e(s.actingFor && s.actingFor !== s.actedByName ? 'for ' + s.actingFor : s.actedVia) + ')</span>' : '') + empOf(s.actedBy) : s.userName ? e(s.userName) + ' <span class="esig">(waiting)</span>' : s.positionName ? e(s.positionName) + ' <span class="esig">(position – waiting)</span>' : ''}</td><td>${dec}${done && s.comment ? `<div>${e(s.comment)}</div>` : ''}</td><td>${done ? fdate(s.actedDate) : ''}</td><td>${done ? '<span class="esig">✔ Electronically in SPAR</span>' : ''}</td></tr>`;
      }).join('')}</table>`;
      // the person who raised it (paper forms: “Originator – name, signature, EMP number”)
      if (!blank && sub.requesterName) wf = wf.replace('</th></tr>', `</th></tr><tr><td><b>Originator</b></td><td>${e(sub.requesterName)}${empOf(sub.requesterId)}</td><td><span class="ok">Submitted</span></td><td>${fdate(sub.submittedAt)}</td><td><span class="esig">✔ Electronically in SPAR</span></td></tr>`);
    }
    let tail = '';
    if (m.declaration && m.declaration.length) {
      const nm = !blank && (d.name || [d.firstName, d.lastName].filter(Boolean).join(' '));
      tail += `<h2>${e(m.declarationTitle || 'Declaration')}</h2><div class="decl"><ol>${m.declaration.map(t => `<li>${e(t).replace('{name}', nm ? '<b>' + e(nm) + '</b>' : '______________________________')}</li>`).join('')}</ol></div>`;
    }
    if (m.note) tail += `<p class="note">${e(m.note)}</p>`;
    if (m.receipt) {
      const r = sub.receipt || {};
      const recSig = blank ? '' : r.method === 'PAD' && r.signatureFileId && o.fileUrl ? `<img src="${e(o.fileUrl(r.signatureFileId))}" alt="Signature">` : r.method === 'ACCOUNT' && r.acceptedAt ? '<span class="esig">✔ Confirmed electronically with the employee’s own password</span>' : r.method === 'PAPER' && r.acceptedAt ? '<span class="esig">Signed on paper – scan attached to the record</span>' : '';
      tail += `<div class="sig"><div><h3>Issued by (IT)</h3><div class="line"><span>Name</span><span>${blank ? '' : e(sub.issuedByName || '')}</span></div><div class="line"><span>Date</span><span>${blank ? '' : fdate(sub.issuedAt)}</span></div><div class="line"><span>Signature</span><span>${!blank && sub.issuedAt ? '<span class="esig">✔ Issued electronically in SPAR</span>' : ''}</span></div></div>
        <div><h3>Received by (employee)</h3><div class="line"><span>Name</span><span>${blank ? '' : e(r.signerName || d.name || '')}</span></div><div class="line"><span>Date</span><span>${blank ? '' : fdate(r.acceptedAt)}</span></div><div class="line"><span>Signature</span><span>${recSig}</span></div></div></div>`;
    }
    const status = blank ? '' : { DRAFT: ['DRAFT', '#9A5B00'], PENDING: ['IN PROGRESS', '#9A5B00'], PROCESSING: ['APPROVED – WITH IT', '#1B5B9E'], RECEIPT: ['WAITING FOR RECEIPT', '#9A5B00'], COMPLETED: ['COMPLETED', '#00843E'], REJECTED: ['REJECTED', '#E4253A'], CANCELLED: ['CANCELLED', '#6b7a72'] }[sub.status];
    const electronic = !blank && ((sub.steps || []).some(s => ['APPROVED', 'DONE'].includes(s.state)) || (sub.receipt && sub.receipt.acceptedAt));
    const q = s => '"' + String(s).replace(/["\\]/g, '\\$&').replace(/\n/g, ' ') + '"';
    const footL = `SPAR Sri Lanka · ${m.docNo} ${m.title} · v${m.version} · ${m.classification}`;
    const footR = blank ? 'Controlled copy – use the latest version from the SPAR document library' : `${sub.formNo || ''} · printed ${fdate(new Date().toISOString())}${o.printedBy ? ' by ' + o.printedBy : ''}`;
    const pageCss = `@page{@bottom-left{content:${q(footL)};font:7pt "Segoe UI",Arial,sans-serif;color:#222}@bottom-right{content:${q(footR + ' · page ')} counter(page) " of " counter(pages);font:7pt "Segoe UI",Arial,sans-serif;color:#222}}`;
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${e(m.docNo)} ${e(m.title)}${sub.formNo ? ' – ' + e(sub.formNo) : ''}</title><style>${CSS}${pageCss}</style></head><body><div class="page">
      <div class="hd"><div class="logo"><img src="${base}img/spar-logo-print.jpg" alt="SPAR"></div><div class="ttl"><h1>${e(m.title)}</h1><div>SPAR Sri Lanka · ${e(m.owner || '')}</div></div>
        <table><tr><td>Document no.</td><td><b>${e(m.docNo)}</b></td></tr><tr><td>Version</td><td>${e(m.version)}</td></tr><tr><td>Effective</td><td>${fdate(m.effective)}</td></tr><tr><td>Classification</td><td>${e(m.classification)}</td></tr></table></div>
      <div class="bar"></div>
      <div class="meta"><span>${blank ? 'Form no.: ______________' : `Form no.: <b>${e(sub.formNo || '—')}</b>`}</span><span>${status ? `<span class="stamp" style="color:${status[1]}">${status[0]}</span>` : ''}</span><span>${blank ? 'Date: ______________' : 'Submitted: <b>' + fdate(sub.submittedAt || sub.createdDate) + '</b>'}</span></div>
      <p class="purpose">${e(m.purpose || '')}</p>
      ${!blank && sub.top ? sub.top : ''}${before.join('')}${wf}${(() => { const x = sub.extra ? String(sub.extra).split('<!--split-->') : []; const brk = (std || m.paperHeader) && (after.length || x.length) ? '<div style="break-before:page;page-break-before:always"></div>' : ''; return brk + (after.length && x.length > 1 ? after[0] + x[0] + after.slice(1).join('') + x.slice(1).join('') : after.join('') + x.join('')); })()}${tail}
      <p class="note">${e(PDPA)}${electronic ? ' Approvals and confirmations marked ✔ were made electronically in the SPAR system by the signed-in person and are recorded in its audit trail (Electronic Transactions Act No. 19 of 2006).' : ''}</p>
      <div class="foot"><span>${e(footL)}</span><span>${e(footR)}</span></div>
    </div></body></html>`;
  }
  return { STANDARD, def, keys, isCustomised, recOf, fieldsOf, visible, activeStages, render, has, clone, numbers };
})();
