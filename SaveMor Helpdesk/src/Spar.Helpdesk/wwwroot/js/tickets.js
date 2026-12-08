/* Ticket screens for every role: home, lists, new ticket (with smart assist), ticket workspace. */
'use strict';
async function catalogue(force) { if (!S.cat || force) S.cat = await api('GET', 'catalogue'); return S.cat; }
const svcIcon = s => ICONS[s.icon] ? s.icon : 'help';
function banners(cat) {
  return (cat.announcements || []).filter(a => !a.endsAt || asDate(a.endsAt) > new Date()).map(a => `<div class="banner ${esc(a.severity)}"><b>${esc({ OUTAGE: 'Service outage', DEGRADED: 'Service degraded', MAINTENANCE: 'Planned maintenance', INFO: 'Information' }[a.severity] || a.severity)}${a.service ? ' – ' + esc(a.service) : ''}:</b> <span>${esc(a.title)}${a.body ? ' – ' + esc(a.body) : ''}</span><span class="small muted" style="margin-left:auto">${fdt(a.startsAt)}${a.endsAt ? ' to ' + fdt(a.endsAt) : ''}</span></div>`).join('');
}

/* ---------------------------------------------------------------- home (by role) */
VIEW.home = async () => {
  if (S.me.isIr) return irHome();
  if (S.me.isVendor) return vendorHome();
  return sparHome();
};
async function irHome() {
  const [cat, list] = await Promise.all([catalogue(true), api('GET', 'tickets?view=open')]);
  const waiting = list.filter(t => t.status === 'PENDING_CUSTOMER' || (t.status === 'PENDING_APPROVAL' && S.me.role !== 'IR_STAFF'));
  const resolved = await api('GET', 'tickets?status=RESOLVED');
  return `${banners(cat)}<div class="hero"><img src="/api/brand/logo" alt=""><div><h2>Hello ${esc(S.me.user.name.split(' ')[0])}</h2><p>${esc(S.me.user.orgName)}${cat.sites.length ? ' · ' + esc(cat.sites.map(s => s.name).join(', ')) : ''}</p></div></div>
    <h3 style="margin:0 0 8px">Report a problem or request</h3>
    ${['SPAR', 'MYPOS'].map(p => { const sv = cat.services.filter(s => (s.provider || 'SPAR') === p); return sv.length ? `${cat.services.some(s => s.provider === 'MYPOS') ? `<h4 style="margin:4px 0 8px">${esc(provName(p))} support</h4>` : ''}<div class="tiles">${sv.map(s => `<a class="tile" href="#/new/${attr(s.code)}">${ic(svcIcon(s), 28)}<b>${esc(s.name)}</b><span>${esc(s.description || '')}</span></a>`).join('')}</div>` : ''; }).join('')}
    <div class="kpis"><a class="kpi" href="#/tickets?view=open"><span>Open tickets</span><b>${list.length}</b></a><a class="kpi" href="#/tickets?view=waiting"><span>Waiting for you</span><b style="color:${waiting.length + resolved.length ? 'var(--amber)' : 'inherit'}">${waiting.length + resolved.length}</b><small>reply, approve or confirm</small></a>
      <a class="kpi" href="#/kb"><span>Self-help</span><b>${ic('help', 22)}</b><small>quick fixes</small></a></div>
    ${waiting.length + resolved.length ? `<div class="panel"><h3>Needs your action</h3>${ticketTable(waiting.concat(resolved), true)}</div>` : ''}
    <div class="panel"><h3>Open tickets <a class="btn sm" href="#/tickets">All tickets</a></h3>${ticketTable(list, true)}</div>`;
}
function ticketTable(rows, ir, opts) {
  opts = opts || {};
  const cols = [{ h: 'Ticket', f: t => `<b>${esc(t.number)}</b>${t.isMajor ? ' <span class="badge b-red">MAJOR</span>' : ''}<div class="small muted">${fdt(t.createdAt)}</div>`, v: t => t.number },
    { h: 'Problem', f: t => `<span data-no-i18n>${esc(t.title)}</span><div class="small muted">${esc(t.service)}${t.requestType ? ' › ' + esc(t.requestType) : ''}</div>`, v: t => t.title }];
  if (!ir || S.me.role === 'IR_OWNER') cols.push({ h: 'Store', f: t => esc(t.site || '') + (ir ? '' : `<div class="small muted">${esc(t.org)}</div>`), v: t => t.site || '' });
  cols.push({ h: 'Support', f: t => esc(provName(t.provider)), v: t => provName(t.provider) });
  cols.push({ h: 'Priority', f: t => prio(t.priority), v: t => t.priority }, { h: 'Status', f: t => statusBadge(t.status) + (ir ? '' : ' ' + vstatus(t.vendorStatus)), v: t => t.status });
  if (!ir) cols.push({ h: S.me.isVendor ? 'Vendor due' : 'Due', f: t => S.me.isVendor ? dueBadge(t.vendorDue) : dueBadge(t.due) + (t.vendorDue ? `<div class="small muted">vendor ${dueBadge(t.vendorDue)}</div>` : ''), v: t => (S.me.isVendor ? t.vendorDue : t.due) || '9' });
  if (!ir && !S.me.isVendor) cols.push({ h: 'Assigned', f: t => esc(t.assignee || t.team || '—'), v: t => t.assignee || t.team || '' });
  cols.push({ h: 'Updated', f: t => `<span class="small">${fdt(t.updatedAt)}</span>`, v: t => t.updatedAt });
  return table(cols, rows, { href: t => '#/ticket/' + t.id, empty: opts.empty || 'No tickets.', noTools: opts.noTools });
}

/* ---------------------------------------------------------------- lists */
VIEW.tickets = async r => {
  const q = r.q; const m = S.me;
  const views = m.isIr ? [['open', 'Open'], ['waiting', 'Waiting for you'], ['closed', 'Closed'], ['all', 'All']]
    : m.isVendor ? [['vendor', 'Our queue'], ['mine', 'Mine'], ['breaching', 'Breaching soon'], ['closed', 'Done'], ['all', 'All']]
      : [['open', 'All open'], ['unassigned', 'Unassigned'], ['mine', 'Mine'], ['team', 'My teams'], ['vendor', 'With vendor'], ['breaching', 'Breaching soon'], ['major', 'Major incidents'], ['closed', 'Closed'], ['all', 'All']];
  const view = q.view || views[0][0];
  const cat = await catalogue();
  const params = Object.assign({}, q, { view: view === 'all' ? '' : view });
  const rows = await api('GET', 'tickets?' + qs(params));
  const nFilters = ['priority', 'service', 'site', 'from', 'to'].filter(k => q[k]).length;
  const f = (k, l, opts) => `<div class="rf-x"><label for="tf_${k}">${esc(l)}</label><select class="inp" id="tf_${k}" data-change="tickets-filter" data-k="${k}"><option value="">All</option>${opts.map(o => `<option value="${attr(o[0])}" ${String(q[k] || '') === String(o[0]) ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></div>`;
  return `<div class="page-h"><div><h1>${m.isIr ? 'Our tickets' : m.isVendor ? 'Vendor queue' : 'Tickets'}</h1><p>${m.isIr ? 'Everything your stores reported.' : m.isVendor ? 'Tickets SPAR IT passed to you. Accept new ones quickly – the vendor clock is running.' : 'All SaveMor store tickets.'}</p></div>
      <div class="actions">${m.isVendor ? '' : `<a class="btn pri" href="#/new">${ic('plus', 15)} ${m.isIr ? 'Report a problem' : 'New ticket'}</a>`}</div></div>
    <nav class="chips" aria-label="Views">${views.map(([k, l]) => `<button data-act="go" data-href="#/tickets?${qs(Object.assign({}, q, { view: k }))}" aria-pressed="${view === k}">${esc(l)}</button>`).join('')}</nav>
    <div class="rf-bar ${nFilters ? 'open' : ''}"><div style="max-width:300px"><label for="tf_q">Search</label><input class="inp" type="search" id="tf_q" value="${attr(q.q || '')}" placeholder="Number, title, vendor ref" data-change="tickets-filter" data-k="q"></div>
      <button type="button" class="btn rf-toggle" data-act="rf-toggle" aria-expanded="${nFilters ? 'true' : 'false'}">Filters${nFilters ? ` (${nFilters})` : ''}</button>
      ${f('priority', 'Priority', PRIO_OPTS)}${f('service', 'Service', cat.services.map(s => [s.id, s.name]))}${!m.isIr || m.role === 'IR_OWNER' ? f('site', 'Store', cat.sites.map(s => [s.id, s.name + (m.isSpar ? ' – ' + s.org : '')])) : ''}
      <div class="rf-x"><label for="tf_from">From</label><input class="inp" type="date" id="tf_from" value="${attr(q.from || '')}" data-change="tickets-filter" data-k="from"></div><div class="rf-x"><label for="tf_to">To</label><input class="inp" type="date" id="tf_to" value="${attr(q.to || '')}" data-change="tickets-filter" data-k="to"></div></div>
    <div class="panel">${ticketTable(rows, m.isIr)}</div>`;
};
ACT['rf-toggle'] = el => { const open = el.closest('.rf-bar').classList.toggle('open'); el.setAttribute('aria-expanded', String(open)); };
ACT['tickets-filter'] = el => { const q = Object.assign({}, S.route.q); q[el.dataset.k] = el.value; go('#/tickets?' + qs(q)); };

/* ---------------------------------------------------------------- new ticket */
let NF = null;
// SRS priority: [priority, label, meaning, matching impact sent to the server]
const SEV = [['STORE', 'Critical', 'The store cannot trade – all tills, card payments or the whole system are down', 1], ['PART', 'High', 'Part of the store is affected – one till, device or function does not work', 2],
  ['SLOW', 'Medium', 'Slow, or there is a workaround – we can still work', 3], ['REQ', 'Low', 'Request or question – nothing is broken', 4]];
VIEW.new = async r => {
  if (S.me.isMdRole) return `<div class="alert info">Master Data users answer tickets they were added to.</div>`;
  const cat = await catalogue();
  const code = r.parts[1];
  const svc = code ? cat.services.find(s => s.code === code) : null;
  // SRS: choose who supports it (SPAR or myPOS) first, then the topic, the subtopic and the priority
  const mypos = cat.services.some(s => s.provider === 'MYPOS'), prov = S.me.isVendor ? 'MYPOS' : mypos ? (r.q.p === 'MYPOS' ? 'MYPOS' : r.q.p === 'SPAR' ? 'SPAR' : '') : 'SPAR';
  const head = `<div class="page-h"><div><h1>${S.me.isIr ? 'Report a problem or request' : 'Create ticket on behalf of a Partner'}</h1>`;
  if (!svc && !prov) return `${head}<p>Who should help you?</p></div></div>
    ${banners(cat)}<div class="tiles"><a class="tile" href="#/new?p=SPAR">${ic(svcIcon(cat.services.find(s => s.provider !== 'MYPOS') || {}), 28)}<b>SPAR support</b><span>SPAR IT – systems, network, devices, accounts and requests</span></a><a class="tile" href="#/new?p=MYPOS">${ic(svcIcon(cat.services.find(s => s.provider === 'MYPOS') || {}), 28)}<b>myPOS support</b><span>The myPOS point-of-sale system – tills, payments and POS back office</span></a></div>`;
  if (!svc) return `${head}<p>${mypos ? esc(provName(prov)) + ' support – c' : 'C'}hoose the topic.${prov === 'SPAR' ? ' Not sure? Choose "Other / questions" and describe it – we route it for you.' : ''}</p></div>${mypos ? '<div class="actions"><a class="btn" href="#/new">Back</a></div>' : ''}</div>
    ${banners(cat)}<div class="tiles">${cat.services.filter(s => (s.provider || 'SPAR') === prov).map(s => `<a class="tile" href="#/new/${attr(s.code)}">${ic(svcIcon(s), 28)}<b>${esc(s.name)}</b><span>${esc(s.description || '')}</span></a>`).join('')}</div>`;
  if (!NF || NF.svc !== svc.id) NF = { svc: svc.id, type: null, site: cat.sites.length === 1 ? cat.sites[0].id : (S.route.q.site ? +S.route.q.site : null), title: '', desc: '', form: {}, sev: '', phone: S.me.user.mobile || '', onBehalf: '', source: 'PHONE', sevTouched: false, requesterName: '', requesterEmail: '', sourceNote: '', originalNotes: '', receivedAt: '' };
  after(() => nfRender());
  return `<div class="page-h"><div><h1>${esc(svc.name)}</h1><p>${esc(svc.description || '')}</p></div><div class="actions"><a class="btn" href="#/new?p=${attr(svc.provider || 'SPAR')}">Back</a></div></div>
    <div class="side-layout"><div class="panel"><div class="pb" id="nfBox"></div></div>
    <div><div class="panel"><h3>Before you send</h3><div class="pb small"><p style="margin-top:0">• Choose what it is about, then describe what you see and since when.</p><p>• Add a photo of the error or the device if you can.</p><p>• For a store that cannot trade, also <b>call the ${svc.provider === 'MYPOS' ? 'myPOS helpdesk' : 'SPAR IT service desk'}</b>.</p><p style="margin-bottom:0">• You get a ticket number and every update by e-mail and here.</p></div></div></div></div>`;
};
function nfRender() {
  const box = $('#nfBox'); if (!box || !NF) return;
  const cat = S.cat; const types = cat.types.filter(t => t.serviceId === NF.svc);
  const type = types.find(t => t.id === NF.type);
  let fields = []; try { fields = type && type.formJson ? JSON.parse(type.formJson) : []; } catch (e) { fields = []; }
  const staff = S.me.isSpar || S.me.isVendor;
  const sites = cat.sites, people = staff && NF.site ? (cat.orgUsers || []).filter(u => u.orgId === (sites.find(s => s.id === NF.site) || {}).orgId) : [];
  box.innerHTML = `${sites.length > 1 || staff ? `<label class="f req" for="nfSite">Store</label><select class="inp" id="nfSite" data-change="nf-set" data-k="site"><option value="">Choose…</option>${sites.map(s => `<option value="${s.id}" ${s.id === NF.site ? 'selected' : ''}>${esc(s.name)}${staff ? ' – ' + esc(s.org) : ''}</option>`).join('')}</select>` : sites.length ? `<p class="small muted" style="margin-top:0">Store: <b>${esc(sites[0].name)}</b></p>` : '<div class="alert warn">Your user is not linked to a store yet. Ask SPAR IT.</div>'}
    ${staff ? `<div class="fgrid"><div><label class="f" for="nfOb">Reported by (store person)</label><select class="inp" id="nfOb" data-change="nf-set" data-k="onBehalf"><option value="">— the store —</option>${people.map(u => `<option value="${u.id}" ${String(u.id) === String(NF.onBehalf) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></div>
      <div><label class="f req" for="nfSrc">Request method</label><select class="inp" id="nfSrc" data-change="nf-set" data-k="source">${wfList('requestMethods').filter(o => o.code !== 'PORTAL').map(o => `<option value="${attr(o.code)}" ${NF.source === o.code ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div></div>
      ${NF.source === 'OTHER' ? `<label class="f req" for="nfSn">How was it received?</label><input class="inp" id="nfSn" value="${attr(NF.sourceNote || '')}" data-input="nf-text" data-k="sourceNote">` : ''}
      <div class="fgrid"><div><label class="f ${NF.onBehalf ? '' : 'req'}" for="nfRq">Requesting person</label><input class="inp" id="nfRq" value="${attr(NF.requesterName || '')}" data-input="nf-text" data-k="requesterName"></div><div><label class="f" for="nfRm">E-mail address</label><input class="inp" id="nfRm" type="email" value="${attr(NF.requesterEmail || '')}" data-input="nf-text" data-k="requesterEmail"></div></div>
      <label class="f" for="nfRa">Received date and time</label><input class="inp" id="nfRa" type="datetime-local" value="${attr(NF.receivedAt || '')}" data-input="nf-text" data-k="receivedAt">
      <label class="f" for="nfOn">Original message or call notes</label><textarea class="inp" id="nfOn" rows="3" data-input="nf-text" data-k="originalNotes">${esc(NF.originalNotes || '')}</textarea>
      <p class="small muted">Do not record more personal details than the request needs. Tell the person their request is logged under the Privacy Notice.</p>` : ''}
    <label class="f req">Subtopic – what is it about?</label><div class="chips">${types.map(t => `<button type="button" data-act="nf-type" data-id="${t.id}" aria-pressed="${t.id === NF.type}">${esc(t.name)}</button>`).join('')}</div>
    <label class="f req" for="nfTitle">Short title</label><input class="inp" id="nfTitle" maxlength="200" value="${attr(NF.title)}" placeholder="e.g. Till 2 receipt printer not printing" data-input="nf-text" data-k="title">
    <label class="f req" for="nfDesc">What happened?</label><textarea class="inp" id="nfDesc" rows="5" placeholder="What you see, since when, any error message, what you already tried" data-input="nf-text" data-k="desc">${esc(NF.desc)}</textarea>
    <div class="assist" id="nfAssist" aria-live="polite"></div>
    ${fields.length ? `<h4 style="margin:14px 0 2px">Details for “${esc(type.name)}”</h4><div class="fgrid">${fields.map(x => `<div><label class="f ${x.req ? 'req' : ''}" for="nff_${attr(x.k)}">${esc(x.l)}</label><input class="inp" id="nff_${attr(x.k)}" ${x.type === 'date' ? 'type="date"' : ''} value="${attr(NF.form[x.k] || '')}" data-input="nf-form" data-k="${attr(x.k)}"></div>`).join('')}</div>` : ''}
    ${type && type.kind === 'REQUEST' ? `<p class="small muted">Request – target ${type.targetHours ? esc(type.targetHours) + ' working hours' : 'by agreement'}${type.approvalRequired ? '; your store owner approves it first' : ''}.</p>` : ''}
    <label class="f req">Priority</label><div class="sev">${SEV.filter(s => !(type && type.kind === 'REQUEST' && s[0] === 'STORE')).map(s => `<label><input type="radio" name="nfSev" value="${s[0]}" ${NF.sev === s[0] ? 'checked' : ''} data-change="nf-sev"><span><b>${esc(s[1])}</b><br><span class="small muted">${esc(s[2])}</span></span></label>`).join('')}</div>
    <div class="fgrid"><div><label class="f req" for="nfPhone">Call-back number</label><input class="inp" id="nfPhone" type="tel" inputmode="tel" value="${attr(NF.phone)}" placeholder="e.g. 077 123 4567" data-input="nf-text" data-k="phone"><div class="help">So ${esc(provTeam((cat.services.find(s => s.id === NF.svc) || {}).provider))} can call you about this ticket.</div></div>
      <div><label class="f" for="nfFiles">Photos / screenshots / files</label><input class="inp" id="nfFiles" type="file" multiple accept="image/*,.pdf,.txt,.log,.csv,.docx,.xlsx"></div></div>
    <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri" data-act="nf-submit" id="nfSend">Send to ${esc(provName((cat.services.find(s => s.id === NF.svc) || {}).provider))} support</button><a class="btn" href="#/new">Cancel</a></div>`;
  nfAssist();
}
ACT['nf-type'] = el => {
  NF.type = +el.dataset.id; const t = S.cat.types.find(x => x.id === NF.type);
  if (t && !NF.sevTouched && t.defaultSeverity) NF.sev = t.defaultSeverity;
  const keepTitle = $('#nfTitle').value, keepDesc = $('#nfDesc').value; NF.title = keepTitle; NF.desc = keepDesc;
  nfRender();
};
ACT['nf-set'] = el => { NF[el.dataset.k] = el.dataset.k === 'site' ? (+el.value || null) : el.value; NF.title = $('#nfTitle').value; NF.desc = $('#nfDesc').value; nfRender(); };
ACT['nf-sev'] = el => { NF.sev = el.value; NF.sevTouched = true; NF.title = $('#nfTitle').value; NF.desc = $('#nfDesc').value; nfRender(); };
ACT['nf-text'] = el => { NF[el.dataset.k] = el.value; if (el.dataset.k !== 'phone') nfAssist(); };
ACT['nf-form'] = el => { NF.form[el.dataset.k] = el.value; };
let assistTimer = null, assistSeq = 0;
function nfAssist() {
  clearTimeout(assistTimer);
  assistTimer = setTimeout(async () => {
    const box = $('#nfAssist'); if (!box || !NF) return;
    const text = (NF.title + ' ' + NF.desc).trim(); if (text.length < 8) { box.innerHTML = ''; return; }
    const my = ++assistSeq;
    try {
      const j = await api('POST', 'suggest', { text, siteId: NF.site });
      if (my !== assistSeq || !NF) return;
      let h = '';
      const best = (j.suggestions || []).find(s => s.confidence >= 0.2);
      if (best && best.requestTypeId !== NF.type) h += `<h4>Suggested</h4><div>${esc(best.service)} › <b>${esc(best.name)}</b> <span class="small muted">(${best.confidence >= 0.7 ? 'strong match' : 'possible match'})</span><div style="margin-top:4px"><button class="btn sm" data-act="nf-use" data-id="${best.requestTypeId}" data-s="${best.serviceId}">Use this</button></div></div>`;
      if (j.severity === 'STORE' && NF.sev !== 'STORE') h += `<div style="margin-top:8px">It sounds like the store cannot trade. <button class="btn sm" data-act="nf-urgent">Mark as urgent</button></div>`;
      if ((j.duplicates || []).length) h += `<h4 style="margin-top:10px">Already reported at this store?</h4>${j.duplicates.map(d => `<div><a href="#/ticket/${d.id}">${esc(d.number)}</a> ${esc(d.title)} <span class="small muted">${esc(d.status)} · ${fdt(d.createdAt)}</span></div>`).join('')}<div class="small muted">If it is the same problem, open that ticket and add a message instead.</div>`;
      if ((j.articles || []).length) h += `<h4 style="margin-top:10px">Try this first</h4>${j.articles.map(a => `<details style="margin:4px 0"><summary><b>${esc(a.title)}</b></summary>${a.workaround ? `<p class="small"><b>Quick fix:</b> ${esc(a.workaround)}</p>` : ''}<p class="small" style="white-space:pre-wrap">${esc(a.resolution || '')}</p></details>`).join('')}`;
      if (S.me.isSpar && (j.solved || []).length) h += `<h4 style="margin-top:10px">Solved before</h4>${j.solved.map(s => `<div class="small"><a href="#/ticket/${s.id}">${esc(s.number)}</a> ${esc(s.title)} – <i>${esc((s.resolution || '').slice(0, 160))}</i></div>`).join('')}`;
      box.innerHTML = h;
    } catch (e) { /* assist is optional */ }
  }, 600);
}
ACT['nf-use'] = el => {
  const svc = S.cat.services.find(s => s.id === +el.dataset.s); const keep = { title: $('#nfTitle').value, desc: $('#nfDesc').value, site: NF.site, phone: NF.phone, onBehalf: NF.onBehalf, source: NF.source };
  NF = Object.assign({ svc: +el.dataset.s, type: +el.dataset.id, form: {}, sev: '', sevTouched: false }, keep);
  const t = S.cat.types.find(x => x.id === NF.type); if (t && t.defaultSeverity) NF.sev = t.defaultSeverity;
  if (S.route.parts[1] === svc.code) nfRender(); else go('#/new/' + svc.code);
};
ACT['nf-urgent'] = () => { NF.sev = 'STORE'; NF.sevTouched = true; NF.title = $('#nfTitle').value; NF.desc = $('#nfDesc').value; nfRender(); };
ACT['nf-submit'] = async el => {
  NF.title = $('#nfTitle').value; NF.desc = $('#nfDesc').value; NF.phone = $('#nfPhone').value;
  if (!NF.type) throw new Error('Choose what it is about.');
  if (!NF.sev) throw new Error('Choose the priority.');
  if ((NF.phone.match(/\d/g) || []).length < 7) { const p = $('#nfPhone'); if (p) p.focus(); throw new Error('Enter a call-back number (at least 7 digits) so ' + provTeam((S.cat.services.find(s => s.id === NF.svc) || {}).provider) + ' can reach you.'); }
  el.disabled = true;
  try {
    const files = await readFiles($('#nfFiles'), 10);
    const r = await api('POST', 'tickets', { requestTypeId: NF.type, siteId: NF.site, title: NF.title, description: NF.desc, form: NF.form, severity: NF.sev, priority: (SEV.find(s => s[0] === NF.sev) || [])[3], contactPhone: NF.phone, onBehalfOf: NF.onBehalf ? +NF.onBehalf : null, source: NF.source, sourceNote: NF.sourceNote, requesterName: NF.requesterName, requesterEmail: NF.requesterEmail, receivedAt: NF.receivedAt, originalNotes: NF.originalNotes, files });
    if (r.queued) { NF = null; toast('No connection: saved on this device. It is sent automatically when you are back online.'); go('#/outbox'); return; }
    NF = null; toast('Ticket ' + r.number + ' sent. We will keep you updated.'); go('#/ticket/' + r.id);
  } finally { el.disabled = false; }
};

/* ---------------------------------------------------------------- ticket workspace */
let TV = null; // current ticket view { data, chan }
VIEW.ticket = async r => {
  const id = +r.parts[1]; const d = await api('GET', 'tickets/' + id);
  TV = { id, data: d, chan: TV && TV.id === id ? TV.chan : 'ALL' };
  return ticketHtml();
};
function slaBar(s, label) {
  if (!s) return '';
  const now = new Date(), start = asDate(s.startAt);
  const resp = s.respondedAt, due = asDate(resp ? s.restoreDue : s.respondDue), done = s.stopped || (resp && s.restoredAt);
  const pct = done ? 100 : Math.min(100, Math.max(2, (now - start) / Math.max(1, due - start) * 100));
  const cls = done ? 'done' : s.pausedSince ? 'done' : now > due ? 'bad' : pct > 75 ? 'warn' : '';
  const what = done ? (s.restoredAt ? 'restored ' + fdt(s.restoredAt) : 'stopped') : s.pausedSince ? 'paused – waiting for the store' : (resp ? 'resolve by ' : 'respond by ') + fdt(due) + ' (' + rel(due) + ')';
  return `<div class="sla-bar ${cls}"><div class="lbl"><b>${esc(label)}</b><span>${esc(what)}</span></div><div class="tr"><i style="width:${pct}%"></i></div>${s.party === 'VENDOR' && s.fixDue ? `<div class="small muted">Permanent fix by ${fdt(s.fixDue)}${s.fixedAt ? ' – fixed ' + fdt(s.fixedAt) : ''}</div>` : ''}</div>`;
}
function ticketHtml() {
  const d = TV.data, t = d.ticket, i = d.info, m = S.me, open = ['NEW', 'IN_PROGRESS', 'PENDING_CUSTOMER', 'PENDING_VENDOR', 'PENDING_APPROVAL', 'PENDING_REVIEW', 'ACCEPTED', 'PENDING_SPAR', 'PENDING_MD', 'ON_HOLD'].includes(t.status);
  const chanLabel = { PUBLIC: 'Partner-visible reply', PARTNER: 'Internal note', INTERNAL: 'SPAR internal' };
  const msgs = d.messages.filter(x => TV.chan === 'ALL' || x.channel === TV.chan); TV.msgs = msgs;
  const meOrg = m.isSpar ? 'SPAR' : m.isVendor ? 'VENDOR' : 'IR';
  const form = t.form ? Object.entries(t.form) : [];
  let fields = []; try { fields = i.form ? JSON.parse(i.form) : []; } catch (e) { fields = []; }
  const label = k => (fields.find(f => f.k === k) || { l: k }).l;
  const cust = d.sla.find(s => s.party === 'CUSTOMER'), vend = d.sla.find(s => s.party === 'VENDOR');
  // actions by role
  const A = [];
  const btn = (act, l, cls) => `<button class="btn ${cls || ''}" data-act="${act}">${esc(l)}</button>`;
  // SRS: the provider's team works the ticket – SPAR IT on SPAR tickets, the myPOS team on myPOS tickets
  const mypos = t.provider === 'MYPOS', staffT = !!t.staffOnTicket, leadT = !!t.leadOnTicket;
  if (t.canReview) A.push(btn('mp-accept', 'Accept Ticket', 'pri'), btn('mp-reject', 'Reject Ticket', 'dan'), btn('mp-transfer', 'Transfer to SPAR IT'));
  else if (staffT && open) {
    A.push(btn('t-take', 'Take it'));
    if (leadT) A.push(btn('t-assign', 'Assign…'));
    if (t.status === 'ACCEPTED' || t.status === 'NEW') A.push(btn('t-start', 'Start work'));
    A.push(btn('t-wait', 'Ask the partner…'));
    if (t.status === 'ON_HOLD') A.push(btn('t-resume', 'Resume')); else A.push(btn('t-hold', 'Place on hold…'));
    // the myPOS ticket number is asked for by Resolve / Close (workflow.js); no separate button
    if (mypos) A.push(btn('t-wait-spar', 'Request SPAR IT input…'), btn('mp-transfer', 'Transfer to SPAR IT…'));
    if (!mypos && m.isSpar && t.vendorStatus !== 'ASSIGNED' && t.vendorStatus !== 'ACCEPTED') A.push(btn('t-handoff', 'Hand off to vendor…'));
    if (!mypos && m.isSpar && t.vendorOrgId) A.push(btn('t-vreply', t.vendorMayReply ? 'Stop vendor replies to store' : 'Allow vendor to reply to store'));
    if (leadT) A.push(btn('t-priority', 'Change priority…'));
    A.push(btn('t-recat', mypos ? 'Change topic…' : 'Change topic / transfer…'), btn('t-escalate', 'Escalate…'), btn('t-link', 'Link related ticket…'), btn('t-resolve', 'Resolve…', 'ok'), btn('t-dup', 'Duplicate of…'), btn('t-cancel', 'Cancel…', 'dan'));
    if (leadT) A.push(btn('t-close', 'Close…'));
    if (!mypos && m.isSup && !t.isMajor) A.push(btn('t-major', 'Declare major incident…'));
    if (!mypos && m.isSpar && t.isMajor) A.push(btn('t-major-update', 'Update all affected stores…'));
  }
  if ((m.isSpar || staffT) && open) A.push(btn('t-collab', 'Add collaborator group…'));
  if (m.isSpar && !staffT && open) A.push(btn('t-link', 'Link related ticket…'));
  if (m.isMdRole && open && (d.collab || []).some(c => c.status === 'ACTIVE')) A.push(btn('t-collab-done', 'Mark my input complete…', 'pri'));
  if (m.isSpar && t.status === 'REJECTED') { A.push(btn('t-recat', 'Take over / move topic…')); if (m.isSup) A.push(btn('t-route', 'Send back to myPOS review…')); }
  if (staffT && ['RESOLVED', 'CLOSED'].includes(t.status)) A.push(btn('t-reopen', 'Reopen…'));
  if (leadT && t.status === 'RESOLVED') A.push(btn('t-close', 'Close'));
  if (m.isSpar && ['RESOLVED', 'CLOSED'].includes(t.status)) A.push(btn('t-kb', 'Create knowledge article'));
  if (m.isVendor && !mypos) {
    if (t.vendorStatus === 'ASSIGNED') A.push(btn('t-accept', 'Accept…', 'pri'));
    if (['ACCEPTED', 'WORKAROUND'].includes(t.vendorStatus)) A.push(btn('t-vtake', 'I am working on it'), btn('t-workaround', 'Give workaround…'), btn('t-fix', 'Permanent fix…', 'ok'));
    if (['ASSIGNED', 'ACCEPTED', 'WORKAROUND'].includes(t.vendorStatus)) A.push(btn('t-return', 'Return to SPAR IT…', 'dan'));
  }
  if (m.isIr) {
    if (t.status === 'PENDING_APPROVAL' && (m.role === 'IR_OWNER' || (m.role === 'IR_MANAGER' && t.reporterId !== m.user.id))) A.push(btn('t-approve', 'Approve', 'ok'), btn('t-reject', 'Reject…', 'dan'));
    if (t.status === 'RESOLVED') A.push(btn('t-confirm', 'Solved – confirm and rate', 'ok'), btn('t-reopen', 'Still not working…', 'dan'));
    if (t.status === 'CLOSED' && !t.csatScore) A.push(btn('t-rate', 'Rate our service'));
    if (['NEW', 'PENDING_APPROVAL'].includes(t.status) && t.reporterId === m.user.id) A.push(btn('t-cancel', 'Cancel ticket', 'dan'));
  }
  const canWrite = d.canWrite;
  const composeChan = TV.compose && canWrite.includes(TV.compose) ? TV.compose : (TV.chan !== 'ALL' && canWrite.includes(TV.chan) ? TV.chan : canWrite[0]);
  return `<div class="page-h"><div><h1>${esc(t.number)} ${prio(t.priority)} ${statusBadge(t.status)} ${m.isIr ? '' : vstatus(t.vendorStatus)} ${t.isMajor ? '<span class="badge b-red">MAJOR INCIDENT</span>' : ''}</h1><p data-no-i18n>${esc(t.title)}</p></div>
      <div class="actions no-print"><a class="btn" href="#/tickets">Back</a><button class="btn" data-act="t-refresh">Refresh</button><button class="btn" data-act="t-print">Print</button></div></div>
    ${t.status === 'RESOLVED' && m.isIr ? `<div class="alert ok"><b>${esc(provName(t.provider))} support resolved this ticket:</b> ${esc(t.resolution || '')}<br>Please confirm it works, or tell us if it does not.</div>` : ''}
    ${t.status === 'PENDING_CUSTOMER' && m.isIr ? `<div class="alert warn"><b>We are waiting for your reply.</b> Answer below so we can continue.</div>` : ''}
    <div class="side-layout"><div>
      ${wfSidePanels(d)}<div class="panel"><h3>Description</h3><div class="pb"><div style="white-space:pre-wrap" data-no-i18n>${esc(t.description)}</div>
        ${form.length ? `<dl class="kv" style="margin-top:10px">${form.map(([k, v]) => `<dt>${esc(label(k))}</dt><dd data-no-i18n>${esc(v)}</dd>`).join('')}</dl>` : ''}${filesHtml(d.files, null)}</div></div>
      <div class="panel"><h3>Conversation</h3><div class="pb">
        ${d.channels.length > 1 ? `<div class="chan-tabs no-print">${['ALL'].concat(d.channels).map(c => `<button data-act="t-chan" data-c="${c}" aria-pressed="${TV.chan === c}">${c === 'ALL' ? 'All' : esc(chanLabel[c])}</button>`).join('')}</div>` : ''}
        <div class="conv">${convHtml(d, msgs, m)}</div>
        ${canWrite.length ? `<div class="no-print" style="margin-top:12px;border-top:1px solid var(--line);padding-top:10px">
          ${canWrite.length > 1 ? `<div class="chan-tabs">${canWrite.map(c => `<button data-act="t-compose" data-c="${c}" aria-pressed="${composeChan === c}">${esc(chanLabel[c])}</button>`).join('')}</div>` : ''}
          <textarea class="inp" id="tMsg" rows="3" placeholder="${composeChan === 'PUBLIC' ? (m.isIr ? 'Write to ' + provName(t.provider) + ' support' : 'The partner will read this reply') : composeChan === 'PARTNER' ? 'Internal note: SPAR, myPOS and collaborators see this, the partner does not' : 'Only SPAR IT sees this note'}"></textarea>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px"><input type="file" id="tFiles" multiple accept="image/*,.pdf,.txt,.log,.csv,.docx,.xlsx" style="max-width:260px">
          ${staffT && composeChan === 'PUBLIC' && open ? '<label class="chk small"><input type="checkbox" id="tWait"> Wait for the store\'s answer (pauses the SLA)</label>' : ''}
          <button class="btn pri" data-act="t-send" data-c="${composeChan}" style="margin-left:auto">Send</button></div></div>` : ''}
      </div></div>
      ${d.children && d.children.length ? `<div class="panel"><h3>Affected stores (${d.children.length})</h3>${table([{ h: 'Ticket', f: c => esc(c.number) }, { h: 'Store', f: c => esc(c.site || '') }, { h: 'Status', f: c => statusBadge(c.status) }], d.children, { href: c => '#/ticket/' + c.id, noTools: true })}</div>` : ''}
    </div><div>
      ${A.length ? `<div class="panel no-print"><h3>Actions</h3><div class="pb actions">${A.join('')}</div></div>` : ''}
      <div class="panel"><h3>Service level</h3><div class="pb">${slaBar(cust, m.isIr ? 'Our promise to you' : 'Customer SLA')}${!m.isIr ? slaBar(vend, 'Vendor UC') : ''}${!cust && !vend ? '<p class="small muted" style="margin:0">Starts when the request is approved.</p>' : ''}</div></div>
      <div class="panel"><h3>Details</h3><div class="pb"><dl class="kv">
        <dt>Store</dt><dd>${esc(i.site || '—')}${i.siteCode ? ` <span class="small muted">${esc(i.siteCode)}</span>` : ''}</dd>${m.isIr ? '' : `<dt>Organisation</dt><dd>${esc(i.org)} <span class="badge">${esc(i.supportPlan)}</span></dd>`}
        <dt>Support</dt><dd>${esc(provName(t.provider))}</dd><dt>Topic</dt><dd>${esc(i.service)}${i.requestType ? ' › ' + esc(i.requestType) : ''}</dd><dt>Kind</dt><dd>${t.kind === 'REQUEST' ? 'Service request' : 'Incident'}</dd>
        <dt>Reported by</dt><dd>${esc(i.reporter)}${!m.isIr && i.reporterMobile ? ` <span class="small muted">${esc(i.reporterMobile)}</span>` : ''}</dd><dt>Call-back</dt><dd>${esc(t.contactPhone || '—')}</dd>
        ${m.isIr ? '' : `<dt>Team</dt><dd>${esc(i.team || '—')}</dd><dt>Assigned</dt><dd>${esc(i.assignee || '—')}</dd>`}
        ${!m.isIr && t.vendorOrgId ? `<dt>Vendor</dt><dd>${esc(i.vendor || '')} ${vstatus(t.vendorStatus)}${i.vendorAssignee ? '<div class="small muted">' + esc(i.vendorAssignee) + '</div>' : ''}</dd><dt>Vendor ref.</dt><dd>${esc(t.vendorRef || '—')}</dd><dt>Vendor → store</dt><dd>${t.vendorMayReply ? 'may reply' : 'through SPAR'}</dd>` : ''}
        ${t.approvalStatus ? `<dt>Approval</dt><dd>${esc(t.approvalStatus)}${i.approver ? ' – ' + esc(i.approver) : ''}</dd>` : ''}
        <dt>Created</dt><dd>${fdt(t.createdAt)}${m.isIr ? '' : ' · ' + esc(t.source)}</dd><dt>First response</dt><dd>${fdt(t.firstResponseAt)}</dd><dt>Resolved</dt><dd>${fdt(t.resolvedAt)}</dd>
        ${t.parentNumber || i.parentNumber ? `<dt>Major incident</dt><dd>${esc(i.parentNumber)}</dd>` : ''}${i.duplicateOfNumber ? `<dt>Duplicate of</dt><dd>${esc(i.duplicateOfNumber)}</dd>` : ''}
        ${t.csatScore ? `<dt>Rating</dt><dd>${'★'.repeat(t.csatScore)}${'☆'.repeat(5 - t.csatScore)} ${esc(t.csatComment || '')}</dd>` : ''}${t.reopenCount ? `<dt>Reopened</dt><dd>${t.reopenCount}×</dd>` : ''}
      </dl></div></div>
      ${d.items && d.items.length ? `<div class="panel"><h3>Store devices</h3>${table([{ h: 'Device', f: x => `<b>${esc(x.name)}</b><div class="small muted">${esc(x.kind)}</div>` }, { h: 'Model / version', f: x => esc([x.model, x.version].filter(Boolean).join(' · ')) + (x.ipAddress ? `<div class="small mono">${esc(x.ipAddress)}</div>` : '') }], d.items, { noTools: true })}</div>` : ''}
    </div></div>`;
}
const reloadTicket = async () => { TV.data = await api('GET', 'tickets/' + TV.id); $('#view').innerHTML = ticketHtml(); };
ACT['t-refresh'] = reloadTicket;
ACT['t-print'] = () => window.print();
ACT['t-chan'] = el => { TV.chan = el.dataset.c; $('#view').innerHTML = ticketHtml(); };
ACT['t-compose'] = el => { const keep = $('#tMsg').value; TV.compose = el.dataset.c; $('#view').innerHTML = ticketHtml(); $('#tMsg').value = keep; $('#tMsg').focus(); };
ACT['t-send'] = async el => {
  const body = $('#tMsg').value.trim(); const files = await readFiles($('#tFiles'), 10);
  if (!body && !files.length) throw new Error('Write a message or attach a file.');
  el.disabled = true;
  try { const r = await api('POST', `tickets/${TV.id}/messages`, { channel: el.dataset.c, body, files, waitForCustomer: !!($('#tWait') && $('#tWait').checked) }); toast(r.queued ? 'No connection: saved on this device. It is sent automatically when you are back online.' : 'Sent.'); $('#tMsg').value = ''; await reloadTicket(); }
  finally { el.disabled = false; }
};
// a transfer to the other support team (SPAR <-> myPOS) can take the ticket out of this user's view
const act = (name, body) => api('POST', `tickets/${TV.id}/actions/${name}`, body || {}).then(async () => {
  try { await reloadTicket(); toast('Done.'); } catch (e) { toast('Done – the ticket is now with the other support team.'); go('#/tickets'); }
});
function askText(title, label, actName, extraHtml, cls, readExtra, help) {
  modal(title, `${help ? `<p class="small muted" style="margin-top:0">${help}</p>` : ''}${extraHtml || ''}<label class="f" for="mxText">${esc(label)}</label><textarea class="inp" id="mxText" rows="4"></textarea>`,
    [{ label: 'Cancel' }, { label: title.replace('…', ''), cls: cls || 'pri', run: ov => act(actName, Object.assign({ reason: val(ov, '#mxText') }, readExtra ? readExtra(ov) : {})) }], 'wide');
}
ACT['t-take'] = () => act('take');
ACT['t-assign'] = () => {
  const t = TV.data.ticket, teams = S.me.teams.filter(x => x.orgId === S.me.user.orgId || true);
  const mypos = t.provider === 'MYPOS';
  modal('Assign', `${mypos ? '' : `<label class="f" for="asT">Team</label><select class="inp" id="asT">${S.me.teams.map(x => `<option value="${x.id}" ${x.id === t.teamId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`}
    <label class="f" for="asP">Person</label><select class="inp" id="asP"><option value="">— ${mypos ? 'myPOS' : 'team'} queue —</option>${S.me.agents.map(x => `<option value="${x.id}" ${x.id === t.assigneeId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`,
  [{ label: 'Cancel' }, { label: 'Assign', cls: 'pri', run: ov => act('assign', { teamId: mypos ? null : +val(ov, '#asT'), assigneeId: val(ov, '#asP') ? +val(ov, '#asP') : null }) }]);
  void teams;
};
ACT['t-wait'] = () => askText('Ask the store…', 'Question for the store (they see this)', 'wait', '', 'pri', null, 'The ticket waits for the store and the SLA pauses until they answer.');
ACT['t-handoff'] = () => {
  modal('Hand off to the vendor', `<p class="small muted" style="margin-top:0">The vendor sees the ticket, the store conversation and the store's devices, and works on the partner channel. Their UC clock starts now.</p>
    <label class="f" for="hoV">Vendor</label><select class="inp" id="hoV">${S.me.vendors.map(v => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</select>
    <label class="f" for="hoS">Hand-off summary (what happened, what was tried, till / version)</label><textarea class="inp" id="hoS" rows="5"></textarea>
    <label class="chk"><input type="checkbox" id="hoR"> Allow the vendor to reply to the store directly on this ticket</label>`,
  [{ label: 'Cancel' }, { label: 'Hand off', cls: 'pri', run: ov => act('handoff', { vendorOrgId: +val(ov, '#hoV'), reason: val(ov, '#hoS'), vendorMayReply: val(ov, '#hoR') }) }], 'wide');
};
ACT['t-vreply'] = () => act('vendorReply', { on: !TV.data.ticket.vendorMayReply });
ACT['t-priority'] = () => {
  const p = TV.data.ticket.priority;
  modal('Change priority', `<label class="f" for="prP">Priority</label><select class="inp" id="prP">${[1, 2, 3, 4].map(x => `<option value="${x}" ${x === p ? 'selected' : ''}>${['', 'Critical – store cannot trade', 'High – trading with difficulty', 'Medium – degraded / workaround', 'Low – minor / question'][x]}</option>`).join('')}</select>
    <label class="f" for="prR">Reason (the store sees it)</label><input class="inp" id="prR">`,
  [{ label: 'Cancel' }, { label: 'Change', cls: 'pri', run: ov => act('priority', { priority: +val(ov, '#prP'), reason: val(ov, '#prR') }) }]);
};
ACT['t-recat'] = async () => {
  const cat = await catalogue();
  modal('Change topic or transfer', `<p class="small muted" style="margin-top:0">Choosing a topic of the other support team transfers the ticket between SPAR and myPOS. The number and SLA clock stay the same.</p><label class="f" for="rcT">Topic › subtopic</label><select class="inp" id="rcT">${cat.services.map(s => `<optgroup label="${attr(provName(s.provider) + ' – ' + s.name)}">${cat.types.filter(t => t.serviceId === s.id).map(t => `<option value="${t.id}" ${t.id === TV.data.ticket.requestTypeId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</optgroup>`).join('')}</select>
    <label class="f" for="rcR" style="margin-top:10px">Reason (needed for a transfer; only SPAR and myPOS see it)</label><textarea class="inp" id="rcR" rows="2"></textarea><label class="f" for="rcP" style="margin-top:8px">Message for the partner (optional, the partner sees this)</label><textarea class="inp" id="rcP" rows="2"></textarea>`,
    [{ label: 'Cancel' }, { label: 'Change', cls: 'pri', run: ov => act('recategorise', { requestTypeId: +val(ov, '#rcT'), reason: val(ov, '#rcR'), partnerNote: val(ov, '#rcP') }) }]);
};
ACT['t-resolve'] = () => {
  modal('Resolve', `<label class="f" for="rsC">Resolution code</label><select class="inp" id="rsC">${[['FIXED', 'Fixed'], ['WORKAROUND', 'Workaround in place'], ['CONFIG', 'Configuration / master data changed'], ['TRAINING', 'Advice / training given'], ['VENDOR_FIX', 'Fixed by the vendor'], ['HARDWARE', 'Hardware repaired / replaced'], ['NO_FAULT', 'No fault found'], ['DONE', 'Request completed']].map(o => `<option value="${o[0]}">${o[1]}</option>`).join('')}</select>
    <label class="f" for="rsT">Resolution for the store</label><textarea class="inp" id="rsT" rows="4"></textarea>`,
  [{ label: 'Cancel' }, { label: 'Resolve', cls: 'ok', run: ov => act('resolve', { code: val(ov, '#rsC'), reason: val(ov, '#rsT') }) }], 'wide');
};
ACT['t-dup'] = () => modal('Duplicate of another ticket', `<label class="f" for="dpN">Ticket number (e.g. SM-000123)</label><input class="inp" id="dpN"><label class="f req" for="dpR" style="margin-top:8px">Reason</label><input class="inp" id="dpR">`, [{ label: 'Cancel' }, { label: 'Mark duplicate', cls: 'pri', run: ov => act('duplicate', { reason: val(ov, '#dpR'), of: val(ov, '#dpN') }) }]);
ACT['t-cancel'] = () => askText('Cancel…', 'Reason', 'cancel', '', 'dan');
ACT['t-reopen'] = () => askText('Reopen…', 'What is still wrong?', 'reopen', '', 'dan');
ACT['t-major'] = () => modal('Declare a major incident', `<p class="small muted" style="margin-top:0">This ticket becomes the master record (P1). Link the other stores' tickets; updates you post go to all of them.</p><label class="f" for="mjC">Other ticket numbers (comma separated)</label><input class="inp" id="mjC" placeholder="SM-000120, SM-000121">`,
  [{ label: 'Cancel' }, { label: 'Declare', cls: 'pri', run: ov => act('major', { children: val(ov, '#mjC').split(/[,\s]+/).filter(Boolean) }) }]);
ACT['t-major-update'] = () => askText('Update all affected stores…', 'Update (every linked store sees it)', 'majorUpdate');
ACT['t-kb'] = () => { const t = TV.data.ticket; sessionStorage.setItem('kbDraft', JSON.stringify({ title: t.title, symptoms: t.description, resolution: t.resolution || '', serviceId: t.serviceId })); go('#/kb/edit'); };
ACT['t-accept'] = () => modal('Accept the ticket', `<label class="f" for="acR">Your reference number (optional)</label><input class="inp" id="acR">`, [{ label: 'Cancel' }, { label: 'Accept', cls: 'pri', run: ov => act('accept', { vendorRef: val(ov, '#acR') }) }]);
ACT['t-vtake'] = () => act('vtake');
ACT['t-workaround'] = () => askText('Give workaround…', 'Workaround (SPAR IT checks it with the store)', 'workaround');
ACT['t-fix'] = () => askText('Permanent fix…', 'Permanent fix / release', 'fix', '', 'ok');
ACT['t-return'] = () => askText('Return to SPAR IT…', 'Why does it go back? (e.g. network, master data, hardware)', 'return', '', 'dan');
ACT['t-approve'] = () => confirmBox('Approve request', 'Approve this request? SPAR IT starts working on it.', 'Approve', () => act('approve'));
ACT['t-reject'] = () => askText('Reject…', 'Reason (the requester sees it)', 'reject', '', 'dan');
function starsHtml() { return `<div class="stars" id="stars">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-act="star" data-n="${n}" aria-label="${n} stars">★</button>`).join('')}</div><input type="hidden" id="starVal" value="0">`; }
ACT.star = el => { const n = +el.dataset.n; $('#starVal').value = n; $$('#stars button').forEach((b, i) => b.classList.toggle('on', i < n)); };
ACT['t-confirm'] = () => modal('Confirm and rate', `<p style="margin-top:0">Is the problem solved? How happy are you with our service?</p>${starsHtml()}<label class="f" for="cfC">Comment (optional)</label><textarea class="inp" id="cfC" rows="3"></textarea>`,
  [{ label: 'Cancel' }, { label: 'Confirm – solved', cls: 'ok', run: ov => act('confirm', { score: +val(ov, '#starVal') || null, reason: val(ov, '#cfC') }) }]);
ACT['t-rate'] = () => modal('Rate our service', `${starsHtml()}<label class="f" for="cfC">Comment (optional)</label><textarea class="inp" id="cfC" rows="3"></textarea>`,
  [{ label: 'Cancel' }, { label: 'Send rating', cls: 'pri', run: ov => { if (!+val(ov, '#starVal')) throw new Error('Choose 1 to 5 stars.'); return act('rate', { score: +val(ov, '#starVal'), reason: val(ov, '#cfC') }); } }]);
