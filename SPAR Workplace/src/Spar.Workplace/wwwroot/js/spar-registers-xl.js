/* spar-registers-xl.js - every register to Excel and back (Administration › Bulk Update (Excel)).
   Adds the remaining registers to Bulk Update (download the current data, correct it in Excel, upload it, check the
   changes, apply them), and a "Download all registers" backup: one Excel workbook with a sheet per register.
   Rows are matched on the register's key column; only changed cells are saved, through the normal permission checks.
   Passwords, PINs and similar fields are never put in the files. Loaded after spar-gcimport.js. */
(function () {
  'use strict';
  if (typeof BULK_DEFS === 'undefined' || typeof VIEWS === 'undefined') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const lc = s => String(s == null ? '' : s).trim().toLowerCase();
  const SECRET = /pass|pin|puk|secret|token|hash|salt|otp/i;
  const SYSTEM = /^(id|version|createdBy|createdDate|modifiedBy|modifiedDate|log|history|timeline|files|fileIds|attachments|masked|custom|legacy|importSource)$/;
  // where an "...Id" field points to (shown and typed by name in Excel)
  const REFS = { locationId: 'locations', owningLocationId: 'locations', fromLocationId: 'locations', toLocationId: 'locations', supplierId: 'suppliers', providerId: 'simProviders',
    departmentId: 'departments', regionId: 'regions', costCentreId: 'costCentres', licenceTypeId: 'licenceTypes', typeId: '', statusId: '', m365LicenceTypeId: 'm365LicenceTypes',
    packageId: 'simPackages', connectionTypeId: 'simConnectionTypes', doorId: 'doors', categoryId: '', assetModelId: 'assetModels', criticalityId: 'assetCriticalities' };
  const KEYS = ['tag', 'licNo', 'calNo', 'contractNo', 'code', 'serialNo', 'ipAddress', 'ip', 'address', 'vlanId', 'accountNo', 'username', 'userCode', 'userPrincipalName', 'email', 'name'];
  const label = k => k === 'id' ? 'Record ID' : k.replace(/Id$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase()).replace(/\bNo\b/, 'number');

  // one generic register: fields come from the records themselves
  function generic(o) {
    const rows = () => (typeof o.rows === 'function' ? o.rows() : (DB[o.col] || [])).filter(r => r && r.status !== 'DELETED');
    const sample = () => rows().slice(0, 200);
    const keyOf = () => o.key || KEYS.find(k => { const vs = rows().map(r => r[k]).filter(v => v !== '' && v != null); return vs.length && new Set(vs.map(lc)).size === vs.length && vs.length >= rows().length * 0.9; }) || 'id';
    const fieldsOf = () => {
      const keys = new Set(); sample().forEach(r => Object.keys(r).forEach(k => keys.add(k)));
      const key = keyOf(), out = [[label(key), key]];
      [...keys].filter(k => k !== key && !SYSTEM.test(k) && !SECRET.test(k)).forEach(k => {
        const vs = sample().map(r => r[k]).filter(v => v != null && v !== '');
        if (vs.some(v => typeof v === 'object')) return;   // lists and nested data are not edited in Excel
        if (/Id$/.test(k)) { const ref = REFS[k]; if (!ref) return; out.push([label(k), k, ref]); return; }
        if (vs.length && vs.every(v => typeof v === 'number')) out.push([label(k), k, 'number']);
        else if (/date$|Date$|^(expiry|issue|purchase|warranty|due)/i.test(k)) out.push([label(k), k, 'date']);
        else if (vs.length && vs.every(v => typeof v === 'boolean')) out.push([label(k), k, 'master', 'bool']);   // shown as Yes / No
        else out.push([label(k), k]);
      });
      return out;
    };
    const def = {
      l: o.l, col: o.col,
      rows,
      find: v => { const k = keyOf(); return rows().find(r => lc(r[k]) === lc(v)); },
      value: (rec, f) => f[3] === 'bool' ? (rec[f[1]] ? 'Yes' : 'No') : rec[f[1]],
      apply: (rec, ch) => {
        if (!o.perms.some(p => hasPermission(p))) throw new Error('You cannot change ' + o.l.toLowerCase() + '.');
        Object.keys(ch).forEach(k => { if (SECRET.test(k) || SYSTEM.test(k)) throw new Error('This field cannot be changed from Excel.'); });
        Object.entries(ch).forEach(([k, v]) => { const f = def.fields.find(x => x[1] === k); rec[k] = f && f[3] === 'bool' ? /^(yes|y|true|1)$/i.test(String(v)) : v; });
        stamp(rec);
        audit('BULK_UPDATE', o.col, rec.id, o.l + ' updated from Excel: ' + Object.keys(ch).join(', '));
      }
    };
    Object.defineProperty(def, 'key', { enumerable: true, get: () => label(keyOf()) });
    Object.defineProperty(def, 'fields', { enumerable: true, get: fieldsOf });
    Object.defineProperty(def, 'perm', { enumerable: true, get: () => o.perms.find(p => safe(() => hasPermission(p), false)) || o.perms[0] });
    return def;
  }
  const catId = code => safe(() => Q.list('assignmentCategories').find(c => c.code === code).id, '');
  const catPerms = code => safe(() => { const c = Q.list('assignmentCategories').find(x => x.code === code); return [c.managePerm].filter(Boolean); }, []);
  const REG = [
    ['licences', { l: 'Software licences', col: 'softwareLicences', perms: ['LICENCE_MANAGE'] }],
    ['m365', { l: 'Microsoft 365 accounts', col: 'm365Accounts', perms: ['M365_MANAGE'] }],
    ['retailusers', { l: '24x7 Retail users', col: 'retailUsers', perms: ['RETAIL_LIC_MANAGE'] }],
    ['consumables', { l: 'Consumables', col: 'consumables', perms: ['CONSUMABLE_MANAGE'] }],
    ['doors', { l: 'Door access register', col: 'doorAccess', perms: ['DOOR_MANAGE'] }],
    ['scalelic', { l: 'Scale licences (regulated equipment)', col: 'assetLicences', perms: ['REG_LICENCE_MANAGE'], key: 'licNo' }],
    ['calibrations', { l: 'Calibrations', col: 'assetCalibrations', perms: ['CALIBRATION_MANAGE'], key: 'calNo' }],
    ['contracts', { l: 'Service contracts', col: 'serviceContracts', perms: ['WARRANTY_MANAGE'] }],
    ['ups', { l: 'UPS units', col: 'upsUnits', perms: ['NETWORK_MANAGE'] }],
    ['ips', { l: 'IP addresses', col: 'ipAddresses', perms: ['NETWORK_MANAGE'] }],
    ['vlans', { l: 'VLANs', col: 'vlans', perms: ['NETWORK_MANAGE'] }],
    ['accessories', { l: 'Accessories', col: 'items', rows: () => Q.list('items').filter(i => i.categoryId === catId('ACCESSORY')), get perms() { return catPerms('ACCESSORY'); }, key: 'tag' }],
    ['simcards', { l: 'SIM cards', col: 'items', rows: () => Q.list('items').filter(i => i.categoryId === catId('SIM')), get perms() { return catPerms('SIM'); }, key: 'tag' }],
    ['security', { l: 'Security items', col: 'items', rows: () => Q.list('items').filter(i => i.categoryId === catId('SECURITY')), get perms() { return catPerms('SECURITY'); }, key: 'tag' }],
    ['otheritems', { l: 'Other issued items', col: 'items', rows: () => Q.list('items').filter(i => i.categoryId === catId('OTHER')), get perms() { return catPerms('OTHER'); }, key: 'tag' }]
  ];
  REG.forEach(([k, o]) => { if (!BULK_DEFS[k] && (o.rows || Array.isArray(DB && DB[o.col]) || true)) BULK_DEFS[k] = generic(o); });

  // backup: one workbook with a sheet per register this person may see
  window.regBackup = () => {
    const sheets = [];
    Object.entries(BULK_DEFS).forEach(([k, d]) => {
      if (!safe(() => hasPermission(d.perm), false)) return;
      const rows = safe(() => d.rows(), []); const f = safe(() => d.fields, []); if (!f.length) return;
      sheets.push({ name: d.l.replace(/[\\\/?*\[\]:]/g, ' ').slice(0, 31), rows: [f.map(x => x[0])].concat(rows.map(r => f.map(x => safe(() => bulkVal(d, r, x), '')))) });
    });
    if (!sheets.length) return toast('You do not have access to any register.', 'warn');
    saveFile('SPAR_registers_backup_' + today() + '.xlsx', buildXlsx(sheets));
    audit('DATA_EXPORTED', 'System', 'registers', 'Registers backup downloaded (' + sheets.length + ' registers)'); saveDB();
  };

  // uploading the backup workbook: the sheet of the chosen register is used (not just the first sheet)
  if (typeof bulkCompare === 'function' && typeof readXlsx === 'function') {
    let want = '';
    const baseRead = readXlsx;
    readXlsx = async function () {
      const sheets = await baseRead.apply(this, arguments);
      if (want && Array.isArray(sheets) && sheets.length > 1) {
        const i = sheets.findIndex(s => s && s.name && want.startsWith(String(s.name).trim().toLowerCase()));
        if (i > 0) sheets.unshift(sheets.splice(i, 1)[0]);
      }
      return sheets;
    };
    const baseCompare = bulkCompare;
    bulkCompare = async function (k) {
      want = String((BULK_DEFS[k] || {}).l || '').replace(/[\\\/?*\[\]:]/g, ' ').toLowerCase();
      try { return await baseCompare.apply(this, arguments); } finally { want = ''; }
    };
  }

  const baseView = VIEWS.bulkupdate;
  VIEWS.bulkupdate = function () {
    const html = baseView.apply(this, arguments);
    const mine = Object.values(BULK_DEFS).filter(d => safe(() => hasPermission(d.perm), false)).length;
    const panel = `<div class="panel"><div class="pb" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:240px"><b>Backup of all registers</b><div class="small muted">One Excel file with a sheet for each of the ${mine} registers you can see. Keep it as a backup, or correct a register and upload its sheet here.</div></div><button class="btn" onclick="regBackup()">${ic('download')}Download all registers</button></div></div>`;
    const at = html.indexOf('<div class="panel">');
    return at < 0 ? html + panel : html.slice(0, at) + panel + html.slice(at);
  };
})();
