/* SPAR Workplace - Customer Care (CRM): customer complaints and feedback.
   - Customers scan the store's QR poster -> feedback.html (no sign-in): compliment, suggestion or complaint, star rating,
     message, optional name and contact with consent -> stored by the server (POST api/public/feedback), store managers notified
   - Staff log complaints received by phone, in store, by e-mail or social media
   - Inbox, Complaints, Feedback, Insights (ratings by store, categories, month) and printable QR posters per store
   - A complaint can raise a store-maintenance or IT ticket
   Also: store maintenance tickets go to the Development department (support group SG-FM).
   Server: Program.cs public endpoints, AccessRules (customerFeedback), ScopeFilter.CrmView. Loaded after spar-facility.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || typeof defAction !== 'function') return;
  const X = window.SPARX || {};
  const safe = (fn, d) => { try { return fn(); } catch (e) { console.error('[spar-crm]', e); return d; } };
  const list = k => (DB && Array.isArray(DB[k])) ? DB[k] : (DB[k] = []);
  const recs = () => list('customerFeedback');

  const PERMS = [
    ['CRM_VIEW', 'See customer complaints and feedback of own stores', ['STORE_MGR', 'OPS_MGR', 'HOO', 'REG_MGR', 'ADMIN_OFF', 'SYS_ADMIN']],
    ['CRM_MANAGE', 'Record and work on customer complaints and feedback', ['STORE_MGR', 'OPS_MGR', 'HOO', 'REG_MGR', 'SYS_ADMIN']],
  ];
  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) {
      d = base(d);
      safe(() => {
        PERMS.forEach(([c, n, roles]) => { X.ensurePermission(d, c, n, 'Customer care'); roles.forEach(r => X.grantPermission(d, r, c)); });
        if (!Array.isArray(d.customerFeedback)) d.customerFeedback = [];
        d.settings.seeds = d.settings.seeds || {};
        if (!d.settings.seeds.devMaint1) {
          // store maintenance is handled by the Development department; IT keeps its own groups
          const g = d.supportGroups.find(x => x.code === 'FM'); if (g) { g.name = 'Development – general maintenance'; g.description = 'Development department: AC, refrigeration, kitchen, building, power, fire safety and store equipment'; }
          d.settings.seeds.devMaint1 = today();
        }
      });
      return d;
    };
  }
  if (typeof NAV_ORDER !== 'undefined' && !NAV_ORDER.includes('Customer care')) { const i = NAV_ORDER.indexOf('Helpdesk'); NAV_ORDER.splice(i >= 0 ? i : NAV_ORDER.length, 0, 'Customer care'); }
  if (typeof IC !== 'undefined') IC.crm = IC.crm || '<path d="M4 5h16v11H9l-5 4z"/><path d="M9 10.5c.8 1 1.8 1.5 3 1.5s2.2-.5 3-1.5"/>';
  MODULES.push({ k: 'crm', l: 'Complaints & Feedback', i: 'crm', p: ['CRM_VIEW', 'CRM_MANAGE'], g: 'Customer care' });
  if (typeof sortModules === 'function') sortModules();
  window.SPAR_EXTRA_EVENTS = (window.SPAR_EXTRA_EVENTS || []).concat([['CRM_NEW', 'New customer complaint or feedback']]);

  const KIND = { COMPLAINT: ['Complaint', 'red', '😟'], SUGGESTION: ['Suggestion', 'blue', '💡'], COMPLIMENT: ['Compliment', 'green', '😊'] };
  const CAT = { PRICE: 'Price or price label', PRODUCT: 'Product quality', FOOD: 'Food or bakery', SERVICE: 'Customer service / checkout', STAFF: 'Staff behaviour', CLEAN: 'Cleanliness', AMBIENT: 'Store comfort', OTHER: 'Other' };
  const ST = { NEW: ['New', 'amber'], IN_PROGRESS: ['In progress', 'blue'], RESOLVED: ['Resolved', 'green'], CLOSED: ['Closed', ''] };
  const SRC = { QR: 'QR form', PHONE: 'Phone', INSTORE: 'In store', EMAIL: 'E-mail', SOCIAL: 'Social media' };
  const kBadge = k => badge((KIND[k] || [k])[0], (KIND[k] || [, ''])[1]);
  const stars = n => n ? '<span style="color:var(--amber);letter-spacing:1px">' + '★'.repeat(n) + '</span><span style="color:var(--line)">' + '★'.repeat(5 - n) + '</span>' : '<span class="muted">—</span>';
  const vis = () => recs().filter(r => canAccessLocation(r.locationId));
  // customers scan from their own phones (mobile data), so the posters use the public address when one is set
  const publicBase = () => String((DB.settings && DB.settings.publicBaseUrl) || '').trim().replace(/\/+$/, '');
  const feedbackUrl = loc => (publicBase() || (location.origin + location.pathname.replace(/\/[^/]*$/, ''))) + '/feedback.html?s=' + encodeURIComponent(loc);
  defAction('crm.publicUrl', () => ['PUT', '/api/v1/settings/public-url'], p => {
    AZ.require('CONFIG_EDIT_ALL'); const v = String(p.publicBaseUrl || '').trim();
    if (v && !/^https:\/\/[^\s/]+(\/[^\s]*)?$/i.test(v)) throw new Error('Enter the public address starting with https://');
    DB.settings.publicBaseUrl = v; AuditService.log('CONFIG_UPDATED', 'Settings', 'publicBaseUrl', v); return DB.settings;
  }, false);
  window.crmPublicUrl = () => formModal({ title: 'Public address for the customer form', intro: '<p class="small muted" style="margin-top:0">Customers scan the poster on their own phones, usually on mobile data, so the form must be reachable from the internet over https – for example through the Cloudflare tunnel. Enter that address; the posters are printed with it.</p>', fields: [T('publicBaseUrl', 'Public address (https://…)', { val: publicBase() })], action: 'crm.publicUrl', build: v => v, msg: 'Saved. Reprint the posters.' });

  /* ------------------------------------------------------------ actions */
  defAction('crm.log', () => ['POST', '/api/v1/customer-feedback'], p => {
    AZ.require('CRM_MANAGE');
    if (!p.locationId || !canAccessLocation(p.locationId)) throw new Error('Choose the store.');
    if (!KIND[p.kind]) throw new Error('Choose complaint, suggestion or compliment.');
    if (String(p.message || '').trim().length < 3) throw new Error('Write what the customer said.');
    if (p.contact && !p.consent) throw new Error('Record that the customer agreed to be contacted, or leave the contact empty.');
    const r = stamp({ id: uid('CFB'), refNo: 'CF-' + today().slice(2).replace(/-/g, '') + '-' + String(Math.floor(1000 + Math.random() * 9000)), locationId: p.locationId, kind: p.kind, category: p.kind === 'COMPLAINT' ? (p.category || 'OTHER') : '', rating: Number(p.rating) || 0, message: String(p.message).trim().slice(0, 1000), customerName: String(p.customerName || '').trim().slice(0, 80), contact: p.consent ? String(p.contact || '').trim().slice(0, 80) : '', consent: !!p.consent, source: 'STAFF', channel: p.channel || 'PHONE', status: 'NEW', createdAt: nowIso(), log: [{ at: nowIso(), by: CU.id, action: 'Recorded by staff (' + (SRC[p.channel] || p.channel) + ')' }] }, true);
    recs().push(r); AuditService.log('CRM_RECORDED', 'CustomerFeedback', r.id, r.refNo + ' ' + r.kind, r.locationId);
    return r;
  }, false);
  defAction('crm.update', p => ['PATCH', '/api/v1/customer-feedback/' + p.id], p => {
    AZ.require('CRM_MANAGE');
    const r = recs().find(x => x.id === p.id); if (!r) throw new Error('Not found.');
    if (p.status && !ST[p.status]) throw new Error('Unknown status.');
    if (p.status === 'RESOLVED' && !String(p.note || '').trim()) throw new Error('Write what was done for the customer.');
    const was = r.status;
    if (p.status) r.status = p.status;
    if (p.assignedTo !== undefined) r.assignedTo = p.assignedTo;
    if (p.contacted !== undefined) r.contacted = !!p.contacted;
    if (p.status === 'RESOLVED') { r.resolution = String(p.note).trim(); r.resolvedAt = nowIso(); r.resolvedBy = CU.id; }
    if (p.ticketId) r.ticketId = p.ticketId;
    (r.log = r.log || []).push({ at: nowIso(), by: CU.id, action: p.status && p.status !== was ? (ST[p.status] || [p.status])[0] : 'Note', note: p.note || '' });
    stamp(r); AuditService.log('CRM_UPDATED', 'CustomerFeedback', r.id, `${r.refNo} ${was}→${r.status}${p.note ? ': ' + p.note : ''}`, r.locationId);
    return r;
  }, false);

  /* ------------------------------------------------------------ forms */
  window.crmLog = () => formModal({ title: 'Record a customer complaint or feedback', fields: [
    S_('locationId', 'Store', activeList('locations').filter(l => canAccessLocation(l.id)).map(l => ({ v: l.id, l: l.name })), { req: 1 }),
    S_('kind', 'Type', Object.entries(KIND).map(([v, k]) => ({ v, l: k[0] })), { req: 1, val: 'COMPLAINT' }),
    S_('channel', 'Received by', Object.entries(SRC).filter(([k]) => k !== 'QR').map(([v, l]) => ({ v, l })), { val: 'PHONE' }),
    S_('category', 'About (complaints)', [{ v: '', l: '—' }].concat(Object.entries(CAT).map(([v, l]) => ({ v, l })))),
    S_('rating', 'Rating', [{ v: '', l: '—' }, ...[5, 4, 3, 2, 1].map(n => ({ v: String(n), l: '★'.repeat(n) }))]),
    TA_('message', 'What the customer said', { req: 1 }), T('customerName', 'Customer name'), T('contact', 'Phone or e-mail'), B('consent', 'The customer agreed to be contacted about this')],
    action: 'crm.log', build: v => v, msg: r => r.refNo + ' recorded.' });
  window.crmView = function (id) {
    const r = recs().find(x => x.id === id); if (!r) return;
    const can = hasPermission('CRM_MANAGE'), btns = [{ label: 'Close' }];
    const step = (status, label, cls, needNote) => btns.push({ label, cls, onClick: () => { setTimeout(() => needNote ? formModal({ title: label + ' – ' + r.refNo, fields: [TA_('note', needNote, { req: status === 'RESOLVED' }), ...(status === 'RESOLVED' && r.contact ? [B('contacted', 'The customer was contacted')] : [])], action: 'crm.update', build: v => Object.assign(v, { id, status }), msg: 'Saved.' }) : run('crm.update', { id, status }, 'Saved.'), 0); } });
    if (can) {
      if (r.status === 'NEW') step('IN_PROGRESS', 'Start working on it', 'pri');
      if (['NEW', 'IN_PROGRESS'].includes(r.status)) { step('', 'Add note', '', 'Note'); step('RESOLVED', 'Resolve', 'pri', 'What was done for the customer'); }
      if (r.status === 'RESOLVED') step('CLOSED', 'Close', '');
      if (r.kind === 'COMPLAINT' && !r.ticketId && (hasPermission('HELPDESK_REPORT_STORE') || hasPermission('HELPDESK_REPORT_SELF'))) btns.splice(1, 0, { label: 'Raise a ticket', onClick: () => { setTimeout(() => crmTicket(id), 0); } });
    }
    openModal(r.refNo + ' – ' + (KIND[r.kind] || [r.kind])[0], `<div class="grid2"><dl class="kv"><dt>Store</dt><dd>${esc(nm('locations', r.locationId))}</dd><dt>Type</dt><dd>${kBadge(r.kind)}${r.category ? ' · ' + esc(CAT[r.category] || r.category) : ''}</dd><dt>Rating</dt><dd>${stars(r.rating)}</dd><dt>Received</dt><dd>${fdt(r.createdAt)} · ${esc(SRC[r.source === 'QR' ? 'QR' : r.channel] || r.source)}</dd></dl>
      <dl class="kv"><dt>Status</dt><dd>${badge(...(ST[r.status] || [r.status]))}</dd><dt>Customer</dt><dd>${esc(r.customerName || '—')}</dd><dt>Contact</dt><dd>${r.contact ? esc(r.contact) + (r.consent ? ' ' + badge('may contact', 'green') : '') : '<span class="muted">not given</span>'}</dd>${r.ticketId ? `<dt>Ticket</dt><dd><a href="#" onclick="event.preventDefault();document.querySelectorAll('.overlay').forEach(o=>closeModal(o.id));go('hd-ticket',{id:'${r.ticketId}'})">${esc((Q.get('helpdeskTickets', r.ticketId) || {}).ticketNo || 'open')}</a></dd>` : ''}</dl></div>
      <div style="padding:12px 14px;border-radius:12px;background:var(--row);margin:10px 0;white-space:pre-wrap">${esc(r.message)}</div>${r.resolution ? `<p><b>Resolution.</b> ${esc(r.resolution)}</p>` : ''}
      <h4>History</h4>${table([{ h: 'When', f: x => fdt(x.at) }, { h: 'What', f: x => esc(x.action) + (x.note ? `<div class="small muted">${esc(x.note)}</div>` : '') }, { h: 'By', f: x => esc(userName(x.by) || 'Customer') }], (r.log || []).slice().reverse(), { noTools: 1, empty: 'Received from the QR form.' })}`, btns, 'wide');
  };
  window.crmTicket = function (id) {
    const r = recs().find(x => x.id === id); if (!r) return;
    const fmType = Q.list('ticketTypes').find(t => t.code === (['AMBIENT', 'CLEAN'].includes(r.category) ? 'FM' : 'CC'));
    HDF = { user: CU.id, kind: safe(() => storeReportLocations(CU.id), []).includes(r.locationId) ? 'STORE' : 'SELF', locationId: r.locationId, ticketTypeId: fmType ? fmType.id : Q.id('ticketTypes', 'INC'), categoryId: '', title: 'Customer ' + (KIND[r.kind] || [''])[0].toLowerCase() + ' ' + r.refNo + (r.category ? ' – ' + (CAT[r.category] || '') : ''), desc: r.message, step: 2, crmId: r.id };
    go('hd-report');
  };
  // after the ticket is raised from a complaint, link it back
  if (typeof submitIssue === 'function') {
    const baseSubmit = submitIssue;
    submitIssue = async function () {
      const crmId = HDF && HDF.crmId, before = new Set(Q.list('helpdeskTickets').map(t => t.id));
      const res = await baseSubmit.apply(this, arguments);
      safe(() => { if (!crmId) return; const t = Q.list('helpdeskTickets').find(x => !before.has(x.id) && x.reporterUserId === CU.id); if (t) run('crm.update', { id: crmId, ticketId: t.id, status: 'IN_PROGRESS', note: 'Ticket ' + t.ticketNo + ' raised' }); });
      return res;
    };
  }

  /* ------------------------------------------------------------ QR posters */
  window.crmPosters = function (locIds) {
    if (!window.SparQR) return toast('The QR generator is not loaded.', 'err');
    const locs = (locIds && locIds.length ? locIds : activeList('locations').filter(l => canAccessLocation(l.id)).map(l => l.id)).map(id => Q.get('locations', id) || byId('locations', id)).filter(Boolean);
    const page = l => `<section class="pg"><img class="lg" src="img/spar-logo.png" alt="SPAR"><h1>Tell us how we did</h1><h2>අපගේ සේවය ගැන ඔබේ අදහස · எங்கள் சேவை பற்றி கூறுங்கள்</h2><div class="qr">${SparQR.svg(feedbackUrl(l.id), { size: 420 })}</div><p class="how">Scan with your phone camera · Compliment, suggestion or complaint · Less than a minute</p><p class="st">${esc(l.name)}</p></section>`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Feedback posters</title><style>@page{size:A4;margin:12mm}body{margin:0;font-family:"Segoe UI",Arial,sans-serif;color:#14251d}.pg{height:270mm;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;page-break-after:always;border:3px solid #1f9a74;border-radius:10mm}.lg{height:22mm}h1{font-size:40px;margin:10mm 0 2mm}h2{font-size:18px;font-weight:500;color:#3f5a4c;margin:0 0 8mm}.qr svg{width:110mm;height:110mm}.how{font-size:16px;margin:8mm 0 2mm}.st{font-size:22px;font-weight:700;color:#1f9a74}</style></head><body>${locs.map(page).join('')}</body></html>`;
    const fr = document.createElement('iframe'); fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(fr);
    const d = fr.contentDocument; d.open(); d.write(html); d.close(); setTimeout(() => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e) { toast(e.message, 'err'); } setTimeout(() => fr.remove(), 60000); }, 400);
  };

  /* ------------------------------------------------------------ the screen */
  VIEWS.crm = function () {
    if (ROUTE.p.id) setTimeout(() => crmView(ROUTE.p.id), 50);
    const t = ROUTE.p.t || 'inbox', all = vis(), can = hasPermission('CRM_MANAGE');
    const since = ROUTE.p.from || addDays(today(), -90), inP = r => String(r.createdAt).slice(0, 10) >= since;
    const tabs = [['inbox', 'Inbox', all.filter(r => ['NEW', 'IN_PROGRESS'].includes(r.status)).length], ['complaints', 'Complaints', all.filter(r => r.kind === 'COMPLAINT').length], ['feedback', 'Feedback', all.filter(r => r.kind !== 'COMPLAINT').length], ['insights', 'Insights'], ['posters', 'Store QR posters']];
    const head = pageHead('Complaints & feedback', 'Customer complaints, suggestions and compliments from the store QR posters and those taken by staff.', can ? `<button class="btn pri" onclick="crmLog()">${ic('plus')}Record complaint or feedback</button>` : '') +
      `<div class="tabs" role="tablist">${tabs.map(([k, l, n]) => `<button class="tab" role="tab" aria-selected="${k === t}" onclick="go('crm',{t:'${k}'})">${l}${n ? ' ' + badge(String(n), k === 'inbox' ? 'amber' : '') : ''}</button>`).join('')}</div>`;
    const cols = [{ h: 'Ref.', f: r => `<b class="mono">${esc(r.refNo)}</b><div class="small muted">${fdt(r.createdAt)}</div>` }, { h: 'Type', f: r => kBadge(r.kind) + (r.category ? `<div class="small muted">${esc(CAT[r.category] || r.category)}</div>` : '') }, { h: 'Store', f: r => esc(nm('locations', r.locationId)) },
      { h: 'Rating', f: r => stars(r.rating) }, { h: 'Message', f: r => `<span class="small">${esc(r.message.length > 140 ? r.message.slice(0, 140) + '…' : r.message)}</span>` }, { h: 'From', f: r => esc(r.source === 'QR' ? 'QR form' : SRC[r.channel] || 'Staff') }, { h: 'Status', f: r => badge(...(ST[r.status] || [r.status])) }];
    const tbl = rows => `<div class="panel">${table(cols, rows.sort((a, b) => String(b.createdAt).localeCompare(a.createdAt)), { onRow: r => `crmView('${r.id}')`, empty: 'Nothing here yet.' })}</div>`;
    if (t === 'inbox') return head + tbl(all.filter(r => ['NEW', 'IN_PROGRESS'].includes(r.status)));
    if (t === 'complaints') return head + tbl(all.filter(r => r.kind === 'COMPLAINT'));
    if (t === 'feedback') return head + tbl(all.filter(r => r.kind !== 'COMPLAINT'));
    if (t === 'posters') {
      const stores = activeList('locations').filter(l => canAccessLocation(l.id));
      return head + `<div class="panel"><div class="pb"><p style="margin-top:0">Print a poster for each store and place it near the exit and the checkouts. Customers scan it with the phone camera – no app or sign-in needed – and the message reaches the store's managers at once.</p>
        ${publicBase() ? `<p class="small">Posters use the public address <b class="mono">${esc(publicBase())}</b>.</p>` : `<div class="alert warn"><b>No public address set.</b> The posters would point to this office address, which customers' phones on mobile data cannot reach. Set the public https address first.</div>`}
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri" onclick="crmPosters()">Print posters for all ${stores.length} stores</button>${hasPermission('CONFIG_EDIT_ALL') ? `<button class="btn" onclick="crmPublicUrl()">${publicBase() ? 'Change' : 'Set'} public address</button>` : ''}</div></div>
        ${table([{ h: 'Store', f: l => `<b>${esc(l.name)}</b>` }, { h: 'Form link', f: l => `<span class="small mono">${esc(feedbackUrl(l.id))}</span>` }, { h: 'Messages (90 days)', num: 1, f: l => all.filter(r => r.locationId === l.id && inP(r)).length }, { h: '', f: l => `<button class="btn sm" onclick="event.stopPropagation();crmPosters(['${l.id}'])">Print poster</button> <a class="btn sm" href="${esc(feedbackUrl(l.id))}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Open form</a>` }], stores, { noTools: 1 })}</div>`;
    }
    // insights
    const rows = all.filter(inP), rated = rows.filter(r => r.rating);
    const byStore = {}; rows.forEach(r => { const k = r.locationId; const o = byStore[k] = byStore[k] || { store: nm('locations', k), n: 0, c: 0, s: 0, g: 0, sum: 0, rn: 0 }; o.n++; if (r.kind === 'COMPLAINT') o.c++; else if (r.kind === 'SUGGESTION') o.s++; else o.g++; if (r.rating) { o.sum += r.rating; o.rn++; } });
    const byCat = {}; rows.filter(r => r.kind === 'COMPLAINT').forEach(r => { const k = CAT[r.category] || 'Other'; byCat[k] = (byCat[k] || 0) + 1; });
    const months = {}; rows.forEach(r => { const m = String(r.createdAt).slice(0, 7); months[m] = (months[m] || 0) + 1; });
    const bar = (label, v, mx, c) => `<div style="display:flex;gap:8px;align-items:center;margin:5px 0"><span class="small" style="width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(label)}</span><div style="flex:1;background:var(--row);border-radius:4px"><div style="width:${Math.max(2, v / Math.max(1, mx) * 100)}%;height:14px;border-radius:4px;background:${c || 'var(--green)'}"></div></div><span class="small" style="width:40px;text-align:right">${v}</span></div>`;
    const avg = rated.length ? (rated.reduce((n, r) => n + r.rating, 0) / rated.length) : 0;
    const catMax = Math.max(0, ...Object.values(byCat)), mMax = Math.max(0, ...Object.values(months));
    return head + `<div class="panel"><div class="pb" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="small muted">Since</span><input class="inp" type="date" style="max-width:170px" value="${esc(since)}" onchange="go('crm',{t:'insights',from:this.value})"></div></div>
      <div class="cards"><div class="card"><div class="n">${rows.length}</div><div class="l">Messages</div></div><div class="card ${rows.filter(r => r.kind === 'COMPLAINT').length ? 'amber' : ''}"><div class="n">${rows.filter(r => r.kind === 'COMPLAINT').length}</div><div class="l">Complaints</div></div><div class="card"><div class="n">${rows.filter(r => r.kind === 'COMPLIMENT').length}</div><div class="l">Compliments</div></div><div class="card"><div class="n">${avg ? avg.toFixed(1) + ' ★' : '—'}</div><div class="l">Average rating (${rated.length} rated)</div></div><div class="card ${all.filter(r => r.status === 'NEW').length ? 'red' : ''}"><div class="n">${all.filter(r => r.status === 'NEW').length}</div><div class="l">Not yet opened</div></div></div>
      <div class="grid2"><div class="panel"><h3>Complaints by subject</h3><div class="pb">${Object.keys(byCat).length ? Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => bar(k, v, catMax, 'var(--red)')).join('') : '<span class="small muted">No complaints in this period.</span>'}</div></div>
        <div class="panel"><h3>Messages by month</h3><div class="pb">${Object.keys(months).length ? Object.entries(months).sort().map(([k, v]) => bar(k, v, mMax)).join('') : '<span class="small muted">No messages in this period.</span>'}</div></div></div>
      <div class="panel"><h3>By store</h3>${table([{ h: 'Store', f: o => `<b>${esc(o.store)}</b>` }, { h: 'Messages', num: 1, f: o => o.n }, { h: 'Complaints', num: 1, f: o => o.c }, { h: 'Suggestions', num: 1, f: o => o.s }, { h: 'Compliments', num: 1, f: o => o.g }, { h: 'Average rating', f: o => o.rn ? stars(Math.round(o.sum / o.rn)) + ` <span class="small muted">${(o.sum / o.rn).toFixed(1)}</span>` : '—' }], Object.values(byStore).sort((a, b) => b.c - a.c), { noTools: 1, empty: 'No messages in this period.' })}</div>`;
  };
})();
