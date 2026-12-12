/* SPAR Workplace - Scale (regulated equipment) lifecycle management, inside Asset Management.
   Scales stay ordinary assets; an asset type marked "regulated" turns on:
     - licences / certificates  (collection assetLicences, renewal chain, days left, reminders by the server)
     - calibration / inspection (collection assetCalibrations, test points, pass / fail, next due date)
     - repairs with parts and five cost lines, cost approval by a second person (collection assetRepairs)
     - health score, compliance status, visual lifecycle timeline, Regulated Equipment dashboard and seven reports.
   Server: AccessRules.RegulatedRule (write rules), ScopeFilter (store scope + certificate files),
   NotificationService.ComplianceScanAsync (licence / calibration / warranty reminders).
   Design document: "Scale Lifecycle Management - Technical Design". Loaded after spar-masterdata.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || typeof defAction !== 'function') return;
  const X = window.SPARX || {};
  const safe = (fn, d) => { try { return fn(); } catch (e) { console.error('[spar-scales]', e); return d; } };
  const num = v => Number(v) || 0;
  const r2 = v => Math.round(num(v) * 100) / 100;
  const money = v => num(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const list = k => (DB && Array.isArray(DB[k])) ? DB[k] : [];
  const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00') - Date.parse(a + 'T00:00:00')) / 864e5);
  const G = 'Asset management';

  /* ================================================================ permissions, lists, seed data */
  const PERMS = [
    ['REG_EQUIP_VIEW', 'View regulated equipment (scales), licences, calibrations and repairs', ['SYS_ADMIN', 'ASSET_OFF', 'IT_ADMIN', 'IT_USER', 'STORE_MGR', 'FIN_MANAGER', 'FIN_OFFICER', 'AUDITOR', 'HOO', 'OPS_MGR', 'REG_MGR']],
    ['REG_LICENCE_MANAGE', 'Record, renew and cancel equipment licences / certificates', ['SYS_ADMIN', 'ASSET_OFF', 'IT_ADMIN']],
    ['CALIBRATION_MANAGE', 'Record calibrations and inspections', ['SYS_ADMIN', 'ASSET_OFF', 'IT_ADMIN']],
    ['REG_ROUTINE_CHECK', 'Record a routine accuracy check of a scale in own store', ['STORE_MGR', 'STORE_ADMIN']],
    ['ASSET_REPAIR_MANAGE', 'Open, update and complete equipment repairs and their costs', ['SYS_ADMIN', 'ASSET_OFF', 'IT_ADMIN']],
    ['REG_REPAIR_REPORT', 'Report a fault on a scale (opens a repair)', ['STORE_MGR', 'STORE_ADMIN', 'IT_USER']],
    ['REPAIR_COST_VIEW', 'See repair costs and cost reports', ['SYS_ADMIN', 'ASSET_OFF', 'IT_ADMIN', 'STORE_MGR', 'FIN_MANAGER', 'FIN_OFFICER', 'AUDITOR', 'HOO']],
    ['REPAIR_COST_APPROVE', 'Approve repair costs above the limit', ['IT_ADMIN', 'FIN_MANAGER']],
  ];
  const DEF_SET = { excessPerRepair: 50000, excessPct12m: 50, approvalThreshold: 25000 };
  const settings = () => Object.assign({}, DEF_SET, (DB && DB.settings && DB.settings.regulatedEquipment) || {});
  if (typeof migrateAll === 'function') {
    const baseMigrate = migrateAll;
    migrateAll = function (d) {
      d = baseMigrate(d);
      safe(() => {
        PERMS.forEach(([c, n, roles]) => { X.ensurePermission(d, c, n, 'Regulated equipment'); roles.forEach(r => X.grantPermission(d, r, c)); });
        ['complianceLicenceTypes', 'inspectionTypes', 'sparePartTypes', 'assetLicences', 'assetCalibrations', 'assetRepairs'].forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
        d.settings.seeds = d.settings.seeds || {};
        if (!d.settings.seeds.scales1) {
          if (!d.complianceLicenceTypes.length) d.complianceLicenceTypes.push(...mk('CLT', [
            ['ANNUAL_VERIFY', 'Annual verification of weighing instrument', { authority: 'Legal Metrology (Measurement Units, Standards and Services)', validityMonths: 12, reminderDays: '90,60,30,7', certificateRequired: true }],
            ['TRADE_LICENCE', 'Trade licence', { authority: 'Local authority', validityMonths: 12, reminderDays: '90,60,30,7', certificateRequired: true }]]));
          if (!d.inspectionTypes.length) d.inspectionTypes.push(...mk('INS', [
            ['CALIBRATION', 'Calibration', { intervalDays: 365, external: true, testPointsRequired: true }],
            ['VERIFICATION', 'Legal verification and stamping', { intervalDays: 365, external: true, testPointsRequired: false }],
            ['ROUTINE', 'Routine accuracy check', { intervalDays: 90, external: false, testPointsRequired: true }]]));
          let cat = d.assetCategories.find(c => c.code === 'REGULATED');
          if (!cat) { const pre = String((d.assetCategories[0] || {}).id || 'ACAT-X').split('-')[0]; cat = mk(pre, [['REGULATED', 'Weighing and regulated equipment', { description: 'Scales and other equipment that need a licence and calibration' }]])[0]; d.assetCategories.push(cat); }
          if (!d.sparePartTypes.length) d.sparePartTypes.push(...mk('SPT', [['IC', 'IC / main board'], ['LOAD_CELL', 'Load cell'], ['KEYPAD', 'Keypad'], ['DISPLAY', 'Display'], ['POWER', 'Power supply / adapter'], ['BATTERY', 'Battery'], ['PRINTER_HEAD', 'Printer head'], ['CABLE', 'Cable / connector']].map(([c, n]) => [c, n, { assetCategoryId: cat.id }])));
          [['SCALE_COUNTER', 'Counter scale'], ['SCALE_PRICE', 'Price-computing scale'], ['SCALE_LABEL', 'Label printing scale'], ['SCALE_PLATFORM', 'Platform scale'], ['SCALE_HANGING', 'Hanging scale']].forEach(([c, n]) => {
            if (!d.assetTypes.some(t => t.code === c)) d.assetTypes.push(mk('ATY', [[c, n, { assetCategoryId: cat.id, serialized: true, regulated: true, calibrationIntervalDays: 365, licenceTypeId: 'CLT-ANNUAL_VERIFY', returnRequired: false }]])[0]);
          });
          d.settings.regulatedEquipment = Object.assign({}, DEF_SET, d.settings.regulatedEquipment || {});
          d.settings.seeds.scales1 = today();
        }
      });
      return d;
    };
  }
  CONFIG_META.push(
    {key:'complianceLicenceTypes',label:'Licence and certificate types',g:'Asset management',perm:'REG_LICENCE_MANAGE',fields:[T('authority','Issuing authority'),N('validityMonths','Valid for (months)'),T('reminderDays','Reminder days before expiry (comma)'),B('certificateRequired','Certificate file required')]},
    {key:'inspectionTypes',label:'Calibration and inspection types',g:'Asset management',perm:'CALIBRATION_MANAGE',fields:[N('intervalDays','Interval (days)'),B('external','Done by an external vendor'),B('testPointsRequired','Test points required')]},
    {key:'sparePartTypes',label:'Spare part types',g:'Asset management',perm:'ASSET_LIFECYCLE_MANAGE',fields:[R('assetCategoryId','Asset category','assetCategories'),N('typicalCost','Typical cost (LKR)')]}
  );
  safe(() => { const m = metaOf('assetTypes'); if (m && !m.fields.some(f => f.k === 'regulated')) m.fields.push(B('regulated', 'Regulated equipment (licence and calibration)'), N('calibrationIntervalDays', 'Calibration interval (days)'), R('licenceTypeId', 'Licence / certificate type', 'complianceLicenceTypes')); });
  safe(() => { ['capacityKg', 'divisionG', 'accuracyClass', 'sealNo'].forEach(k => { if (!ASSET_FIELDS.includes(k)) ASSET_FIELDS.push(k); }); });
  window.SPAR_EXTRA_EVENTS = (window.SPAR_EXTRA_EVENTS || []).concat([['REG_LIC_EXPIRY', 'Equipment licence expiring'], ['REG_LIC_EXPIRED', 'Equipment licence expired'], ['REG_CAL_DUE', 'Calibration due'], ['REG_CAL_OVERDUE', 'Calibration overdue'],
    ['REG_CAL_FAILED', 'Calibration failed'], ['REG_WARRANTY_EXPIRY', 'Equipment warranty ending'], ['REG_REPAIR_APPROVAL', 'Repair cost approval needed'], ['REG_REPAIR_DONE', 'Repair completed'], ['REG_REPAIR_EXCESS', 'Excessive repair cost']]);

  /* ================================================================ calculations */
  const typeOf = a => (a && Q.get('assetTypes', a.typeId)) || {};
  const isReg = a => !!(a && a.categoryId === 'CAT-ASSET' && typeOf(a).regulated);
  const isFinal = a => !!(Q.get('assetLifecycleStages', a.lifecycleStageId) || {}).isFinal;
  const regAssets = () => (typeof assetList === 'function' ? assetList() : Q.list('items')).filter(isReg);
  const lics = id => list('assetLicences').filter(x => x.assetId === id);
  const cals = id => list('assetCalibrations').filter(x => x.assetId === id && x.status !== 'CANCELLED').sort((p, q) => String(q.calDate).localeCompare(p.calDate));
  const reps = id => list('assetRepairs').filter(x => x.assetId === id);
  const activeLic = id => lics(id).filter(x => x.status === 'ACTIVE').sort((p, q) => String(q.expiryDate).localeCompare(p.expiryDate))[0];
  const openRepair = id => reps(id).find(x => !['COMPLETED', 'CANCELLED'].includes(x.status));
  const repairTotal = r => r2(['spareParts', 'labour', 'travel', 'serviceCharge', 'other'].reduce((n, k) => n + num((r.costs || {})[k]), 0));
  const expState = left => left == null ? 'NONE' : left < 0 ? 'EXPIRED' : left <= 7 ? 'DUE_7' : left <= 30 ? 'DUE_30' : left <= 60 ? 'DUE_60' : left <= 90 ? 'DUE_90' : 'OK';
  const EXP = { EXPIRED: ['Expired', 'red'], DUE_7: ['≤ 7 days', 'red'], DUE_30: ['≤ 30 days', 'amber'], DUE_60: ['≤ 60 days', 'amber'], DUE_90: ['≤ 90 days', 'blue'], OK: ['Valid', 'green'], NONE: ['No licence', 'red'] };
  const licLeft = l => l && l.expiryDate ? days(today(), l.expiryDate) : null;
  function compliance(a) {
    const l = activeLic(a.id), c = cals(a.id)[0], needLic = !!typeOf(a).licenceTypeId;
    const ll = licLeft(l), cl = c && c.nextDueDate ? days(today(), c.nextDueDate) : null;
    const st = openRepair(a.id) ? 'UNDER_REPAIR' : c && c.result === 'FAIL' ? 'FAILED' : needLic && (!l || ll < 0) ? 'LICENCE_EXPIRED' : !c || cl < 0 ? 'CALIBRATION_OVERDUE'
      : needLic && ll <= 30 ? 'LICENCE_DUE' : cl <= 30 ? 'CALIBRATION_DUE' : 'COMPLIANT';
    return { st, lic: l, licLeft: ll, cal: c, calLeft: cl };
  }
  const CST = { COMPLIANT: ['Compliant', 'green'], LICENCE_DUE: ['Licence due', 'amber'], CALIBRATION_DUE: ['Calibration due', 'amber'], LICENCE_EXPIRED: ['Licence expired', 'red'], CALIBRATION_OVERDUE: ['Calibration overdue', 'red'], FAILED: ['Calibration failed', 'red'], UNDER_REPAIR: ['Under repair', 'blue'] };
  const cBadge = st => badge(...(CST[st] || [st]));
  function health(a) {
    let s = 100; const why = [], cm = compliance(a), needLic = !!typeOf(a).licenceTypeId;
    if (needLic) { if (!cm.lic) { s -= 40; why.push('No licence on record (−40)'); } else if (cm.licLeft < 0) { s -= 40; why.push('Licence expired (−40)'); } else if (cm.licLeft <= 30) { s -= 10; why.push('Licence expires within 30 days (−10)'); } }
    if (!cm.cal || cm.calLeft < 0) { s -= 30; why.push(cm.cal ? 'Calibration overdue (−30)' : 'No calibration on record (−30)'); }
    if (cm.cal && cm.cal.result === 'FAIL') { s -= 25; why.push('Last calibration failed (−25)'); }
    const since = addDays(today(), -365), r12 = reps(a.id).filter(r => r.status === 'COMPLETED' && String(r.completedDate || '') >= since);
    if (r12.length) { const d = Math.min(24, r12.length * 8); s -= d; why.push(`${r12.length} repair(s) in 12 months (−${d})`); }
    const cost12 = r12.reduce((n, r) => n + repairTotal(r), 0), buy = num(a.acquisitionCost);
    if (buy > 0 && cost12 > 0) { const d = Math.min(30, Math.round(cost12 / buy * 40)); if (d) { s -= d; why.push(`12-month repair cost is ${Math.round(cost12 / buy * 100)}% of purchase cost (−${d})`); } }
    const life = num(a.usefulLifeMonths) || num((Q.get('assetModels', a.assetModelId) || {}).usefulLifeMonths);
    if (life && a.purchaseDate && addDays(a.purchaseDate, Math.round(life * 30.44)) < today()) { s -= 10; why.push('Older than its useful life (−10)'); }
    s = Math.max(0, s);
    return { score: s, band: s >= 80 ? 'Good' : s >= 60 ? 'Watch' : s >= 40 ? 'Poor' : 'Critical', why };
  }
  const hTone = b => ({ Good: 'green', Watch: 'blue', Poor: 'amber', Critical: 'red' })[b];
  const nextNo = (prefix, width) => { const y = today().slice(0, 4), k = prefix + '-' + y; DB.settings.counters = DB.settings.counters || {}; DB.settings.counters[k] = (DB.settings.counters[k] || 0) + 1; return `${prefix}-${y}-${String(DB.settings.counters[k]).padStart(width, '0')}`; };
  const regAsset = id => { const a = Q.get('items', id); if (!a) throw new Error('Asset not found.'); if (!isReg(a)) throw new Error(a.tag + ' is not regulated equipment. Mark its asset type as regulated first.'); return a; };
  const tell = (users, code, subject, body, link) => safe(() => X.notifyUsers([...new Set(users)].filter(Boolean), subject, body, link, code));
  const holdersIn = (perm, loc) => safe(() => usersWithPerm(perm, loc).map(u => u.id), []);
  const log = (act, a, text) => safe(() => AuditService.log(act, 'Asset', a.id, `${a.tag}: ${text}`, a.locationId));

  /* ================================================================ asset form: scale fields + required details */
  const ACC = [{ v: '', l: '—' }, { v: 'I', l: 'Class I (special)' }, { v: 'II', l: 'Class II (high)' }, { v: 'III', l: 'Class III (medium, retail)' }, { v: 'IIII', l: 'Class IIII (ordinary)' }];
  let editingAsset = null;
  if (typeof uiAssetEdit === 'function') { const base = uiAssetEdit; uiAssetEdit = function (id) { editingAsset = id || null; try { return base.apply(this, arguments); } finally { editingAsset = null; } }; }
  if (typeof formModal === 'function') {
    const baseForm = formModal;
    formModal = function (o) {
      if (o && o.action === 'asset.save' && Array.isArray(o.fields) && !o.fields.some(f => f.k === 'capacityKg')) {
        const a = editingAsset ? Q.get('items', editingAsset) || {} : {};
        const add = [N('capacityKg', 'Scale capacity (kg)'), N('divisionG', 'Scale division (g)'), S_('accuracyClass', 'Accuracy class', ACC), T('sealNo', 'Legal metrology seal / stamp no.')];
        add.forEach(f => { if (a[f.k] !== undefined && a[f.k] !== '') f.val = a[f.k]; f.regOnly = true; });
        const i = o.fields.findIndex(f => f.k === 'specification'); o.fields.splice(i >= 0 ? i + 1 : o.fields.length, 0, ...add);
      }
      const r = baseForm.apply(this, arguments);
      if (o && o.action === 'asset.save') safe(() => {
        const ov = [...document.querySelectorAll('.overlay')].pop(), b = ov && ov.querySelector('.modal-b'); if (!b) return;
        const ty = b.querySelector('[name="typeId"]'), boxes = ['capacityKg', 'divisionG', 'accuracyClass', 'sealNo'].map(k => b.querySelector(`[name="${k}"]`)).filter(Boolean).map(el => el.closest('div'));
        const sync = () => { const reg = !!(Q.get('assetTypes', ty && ty.value) || {}).regulated; boxes.forEach(x => { x.style.display = reg ? '' : 'none'; }); };
        if (ty) ty.addEventListener('change', sync); sync();
      });
      return r;
    };
  }
  if (ACTIONS['asset.save']) {
    const baseSave = ACTIONS['asset.save'].local;
    ACTIONS['asset.save'].local = function (p) {
      const f = (p && p.fields) || {}, ty = Q.get('assetTypes', f.typeId);
      if (ty && ty.regulated) {
        const miss = [['serialNo', 'serial number'], ['brand', 'brand'], ['model', 'model'], ['supplierId', 'vendor'], ['locationId', 'store'], ['purchaseDate', 'purchase date']].filter(([k]) => !String(f[k] == null ? (p.id ? (Q.get('items', p.id) || {})[k] || '' : '') : f[k]).trim()).map(x => x[1]);
        if (miss.length) throw new Error('Scales and regulated equipment need: ' + miss.join(', ') + '.');
        const dup = Q.list('items').find(x => x.id !== p.id && isReg(x) && String(x.serialNo || '').toUpperCase() === String(f.serialNo).toUpperCase() && String(x.brand || '').toUpperCase() === String(f.brand || '').toUpperCase());
        if (dup) throw new Error(`Serial ${f.serialNo} (${f.brand}) is already registered to ${dup.tag}.`);
      }
      return baseSave.apply(this, arguments);
    };
  }

  /* ================================================================ actions: licences */
  defAction('reglic.save', p => p.renewOfId ? ['POST', '/api/v1/licences/' + p.renewOfId + '/renew'] : ['POST', '/api/v1/assets/' + p.assetId + '/licences'], p => {
    AZ.require('REG_LICENCE_MANAGE');
    const a = regAsset(p.assetId); if (isFinal(a)) throw new Error('This asset is retired.');
    const lt = Q.get('complianceLicenceTypes', p.licenceTypeId); if (!lt) throw new Error('Select the licence type.');
    const licNo = String(p.licNo || '').trim(); if (!licNo) throw new Error('Enter the licence / certificate number.');
    if (!p.issueDate || !p.expiryDate) throw new Error('Enter the issue and expiry dates.');
    if (p.issueDate > today()) throw new Error('The issue date cannot be in the future.');
    if (p.expiryDate <= p.issueDate) throw new Error('Expiry must be after the issue date.');
    if (lt.certificateRequired !== false && !(p.files || []).length) throw new Error('Attach the certificate.');
    const dup = list('assetLicences').find(x => x.status !== 'CANCELLED' && x.licenceTypeId === lt.id && String(x.licNo).toUpperCase() === licNo.toUpperCase());
    if (dup) throw new Error(`Licence number ${licNo} is already recorded for ${(Q.get('items', dup.assetId) || {}).tag || 'another asset'}.`);
    const old = p.renewOfId ? list('assetLicences').find(x => x.id === p.renewOfId) : null;
    const cur = lics(a.id).find(x => x.status === 'ACTIVE' && x.licenceTypeId === lt.id);
    if (cur && cur !== old) throw new Error(`${a.tag} already has an active ${lt.name} (${cur.licNo}). Renew it instead.`);
    const fileIds = FileService.attach(p.files || [], { relatedType: 'AssetLicence', relatedId: a.id, description: 'Licence certificate ' + licNo }).map(x => x.fileId);
    if (old) { old.status = 'SUPERSEDED'; old.supersededDate = today(); stamp(old); }
    const rec = stamp({ id: uid('LIC'), licNo, assetId: a.id, locationId: a.locationId || '', licenceTypeId: lt.id, authority: p.authority || lt.authority || '', supplierId: p.supplierId || '', issueDate: p.issueDate, expiryDate: p.expiryDate, fee: num(p.fee), fileIds, status: 'ACTIVE', renewalOfId: old ? old.id : '', notes: p.notes || '' }, true);
    list('assetLicences').push(rec);
    log(old ? 'REG_LICENCE_RENEWED' : 'REG_LICENCE_RECORDED', a, `${lt.name} ${licNo}, expires ${p.expiryDate}`);
    return rec;
  }, false);
  defAction('reglic.cancel', p => ['POST', '/api/v1/licences/' + p.id + '/cancel'], p => {
    AZ.require('REG_LICENCE_MANAGE'); const l = list('assetLicences').find(x => x.id === p.id); if (!l || l.status !== 'ACTIVE') throw new Error('This licence is not active.');
    if (!String(p.reason || '').trim()) throw new Error('Enter the reason.');
    l.status = 'CANCELLED'; l.cancelReason = p.reason; stamp(l); const a = Q.get('items', l.assetId); if (a) log('REG_LICENCE_CANCELLED', a, l.licNo + ' – ' + p.reason); return l;
  }, false);

  /* ================================================================ actions: calibration */
  function pointsChecked(pts) { return (pts || []).filter(t => String(t.loadKg) !== '' && String(t.readingKg) !== '').map(t => { const e = Math.round((num(t.readingKg) - num(t.loadKg)) * 1000 * 100) / 100, tol = num(t.toleranceG); return { loadKg: num(t.loadKg), readingKg: num(t.readingKg), errorG: e, toleranceG: tol, ok: Math.abs(e) <= tol }; }); }
  defAction('cal.record', p => ['POST', '/api/v1/assets/' + p.assetId + '/calibrations'], p => {
    const a = regAsset(p.assetId), it = Q.get('inspectionTypes', p.inspectionTypeId); if (!it) throw new Error('Select the calibration / inspection type.');
    const external = it.external !== false;
    if (!hasPermission('CALIBRATION_MANAGE') && !(hasPermission('REG_ROUTINE_CHECK') && !external)) throw new Error('You can only record a routine accuracy check.');
    if (!p.calDate || p.calDate > today()) throw new Error('Enter the date (not in the future).');
    const next = p.nextDueDate || addDays(p.calDate, num(it.intervalDays) || num(typeOf(a).calibrationIntervalDays) || 365);
    if (next <= p.calDate) throw new Error('The next calibration must be after this one.');
    const pts = pointsChecked(p.testPoints);
    if (it.testPointsRequired && !pts.length) throw new Error('Enter at least one test point (load and reading).');
    if (pts.some(t => !(t.toleranceG > 0))) throw new Error('Enter the tolerance (g) for every test point.');
    let result = p.result || 'PASS'; if (pts.some(t => !t.ok)) result = 'FAIL';
    // a failed calibration is due again at once (after the repair), not a year later
    const nextDue = result === 'FAIL' && !p.nextDueDate ? p.calDate : next;
    if (external && !p.supplierId) throw new Error('Select the calibration vendor.');
    if (external && result !== 'FAIL' && !String(p.certificateNo || '').trim()) throw new Error('Enter the certificate number.');
    if (external && !(p.files || []).length) throw new Error('Attach the certificate or report.');
    const fileIds = FileService.attach(p.files || [], { relatedType: 'AssetCalibration', relatedId: a.id, description: it.name + ' ' + p.calDate }).map(x => x.fileId);
    const rec = stamp({ id: uid('CAL'), calNo: nextNo('CAL', 6), assetId: a.id, locationId: a.locationId || '', inspectionTypeId: it.id, external, calDate: p.calDate, nextDueDate: nextDue, supplierId: p.supplierId || '', technician: p.technician || '', result, testPoints: pts, certificateNo: p.certificateNo || '', cost: num(p.cost), fileIds, notes: p.notes || '', status: 'RECORDED' }, true);
    list('assetCalibrations').push(rec);
    log('REG_CALIBRATION_RECORDED', a, `${it.name} ${result}, next due ${nextDue}`);
    if (result === 'FAIL') tell(holdersIn('ASSET_REPAIR_MANAGE', a.locationId).concat(holdersIn('REG_ROUTINE_CHECK', a.locationId)), 'REG_CAL_FAILED', `Calibration failed: ${a.tag}`, `${a.tag} ${a.name} failed ${it.name} on ${fd(p.calDate)}. Do not use it for trade until it is repaired and passes again.`, { m: 'as-asset', p: { id: a.id, tab: 'compliance' } });
    return rec;
  }, false);
  defAction('cal.cancel', p => ['POST', '/api/v1/calibrations/' + p.id + '/cancel'], p => {
    AZ.require('CALIBRATION_MANAGE'); const c = list('assetCalibrations').find(x => x.id === p.id); if (!c || c.status === 'CANCELLED') throw new Error('Not found.');
    if (!String(p.reason || '').trim()) throw new Error('Enter the reason.'); c.status = 'CANCELLED'; c.cancelReason = p.reason; stamp(c); return c;
  }, false);

  /* ================================================================ actions: repairs */
  const REPAIR_STAGE = { INTERNAL: 'INTERNAL_REPAIR', VENDOR: 'WITH_SUPPLIER', WARRANTY: 'WITH_SUPPLIER' };
  const RST = { OPEN: ['Open', 'amber'], IN_PROGRESS: ['In progress', 'blue'], AWAITING_COST_APPROVAL: ['Waiting for cost approval', 'amber'], COMPLETED: ['Completed', 'green'], CANCELLED: ['Cancelled', ''] };
  const rBadge = s => badge(...(RST[s] || [s]));
  const underWarranty = (a, date) => (a.warrantyEnd && a.warrantyEnd >= date) || Q.list('warranties').some(w => w.assetId === a.id && w.status !== 'CANCELLED' && (!w.start || w.start <= date) && w.end >= date);
  defAction('rpr.create', p => ['POST', '/api/v1/assets/' + p.assetId + '/repairs'], p => {
    if (!hasPermission('ASSET_REPAIR_MANAGE') && !hasPermission('REG_REPAIR_REPORT')) throw new Error('You cannot open repairs.');
    const a = regAsset(p.assetId); if (isFinal(a)) throw new Error('This asset is retired.');
    const o = openRepair(a.id); if (o) throw new Error(`${a.tag} already has an open repair ${o.repairNo}.`);
    if (!String(p.faultDescription || '').trim()) throw new Error('Describe the fault.');
    const type = p.repairType || 'VENDOR';
    if (!['INTERNAL', 'VENDOR', 'WARRANTY'].includes(type)) throw new Error('Select the repair type.');
    const rec = stamp({ id: uid('RPR'), repairNo: nextNo('RPR', 6), assetId: a.id, locationId: a.locationId || '', status: 'OPEN', repairType: type, reportedDate: p.reportedDate || today(), repairDate: '', completedDate: '', supplierId: p.supplierId || '', faultDescription: String(p.faultDescription).trim(), actionsPerformed: '', parts: [], costs: { spareParts: 0, labour: 0, travel: 0, serviceCharge: 0, other: 0, otherNote: '', enteredBy: '' }, costApproval: { required: false, status: '' }, ticketId: p.ticketId || '', calibrationId: p.calibrationId || '', invoiceId: '', fileIds: [], stageBefore: a.lifecycleStageId, openedBy: CU.id }, true);
    list('assetRepairs').push(rec);
    safe(() => setStage(a, REPAIR_STAGE[type], 'Repair ' + rec.repairNo, rec.id));
    log('REG_REPAIR_OPENED', a, rec.repairNo + ' – ' + rec.faultDescription);
    if (!hasPermission('ASSET_REPAIR_MANAGE')) tell(holdersIn('ASSET_REPAIR_MANAGE', a.locationId), 'REG_REPAIR_DONE', `Fault reported: ${a.tag}`, `${userName(CU.id)} reported a fault on ${a.tag} ${a.name}: ${rec.faultDescription}`, { m: 'as-asset', p: { id: a.id, tab: 'repaircost' } });
    return rec;
  }, false);
  function repairOf(id) { const r = list('assetRepairs').find(x => x.id === id); if (!r) throw new Error('Repair not found.'); if (['COMPLETED', 'CANCELLED'].includes(r.status)) throw new Error('This repair is closed.'); return r; }
  defAction('rpr.update', p => ['PATCH', '/api/v1/repairs/' + p.id], p => {
    AZ.require('ASSET_REPAIR_MANAGE'); const r = repairOf(p.id), a = Q.get('items', r.assetId);
    const type = p.repairType || r.repairType;
    if (type !== 'INTERNAL' && !(p.supplierId || r.supplierId)) throw new Error('Select the vendor.');
    if (!String(p.faultDescription != null ? p.faultDescription : r.faultDescription).trim()) throw new Error('Describe the fault.');
    const rd = p.repairDate != null ? p.repairDate : r.repairDate;
    if (rd && rd > today()) throw new Error('The repair date cannot be in the future.');
    if (type === 'WARRANTY' && !underWarranty(a, rd || today())) throw new Error('There is no active warranty on the repair date.');
    const parts = (p.parts || r.parts || []).filter(x => x.partTypeId || String(x.description || '').trim()).map(x => ({ partTypeId: x.partTypeId || '', description: String(x.description || '').trim(), oldSerial: x.oldSerial || '', newSerial: x.newSerial || '', qty: Math.max(1, Math.round(num(x.qty) || 1)), unitCost: r2(x.unitCost) }));
    if (parts.some(x => x.unitCost < 0)) throw new Error('Part costs cannot be negative.');
    const c = Object.assign({}, r.costs, p.costs || {});
    ['spareParts', 'labour', 'travel', 'serviceCharge', 'other'].forEach(k => { c[k] = r2(c[k]); if (c[k] < 0) throw new Error('Costs cannot be negative.'); });
    if (p.costs && (p.costs.spareParts === '' || p.costs.spareParts == null)) c.spareParts = r2(parts.reduce((n, x) => n + x.qty * x.unitCost, 0));
    if (c.other > 0 && !String(c.otherNote || '').trim()) throw new Error('Explain the other charge.');
    if (type === 'WARRANTY' && !p.costs) ['spareParts', 'labour', 'travel', 'serviceCharge', 'other'].forEach(k => { c[k] = 0; });
    const costsChanged = JSON.stringify(['spareParts', 'labour', 'travel', 'serviceCharge', 'other'].map(k => r2((r.costs || {})[k]))) !== JSON.stringify(['spareParts', 'labour', 'travel', 'serviceCharge', 'other'].map(k => c[k])) || JSON.stringify(r.parts || []) !== JSON.stringify(parts);
    if (costsChanged) c.enteredBy = CU.id;
    Object.assign(r, { repairType: type, supplierId: p.supplierId != null ? p.supplierId : r.supplierId, faultDescription: p.faultDescription != null ? String(p.faultDescription).trim() : r.faultDescription, actionsPerformed: p.actionsPerformed != null ? String(p.actionsPerformed).trim() : r.actionsPerformed, repairDate: rd || '', parts, costs: c });
    if (p.files && p.files.length) r.fileIds = (r.fileIds || []).concat(FileService.attach(p.files, { relatedType: 'AssetRepair', relatedId: a.id, description: 'Repair ' + r.repairNo }).map(x => x.fileId));
    const total = repairTotal(r), limit = num(settings().approvalThreshold);
    if (costsChanged) {
      const need = limit > 0 && total > limit;
      r.costApproval = need ? { required: true, status: 'PENDING', requestedAt: nowIso() } : { required: false, status: '' };
      r.status = need ? 'AWAITING_COST_APPROVAL' : 'IN_PROGRESS';
      if (need) tell(holdersIn('REPAIR_COST_APPROVE', a.locationId), 'REG_REPAIR_APPROVAL', `Repair cost approval: ${r.repairNo}`, `${a.tag} ${a.name}: repair total LKR ${money(total)} is above the approval limit of LKR ${money(limit)}.`, { m: 'as-asset', p: { id: a.id, tab: 'repaircost' } });
    } else if (r.status === 'OPEN') r.status = 'IN_PROGRESS';
    stamp(r); log('REG_REPAIR_UPDATED', a, `${r.repairNo} total LKR ${money(total)}`);
    return r;
  }, false);
  defAction('rpr.approveCost', p => ['POST', '/api/v1/repairs/' + p.id + '/approve-cost'], p => {
    AZ.require('REPAIR_COST_APPROVE'); const r = repairOf(p.id), a = Q.get('items', r.assetId);
    if (r.status !== 'AWAITING_COST_APPROVAL') throw new Error('This repair is not waiting for cost approval.');
    if ((r.costs || {}).enteredBy === CU.id) throw new Error('You entered these costs, so someone else must approve them.');
    if (p.decision === 'REJECTED' && !String(p.comment || '').trim()) throw new Error('Enter the reason for rejecting.');
    r.costApproval = Object.assign({}, r.costApproval, { status: p.decision === 'REJECTED' ? 'REJECTED' : 'APPROVED', by: CU.id, at: nowIso(), comment: p.comment || '' });
    r.status = 'IN_PROGRESS'; stamp(r); log('REG_REPAIR_COST_' + r.costApproval.status, a, `${r.repairNo} LKR ${money(repairTotal(r))}`);
    tell([r.costs.enteredBy, r.openedBy], 'REG_REPAIR_APPROVAL', `Repair cost ${r.costApproval.status.toLowerCase()}: ${r.repairNo}`, `${a.tag}: ${r.costApproval.status === 'APPROVED' ? 'approved' : 'rejected – ' + r.costApproval.comment}.`, { m: 'as-asset', p: { id: a.id, tab: 'repaircost' } });
    return r;
  }, false);
  defAction('rpr.complete', p => ['POST', '/api/v1/repairs/' + p.id + '/complete'], p => {
    AZ.require('ASSET_REPAIR_MANAGE'); const r = repairOf(p.id), a = Q.get('items', r.assetId);
    if (r.costApproval && r.costApproval.required && r.costApproval.status !== 'APPROVED') throw new Error('The repair cost needs approval before the repair can be completed.');
    const done = p.completedDate || today(), acts = String(p.actionsPerformed != null ? p.actionsPerformed : r.actionsPerformed || '').trim();
    if (!acts) throw new Error('Record what was done.');
    if (done > today()) throw new Error('The completed date cannot be in the future.');
    if (r.repairDate && done < r.repairDate) throw new Error('The completed date is before the repair date.');
    if (!r.repairDate) r.repairDate = done;
    Object.assign(r, { actionsPerformed: acts, completedDate: done, totalCost: repairTotal(r), downtimeDays: Math.max(0, days(r.reportedDate, done)), status: 'COMPLETED' });
    stamp(r);
    const retire = p.outcome === 'RETIRE';
    safe(() => setStage(a, retire ? 'RETIRED' : (Q.get('assetLifecycleStages', r.stageBefore) || {}).code && !['INTERNAL_REPAIR', 'WITH_SUPPLIER'].includes((Q.get('assetLifecycleStages', r.stageBefore) || {}).code) ? Q.get('assetLifecycleStages', r.stageBefore).code : 'IN_USE', 'Repair ' + r.repairNo + ' completed', r.id));
    if (retire) lics(a.id).filter(l => l.status === 'ACTIVE').forEach(l => { l.status = 'CANCELLED'; l.cancelReason = 'Asset retired'; stamp(l); });
    log('REG_REPAIR_COMPLETED', a, `${r.repairNo} LKR ${money(r.totalCost)}, ${r.downtimeDays} day(s) down`);
    const link = { m: 'as-asset', p: { id: a.id, tab: 'repaircost' } };
    tell(holdersIn('REG_ROUTINE_CHECK', a.locationId).concat([r.openedBy]), 'REG_REPAIR_DONE', `Repair completed: ${a.tag}`, `${a.tag} ${a.name} is ${retire ? 'retired' : 'back in use'} (${r.repairNo}). ${acts}`, link);
    const s = settings(), since = addDays(today(), -365), c12 = reps(a.id).filter(x => x.status === 'COMPLETED' && String(x.completedDate) >= since).reduce((n, x) => n + repairTotal(x), 0);
    const over1 = num(s.excessPerRepair) > 0 && r.totalCost > num(s.excessPerRepair), over12 = num(a.acquisitionCost) > 0 && num(s.excessPct12m) > 0 && c12 > num(a.acquisitionCost) * num(s.excessPct12m) / 100;
    if (over1 || over12) tell(holdersIn('ASSET_REPAIR_MANAGE', a.locationId).concat(holdersIn('REPAIR_COST_APPROVE', a.locationId)), 'REG_REPAIR_EXCESS', `Excessive repair cost: ${a.tag}`, `${a.tag} ${a.name}: ${over1 ? `this repair cost LKR ${money(r.totalCost)}` : ''}${over1 && over12 ? '; ' : ''}${over12 ? `repairs in 12 months total LKR ${money(c12)}, ${Math.round(c12 / num(a.acquisitionCost) * 100)}% of the purchase cost` : ''}. Consider replacement.`, link);
    return r;
  }, false);
  defAction('rpr.cancel', p => ['POST', '/api/v1/repairs/' + p.id + '/cancel'], p => {
    AZ.require('ASSET_REPAIR_MANAGE'); const r = repairOf(p.id), a = Q.get('items', r.assetId);
    if (!String(p.reason || '').trim()) throw new Error('Enter the reason.');
    r.status = 'CANCELLED'; r.cancelReason = p.reason; stamp(r);
    const before = Q.get('assetLifecycleStages', r.stageBefore); safe(() => setStage(a, before && !['INTERNAL_REPAIR', 'WITH_SUPPLIER'].includes(before.code) ? before.code : 'IN_USE', 'Repair ' + r.repairNo + ' cancelled', r.id));
    log('REG_REPAIR_CANCELLED', a, r.repairNo + ' – ' + p.reason); return r;
  }, false);

  /* ================================================================ forms */
  const supOpts = () => Q.active('suppliers').map(s => ({ v: s.id, l: s.name }));
  window.regLicence = function (assetId, renewOfId) {
    const a = Q.get('items', assetId), old = renewOfId ? list('assetLicences').find(x => x.id === renewOfId) : null;
    const lt = Q.get('complianceLicenceTypes', (old && old.licenceTypeId) || typeOf(a).licenceTypeId) || Q.active('complianceLicenceTypes')[0] || {};
    const issue = old ? addDays(old.expiryDate, 1) > today() ? today() : addDays(old.expiryDate, 1) : today();
    formModal({ title: (old ? 'Renew licence – ' : 'Record licence – ') + a.tag, intro: old ? `<p class="small muted" style="margin-top:0">Replaces ${esc(old.licNo)} (expires ${fd(old.expiryDate)}). The old licence is kept as superseded.</p>` : '',
      fields: [S_('licenceTypeId', 'Licence / certificate type', Q.active('complianceLicenceTypes').map(t => ({ v: t.id, l: t.name })), { req: 1, val: lt.id }), T('licNo', 'Licence / certificate number', { req: 1 }), T('authority', 'Issuing authority', { val: (old && old.authority) || lt.authority || '' }),
        S_('supplierId', 'Vendor who arranged it', [{ v: '', l: '—' }].concat(supOpts()), { val: (old && old.supplierId) || a.supplierId || '' }), D_('issueDate', 'Issue date', { req: 1, val: issue }), D_('expiryDate', 'Expiry date', { req: 1, val: addDays(addDays(issue, Math.round((num(lt.validityMonths) || 12) * 30.44)), -1) }), N('fee', 'Fee (LKR)'), TA_('notes', 'Notes')],
      evidence: [{ id: 'licf', label: 'Certificate (PDF or photo)', required: true }], action: 'reglic.save', build: (v, files) => Object.assign(v, { assetId, renewOfId: renewOfId || '', files }), msg: old ? 'Licence renewed.' : 'Licence recorded.', size: 'wide' });
  };
  window.regLicCancel = id => confirmDlg('Cancel this licence? It stays in the history.', reason => run('reglic.cancel', { id, reason }, 'Licence cancelled.'), { danger: 1, reason: 'Reason', yes: 'Cancel licence' });
  window.regCal = function (assetId) {
    const a = Q.get('items', assetId), types = Q.active('inspectionTypes').filter(t => hasPermission('CALIBRATION_MANAGE') || t.external === false);
    if (!types.length) return toast('You cannot record calibrations.', 'err');
    const cap = num(a.capacityKg), tol = Math.max(num(a.divisionG), 1);
    const pts = (cap ? [cap * 0.1, cap * 0.5, cap] : [1, 5, 10]).map(x => Math.round(x * 1000) / 1000);
    const row = (l, i) => `<tr data-pt="${i}"><td><input class="inp" type="number" step="0.001" data-k="loadKg" value="${l}"></td><td><input class="inp" type="number" step="0.001" data-k="readingKg"></td><td><input class="inp" type="number" step="0.1" data-k="toleranceG" value="${tol}"></td><td class="num" data-err>—</td></tr>`;
    const fields = [S_('inspectionTypeId', 'Type', types.map(t => ({ v: t.id, l: t.name + (t.external === false ? ' (internal)' : '') })), { req: 1 }), D_('calDate', 'Date', { req: 1, val: today() }), D_('nextDueDate', 'Next due (blank = from the interval)'),
      S_('supplierId', 'Calibration vendor', [{ v: '', l: '—' }].concat(supOpts())), T('technician', 'Technician'), S_('result', 'Result', [{ v: 'PASS', l: 'Pass' }, { v: 'PASS_ADJUSTED', l: 'Pass after adjustment' }, { v: 'FAIL', l: 'Fail' }], { req: 1, val: 'PASS' }), T('certificateNo', 'Certificate number'), N('cost', 'Cost (LKR)'), TA_('notes', 'Notes')];
    const body = `<div class="fgrid">${fields.map(f => field(f, f.val)).join('')}</div><div class="fset" style="margin-top:10px"><legend>Test points</legend><p class="small muted" style="margin-top:0">Error = reading − load. A point outside its tolerance makes the result Fail.</p>
      <table class="tbl" style="width:100%"><thead><tr><th>Load (kg)</th><th>Reading (kg)</th><th>Tolerance ± (g)</th><th class="num">Error (g)</th></tr></thead><tbody id="regPts">${pts.map(row).join('')}</tbody></table><button class="btn sm" type="button" id="regAddPt">Add point</button></div>${evidenceSlot('calf', null, '', 'Certificate / report', false)}`;
    const ov = openModal('Record calibration – ' + a.tag, body, [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', onClick: o => modalRun(o, 'cal.record', async () => { const root = $('.modal-b', o); const v = readForm(root, fields); return Object.assign(v, { assetId, testPoints: readPts(root), files: await readEvidence(root, 'calf') }); }, r => r.result === 'FAIL' ? 'Recorded as FAIL – open a repair.' : 'Calibration recorded.', r => { if (r && r.result === 'FAIL' && (hasPermission('ASSET_REPAIR_MANAGE') || hasPermission('REG_REPAIR_REPORT'))) setTimeout(() => regRepairNew(assetId, 'Failed ' + nm('inspectionTypes', r.inspectionTypeId) + ' ' + r.calNo, r.id), 300); }) }], 'wide');
    const root = $('.modal-b', ov);
    function readPts(rt) { return $$('[data-pt]', rt).map(tr => { const g = k => tr.querySelector(`[data-k="${k}"]`).value; return { loadKg: g('loadKg'), readingKg: g('readingKg'), toleranceG: g('toleranceG') }; }); }
    const calc = () => { $$('[data-pt]', root).forEach(tr => { const p = pointsChecked([{ loadKg: tr.querySelector('[data-k="loadKg"]').value, readingKg: tr.querySelector('[data-k="readingKg"]').value, toleranceG: tr.querySelector('[data-k="toleranceG"]').value }])[0]; tr.querySelector('[data-err]').innerHTML = p ? (p.ok ? esc(p.errorG) : `<b style="color:var(--red)">${esc(p.errorG)} ✗</b>`) : '—'; }); if (pointsChecked(readPts(root)).some(t => !t.ok)) root.querySelector('[name="result"]').value = 'FAIL'; };
    root.addEventListener('input', calc);
    $('#regAddPt', root).onclick = () => { $('#regPts', root).insertAdjacentHTML('beforeend', row('', $$('[data-pt]', root).length)); };
  };
  window.regRepairNew = function (assetId, fault, calibrationId) {
    const mgr = hasPermission('ASSET_REPAIR_MANAGE'), a = Q.get('items', assetId);
    formModal({ title: (mgr ? 'Open repair – ' : 'Report a fault – ') + a.tag, fields: [TA_('faultDescription', 'Fault description', { req: 1, val: fault || '' }), D_('reportedDate', 'Reported on', { val: today() })].concat(mgr ? [S_('repairType', 'Repair by', [{ v: 'VENDOR', l: 'Vendor' }, { v: 'INTERNAL', l: 'Internal (own staff)' }, { v: 'WARRANTY', l: 'Vendor under warranty' }], { val: 'VENDOR' }), S_('supplierId', 'Vendor', [{ v: '', l: '—' }].concat(supOpts()), { val: a.warrantyProviderId || a.supplierId || '' })] : []),
      action: 'rpr.create', build: v => Object.assign(v, { assetId, calibrationId: calibrationId || '' }), msg: r => `${r.repairNo} opened.`, after: r => { if (mgr && r) setTimeout(() => regRepair(r.id), 300); } });
  };
  window.regRepair = function (id) {
    const r = list('assetRepairs').find(x => x.id === id); if (!r) return;
    const a = Q.get('items', r.assetId), closed = ['COMPLETED', 'CANCELLED'].includes(r.status), mgr = hasPermission('ASSET_REPAIR_MANAGE') && !closed, seeCost = hasPermission('REPAIR_COST_VIEW') || hasPermission('ASSET_REPAIR_MANAGE');
    const canApprove = r.status === 'AWAITING_COST_APPROVAL' && hasPermission('REPAIR_COST_APPROVE') && (r.costs || {}).enteredBy !== CU.id;
    const c = r.costs || {}, ro = mgr ? '' : 'disabled';
    const partOpts = sel => `<option value="">—</option>${Q.active('sparePartTypes').map(t => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}`;
    const prow = (p, i) => `<tr data-part="${i}"><td><select class="inp" data-k="partTypeId" ${ro}>${partOpts(p.partTypeId)}</select></td><td><input class="inp" data-k="description" value="${esc(p.description || '')}" ${ro}></td><td><input class="inp" data-k="oldSerial" value="${esc(p.oldSerial || '')}" ${ro}></td><td><input class="inp" data-k="newSerial" value="${esc(p.newSerial || '')}" ${ro}></td><td><input class="inp" type="number" min="1" data-k="qty" value="${esc(p.qty || 1)}" ${ro} style="max-width:70px"></td>${seeCost ? `<td><input class="inp" type="number" step="0.01" min="0" data-k="unitCost" value="${esc(p.unitCost || '')}" ${ro}></td>` : ''}</tr>`;
    const cin = (k, l) => `<div><label class="f" for="rc_${k}">${l}</label><input class="inp" type="number" step="0.01" min="0" id="rc_${k}" data-cost="${k}" value="${esc(c[k] || '')}" ${ro}></div>`;
    const body = `<div class="grid2"><dl class="kv"><dt>Asset</dt><dd><b>${esc(a.tag)}</b> ${esc(a.name)}</dd><dt>Store</dt><dd>${esc(nm('locations', a.locationId))}</dd><dt>Status</dt><dd>${rBadge(r.status)}${r.costApproval && r.costApproval.status ? ' ' + badge('Cost ' + r.costApproval.status.toLowerCase(), r.costApproval.status === 'APPROVED' ? 'green' : r.costApproval.status === 'REJECTED' ? 'red' : 'amber') : ''}</dd><dt>Reported</dt><dd>${fd(r.reportedDate)} by ${esc(userName(r.openedBy))}</dd></dl>
      <dl class="kv"><dt>Under warranty</dt><dd>${underWarranty(a, r.repairDate || today()) ? badge('Yes', 'green') : 'No'}</dd><dt>Downtime</dt><dd>${days(r.reportedDate, r.completedDate || today())} day(s)</dd>${r.costApproval && r.costApproval.by ? `<dt>Cost decision</dt><dd>${esc(userName(r.costApproval.by))}, ${fdt(r.costApproval.at)}${r.costApproval.comment ? ' – ' + esc(r.costApproval.comment) : ''}</dd>` : ''}</dl></div>
      <div class="fgrid"><div><label class="f" for="rp_type">Repair by</label><select class="inp" id="rp_type" ${ro}>${[['VENDOR', 'Vendor'], ['INTERNAL', 'Internal (own staff)'], ['WARRANTY', 'Vendor under warranty']].map(([v, l]) => `<option value="${v}" ${v === r.repairType ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div><label class="f" for="rp_sup">Vendor</label><select class="inp" id="rp_sup" ${ro}><option value="">—</option>${supOpts().map(s => `<option value="${s.v}" ${s.v === r.supplierId ? 'selected' : ''}>${esc(s.l)}</option>`).join('')}</select></div>
        <div><label class="f" for="rp_date">Repair date</label><input class="inp" type="date" id="rp_date" value="${esc(r.repairDate || '')}" ${ro}></div><div></div>
        <div class="full"><label class="f" for="rp_fault">Fault description</label><textarea class="inp" id="rp_fault" ${ro}>${esc(r.faultDescription || '')}</textarea></div>
        <div class="full"><label class="f" for="rp_act">Actions performed</label><textarea class="inp" id="rp_act" ${ro}>${esc(r.actionsPerformed || '')}</textarea></div></div>
      <div class="fset" style="margin-top:10px"><legend>Parts replaced</legend><table class="tbl" style="width:100%"><thead><tr><th>Part</th><th>Description</th><th>Old serial</th><th>New serial</th><th>Qty</th>${seeCost ? '<th>Unit cost (LKR)</th>' : ''}</tr></thead><tbody id="rpParts">${(r.parts && r.parts.length ? r.parts : [{}]).map(prow).join('')}</tbody></table>${mgr ? '<button class="btn sm" type="button" id="rpAddPart">Add part</button>' : ''}</div>
      ${seeCost ? `<div class="fset" style="margin-top:10px"><legend>Costs (LKR)</legend><div class="fgrid">${cin('spareParts', 'Spare parts (blank = sum of parts)')}${cin('labour', 'Labour')}${cin('travel', 'Travelling')}${cin('serviceCharge', 'Service charge')}${cin('other', 'Other charges')}<div><label class="f" for="rc_otherNote">Other charges – what</label><input class="inp" id="rc_otherNote" value="${esc(c.otherNote || '')}" ${ro}></div></div><p id="rpTot" style="margin-bottom:0"></p><p class="small muted" style="margin:4px 0 0">Totals above LKR ${money(settings().approvalThreshold)} need approval by another person before completion.</p></div>` : ''}
      ${mgr ? evidenceSlot('rpf', null, '', 'Job card, quotation, photos', false) : ''}${(r.fileIds || []).length ? `<p class="small">${r.fileIds.length} document(s) attached.</p>` : ''}`;
    const read = root => {
      const parts = $$('[data-part]', root).map(tr => { const g = k => { const el = tr.querySelector(`[data-k="${k}"]`); return el ? el.value : ''; }; return { partTypeId: g('partTypeId'), description: g('description') || nm('sparePartTypes', g('partTypeId')), oldSerial: g('oldSerial'), newSerial: g('newSerial'), qty: g('qty'), unitCost: seeCost ? g('unitCost') : ((r.parts || [])[0] || {}).unitCost }; });
      const costs = seeCost ? { spareParts: $('#rc_spareParts', root).value, labour: $('#rc_labour', root).value, travel: $('#rc_travel', root).value, serviceCharge: $('#rc_serviceCharge', root).value, other: $('#rc_other', root).value, otherNote: $('#rc_otherNote', root).value.trim() } : undefined;
      return { id, repairType: $('#rp_type', root).value, supplierId: $('#rp_sup', root).value, repairDate: $('#rp_date', root).value, faultDescription: $('#rp_fault', root).value, actionsPerformed: $('#rp_act', root).value, parts, costs };
    };
    const btns = [{ label: 'Close' }];
    if (mgr) {
      btns.push({ label: 'Cancel repair', cls: 'dan', onClick: () => { setTimeout(() => confirmDlg('Cancel ' + r.repairNo + '?', reason => run('rpr.cancel', { id, reason }, 'Repair cancelled.'), { danger: 1, reason: 'Reason', yes: 'Cancel repair' }), 0); } });
      btns.push({ label: 'Save', onClick: o => modalRun(o, 'rpr.update', async () => Object.assign(read($('.modal-b', o)), { files: await readEvidence($('.modal-b', o), 'rpf') }), x => x.status === 'AWAITING_COST_APPROVAL' ? 'Saved – sent for cost approval.' : 'Saved.') });
      btns.push({ label: 'Complete repair', cls: 'pri', onClick: o => modalRun(o, 'rpr.update', async () => Object.assign(read($('.modal-b', o)), { files: await readEvidence($('.modal-b', o), 'rpf') }), null, x => { if (x && x.status === 'AWAITING_COST_APPROVAL') return toast('Saved – the cost needs approval before completion.', 'warn'); setTimeout(() => formModal({ title: 'Complete ' + r.repairNo, fields: [D_('completedDate', 'Completed on', { req: 1, val: today() }), S_('outcome', 'Outcome', [{ v: 'IN_USE', l: 'Back in use' }, { v: 'RETIRE', l: 'Not repairable – retire the asset' }], { val: 'IN_USE' })], action: 'rpr.complete', build: v => Object.assign(v, { id }), msg: 'Repair completed.' }), 200); }) });
    }
    if (canApprove) {
      btns.push({ label: 'Reject cost', cls: 'dan', onClick: () => { setTimeout(() => confirmDlg('Reject the repair cost of LKR ' + money(repairTotal(r)) + '?', comment => run('rpr.approveCost', { id, decision: 'REJECTED', comment }, 'Cost rejected.'), { danger: 1, reason: 'Reason', yes: 'Reject' }), 0); } });
      btns.push({ label: 'Approve cost', cls: 'pri', onClick: o => modalRun(o, 'rpr.approveCost', () => ({ id, decision: 'APPROVED' }), 'Cost approved.') });
    }
    const ov = openModal(r.repairNo + ' – ' + a.tag, body, btns, 'wide'), root = $('.modal-b', ov);
    const tot = () => { const el = $('#rpTot', root); if (!el) return; const x = read(root), sum = x.parts.reduce((n, p) => n + num(p.qty || 1) * num(p.unitCost), 0), sp = x.costs.spareParts === '' ? sum : num(x.costs.spareParts); el.innerHTML = `Total <b>LKR ${money(sp + num(x.costs.labour) + num(x.costs.travel) + num(x.costs.serviceCharge) + num(x.costs.other))}</b> (spare parts ${money(sp)})`; };
    root.addEventListener('input', tot); tot();
    const add = $('#rpAddPart', root); if (add) add.onclick = () => $('#rpParts', root).insertAdjacentHTML('beforeend', prow({}, $$('[data-part]', root).length));
  };

  /* ================================================================ asset page: Compliance and Repairs and costs tabs, timeline */
  const seeReg = () => hasPermission('REG_EQUIP_VIEW') || hasPermission('ASSET_LIFECYCLE_MANAGE');
  const seeCost = () => hasPermission('REPAIR_COST_VIEW') || hasPermission('ASSET_REPAIR_MANAGE');
  function compliancePanel(a) {
    const cm = compliance(a), h = health(a), lt = Q.get('complianceLicenceTypes', typeOf(a).licenceTypeId);
    const canLic = hasPermission('REG_LICENCE_MANAGE') && !isFinal(a), canCal = (hasPermission('CALIBRATION_MANAGE') || hasPermission('REG_ROUTINE_CHECK')) && !isFinal(a);
    const L = cm.lic, C = cm.cal, ls = L ? expState(cm.licLeft) : 'NONE';
    const allL = lics(a.id).sort((p, q) => String(q.issueDate).localeCompare(p.issueDate)), allC = list('assetCalibrations').filter(x => x.assetId === a.id).sort((p, q) => String(q.calDate).localeCompare(p.calDate));
    const files = ids => (ids || []).map((f, i) => `<button class="btn sm" onclick="event.stopPropagation();regFile('${f}')">File ${i + 1}</button>`).join(' ');
    return `<div class="cards"><div class="card ${hTone(h.band) === 'red' ? 'red' : hTone(h.band) === 'amber' ? 'amber' : ''}"><div class="n">${h.score}</div><div class="l">Health score – ${h.band}</div></div>
      <div class="card"><div class="n" style="font-size:18px">${cBadge(cm.st)}</div><div class="l">Compliance status</div></div>
      <div class="card ${ls === 'EXPIRED' || ls === 'NONE' ? 'red' : /DUE_(7|30)/.test(ls) ? 'amber' : ''}"><div class="n">${L ? (cm.licLeft < 0 ? 'Expired' : cm.licLeft) : '—'}</div><div class="l">${L ? 'Days left on licence ' + esc(L.licNo) : lt ? 'No ' + esc(lt.name.toLowerCase()) : 'No licence type set'}</div></div>
      <div class="card ${!C || cm.calLeft < 0 || C.result === 'FAIL' ? 'red' : cm.calLeft <= 30 ? 'amber' : ''}"><div class="n">${C ? (cm.calLeft < 0 ? 'Overdue' : cm.calLeft) : '—'}</div><div class="l">${C ? 'Days to next calibration (' + fd(C.nextDueDate) + ')' : 'No calibration on record'}</div></div></div>
      ${h.why.length ? `<p class="small muted">Health score deductions: ${esc(h.why.join(' · '))}</p>` : ''}
      <div class="panel"><div class="panel-h"><span>Licences and certificates</span><span>${canLic ? (L ? `<button class="btn sm pri" onclick="regLicence('${a.id}','${L.id}')">Renew</button>` : `<button class="btn sm pri" onclick="regLicence('${a.id}')">${ic('plus')}Record licence</button>`) : ''}</span></div>
        ${table([{ h: 'Licence no.', f: x => `<b class="mono">${esc(x.licNo)}</b><div class="small muted">${esc(nm('complianceLicenceTypes', x.licenceTypeId))}</div>` }, { h: 'Authority / vendor', f: x => esc(x.authority || '') + `<div class="small muted">${esc(x.supplierId ? nm('suppliers', x.supplierId) : '')}</div>` }, { h: 'Issued', f: x => fd(x.issueDate) }, { h: 'Expires', f: x => fd(x.expiryDate) },
          { h: 'Days left', num: 1, f: x => x.status === 'ACTIVE' ? badge(String(licLeft(x)), EXP[expState(licLeft(x))][1]) : '—' }, { h: 'Status', f: x => x.status === 'ACTIVE' ? badge(...EXP[expState(licLeft(x))]) : badge(x.status.toLowerCase(), '') }].concat(seeCost() ? [{ h: 'Fee', num: 1, f: x => x.fee ? money(x.fee) : '—' }] : []).concat([{ h: 'Certificate', f: x => files(x.fileIds) }, { h: '', f: x => canLic && x.status === 'ACTIVE' ? `<button class="btn sm link" onclick="event.stopPropagation();regLicCancel('${x.id}')">Cancel</button>` : '' }]), allL, { noTools: 1, empty: 'No licence recorded yet.' })}</div>
      <div class="panel"><div class="panel-h"><span>Calibration and inspection history</span>${canCal ? `<button class="btn sm pri" onclick="regCal('${a.id}')">${ic('plus')}Record calibration</button>` : ''}</div>
        ${table([{ h: 'No.', f: x => `<b class="mono">${esc(x.calNo)}</b>` }, { h: 'Type', f: x => esc(nm('inspectionTypes', x.inspectionTypeId)) }, { h: 'Date', f: x => fd(x.calDate) }, { h: 'Vendor', f: x => esc(x.supplierId ? nm('suppliers', x.supplierId) : x.external === false ? 'Internal' : '—') + (x.technician ? `<div class="small muted">${esc(x.technician)}</div>` : '') },
          { h: 'Result', f: x => x.status === 'CANCELLED' ? badge('Cancelled', '') : badge(x.result === 'FAIL' ? 'Fail' : x.result === 'PASS_ADJUSTED' ? 'Pass (adjusted)' : 'Pass', x.result === 'FAIL' ? 'red' : 'green') }, { h: 'Test points', f: x => `<span class="small">${(x.testPoints || []).map(t => `${t.loadKg} kg: ${t.errorG > 0 ? '+' : ''}${t.errorG} g${t.ok ? '' : ' ✗'}`).join(' · ') || '—'}</span>` },
          { h: 'Certificate', f: x => esc(x.certificateNo || '') + ' ' + files(x.fileIds) }, { h: 'Next due', f: x => fd(x.nextDueDate) }], allC, { noTools: 1, empty: 'No calibration recorded yet.' })}</div>`;
  }
  function repairsPanel(a) {
    const rs = reps(a.id).sort((p, q) => String(q.reportedDate).localeCompare(p.reportedDate)), sc = seeCost(), since = addDays(today(), -365);
    const done = rs.filter(r => r.status === 'COMPLETED'), life = done.reduce((n, r) => n + repairTotal(r), 0), y12 = done.filter(r => String(r.completedDate) >= since).reduce((n, r) => n + repairTotal(r), 0);
    const can = (hasPermission('ASSET_REPAIR_MANAGE') || hasPermission('REG_REPAIR_REPORT')) && !isFinal(a) && !openRepair(a.id);
    const byYear = {}; done.forEach(r => { const y = String(r.completedDate).slice(0, 4); byYear[y] = (byYear[y] || 0) + repairTotal(r); });
    const ys = Object.keys(byYear).sort(), mx = Math.max(1, ...Object.values(byYear));
    const parts = []; rs.forEach(r => (r.parts || []).forEach(p => parts.push(Object.assign({ r }, p))));
    return `<div class="cards"><div class="card"><div class="n">${rs.length}</div><div class="l">Repairs on record</div></div>${sc ? `<div class="card"><div class="n">LKR ${money(y12)}</div><div class="l">Repair cost, last 12 months</div></div><div class="card"><div class="n">LKR ${money(life)}</div><div class="l">Repair cost, lifetime${num(a.acquisitionCost) ? ` (${Math.round(life / num(a.acquisitionCost) * 100)}% of purchase)` : ''}</div></div>` : ''}<div class="card"><div class="n">${done.reduce((n, r) => n + num(r.downtimeDays), 0)}</div><div class="l">Days out of service</div></div></div>
      <div class="panel"><div class="panel-h"><span>Repairs</span>${can ? `<button class="btn sm pri" onclick="regRepairNew('${a.id}')">${ic('plus')}${hasPermission('ASSET_REPAIR_MANAGE') ? 'New repair' : 'Report a fault'}</button>` : ''}</div>
        ${table([{ h: 'Repair', f: r => `<b class="mono">${esc(r.repairNo)}</b><div class="small muted">${fd(r.reportedDate)}</div>` }, { h: 'Fault / actions', f: r => esc(r.faultDescription) + (r.actionsPerformed ? `<div class="small muted">${esc(r.actionsPerformed)}</div>` : '') }, { h: 'Vendor', f: r => esc(r.supplierId ? nm('suppliers', r.supplierId) : r.repairType === 'INTERNAL' ? 'Internal' : '—') + (r.repairType === 'WARRANTY' ? ' ' + badge('warranty', 'blue') : '') },
          { h: 'Parts', f: r => `<span class="small">${esc((r.parts || []).map(p => (p.qty > 1 ? p.qty + ' × ' : '') + (p.description || nm('sparePartTypes', p.partTypeId))).join(', ') || '—')}</span>` }].concat(sc ? [{ h: 'Parts', num: 1, f: r => money((r.costs || {}).spareParts) }, { h: 'Labour', num: 1, f: r => money((r.costs || {}).labour) }, { h: 'Travel', num: 1, f: r => money((r.costs || {}).travel) }, { h: 'Service', num: 1, f: r => money((r.costs || {}).serviceCharge) }, { h: 'Other', num: 1, f: r => money((r.costs || {}).other) }, { h: 'Total', num: 1, f: r => `<b>${money(repairTotal(r))}</b>` }] : [])
          .concat([{ h: 'Days down', num: 1, f: r => r.status === 'COMPLETED' ? r.downtimeDays : days(r.reportedDate, today()) }, { h: 'Status', f: r => rBadge(r.status) }]), rs, { onRow: r => `regRepair('${r.id}')`, empty: 'No repairs recorded.' })}</div>
      ${parts.length ? `<div class="panel"><h3>Parts replaced</h3>${table([{ h: 'Date', f: p => fd(p.r.repairDate || p.r.reportedDate) }, { h: 'Part', f: p => esc(nm('sparePartTypes', p.partTypeId) || '—') }, { h: 'Description', f: p => esc(p.description || '') }, { h: 'Old → new serial', f: p => esc([p.oldSerial, p.newSerial].filter(Boolean).join(' → ') || '—') }, { h: 'Qty', num: 1, f: p => p.qty }].concat(sc ? [{ h: 'Cost', num: 1, f: p => money(num(p.qty) * num(p.unitCost)) }] : []).concat([{ h: 'Repair', f: p => esc(p.r.repairNo) }]), parts, { noTools: 1 })}</div>` : ''}
      ${sc && ys.length ? `<div class="panel"><h3>Repair cost by year (LKR)</h3><div class="pb">${ys.map(y => `<div style="display:flex;gap:8px;align-items:center;margin:4px 0"><span style="width:44px" class="small">${y}</span><div style="flex:1;background:var(--row);border-radius:4px"><div style="width:${Math.max(2, byYear[y] / mx * 100)}%;height:14px;border-radius:4px;background:var(--green)"></div></div><span class="small" style="width:110px;text-align:right">${money(byYear[y])}</span></div>`).join('')}</div></div>` : ''}`;
  }
  window.regFile = fid => { const u = safe(() => FileService.url(fid), ''); if (!u) return toast('The file is not available.', 'warn'); window.open(u, '_blank', 'noopener'); };

  // visual lifecycle timeline (one lane per kind of event)
  function timeline(a) {
    const ev = []; const add = (lane, d1, d2, label, kind, click) => { if (d1) ev.push({ lane, d1: String(d1).slice(0, 10), d2: d2 ? String(d2).slice(0, 10) : '', label, kind, click }); };
    add(0, a.createdDate || a.purchaseDate, '', 'Registered ' + fd(a.createdDate || a.purchaseDate), 'dot');
    Q.list('assetLifecycleEvents').filter(e => e.assetId === a.id).forEach(e => add(0, e.ts, '', 'Stage: ' + Q.nm('assetLifecycleStages', e.toStageId) + (e.reason ? ' – ' + e.reason : ''), (Q.get('assetLifecycleStages', e.toStageId) || {}).isFinal ? 'end' : 'dot'));
    const ws = Q.list('warranties').filter(w => w.assetId === a.id);
    if (ws.length) ws.forEach(w => add(1, w.start || a.purchaseDate, w.end, 'Warranty ' + (w.type || '') + ' to ' + fd(w.end), 'bar')); else if (a.warrantyEnd) add(1, a.warrantyStart || a.purchaseDate, a.warrantyEnd, 'Warranty to ' + fd(a.warrantyEnd), 'bar');
    lics(a.id).filter(l => l.status !== 'CANCELLED').forEach(l => add(2, l.issueDate, l.expiryDate, `Licence ${l.licNo}: ${fd(l.issueDate)} – ${fd(l.expiryDate)}`, 'bar'));
    list('assetCalibrations').filter(c => c.assetId === a.id && c.status !== 'CANCELLED').forEach(c => add(3, c.calDate, '', `${nm('inspectionTypes', c.inspectionTypeId)} ${fd(c.calDate)}: ${c.result}`, c.result === 'FAIL' ? 'fail' : 'pass'));
    reps(a.id).filter(r => r.status !== 'CANCELLED').forEach(r => add(4, r.reportedDate, r.completedDate || '', `${r.repairNo}: ${r.faultDescription}${(r.parts || []).length ? ' · parts: ' + r.parts.map(p => p.description || nm('sparePartTypes', p.partTypeId)).join(', ') : ''}${seeCost() ? ' · LKR ' + money(repairTotal(r)) : ''}`, 'rep', `regRepair('${r.id}')`));
    Q.list('assetTransfers').filter(t => t.assetId === a.id).forEach(t => add(5, t.completedDate || t.createdDate, '', 'Transfer to ' + nm('locations', t.toLocationId), 'dot'));
    if (!ev.length) return '';
    const t = d => Date.parse(d + 'T00:00:00') / 864e5, all = ev.flatMap(e => [e.d1, e.d2].filter(Boolean)).concat([today()]);
    const lo = Math.min(...all.map(t)), hi = Math.max(...all.map(t)) + 30, W = 860, L = 170, R = 20, x = d => L + (t(d) - lo) / Math.max(1, hi - lo) * (W - L - R);
    const lanes = ['Registration and stages', 'Warranty', 'Licences', 'Calibration and inspection', 'Repairs and parts', 'Transfers'], LH = 30, y0 = 34;
    const years = []; for (let yr = new Date(lo * 864e5).getUTCFullYear() + 1; yr <= new Date(hi * 864e5).getUTCFullYear(); yr++) years.push(yr);
    const col = { dot: 'var(--muted)', end: 'var(--red)', bar: 'var(--green)', pass: 'var(--green)', fail: 'var(--red)', rep: 'var(--amber)' };
    const mark = e => {
      const y = y0 + e.lane * LH + LH / 2, x1 = x(e.d1), tip = `<title>${esc(e.label)}</title>`, cl = e.click ? ` style="cursor:pointer" onclick="${e.click}"` : '';
      if (e.kind === 'bar') { const x2 = x(e.d2 || today()), exp = (e.d2 || '') < today(); return `<g${cl}>${tip}<rect x="${x1}" y="${y - 6}" width="${Math.max(3, x2 - x1)}" height="12" rx="6" fill="${exp ? 'var(--red)' : col.bar}" fill-opacity="0.25" stroke="${exp ? 'var(--red)' : col.bar}"/></g>`; }
      if (e.kind === 'rep') return `<g${cl}>${tip}<path d="M${x1} ${y - 8}l8 8l-8 8l-8 -8z" fill="${col.rep}"/>${e.d2 ? `<line x1="${x1}" x2="${x(e.d2)}" y1="${y}" y2="${y}" stroke="${col.rep}" stroke-width="2"/>` : ''}</g>`;
      return `<g${cl}>${tip}<circle cx="${x1}" cy="${y}" r="${e.kind === 'end' ? 7 : 6}" fill="${col[e.kind] || col.dot}"/></g>`;
    };
    const H = y0 + lanes.length * LH + 16;
    return `<div class="panel"><h3>Compliance timeline – stages, warranty, licences, calibration, repairs</h3><div class="pb" style="overflow-x:auto"><svg viewBox="0 0 ${W} ${H}" style="width:100%;min-width:640px;font:12px var(--font)" role="img" aria-label="Asset lifecycle timeline">
      ${years.map(yr => { const d = yr + '-01-01'; return `<line x1="${x(d)}" x2="${x(d)}" y1="${y0 - 6}" y2="${H - 10}" stroke="var(--line)"/><text x="${x(d)}" y="${y0 - 12}" text-anchor="middle" fill="var(--muted)">${yr}</text>`; }).join('')}
      ${lanes.map((l, i) => `<text x="0" y="${y0 + i * LH + LH / 2 + 4}" fill="var(--ink)">${esc(l)}</text><line x1="${L}" x2="${W - R}" y1="${y0 + i * LH + LH / 2}" y2="${y0 + i * LH + LH / 2}" stroke="var(--line)" stroke-dasharray="2 3"/>`).join('')}
      <line x1="${x(today())}" x2="${x(today())}" y1="${y0 - 6}" y2="${H - 10}" stroke="var(--blue)" stroke-dasharray="4 3"/><text x="${x(today())}" y="${H - 1}" text-anchor="middle" fill="var(--blue)">today</text>
      ${ev.map(mark).join('')}</svg><p class="small muted" style="margin:4px 0 0">Point at a mark for its details; click a repair to open it. Red bars are expired.</p></div></div>`;
  }
  if (VIEWS['as-asset']) {
    const baseAsset = VIEWS['as-asset'];
    VIEWS['as-asset'] = function () {
      const a = Q.get('items', ROUTE.p.id);
      if (!a || !isReg(a) || !seeReg()) return baseAsset.apply(this, arguments);
      if (ROUTE.p.tab === 'repaircost') ROUTE.p.tab = 'repairs';   // one Repairs tab (UX step 1): regulated repairs and costs are shown under the asset's own Repairs tab
      const mine = ROUTE.p.tab === 'compliance';
      const keep = ROUTE.p.tab; if (mine) ROUTE.p.tab = '__reg';
      let html; try { html = baseAsset.apply(this, arguments); } finally { ROUTE.p.tab = keep; }
      return safe(() => {
        const tb = (k, l) => `<button class="tab" role="tab" aria-selected="${ROUTE.p.tab === k}" onclick="go('as-asset',{id:'${a.id}',tab:'${k}'})">${l}</button>`;
        const at = html.indexOf('role="tablist"'), end = at >= 0 ? html.indexOf('</div>', at) : -1;
        if (end > 0) html = html.slice(0, end) + tb('compliance', 'Compliance <span style="margin-left:6px">' + cBadge(compliance(a).st) + '</span>') + html.slice(end);
        html = html.replace(/>Repairs and tickets \((\d+)\)</, (m, n) => '>Repairs, tickets and costs (' + (Number(n) + reps(a.id).length) + ')<');
        const spec = `<div class="panel"><h3>Scale details</h3><div class="pb"><dl class="kv">${[['Capacity', a.capacityKg ? a.capacityKg + ' kg' : ''], ['Division', a.divisionG ? a.divisionG + ' g' : ''], ['Accuracy class', a.accuracyClass], ['Seal / stamp no.', a.sealNo], ['Licence type', nm('complianceLicenceTypes', typeOf(a).licenceTypeId)], ['Calibration interval', (typeOf(a).calibrationIntervalDays || 365) + ' days']].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v || '—')}</dd>`).join('')}</dl></div></div>`;
        if (ROUTE.p.tab === 'compliance') return html + compliancePanel(a);
        if (ROUTE.p.tab === 'repairs') return html + repairsPanel(a);
        if (!ROUTE.p.tab || ROUTE.p.tab === 'overview') return html + timeline(a) + spec;
        return html;
      }, html);
    };
  }

  /* ================================================================ Regulated Equipment workspace */
  if (typeof IC !== 'undefined') IC.scale = IC.scale || '<path d="M4 20h16M7 20l2-9h6l2 9M12 11V5M6 5h12"/>';
  MODULES.push({ k: 'reg-dash', l: 'Regulated Equipment', i: 'scale', p: ['REG_EQUIP_VIEW'], g: G });
  if (typeof sortModules === 'function') sortModules();
  const storeOf = a => nm('locations', a.locationId);
  function regRows() {
    return regAssets().map(a => { const cm = compliance(a), h = health(a); return { a, cm, h, open: openRepair(a.id) }; });
  }
  const assetCell = a => `<b>${esc(a.tag)}</b><div class="small muted">${esc([a.brand, a.model].filter(Boolean).join(' ') || a.name)} · S/N ${esc(a.serialNo || '—')}</div>`;
  const fyStart = () => { const t = today(), y = +t.slice(0, 4); return (+t.slice(5, 7) >= 4 ? y : y - 1) + '-04-01'; };
  function bars(rows, unit) {
    const mx = Math.max(1, ...rows.map(r => r.value)); if (!rows.length) return '<div class="pb small muted">No data yet.</div>';
    return `<div class="pb">${rows.map(r => `<div style="display:flex;gap:8px;align-items:center;margin:5px 0"><span class="small" style="width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.label)}">${esc(r.label)}</span><div style="flex:1;background:var(--row);border-radius:4px"><div style="width:${Math.max(2, r.value / mx * 100)}%;height:14px;border-radius:4px;background:${r.color || 'var(--green)'}"></div></div><span class="small" style="width:120px;text-align:right">${unit === 'LKR' ? money(r.value) : r.value}</span></div>`).join('')}</div>`;
  }
  VIEWS['reg-dash'] = function () {
    const t = ROUTE.p.t || 'overview', rows = regRows(), sc = seeCost();
    const tabs = [['overview', 'Dashboard'], ['scales', `Scales (${rows.length})`], ['lic', 'Licences'], ['cal', 'Calibrations'], ['rpr', 'Repairs'], ['store', 'Store compliance'], ['reports', 'Reports']];
    const head = pageHead('Regulated Equipment', 'Scales and other regulated equipment: licences, calibration, repairs and costs. Reminders are sent 90, 60, 30 and 7 days before a licence expires.', '') +
      `<div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${k === t}" onclick="go('reg-dash',{t:'${k}'})">${l}</button>`).join('')}</div>`;
    const card = (n, l, tone, go2) => `<div class="card ${tone || ''}" ${go2 ? `style="cursor:pointer" onclick="${go2}"` : ''}><div class="n">${n}</div><div class="l">${l}</div></div>`;
    const since = addDays(today(), -365), done = list('assetRepairs').filter(r => r.status === 'COMPLETED' && String(r.completedDate) >= since && rows.some(x => x.a.id === r.assetId));
    if (t === 'overview') {
      const act = rows.map(r => r.cm.lic).filter(Boolean), cnt = s => act.filter(l => expState(licLeft(l)) === s).length;
      const noLic = rows.filter(r => typeOf(r.a).licenceTypeId && !r.cm.lic && !isFinal(r.a)).length;
      const calOver = rows.filter(r => !r.cm.cal || r.cm.calLeft < 0).length, calDue = rows.filter(r => r.cm.cal && r.cm.calLeft >= 0 && r.cm.calLeft <= 30).length, failed = rows.filter(r => r.cm.cal && r.cm.cal.result === 'FAIL').length;
      const open = list('assetRepairs').filter(r => !['COMPLETED', 'CANCELLED'].includes(r.status) && rows.some(x => x.a.id === r.assetId));
      const group = key => { const g = {}; done.forEach(r => { const k = key(r); g[k] = (g[k] || 0) + repairTotal(r); }); return Object.entries(g).map(([label, value]) => ({ label, value: r2(value) })).sort((p, q) => q.value - p.value).slice(0, 10); };
      const fy = fyStart(), months = Array.from({ length: 12 }, (_, i) => { const d = new Date(Date.parse(fy + 'T00:00:00')); d.setMonth(d.getMonth() + i); return d.toISOString().slice(0, 7); });
      const mCost = m => r2(list('assetRepairs').filter(r => r.status === 'COMPLETED' && String(r.completedDate).slice(0, 7) === m).reduce((n, r) => n + repairTotal(r), 0) + list('assetCalibrations').filter(c => c.status !== 'CANCELLED' && String(c.calDate).slice(0, 7) === m).reduce((n, c) => n + num(c.cost), 0) + list('assetLicences').filter(l => l.status !== 'CANCELLED' && String(l.issueDate).slice(0, 7) === m).reduce((n, l) => n + num(l.fee), 0));
      const hb = { Good: 0, Watch: 0, Poor: 0, Critical: 0 }; rows.filter(r => !isFinal(r.a)).forEach(r => hb[r.h.band]++);
      const worst = rows.filter(r => !isFinal(r.a)).sort((p, q) => p.h.score - q.h.score).slice(0, 10);
      return head + `<h3 style="margin:12px 0 8px">Licences expiring soon</h3><div class="cards">${card(cnt('EXPIRED') + noLic, 'Expired or missing', cnt('EXPIRED') + noLic ? 'red' : '', "go('reg-dash',{t:'lic',s:'EXPIRED'})")}${card(cnt('DUE_7'), 'Within 7 days', cnt('DUE_7') ? 'red' : '', "go('reg-dash',{t:'lic',s:'DUE_7'})")}${card(cnt('DUE_30'), 'Within 30 days', cnt('DUE_30') ? 'amber' : '', "go('reg-dash',{t:'lic',s:'DUE_30'})")}${card(cnt('DUE_60'), 'Within 60 days', '', "go('reg-dash',{t:'lic',s:'DUE_60'})")}${card(cnt('DUE_90'), 'Within 90 days', '', "go('reg-dash',{t:'lic',s:'DUE_90'})")}</div>
        <h3 style="margin:16px 0 8px">Calibration and repairs</h3><div class="cards">${card(calOver, 'Calibrations overdue or missing', calOver ? 'red' : '', "go('reg-dash',{t:'cal',s:'over'})")}${card(calDue, 'Calibrations due in 30 days', calDue ? 'amber' : '', "go('reg-dash',{t:'cal',s:'due'})")}${card(failed, 'Failed last calibration', failed ? 'red' : '', "go('reg-dash',{t:'cal',s:'fail'})")}${card(open.length, 'Assets under repair', open.length ? 'amber' : '', "go('reg-dash',{t:'rpr',s:'open'})")}${sc ? card('LKR ' + money(done.reduce((n, r) => n + repairTotal(r), 0)), 'Repair cost, last 12 months') : ''}</div>
        <div class="grid2">${sc ? `<div class="panel"><h3>Repair cost by store (12 months)</h3>${bars(group(r => storeOf(Q.get('items', r.assetId) || {})), 'LKR')}</div><div class="panel"><h3>Repair cost by vendor (12 months)</h3>${bars(group(r => r.supplierId ? nm('suppliers', r.supplierId) : 'Internal'), 'LKR')}</div>` : ''}
          ${sc ? `<div class="panel"><h3>Maintenance cost this financial year (LKR)</h3>${bars(months.map(m => ({ label: m, value: mCost(m) })), 'LKR')}</div>` : ''}
          <div class="panel"><h3>Asset health</h3>${bars([['Good', 'var(--green)'], ['Watch', 'var(--blue)'], ['Poor', 'var(--amber)'], ['Critical', 'var(--red)']].map(([b, c]) => ({ label: b, value: hb[b], color: c })))}</div></div>
        ${open.length ? `<div class="panel"><h3>Assets under repair</h3>${table([{ h: 'Asset', f: r => assetCell(Q.get('items', r.assetId) || {}) }, { h: 'Store', f: r => esc(storeOf(Q.get('items', r.assetId) || {})) }, { h: 'Repair', f: r => esc(r.repairNo) + '<div class="small muted">' + esc(r.faultDescription) + '</div>' }, { h: 'Vendor', f: r => esc(r.supplierId ? nm('suppliers', r.supplierId) : '—') }, { h: 'Days down', num: 1, f: r => days(r.reportedDate, today()) }, { h: 'Status', f: r => rBadge(r.status) }], open, { onRow: r => `regRepair('${r.id}')`, noTools: 1 })}</div>` : ''}
        <div class="panel"><h3>Lowest health scores</h3>${table([{ h: 'Asset', f: r => assetCell(r.a) }, { h: 'Store', f: r => esc(storeOf(r.a)) }, { h: 'Score', num: 1, f: r => badge(String(r.h.score), hTone(r.h.band)) }, { h: 'Why', f: r => `<span class="small">${esc(r.h.why.join(' · ') || '—')}</span>` }], worst, { onRow: r => `go('as-asset',{id:'${r.a.id}',tab:'compliance'})`, noTools: 1, empty: 'No regulated equipment registered yet. Mark an asset type as regulated (Master Data › Asset types) and register the scales.' })}</div>`;
    }
    if (t === 'scales') return head + `<div class="panel">${table([{ h: 'Asset', f: r => assetCell(r.a) }, { h: 'Type', f: r => esc(nm('assetTypes', r.a.typeId)) }, { h: 'Store', f: r => esc(storeOf(r.a)) }, { h: 'Stage', f: r => esc(Q.nm('assetLifecycleStages', r.a.lifecycleStageId)) }, { h: 'Compliance', f: r => cBadge(r.cm.st) }, { h: 'Licence expiry', f: r => r.cm.lic ? fd(r.cm.lic.expiryDate) : '—' }, { h: 'Next calibration', f: r => r.cm.cal ? fd(r.cm.cal.nextDueDate) : '—' }, { h: 'Health', num: 1, f: r => badge(String(r.h.score), hTone(r.h.band)) }], rows.sort((p, q) => String(p.a.tag).localeCompare(q.a.tag)), { onRow: r => `go('as-asset',{id:'${r.a.id}',tab:'compliance'})`, empty: 'No regulated equipment registered yet.' })}</div>`;
    if (t === 'lic') {
      const s = ROUTE.p.s || ''; let ls = list('assetLicences').filter(l => l.status === 'ACTIVE' && rows.some(x => x.a.id === l.assetId)).map(l => ({ l, a: Q.get('items', l.assetId), left: licLeft(l) }));
      if (s) ls = ls.filter(x => s === 'EXPIRED' ? x.left < 0 : expState(x.left) === s);
      return head + `<div class="panel"><div class="pb" style="display:flex;gap:6px;flex-wrap:wrap">${[['', 'All active'], ['EXPIRED', 'Expired'], ['DUE_7', '≤ 7 days'], ['DUE_30', '≤ 30 days'], ['DUE_60', '≤ 60 days'], ['DUE_90', '≤ 90 days']].map(([k, l]) => `<button class="btn sm ${k === s ? 'pri' : ''}" onclick="go('reg-dash',{t:'lic',s:'${k}'})">${l}</button>`).join('')}</div>
        ${table([{ h: 'Licence no.', f: x => `<b class="mono">${esc(x.l.licNo)}</b><div class="small muted">${esc(nm('complianceLicenceTypes', x.l.licenceTypeId))}</div>` }, { h: 'Asset', f: x => assetCell(x.a) }, { h: 'Store', f: x => esc(storeOf(x.a)) }, { h: 'Vendor', f: x => esc(x.l.supplierId ? nm('suppliers', x.l.supplierId) : '—') }, { h: 'Expires', f: x => fd(x.l.expiryDate) }, { h: 'Days left', num: 1, f: x => x.left }, { h: 'State', f: x => badge(...EXP[expState(x.left)]) }, { h: '', f: x => hasPermission('REG_LICENCE_MANAGE') ? `<button class="btn sm" onclick="event.stopPropagation();regLicence('${x.a.id}','${x.l.id}')">Renew</button>` : '' }], ls.sort((p, q) => p.left - q.left), { onRow: x => `go('as-asset',{id:'${x.a.id}',tab:'compliance'})`, empty: 'No licences in this group.' })}</div>`;
    }
    if (t === 'cal') {
      const s = ROUTE.p.s || ''; let cs = rows.filter(r => !isFinal(r.a));
      if (s === 'over') cs = cs.filter(r => !r.cm.cal || r.cm.calLeft < 0); if (s === 'due') cs = cs.filter(r => r.cm.cal && r.cm.calLeft >= 0 && r.cm.calLeft <= 30); if (s === 'fail') cs = cs.filter(r => r.cm.cal && r.cm.cal.result === 'FAIL');
      return head + `<div class="panel"><div class="pb" style="display:flex;gap:6px;flex-wrap:wrap">${[['', 'All'], ['over', 'Overdue or missing'], ['due', 'Due in 30 days'], ['fail', 'Failed']].map(([k, l]) => `<button class="btn sm ${k === s ? 'pri' : ''}" onclick="go('reg-dash',{t:'cal',s:'${k}'})">${l}</button>`).join('')}</div>
        ${table([{ h: 'Asset', f: r => assetCell(r.a) }, { h: 'Store', f: r => esc(storeOf(r.a)) }, { h: 'Last calibration', f: r => r.cm.cal ? fd(r.cm.cal.calDate) + ' · ' + esc(nm('inspectionTypes', r.cm.cal.inspectionTypeId)) : '—' }, { h: 'Vendor', f: r => esc(r.cm.cal && r.cm.cal.supplierId ? nm('suppliers', r.cm.cal.supplierId) : '—') }, { h: 'Result', f: r => r.cm.cal ? badge(r.cm.cal.result === 'FAIL' ? 'Fail' : 'Pass', r.cm.cal.result === 'FAIL' ? 'red' : 'green') : '—' }, { h: 'Next due', f: r => r.cm.cal ? fd(r.cm.cal.nextDueDate) : badge('Not calibrated', 'red') }, { h: 'Days', num: 1, f: r => r.cm.calLeft == null ? '—' : r.cm.calLeft }, { h: '', f: r => hasPermission('CALIBRATION_MANAGE') || hasPermission('REG_ROUTINE_CHECK') ? `<button class="btn sm" onclick="event.stopPropagation();regCal('${r.a.id}')">Record</button>` : '' }], cs.sort((p, q) => (p.cm.calLeft == null ? -99999 : p.cm.calLeft) - (q.cm.calLeft == null ? -99999 : q.cm.calLeft)), { onRow: r => `go('as-asset',{id:'${r.a.id}',tab:'compliance'})`, empty: 'Nothing in this group.' })}</div>`;
    }
    if (t === 'rpr') {
      const s = ROUTE.p.s || ''; let rs = list('assetRepairs').filter(r => rows.some(x => x.a.id === r.assetId));
      if (s === 'open') rs = rs.filter(r => !['COMPLETED', 'CANCELLED'].includes(r.status)); if (s === 'approval') rs = rs.filter(r => r.status === 'AWAITING_COST_APPROVAL'); if (s === 'done') rs = rs.filter(r => r.status === 'COMPLETED');
      return head + `<div class="panel"><div class="pb" style="display:flex;gap:6px;flex-wrap:wrap">${[['', 'All'], ['open', 'Open'], ['approval', 'Waiting for cost approval'], ['done', 'Completed']].map(([k, l]) => `<button class="btn sm ${k === s ? 'pri' : ''}" onclick="go('reg-dash',{t:'rpr',s:'${k}'})">${l}</button>`).join('')}</div>
        ${table([{ h: 'Repair', f: r => `<b class="mono">${esc(r.repairNo)}</b><div class="small muted">${fd(r.reportedDate)}</div>` }, { h: 'Asset', f: r => assetCell(Q.get('items', r.assetId) || {}) }, { h: 'Store', f: r => esc(storeOf(Q.get('items', r.assetId) || {})) }, { h: 'Fault', f: r => `<span class="small">${esc(r.faultDescription)}</span>` }, { h: 'Vendor', f: r => esc(r.supplierId ? nm('suppliers', r.supplierId) : r.repairType === 'INTERNAL' ? 'Internal' : '—') }].concat(sc ? [{ h: 'Total (LKR)', num: 1, f: r => money(repairTotal(r)) }] : []).concat([{ h: 'Days down', num: 1, f: r => r.status === 'COMPLETED' ? r.downtimeDays : days(r.reportedDate, today()) }, { h: 'Status', f: r => rBadge(r.status) }]), rs.sort((p, q) => String(q.reportedDate).localeCompare(p.reportedDate)), { onRow: r => `regRepair('${r.id}')`, empty: 'No repairs.' })}</div>`;
    }
    if (t === 'store') return head + `<div class="panel">${table(storeCols(sc), storeRows(rows, done), { empty: 'No regulated equipment registered yet.' })}</div>`;
    if (t === 'reports') return head + reportsTab();
    return head;
  };
  function storeRows(rows, done) {
    const g = {}; rows.filter(r => !isFinal(r.a)).forEach(r => { const k = r.a.locationId || ''; const o = g[k] = g[k] || { store: storeOf(r.a), n: 0, ok: 0, licX: 0, licD: 0, calX: 0, fail: 0, rep: 0, cost: 0 }; o.n++; if (r.cm.st === 'COMPLIANT') o.ok++; if (r.cm.st === 'LICENCE_EXPIRED') o.licX++; if (r.cm.lic && r.cm.licLeft >= 0 && r.cm.licLeft <= 30) o.licD++; if (!r.cm.cal || r.cm.calLeft < 0) o.calX++; if (r.cm.cal && r.cm.cal.result === 'FAIL') o.fail++; if (r.open) o.rep++; });
    done.forEach(r => { const a = Q.get('items', r.assetId); if (a && g[a.locationId || '']) g[a.locationId || ''].cost += repairTotal(r); });
    return Object.values(g).map(o => Object.assign(o, { pct: o.n ? Math.round(o.ok / o.n * 100) : 0 })).sort((p, q) => p.pct - q.pct);
  }
  const storeCols = sc => [{ h: 'Store', f: o => `<b>${esc(o.store)}</b>` }, { h: 'Scales', num: 1, f: o => o.n }, { h: 'Compliant', num: 1, f: o => o.ok }, { h: '% compliant', num: 1, f: o => badge(o.pct + '%', o.pct >= 90 ? 'green' : o.pct >= 70 ? 'amber' : 'red') }, { h: 'Licence expired', num: 1, f: o => o.licX || '—' }, { h: 'Licence due ≤ 30 d', num: 1, f: o => o.licD || '—' }, { h: 'Calibration overdue', num: 1, f: o => o.calX || '—' }, { h: 'Failed', num: 1, f: o => o.fail || '—' }, { h: 'Under repair', num: 1, f: o => o.rep || '—' }].concat(sc ? [{ h: 'Repair cost 12 m (LKR)', num: 1, f: o => money(o.cost) }] : []);

  /* ================================================================ reports (standard engine: PDF, Excel, CSV) */
  const REPORTS = [['licences', 'License Register'], ['expiry', 'Expiry Report'], ['calibration', 'Calibration Report'], ['repairs', 'Repair History Report'], ['repaircost', 'Repair Cost Report'], ['lifecycle', 'Asset Lifecycle Report'], ['compliance', 'Store Asset Compliance Report']];
  function reportDoc(r, p) {
    const rows = regRows(), sc = seeCost(), from = p.from || addDays(today(), -365), to = p.to || today(), inP = d => String(d || '') >= from && String(d || '') <= to;
    const meta = [['Period', fd(from) + ' – ' + fd(to)], ['Assets in scope', String(rows.length)]];
    const doc = { key: 'reg-' + r, category: 'Asset management', title: (REPORTS.find(x => x[0] === r) || [, 'Report'])[1], meta, kpis: [], sections: [] };
    const aRow = a => ({ tag: a.tag, serial: a.serialNo || '', model: [a.brand, a.model].filter(Boolean).join(' '), store: storeOf(a) });
    const aCols = [{ k: 'tag', l: 'Asset' }, { k: 'serial', l: 'Serial' }, { k: 'model', l: 'Brand / model' }, { k: 'store', l: 'Store' }];
    if (r === 'licences') {
      const ls = list('assetLicences').filter(l => rows.some(x => x.a.id === l.assetId) && (p.all || l.status === 'ACTIVE')).map(l => Object.assign(aRow(Q.get('items', l.assetId)), { no: l.licNo, type: nm('complianceLicenceTypes', l.licenceTypeId), authority: l.authority || '', vendor: l.supplierId ? nm('suppliers', l.supplierId) : '', issue: l.issueDate, expiry: l.expiryDate, left: l.status === 'ACTIVE' ? licLeft(l) : '', state: l.status === 'ACTIVE' ? EXP[expState(licLeft(l))][0] : l.status, fee: num(l.fee), cert: (l.fileIds || []).length ? 'Yes' : 'No' }));
      doc.kpis = [{ l: 'Licences', v: ls.length }, { l: 'Expired', v: ls.filter(x => x.left !== '' && x.left < 0).length, tone: 'red' }, { l: 'Due within 30 days', v: ls.filter(x => x.left !== '' && x.left >= 0 && x.left <= 30).length }];
      doc.sections.push({ type: 'table', title: 'Licences', cols: [{ k: 'no', l: 'Licence no.' }].concat(aCols, [{ k: 'type', l: 'Type' }, { k: 'authority', l: 'Authority' }, { k: 'vendor', l: 'Vendor' }, { k: 'issue', l: 'Issued', type: 'date' }, { k: 'expiry', l: 'Expires', type: 'date' }, { k: 'left', l: 'Days left', type: 'num' }, { k: 'state', l: 'State' }], sc ? [{ k: 'fee', l: 'Fee (LKR)', type: 'money', total: 1 }] : [], [{ k: 'cert', l: 'Certificate' }]), rows: ls.sort((x, y) => String(x.expiry).localeCompare(y.expiry)) });
    }
    if (r === 'expiry') {
      const win = num(p.win) || 90, out = [];
      rows.filter(x => !isFinal(x.a)).forEach(x => { if (x.cm.lic && x.cm.licLeft <= win) out.push(Object.assign(aRow(x.a), { item: 'Licence ' + x.cm.lic.licNo, due: x.cm.lic.expiryDate, left: x.cm.licLeft, bucket: EXP[expState(x.cm.licLeft)][0] })); if (typeOf(x.a).licenceTypeId && !x.cm.lic) out.push(Object.assign(aRow(x.a), { item: 'Licence missing', due: '', left: '', bucket: 'No licence' })); if (!x.cm.cal || x.cm.calLeft <= win) out.push(Object.assign(aRow(x.a), { item: 'Calibration', due: x.cm.cal ? x.cm.cal.nextDueDate : '', left: x.cm.cal ? x.cm.calLeft : '', bucket: !x.cm.cal ? 'Never calibrated' : EXP[expState(x.cm.calLeft)][0] })); });
      doc.meta = [['Window', win + ' days'], ['As of', fd(today())]]; doc.kpis = [{ l: 'Items due or expired', v: out.length }];
      doc.sections.push({ type: 'table', title: 'Due and expired', cols: aCols.concat([{ k: 'item', l: 'Item' }, { k: 'due', l: 'Due', type: 'date' }, { k: 'left', l: 'Days left', type: 'num' }, { k: 'bucket', l: 'Bucket' }]), rows: out.sort((x, y) => (x.left === '' ? -9999 : x.left) - (y.left === '' ? -9999 : y.left)) });
    }
    if (r === 'calibration') {
      const cs = list('assetCalibrations').filter(c => c.status !== 'CANCELLED' && inP(c.calDate) && rows.some(x => x.a.id === c.assetId)).map(c => Object.assign(aRow(Q.get('items', c.assetId)), { no: c.calNo, type: nm('inspectionTypes', c.inspectionTypeId), date: c.calDate, vendor: c.supplierId ? nm('suppliers', c.supplierId) : 'Internal', result: c.result, cert: c.certificateNo || '', next: c.nextDueDate, cost: num(c.cost), failed: (c.testPoints || []).filter(t => !t.ok).map(t => t.loadKg + ' kg').join(', ') }));
      doc.kpis = [{ l: 'Calibrations', v: cs.length }, { l: 'Failed', v: cs.filter(x => x.result === 'FAIL').length, tone: 'red' }];
      doc.sections.push({ type: 'table', title: 'Calibrations and inspections', cols: [{ k: 'no', l: 'No.' }].concat(aCols, [{ k: 'type', l: 'Type' }, { k: 'date', l: 'Date', type: 'date' }, { k: 'vendor', l: 'Vendor' }, { k: 'result', l: 'Result' }, { k: 'cert', l: 'Certificate' }, { k: 'failed', l: 'Failed points' }, { k: 'next', l: 'Next due', type: 'date' }], sc ? [{ k: 'cost', l: 'Cost (LKR)', type: 'money', total: 1 }] : []), rows: cs.sort((x, y) => String(y.date).localeCompare(x.date)) });
    }
    if (r === 'repairs' || r === 'repaircost') {
      const rs = list('assetRepairs').filter(x => x.status !== 'CANCELLED' && inP(x.reportedDate) && rows.some(y => y.a.id === x.assetId)).map(x => { const c = x.costs || {}; return Object.assign(aRow(Q.get('items', x.assetId)), { no: x.repairNo, reported: x.reportedDate, completed: x.completedDate || '', down: x.status === 'COMPLETED' ? x.downtimeDays : days(x.reportedDate, today()), vendor: x.supplierId ? nm('suppliers', x.supplierId) : x.repairType === 'INTERNAL' ? 'Internal' : '', type: x.repairType, fault: x.faultDescription, actions: x.actionsPerformed || '', parts: (x.parts || []).map(p => (p.qty > 1 ? p.qty + ' × ' : '') + (p.description || nm('sparePartTypes', p.partTypeId))).join(', '), sp: num(c.spareParts), lab: num(c.labour), tr: num(c.travel), svc: num(c.serviceCharge), oth: num(c.other), total: repairTotal(x), status: (RST[x.status] || [x.status])[0], inv: (byId('invoices', x.invoiceId) || {}).registerNo || '' }); });
      const tot = rs.reduce((n, x) => n + x.total, 0);
      doc.kpis = [{ l: 'Repairs', v: rs.length }].concat(sc ? [{ l: 'Total cost (LKR)', v: money(tot) }, { l: 'Average per repair (LKR)', v: money(rs.length ? tot / rs.length : 0) }] : []).concat([{ l: 'Days out of service', v: rs.reduce((n, x) => n + num(x.down), 0) }]);
      if (r === 'repairs') doc.sections.push({ type: 'table', title: 'Repairs', cols: [{ k: 'no', l: 'Repair' }].concat(aCols, [{ k: 'reported', l: 'Reported', type: 'date' }, { k: 'completed', l: 'Completed', type: 'date' }, { k: 'down', l: 'Days down', type: 'num' }, { k: 'vendor', l: 'Vendor' }, { k: 'fault', l: 'Fault', wrap: 1 }, { k: 'actions', l: 'Actions', wrap: 1 }, { k: 'parts', l: 'Parts replaced', wrap: 1 }], sc ? [{ k: 'total', l: 'Total (LKR)', type: 'money', total: 1 }] : [], [{ k: 'status', l: 'Status' }]), rows: rs });
      else if (sc) {
        const by = key => { const g = {}; rs.forEach(x => { g[x[key] || '—'] = (g[x[key] || '—'] || 0) + x.total; }); return Object.entries(g).map(([label, value]) => ({ label, value: r2(value) })).sort((a, b) => b.value - a.value); };
        doc.sections.push({ type: 'bars', title: 'By store (LKR)', rows: by('store') }, { type: 'bars', title: 'By vendor (LKR)', rows: by('vendor') });
        doc.sections.push({ type: 'table', title: 'Repair costs', cols: [{ k: 'no', l: 'Repair' }, { k: 'tag', l: 'Asset' }, { k: 'store', l: 'Store' }, { k: 'vendor', l: 'Vendor' }, { k: 'completed', l: 'Completed', type: 'date' }, { k: 'sp', l: 'Spare parts', type: 'money', total: 1 }, { k: 'lab', l: 'Labour', type: 'money', total: 1 }, { k: 'tr', l: 'Travel', type: 'money', total: 1 }, { k: 'svc', l: 'Service', type: 'money', total: 1 }, { k: 'oth', l: 'Other', type: 'money', total: 1 }, { k: 'total', l: 'Total', type: 'money', total: 1 }, { k: 'inv', l: 'Invoice' }], rows: rs });
      } else doc.sections.push({ type: 'text', title: 'Costs', text: 'You do not have access to repair costs.' });
    }
    if (r === 'lifecycle') {
      const a = Q.get('items', p.asset) || (rows[0] || {}).a; if (!a) { doc.sections.push({ type: 'text', title: 'No asset', text: 'Choose an asset.' }); return doc; }
      const h = health(a), cm = compliance(a);
      doc.title = 'Asset Lifecycle Report – ' + a.tag; doc.meta = [['Asset', a.tag + ' ' + a.name], ['Store', storeOf(a)], ['As of', fd(today())]];
      doc.kpis = [{ l: 'Health score', v: h.score + ' (' + h.band + ')' }, { l: 'Compliance', v: (CST[cm.st] || [cm.st])[0] }, { l: 'Repairs', v: reps(a.id).filter(x => x.status !== 'CANCELLED').length }].concat(sc ? [{ l: 'Lifetime repair cost (LKR)', v: money(reps(a.id).filter(x => x.status === 'COMPLETED').reduce((n, x) => n + repairTotal(x), 0)) }] : []);
      doc.sections.push({ type: 'kv', title: 'Asset', rows: [['Tag', a.tag], ['Description', a.name], ['Type', nm('assetTypes', a.typeId)], ['Brand / model', [a.brand, a.model].filter(Boolean).join(' ')], ['Serial', a.serialNo || ''], ['Vendor', a.supplierId ? nm('suppliers', a.supplierId) : ''], ['Purchase date', fd(a.purchaseDate)], ['Purchase cost (LKR)', a.acquisitionCost ? money(a.acquisitionCost) : ''], ['Warranty end', fd(a.warrantyEnd)], ['Capacity / division', [a.capacityKg && a.capacityKg + ' kg', a.divisionG && a.divisionG + ' g'].filter(Boolean).join(' / ')], ['Accuracy class', a.accuracyClass || ''], ['Seal no.', a.sealNo || ''], ['Stage', Q.nm('assetLifecycleStages', a.lifecycleStageId)], ['Health deductions', h.why.join('; ') || 'None']] });
      const evs = []; Q.list('assetLifecycleEvents').filter(e => e.assetId === a.id).forEach(e => evs.push({ date: String(e.ts).slice(0, 10), kind: 'Stage', what: Q.nm('assetLifecycleStages', e.toStageId) + (e.reason ? ' – ' + e.reason : '') }));
      lics(a.id).forEach(l => evs.push({ date: l.issueDate, kind: 'Licence', what: `${l.licNo} valid to ${fd(l.expiryDate)} (${l.status.toLowerCase()})` }));
      list('assetCalibrations').filter(c => c.assetId === a.id && c.status !== 'CANCELLED').forEach(c => evs.push({ date: c.calDate, kind: 'Calibration', what: `${nm('inspectionTypes', c.inspectionTypeId)}: ${c.result}, next ${fd(c.nextDueDate)}` }));
      reps(a.id).filter(x => x.status !== 'CANCELLED').forEach(x => evs.push({ date: x.reportedDate, kind: 'Repair', what: `${x.repairNo}: ${x.faultDescription}${(x.parts || []).length ? '; parts: ' + x.parts.map(q => q.description || nm('sparePartTypes', q.partTypeId)).join(', ') : ''}${sc ? '; LKR ' + money(repairTotal(x)) : ''}` }));
      Q.list('assetTransfers').filter(x => x.assetId === a.id).forEach(x => evs.push({ date: String(x.completedDate || x.createdDate).slice(0, 10), kind: 'Transfer', what: 'To ' + nm('locations', x.toLocationId) }));
      doc.sections.push({ type: 'table', title: 'Lifecycle history', cols: [{ k: 'date', l: 'Date', type: 'date' }, { k: 'kind', l: 'Event' }, { k: 'what', l: 'Details', wrap: 1 }], rows: evs.sort((x, y) => String(x.date).localeCompare(y.date)) });
    }
    if (r === 'compliance') {
      const sr = storeRows(rows, list('assetRepairs').filter(x => x.status === 'COMPLETED' && String(x.completedDate) >= addDays(today(), -365))).map(o => ({ store: o.store, n: o.n, ok: o.ok, pct: o.pct, licX: o.licX, licD: o.licD, calX: o.calX, fail: o.fail, rep: o.rep, cost: r2(o.cost) }));
      const n = sr.reduce((s, o) => s + o.n, 0), ok = sr.reduce((s, o) => s + o.ok, 0);
      doc.meta = [['As of', fd(today())]]; doc.kpis = [{ l: 'Scales', v: n }, { l: 'Compliant', v: n ? Math.round(ok / n * 100) + '%' : '—' }, { l: 'Stores', v: sr.length }];
      doc.sections.push({ type: 'table', title: 'By store', cols: [{ k: 'store', l: 'Store' }, { k: 'n', l: 'Scales', type: 'num', total: 1 }, { k: 'ok', l: 'Compliant', type: 'num', total: 1 }, { k: 'pct', l: '% compliant', type: 'num' }, { k: 'licX', l: 'Licence expired', type: 'num', total: 1 }, { k: 'licD', l: 'Licence due ≤ 30 d', type: 'num', total: 1 }, { k: 'calX', l: 'Calibration overdue', type: 'num', total: 1 }, { k: 'fail', l: 'Failed', type: 'num', total: 1 }, { k: 'rep', l: 'Under repair', type: 'num', total: 1 }].concat(sc ? [{ k: 'cost', l: 'Repair cost 12 m (LKR)', type: 'money', total: 1 }] : []), rows: sr });
    }
    return doc;
  }
  function reportsTab() {
    const p = ROUTE.p, r = p.r || 'licences';
    const doc = safe(() => reportDoc(r, p), null);
    const assets = regAssets().sort((x, y) => String(x.tag).localeCompare(y.tag));
    const ctl = `<div class="panel"><div class="pb" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
      <select class="inp" style="max-width:280px" aria-label="Report" onchange="go('reg-dash',{t:'reports',r:this.value})">${REPORTS.map(([k, l]) => `<option value="${k}" ${k === r ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${['calibration', 'repairs', 'repaircost'].includes(r) ? `<label class="small muted">From</label><input class="inp" type="date" style="max-width:160px" value="${esc(p.from || addDays(today(), -365))}" onchange="go('reg-dash',Object.assign(${esc(JSON.stringify(p))},{t:'reports',r:'${r}',from:this.value}))"><label class="small muted">to</label><input class="inp" type="date" style="max-width:160px" value="${esc(p.to || today())}" onchange="go('reg-dash',Object.assign(${esc(JSON.stringify(p))},{t:'reports',r:'${r}',to:this.value}))">` : ''}
      ${r === 'expiry' ? `<select class="inp" style="max-width:160px" aria-label="Window" onchange="go('reg-dash',{t:'reports',r:'expiry',win:this.value})">${[30, 60, 90].map(w => `<option value="${w}" ${String(w) === String(p.win || 90) ? 'selected' : ''}>Next ${w} days</option>`).join('')}</select>` : ''}
      ${r === 'licences' ? `<label class="chk"><input type="checkbox" ${p.all ? 'checked' : ''} onchange="go('reg-dash',{t:'reports',r:'licences',all:this.checked?'1':''})"> Include superseded and cancelled</label>` : ''}
      ${r === 'lifecycle' ? `<select class="inp" style="max-width:320px" aria-label="Asset" onchange="go('reg-dash',{t:'reports',r:'lifecycle',asset:this.value})">${assets.map(a => `<option value="${a.id}" ${a.id === p.asset ? 'selected' : ''}>${esc(a.tag + ' – ' + a.name)}</option>`).join('')}</select>` : ''}
      <span style="margin-left:auto">${doc && window.SparReport ? SparReport.actions(doc.key) : ''}</span></div></div>`;
    return ctl + (doc && window.SparReport ? SparReport.html(doc) : '<div class="alert err">The report could not be built.</div>');
  }
  window.SPAR_SCALES = { compliance, health, reportDoc, isReg };
})();
