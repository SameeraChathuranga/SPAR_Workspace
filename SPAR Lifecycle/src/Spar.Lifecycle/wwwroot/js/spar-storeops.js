/* spar-storeops.js - Store Operations › Checklists & Audits.
   Daily / weekly / monthly checklists and scored store audits, filled on a phone with big Pass / Fail / N/A buttons.
   A failed item can raise a maintenance or IT ticket in one tap (prefilled with the right issue type and linked back).
   Compliance shows, for every store, how many checklists were completed on time and the audit scores.
   Records: checklistTemplates (configuration) and checklistRuns (one per store, template and day / week / month).
   Server: AccessRules (templates: STORE_CHECKLIST_MANAGE; runs never deleted, final once submitted) and ScopeFilter
   (runs only for the stores a person is tagged to). */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || typeof defAction !== 'function') return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const X = window.SPARX || {};
  const G = 'Store operations';

  /* ------------------------------------------------------------------ data */
  const I = (section, text, critical, issue) => ({ section, text, critical: !!critical, issue: issue || '' });
  const TEMPLATES = [
    ['OPEN', 'Store opening checklist', 'CHECKLIST', 'DAILY', [
      I('Safety and security', 'Alarm disarmed, no signs of break-in'), I('Safety and security', 'Fire exits clear and unlocked', 1, 'General-Door not opening'), I('Safety and security', 'Emergency lights working', 0, 'General-Lights burnt'),
      I('Equipment', 'All tills and POS start normally', 1, 'Desktop'), I('Equipment', 'Scales working and seals intact', 1, 'Scales'), I('Equipment', 'Receipt printers working', 0, 'Printers'), I('Equipment', 'CCTV recording on all cameras', 0, 'CCTV'),
      I('Cold chain', 'Chillers at or below 5 °C', 1, 'Refrigeration-Temperature high'), I('Cold chain', 'Freezers at or below −18 °C', 1, 'Refrigeration-Temperature high'), I('Cold chain', 'AC working on the sales floor', 0, 'AC-Not cooling'),
      I('Sales floor', 'Floor clean and dry, no spills'), I('Sales floor', 'All lights working', 0, 'General-Lights burnt'), I('Sales floor', 'Shelf price labels correct'), I('Sales floor', 'Trolleys and baskets available', 0, 'General-Customer trolley broken')]],
    ['CLOSE', 'Store closing checklist', 'CHECKLIST', 'DAILY', [
      I('Cash', 'Tills closed and cash secured in the safe', 1), I('Cash', 'Cashier shifts signed off'),
      I('Cold chain', 'Chiller night curtains down', 0, 'Refrigeration-Doors not closing'), I('Cold chain', 'Freezer doors closed and sealing', 1, 'Refrigeration-Doors not closing'),
      I('Building', 'Non-essential lights and equipment off'), I('Building', 'Waste removed from the sales floor'), I('Building', 'All doors locked', 1, 'General-Door not closing'), I('Building', 'Alarm set', 1)]],
    ['FOOD', 'Food safety and cold chain', 'CHECKLIST', 'DAILY', [
      I('Temperatures', 'Chiller and freezer temperatures recorded morning and evening', 1), I('Temperatures', 'Hot food kept above 63 °C', 1, 'BOH Kitchen-Not heating'),
      I('Products', 'Expiry dates checked, expired stock removed', 1), I('Products', 'Raw and cooked food stored apart'),
      I('Hygiene', 'Staff in clean uniform with hair covered'), I('Hygiene', 'Hand-wash stations with soap and paper', 0, 'BOH Kitchen-No water'), I('Hygiene', 'No signs of pests', 1, 'General-PHI concerns'), I('Hygiene', 'Kitchen drains flowing', 0, 'BOH Kitchen-Drain block')]],
    ['FIRE', 'Fire and safety', 'CHECKLIST', 'WEEKLY', [
      I('Fire', 'Fire extinguishers in date and in place', 1, 'General-Extinguisher expired'), I('Fire', 'Fire panel normal, no faults', 1, 'General-Fire panel not working'), I('Fire', 'Exit signs lit', 0, 'General-Signs damaged'),
      I('Safety', 'First-aid box stocked'), I('Safety', 'Generator test run done', 0, 'General-Generator not switching on'), I('Safety', 'Wet-floor signs available')]],
    ['AUDIT', 'Monthly store audit', 'AUDIT', 'MONTHLY', [
      I('Customer experience', 'Entrance clean and welcoming'), I('Customer experience', 'Shelves full, no gaps on key lines'), I('Customer experience', 'Promotions and price labels correct'), I('Customer experience', 'Checkout queues under 4 customers'),
      I('Food safety', 'Temperature records complete for the month', 1), I('Food safety', 'No expired products on shelf', 1), I('Food safety', 'Kitchen and bakery hygiene', 1),
      I('Safety and compliance', 'Fire checks completed every week', 1), I('Safety and compliance', 'Licences and certificates displayed and valid', 1), I('Safety and compliance', 'Scales certified and sealed', 1, 'Scales'),
      I('People', 'Staff in uniform with name badges'), I('People', 'Rosters and attendance up to date'),
      I('Assets', 'Equipment in good condition, faults reported', 0, 'General-Need service'), I('Assets', 'No unreported damage to building', 0, 'General-Walls damaged')]]
  ];
  const PERMS = [
    ['STORE_CHECKLIST_DO', 'Fill in store checklists', ['STORE_MGR', 'STORE_ADMIN', 'SAVEMOR_IR', 'OPS_MGR', 'REG_MGR', 'SYS_ADMIN']],
    ['STORE_AUDIT', 'Carry out and review store audits', ['REG_MGR', 'OPS_MGR', 'HOO', 'SYS_ADMIN']],
    ['STORE_CHECKLIST_MANAGE', 'Manage checklist and audit templates', ['OPS_MGR', 'HOO', 'SYS_ADMIN']]
  ];
  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) {
      d = base(d);
      safe(() => {
        ['checklistTemplates', 'checklistRuns'].forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
        PERMS.forEach(([c, n, roles]) => { X.ensurePermission(d, c, n, 'Store operations'); roles.forEach(r => X.grantPermission(d, r, c)); });
        d.settings.seeds = d.settings.seeds || {};
        if (d.settings.seeds.storeops1) return;
        TEMPLATES.forEach(([code, name, kind, frequency, items], i) => {
          if (d.checklistTemplates.some(t => t.code === code)) return;
          d.checklistTemplates.push(Object.assign(mk('CLT', [[code, name, { kind, frequency }]])[0], { order: (i + 1) * 10, items: items.map((x, j) => Object.assign({ id: code + '-' + (j + 1) }, x)) }));
        });
        d.settings.seeds.storeops1 = today();
      });
      return d;
    };
  }

  /* ------------------------------------------------------------------ rules */
  const pad = n => String(n).padStart(2, '0');
  const isoWeek = dt => { const d = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate())); const day = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - day); const y = d.getUTCFullYear(); return y + '-W' + pad(Math.ceil(((d - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7)); };
  const periodOf = (freq, dt) => { dt = dt || new Date(); return freq === 'WEEKLY' ? isoWeek(dt) : freq === 'MONTHLY' ? dt.getFullYear() + '-' + pad(dt.getMonth() + 1) : dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate()); };
  const freqL = f => f === 'WEEKLY' ? 'this week' : f === 'MONTHLY' ? 'this month' : 'today';
  const templates = () => (DB.checklistTemplates || []).filter(t => t.status === 'ACTIVE').sort((a, b) => (a.order || 0) - (b.order || 0));
  const runs = () => DB.checklistRuns || [];
  const canDo = t => t && (t.kind === 'AUDIT' ? hasPermission('STORE_AUDIT') : (hasPermission('STORE_CHECKLIST_DO') || hasPermission('STORE_AUDIT')));
  const myStores = () => DB.locations.filter(l => l.status !== 'INACTIVE' && canAccessLocation(l.id) && !/head office|distribution/i.test(l.name + ' ' + (nm('locationTypes', l.locationTypeId) || ''))).sort((a, b) => String(a.name).localeCompare(b.name));
  const runFor = (tpl, loc, period) => runs().find(r => r.templateId === tpl.id && r.locationId === loc && r.period === period);
  const scoreOf = ans => { const v = Object.values(ans || {}); const p = v.filter(x => x.r === 'PASS').length, f = v.filter(x => x.r === 'FAIL').length; return p + f ? Math.round(p / (p + f) * 100) : 100; };
  const subIndex = () => { const m = {}; Q.active('ticketSubcategories', s => s.issueArea).forEach(s => { const c = byId('ticketCategories', s.categoryId); const l = s.issueArea === 'FM' && c ? (c.code === 'FMG_BH' ? c.name + ' ' + s.name : c.name + '-' + s.name) : s.name; m[l.toLowerCase()] = s; }); return m; };

  defAction('chk.save', p => ['PUT', '/api/v1/store-checklists/' + (p.id || 'new')], p => {
    const tpl = byId('checklistTemplates', p.templateId); if (!tpl) throw new Error('Checklist not found.');
    if (!canDo(tpl)) throw new Error(tpl.kind === 'AUDIT' ? 'Only auditors can carry out store audits.' : 'You cannot fill in store checklists.');
    if (!canAccessLocation(p.locationId)) throw new Error('This store is outside your access.');
    if (!Array.isArray(DB.checklistRuns)) DB.checklistRuns = [];
    const period = p.period || periodOf(tpl.frequency);
    let r = p.id ? byId('checklistRuns', p.id) : runFor(tpl, p.locationId, period);
    if (r && r.status === 'SUBMITTED') throw new Error('This checklist has already been submitted.');
    const answers = {};
    tpl.items.forEach(it => { const a = (p.answers || {})[it.id]; if (a && ['PASS', 'FAIL', 'NA'].includes(a.r)) answers[it.id] = { r: a.r, note: String(a.note || '').trim().slice(0, 500) }; });
    if (p.submit) {
      const miss = tpl.items.filter(it => !answers[it.id]);
      if (miss.length) throw new Error(`Answer every item before submitting (${miss.length} left).`);
      const noNote = tpl.items.filter(it => answers[it.id].r === 'FAIL' && !answers[it.id].note);
      if (noNote.length) throw new Error('Describe what is wrong for every failed item: ' + noNote.map(x => x.text).slice(0, 3).join('; '));
    }
    if (!r) { r = stamp({ id: uid('CHR'), runNo: hdNo('CHK'), templateId: tpl.id, kind: tpl.kind, locationId: p.locationId, period, frequency: tpl.frequency, status: 'DRAFT', startedBy: CU.id, startedAt: nowIso(), answers: {}, ticketIds: [] }, true); DB.checklistRuns.push(r); }
    r.answers = answers; r.score = scoreOf(answers);
    r.failed = tpl.items.filter(it => (answers[it.id] || {}).r === 'FAIL').length;
    r.criticalFailed = tpl.items.filter(it => it.critical && (answers[it.id] || {}).r === 'FAIL').length;
    if (p.submit) { r.status = 'SUBMITTED'; r.submittedBy = CU.id; r.submittedAt = nowIso(); audit('CHECKLIST_SUBMITTED', 'Checklist', r.id, `${tpl.name} – ${nm('locations', r.locationId)} ${period}: score ${r.score}%, ${r.failed} failed${r.criticalFailed ? ' (' + r.criticalFailed + ' critical)' : ''}`, r.locationId); }
    stamp(r);
    return r;
  }, true);
  defAction('chk.review', p => ['PUT', '/api/v1/store-checklists/' + p.id + '/review'], p => {
    AZ.require('STORE_AUDIT');
    const r = byId('checklistRuns', p.id); if (!r || r.status !== 'SUBMITTED') throw new Error('Only submitted checklists can be reviewed.');
    r.reviewNote = String(p.note || '').trim(); if (!r.reviewNote) throw new Error('Write a review note.');
    r.reviewedBy = CU.id; r.reviewedDate = nowIso(); stamp(r);
    audit('CHECKLIST_REVIEWED', 'Checklist', r.id, r.runNo + ': ' + r.reviewNote, r.locationId);
    return r;
  }, true);
  defAction('chk.template', p => ['PUT', '/api/v1/store-checklists/templates/' + (p.id || 'new')], p => {
    AZ.require('STORE_CHECKLIST_MANAGE');
    const name = String(p.name || '').trim(); if (name.length < 3) throw new Error('Give the checklist a name.');
    const items = String(p.items || '').split(/\r?\n/).map(l => l.split('|').map(x => x.trim())).filter(x => x.join('').length)
      .map(([section, text, crit, issue]) => { if (!text) throw new Error('Each line needs: section | item | critical (yes/no) | issue type.'); return { section: section || 'General', text, critical: /^(y|yes|1|critical)$/i.test(crit || ''), issue: issue || '' }; });
    if (!items.length) throw new Error('Add at least one item.');
    let t = p.id && byId('checklistTemplates', p.id);
    if (!t) { const code = 'C' + Date.now().toString(36).toUpperCase(); t = Object.assign(mk('CLT', [[code, name, {}]])[0], { createdBy: CU.id, createdDate: nowIso() }); DB.checklistTemplates.push(t); }
    const keep = {}; (t.items || []).forEach(it => { keep[it.text.toLowerCase()] = it.id; });
    Object.assign(t, { name, kind: p.kind === 'AUDIT' ? 'AUDIT' : 'CHECKLIST', frequency: ['DAILY', 'WEEKLY', 'MONTHLY'].includes(p.frequency) ? p.frequency : 'DAILY', status: p.active === false ? 'INACTIVE' : 'ACTIVE',
      items: items.map((x, j) => Object.assign({ id: keep[x.text.toLowerCase()] || t.code + '-' + Date.now().toString(36) + j }, x)) });
    stamp(t); audit('CONFIG_UPDATED', 'checklistTemplates', t.id, 'Checklist template saved: ' + name);
    return t;
  }, true);

  // a failed item raises a ticket (prefilled), and the ticket is linked back to the checklist
  let LINK = null;
  window.chkRaise = (runId, itemId) => {
    const r = byId('checklistRuns', runId), tpl = r && byId('checklistTemplates', r.templateId), it = tpl && tpl.items.find(x => x.id === itemId); if (!it) return;
    const s = it.issue ? subIndex()[it.issue.toLowerCase()] : null;
    const area = s ? s.issueArea : 'FM', type = Q.id('ticketTypes', area === 'IT' ? 'INC' : 'FM');
    const store = safe(() => storeReportLocations(CU.id), []).includes(r.locationId);
    HDF = { user: CU.id, kind: store ? 'STORE' : 'SELF', locationId: r.locationId, ticketTypeId: type, categoryId: s ? s.categoryId : '', subcategoryId: s ? s.id : '', areaPicked: true, issuePicked: !!s, assetNotFound: false, step: s ? 3 : 2,
      title: ('Checklist: ' + it.text).slice(0, 120), desc: `${it.text}\n\nFound during ${tpl.name} (${r.runNo}, ${r.period}) at ${nm('locations', r.locationId)}.\n${(r.answers[it.id] || {}).note || ''}`, chkRun: r.id };
    LINK = { runId: r.id, itemId };
    go('hd-report');
  };
  safe(() => {
    const a = ACTIONS['hd.createTicket']; if (!a || a.__chk) return;
    const local = a.local;
    a.local = function () {
      const t = local.apply(this, arguments);
      if (LINK && t && t.id) { const r = byId('checklistRuns', LINK.runId); if (r) { if (t.locationId !== r.locationId) { t.locationId = r.locationId; stamp(t); }   // the ticket belongs to the store that was checked
          r.ticketIds =(r.ticketIds || []).concat([{ itemId: LINK.itemId, ticketId: t.id }]); stamp(r); } LINK = null; }
      return t;
    };
    a.__chk = true;
  });

  /* ------------------------------------------------------------------ screens */
  MODULES.push({ k: 'store-checks', l: 'Checklists & Audits', i: 'check', p: ['STORE_CHECKLIST_DO', 'STORE_AUDIT', 'STORE_CHECKLIST_MANAGE'], g: G });
  if (typeof sortModules === 'function') sortModules();
  let DRAFT = null;   // the run being filled in: {id, templateId, locationId, period, answers}
  window.chkStart = (tid, loc) => { const tpl = byId('checklistTemplates', tid), period = periodOf(tpl.frequency), r = runFor(tpl, loc, period); DRAFT = { id: r && r.id, templateId: tid, locationId: loc, period, answers: JSON.parse(JSON.stringify((r && r.answers) || {})) }; go('store-checks', { tab: 'run', id: r && r.id || '' }); };
  window.chkOpen = id => { const r = byId('checklistRuns', id); DRAFT = { id, templateId: r.templateId, locationId: r.locationId, period: r.period, answers: JSON.parse(JSON.stringify(r.answers || {})) }; go('store-checks', { tab: 'run', id }); };
  window.chkSet = (itemId, v) => { const a = DRAFT.answers[itemId] = DRAFT.answers[itemId] || {}; a.r = v; const row = document.querySelector(`.ck-item[data-i="${CSS.escape(itemId)}"]`); if (row) { row.querySelectorAll('.ck-b').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v)); row.classList.toggle('fail', v === 'FAIL'); const n = row.querySelector('.ck-note'); if (n) n.hidden = v !== 'FAIL'; } chkCount(); };
  window.chkNote = (itemId, v) => { (DRAFT.answers[itemId] = DRAFT.answers[itemId] || {}).note = v; };
  const chkCount = () => { const tpl = byId('checklistTemplates', DRAFT.templateId), done = tpl.items.filter(i => (DRAFT.answers[i.id] || {}).r).length; const el = document.getElementById('ckCount'); if (el) el.textContent = `${done} of ${tpl.items.length} answered`; const bar = document.getElementById('ckBar'); if (bar) bar.style.width = Math.round(done / tpl.items.length * 100) + '%'; };
  window.chkSave = submit => {
    if (submit) { const tpl = byId('checklistTemplates', DRAFT.templateId); const bad = tpl.items.filter(i => (DRAFT.answers[i.id] || {}).r === 'FAIL' && !String((DRAFT.answers[i.id] || {}).note || '').trim());
      if (bad.length) {
        toast('Describe what is wrong for every failed item.', 'warn');
        setTimeout(() => bad.forEach(i => { const ta = document.querySelector(`.ck-item[data-i="${CSS.escape(i.id)}"] .ck-note`); if (ta && window.sparFieldError) sparFieldError(ta, 'Describe what is wrong, e.g. which unit and what you saw.'); }), 20);
        return;
      } }
    return run('chk.save', Object.assign({}, DRAFT, { submit }), submit ? 'Checklist submitted.' : 'Saved – you can continue later.', r => { if (r) { DRAFT.id = r.id; go('store-checks', { tab: 'run', id: r.id }); } });
  };
  window.chkLoc = v => { go('store-checks', Object.assign({}, ROUTE.p, { loc: v })); };
  window.chkTemplate = id => {
    const t = id ? byId('checklistTemplates', id) : null;
    const lines = t ? t.items.map(i => [i.section, i.text, i.critical ? 'yes' : '', i.issue].join(' | ')).join('\n') : 'Safety | Fire exits clear | yes | General-Door not opening\nEquipment | Tills start normally | yes | Desktop';
    formModal({ title: t ? 'Edit ' + t.name : 'New checklist', size: 'wide', fields: [
      { k: 'name', label: 'Name', req: 1, val: t ? t.name : '' },
      { k: 'kind', label: 'Type', type: 'select', req: 1, opts: [{ v: 'CHECKLIST', l: 'Checklist (store staff)' }, { v: 'AUDIT', l: 'Audit (scored, by auditors)' }], val: t ? t.kind : 'CHECKLIST' },
      { k: 'frequency', label: 'How often', type: 'select', req: 1, opts: [{ v: 'DAILY', l: 'Every day' }, { v: 'WEEKLY', l: 'Every week' }, { v: 'MONTHLY', l: 'Every month' }], val: t ? t.frequency : 'DAILY' },
      { k: 'items', label: 'Items – one per line: section | item | critical (yes/no) | issue type to raise if it fails', type: 'textarea', req: 1, full: 1, val: lines },
      { k: 'active', label: 'In use', type: 'bool', val: t ? t.status === 'ACTIVE' : true }],
      action: 'chk.template', build: v => Object.assign(v, { id: t && t.id }), msg: 'Checklist saved.' });
  };

  const statusChip = (tpl, loc) => {
    const r = runFor(tpl, loc, periodOf(tpl.frequency));
    if (r && r.status === 'SUBMITTED') return `${badge('Done ' + r.score + '%', r.criticalFailed ? 'red' : r.failed ? 'amber' : 'green')}`;
    if (r) return badge('In progress', 'blue');
    return badge('Due ' + freqL(tpl.frequency), 'amber');
  };
  // completion over the last N periods for one store and template
  function completion(tpl, loc, n) {
    const now = new Date(); let done = 0;
    const keys = [...Array(n)].map((_, i) => periodOf(tpl.frequency, tpl.frequency === 'MONTHLY' ? new Date(now.getFullYear(), now.getMonth() - i - 1, 15) : new Date(now.getTime() - (i + 1) * (tpl.frequency === 'WEEKLY' ? 7 : 1) * 864e5)));
    keys.forEach(k => { if (runs().some(r => r.templateId === tpl.id && r.locationId === loc && r.period === k && r.status === 'SUBMITTED')) done++; });
    return Math.round(done / n * 100);
  }
  window.SPAR_STOREOPS = {
    dueToday: () => { let due = 0, done = 0; myStores().forEach(l => templates().filter(t => t.frequency === 'DAILY' && t.kind === 'CHECKLIST').forEach(t => { due++; const r = runFor(t, l.id, periodOf('DAILY')); if (r && r.status === 'SUBMITTED') done++; })); return { due, done }; },
    criticalOpen: () => runs().filter(r => r.status === 'SUBMITTED' && r.criticalFailed && r.submittedAt >= new Date(Date.now() - 7 * 864e5).toISOString() && canAccessLocation(r.locationId)).length,
    auditAvg: () => { const a = runs().filter(r => r.kind === 'AUDIT' && r.status === 'SUBMITTED' && canAccessLocation(r.locationId)); return a.length ? Math.round(a.reduce((n, r) => n + r.score, 0) / a.length) : null; },
    storeCompliance: loc => { const ts = templates().filter(t => t.kind === 'CHECKLIST'); if (!ts.length) return null; return Math.round(ts.reduce((n, t) => n + completion(t, loc, t.frequency === 'DAILY' ? 7 : 4), 0) / ts.length); }
  };

  VIEWS['store-checks'] = function () {
    const tab = ROUTE.p.tab || 'today', stores = myStores();
    const tabs = [['today', 'To do'], ['history', 'History'], ['compliance', 'Store compliance']].concat(hasPermission('STORE_CHECKLIST_MANAGE') ? [['templates', 'Checklists']] : []);
    const head = pageHead('Checklists and audits', 'Daily, weekly and monthly store checks and audits. A failed item can raise a maintenance or IT ticket straight away.') +
      `<div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${tab === k}" onclick="go('store-checks',{tab:'${k}'})">${l}</button>`).join('')}</div>`;
    if (tab === 'run') return head + runView();
    if (tab === 'history') {
      const loc = ROUTE.p.loc || '';
      const list = runs().filter(r => canAccessLocation(r.locationId) && (!loc || r.locationId === loc)).sort((a, b) => String(b.startedAt).localeCompare(a.startedAt)).slice(0, 500);
      return head + `<div class="panel"><div class="pb"><select class="inp" style="max-width:300px" onchange="chkLoc(this.value)" aria-label="Store"><option value="">All my stores</option>${stores.map(l => `<option value="${l.id}" ${loc === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>${table([
        { h: 'Checklist', f: r => `<b>${esc(Q.nm('checklistTemplates', r.templateId))}</b><div class="small muted">${esc(r.runNo)} · ${esc(r.period)}</div>` },
        { h: 'Store', f: r => esc(nm('locations', r.locationId)) },
        { h: 'Result', f: r => r.status === 'SUBMITTED' ? badge(r.score + '%', r.criticalFailed ? 'red' : r.failed ? 'amber' : 'green') + (r.failed ? `<div class="small">${r.failed} failed${r.criticalFailed ? ', ' + r.criticalFailed + ' critical' : ''}</div>` : '') : badge('In progress', 'blue') },
        { h: 'By', f: r => esc(userName(r.submittedBy || r.startedBy)) + `<div class="small muted">${fdt(r.submittedAt || r.startedAt)}</div>` },
        { h: 'Tickets', num: 1, f: r => (r.ticketIds || []).length },
        { h: '', f: r => `<button class="btn sm" onclick="chkOpen('${r.id}')">${r.status === 'SUBMITTED' ? 'View' : 'Continue'}</button>` }], list, { empty: 'No checklists yet.' })}</div>`;
    }
    if (tab === 'compliance') {
      const ts = templates();
      const rows = stores.map(l => ({ l, cells: ts.map(t => t.kind === 'AUDIT' ? (runs().filter(r => r.templateId === t.id && r.locationId === l.id && r.status === 'SUBMITTED').sort((a, b) => String(b.period).localeCompare(a.period))[0] || null) : completion(t, l.id, t.frequency === 'DAILY' ? 7 : t.frequency === 'WEEKLY' ? 4 : 3)), overall: SPAR_STOREOPS.storeCompliance(l.id) }));
      const tone = v => v == null ? '' : v >= 90 ? 'green' : v >= 70 ? 'amber' : 'red';
      const k = SPAR_STOREOPS.dueToday(), crit = SPAR_STOREOPS.criticalOpen(), avg = SPAR_STOREOPS.auditAvg();
      return head + `<div class="cards"><div class="card"><div class="n">${k.done}/${k.due}</div><div class="l">Daily checklists done today</div></div><div class="card ${crit ? 'warn' : ''}"><div class="n">${crit}</div><div class="l">Checklists with critical failures (7 days)</div></div><div class="card"><div class="n">${avg == null ? '—' : avg + '%'}</div><div class="l">Average audit score</div></div></div>
        <div class="panel"><h3>Completion by store <span class="small muted">daily: last 7 days · weekly: last 4 weeks · monthly: last 3 months (current period not counted)</span></h3><div class="tbl-wrap"><table class="t"><thead><tr><th>Store</th>${ts.map(t => `<th>${esc(t.name)}</th>`).join('')}<th>Overall</th></tr></thead><tbody>
        ${rows.map(r => `<tr><td><b>${esc(r.l.name)}</b></td>${r.cells.map((c, i) => `<td>${ts[i].kind === 'AUDIT' ? (c ? badge(c.score + '%', tone(c.score)) + `<div class="small muted">${esc(c.period)}</div>` : '<span class="muted small">No audit yet</span>') : badge(c + '%', tone(c))}</td>`).join('')}<td>${r.overall == null ? '—' : badge(r.overall + '%', tone(r.overall))}</td></tr>`).join('')}</tbody></table></div></div>`;
    }
    if (tab === 'templates') {
      return head + `<div class="panel"><div class="pb"><button class="btn pri" onclick="chkTemplate()">${ic('plus')}New checklist</button></div>${table([
        { h: 'Checklist', f: t => `<b>${esc(t.name)}</b>` }, { h: 'Type', f: t => t.kind === 'AUDIT' ? 'Audit (scored)' : 'Checklist' }, { h: 'How often', f: t => ({ DAILY: 'Every day', WEEKLY: 'Every week', MONTHLY: 'Every month' })[t.frequency] },
        { h: 'Items', num: 1, f: t => (t.items || []).length }, { h: 'Critical', num: 1, f: t => (t.items || []).filter(i => i.critical).length }, { h: 'Status', f: t => badge(t.status === 'ACTIVE' ? 'In use' : 'Not used', t.status === 'ACTIVE' ? 'green' : '') },
        { h: '', f: t => `<button class="btn sm" onclick="chkTemplate('${t.id}')">Edit</button>` }], (DB.checklistTemplates || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0)))}</div>`;
    }
    // to do
    const loc = ROUTE.p.loc && stores.some(s => s.id === ROUTE.p.loc) ? ROUTE.p.loc : (stores[0] || {}).id;
    if (!loc) return head + '<div class="empty">You are not tagged to any store.</div>';
    const ts = templates().filter(canDo);
    return head + (stores.length > 1 ? `<div class="panel"><div class="pb"><label class="f" for="ckLoc">Store</label><select class="inp" id="ckLoc" style="max-width:320px" onchange="chkLoc(this.value)">${stores.map(l => `<option value="${l.id}" ${loc === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div></div>` : `<p class="small muted">${esc(nm('locations', loc))}</p>`) +
      `<div class="ck-cards">${ts.map(t => { const r = runFor(t, loc, periodOf(t.frequency));
        return `<div class="ck-card"><div><b>${esc(t.name)}</b><div class="small muted">${t.kind === 'AUDIT' ? 'Audit' : 'Checklist'} · ${esc(({ DAILY: 'every day', WEEKLY: 'every week', MONTHLY: 'every month' })[t.frequency])} · ${(t.items || []).length} items</div></div>
          <div>${statusChip(t, loc)}</div><button class="btn ${r && r.status === 'SUBMITTED' ? '' : 'pri'}" onclick="${r && r.status === 'SUBMITTED' ? `chkOpen('${r.id}')` : `chkStart('${t.id}','${loc}')`}">${r && r.status === 'SUBMITTED' ? 'View' : r ? 'Continue' : 'Start'}</button></div>`; }).join('') || '<div class="empty">No checklists are set up for you.</div>'}</div>`;
  };
  function runView() {
    const saved = ROUTE.p.id ? byId('checklistRuns', ROUTE.p.id) : null;
    if (saved && (!DRAFT || DRAFT.id !== saved.id)) DRAFT = { id: saved.id, templateId: saved.templateId, locationId: saved.locationId, period: saved.period, answers: JSON.parse(JSON.stringify(saved.answers || {})) };
    if (!DRAFT) return '<div class="empty">Choose a checklist on the To do tab.</div>';
    const tpl = byId('checklistTemplates', DRAFT.templateId), done = saved && saved.status === 'SUBMITTED';
    const secs = [...new Set(tpl.items.map(i => i.section))];
    const n = tpl.items.filter(i => (DRAFT.answers[i.id] || {}).r).length;
    const linked = itemId => ((saved && saved.ticketIds) || []).filter(x => x.itemId === itemId).map(x => Q.get('helpdeskTickets', x.ticketId)).filter(Boolean);
    return `<div class="panel"><div class="pb"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><div><b style="font-size:17px">${esc(tpl.name)}</b><div class="small muted">${esc(nm('locations', DRAFT.locationId))} · ${esc(DRAFT.period)}${saved ? ' · ' + esc(saved.runNo) : ''}</div></div>
      ${done ? `<div>${badge('Submitted · score ' + saved.score + '%', saved.criticalFailed ? 'red' : saved.failed ? 'amber' : 'green')}<div class="small muted">by ${esc(userName(saved.submittedBy))} ${fdt(saved.submittedAt)}</div></div>` : `<span class="small" id="ckCount">${n} of ${tpl.items.length} answered</span>`}</div>
      ${done ? '' : `<div class="gc-bar ck-bar"><i id="ckBar" style="width:${Math.round(n / tpl.items.length * 100)}%"></i></div>`}</div></div>
      ${secs.map(sec => `<div class="panel"><h3>${esc(sec)}</h3><div class="pb ck-list">${tpl.items.filter(i => i.section === sec).map(i => { const a = DRAFT.answers[i.id] || {};
        return `<div class="ck-item ${a.r === 'FAIL' ? 'fail' : ''}" data-i="${esc(i.id)}"><div class="ck-t">${esc(i.text)}${i.critical ? ' <span class="badge b-red">Critical</span>' : ''}</div>
          ${done ? `<div>${badge(a.r === 'PASS' ? 'Pass' : a.r === 'FAIL' ? 'Fail' : 'N/A', a.r === 'PASS' ? 'green' : a.r === 'FAIL' ? 'red' : '')}${a.note ? `<div class="small">${esc(a.note)}</div>` : ''}
            ${a.r === 'FAIL' ? (linked(i.id).length ? '<div class="small">Ticket: ' + linked(i.id).map(t => `<button class="btn link small" onclick="go('hd-ticket',{id:'${t.id}'})">${esc(t.ticketNo)}</button>`).join(' ') + '</div>' : `<button class="btn sm pri" onclick="chkRaise('${saved.id}','${esc(i.id)}')">Raise ticket</button>`) : ''}</div>`
          : `<div class="ck-btns" role="group" aria-label="${esc(i.text)}">${[['PASS', 'Pass'], ['FAIL', 'Fail'], ['NA', 'N/A']].map(([v, l]) => `<button type="button" class="ck-b ${v}" data-v="${v}" aria-pressed="${a.r === v}" onclick="chkSet('${esc(i.id)}','${v}')">${l}</button>`).join('')}</div>
            <textarea class="inp ck-note" placeholder="What is wrong? (required for a failed item)" ${a.r === 'FAIL' ? '' : 'hidden'} oninput="chkNote('${esc(i.id)}',this.value)">${esc(a.note || '')}</textarea>`}</div>`; }).join('')}</div></div>`).join('')}
      ${done ? (hasPermission('STORE_AUDIT') ? `<div class="panel"><h3>Review</h3><div class="pb">${saved.reviewNote ? `<p style="margin:0">${esc(saved.reviewNote)}</p><div class="small muted">${esc(userName(saved.reviewedBy))} ${fdt(saved.reviewedDate)}</div>` : `<textarea class="inp" id="ckRev" placeholder="Review note"></textarea><div style="margin-top:8px"><button class="btn" onclick="run('chk.review',{id:'${saved.id}',note:document.getElementById('ckRev').value},'Review saved.')">Save review</button></div>`}</div></div>` : '')
      : `<div class="ck-actions"><button class="btn" onclick="chkSave(false)">Save and continue later</button><button class="btn pri" onclick="chkSave(true)">Submit checklist</button></div>`}`;
  }

  const css = document.createElement('style');
  css.textContent = `.ck-cards{display:grid;gap:10px}.ck-card{display:grid;grid-template-columns:1fr auto auto;gap:12px;align-items:center;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px}
  .ck-list{display:flex;flex-direction:column;gap:10px}.ck-item{display:grid;grid-template-columns:1fr auto;gap:8px 14px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line)}.ck-item:last-child{border-bottom:0}
  .ck-item.fail .ck-t{color:var(--red,#C62828);font-weight:600}.ck-note{grid-column:1/-1}
  .ck-btns{display:flex;gap:6px}.ck-b{min-width:64px;min-height:44px;border-radius:10px;border:1.5px solid var(--line);background:var(--panel);color:inherit;font:inherit;font-weight:700;cursor:pointer}
  .ck-b.PASS[aria-pressed="true"]{background:var(--green);border-color:var(--green);color:#fff}.ck-b.FAIL[aria-pressed="true"]{background:var(--red,#C62828);border-color:var(--red,#C62828);color:#fff}.ck-b.NA[aria-pressed="true"]{background:var(--muted);border-color:var(--muted);color:#fff}
  .ck-actions{position:sticky;bottom:0;display:flex;gap:10px;justify-content:flex-end;padding:12px 0;background:linear-gradient(transparent,var(--bg) 30%)}
  .gc-bar.ck-bar{height:8px;border-radius:6px;background:var(--line);overflow:hidden;margin-top:10px}.gc-bar.ck-bar i{display:block;height:100%;background:var(--green)}
  @media (max-width:760px){.ck-item{grid-template-columns:1fr}.ck-btns{width:100%}.ck-b{flex:1}.ck-card{grid-template-columns:1fr auto}.ck-card .btn{grid-column:1/-1}.ck-actions{bottom:60px}}`;
  document.head.appendChild(css);
})();
