/* SPAR IT and vendor dashboards, knowledge, service status, users, profile, stores. */
'use strict';
async function sparHome() {
  const [cat, open, unassigned, breaching, vendor, major, dash] = await Promise.all([catalogue(true), api('GET', 'tickets?view=open'), api('GET', 'tickets?view=unassigned'), api('GET', 'tickets?view=breaching'), api('GET', 'tickets?view=vendor'), api('GET', 'tickets?view=major'),
    api('GET', 'reports/dashboard?' + qs({ from: addDays(localDay(), -29), to: localDay() }))]);
  const k = dash.kpi, v = dash.vendor || {};
  const mine = open.filter(t => t.assignee === S.me.user.name);
  const p1 = open.filter(t => t.priority === 1);
  return `${banners(cat)}<div class="page-h"><div><h1>Service desk</h1><p>SaveMor stores · live queues and the last 30 days.</p></div><div class="actions"><a class="btn pri" href="#/new">${ic('plus', 15)} New ticket</a></div></div>
    <div class="kpis"><a class="kpi" href="#/tickets?view=open"><span>Open</span><b>${open.length}</b><small>${p1.length} critical</small></a><a class="kpi" href="#/tickets?view=unassigned"><span>Unassigned</span><b style="color:${unassigned.length ? 'var(--amber)' : 'inherit'}">${unassigned.length}</b></a>
      <a class="kpi" href="#/tickets?view=breaching"><span>Breaching soon / late</span><b style="color:${breaching.length ? 'var(--red)' : 'inherit'}">${breaching.length}</b></a><a class="kpi" href="#/tickets?view=vendor"><span>With vendor</span><b>${vendor.length}</b><small>${v.awaitingAccept || 0} not yet accepted</small></a>
      <a class="kpi" href="#/tickets?view=mine"><span>Mine</span><b>${mine.length}</b></a><a class="kpi" href="#/tickets?view=major"><span>Major incidents</span><b style="color:${major.filter(t => !['RESOLVED', 'CLOSED', 'CANCELLED'].includes(t.status)).length ? 'var(--red)' : 'inherit'}">${major.filter(t => !['RESOLVED', 'CLOSED', 'CANCELLED'].includes(t.status)).length}</b></a></div>
    <div class="kpis"><div class="kpi"><span>SLA met (30 days)</span><b>${k.slaMet == null ? '—' : k.slaMet + ' %'}</b><small>${k.slaBase} resolved with SLA</small></div><div class="kpi"><span>First response</span><b>${k.firstResponseMin == null ? '—' : Math.round(k.firstResponseMin) + ' min'}</b><small>average</small></div>
      <div class="kpi"><span>Resolution time</span><b>${k.resolveHours == null ? '—' : k.resolveHours + ' h'}</b><small>average</small></div><div class="kpi"><span>Vendor UC restore met</span><b>${v.restoreMet == null ? '—' : v.restoreMet + ' %'}</b><small>${v.returned || 0} returned</small></div>
      <div class="kpi"><span>Satisfaction</span><b>${k.csat == null ? '—' : k.csat + ' / 5'}</b><small>${k.csatCount} ratings</small></div><div class="kpi"><span>First-contact resolution</span><b>${k.fcr == null ? '—' : k.fcr + ' %'}</b></div></div>
    <div class="panel"><h3>Breaching soon or late</h3>${ticketTable(breaching, false, { noTools: true, empty: 'Nothing close to its deadline.' })}</div>
    <div class="grid2"><div class="panel"><h3>Unassigned</h3>${ticketTable(unassigned.slice(0, 15), false, { noTools: true, empty: 'Every open ticket has an owner.' })}</div>
    <div class="panel"><h3>Open by service</h3><div class="pb">${hbars(dash.byService.filter(x => x.open).map(x => ({ label: x.label, count: x.open })))}</div></div></div>`;
}
async function vendorHome() {
  const [queue, mine, breaching] = await Promise.all([api('GET', 'tickets?view=vendor'), api('GET', 'tickets?view=mine'), api('GET', 'tickets?view=breaching')]);
  const waiting = queue.filter(t => t.vendorStatus === 'ASSIGNED');
  let uc = '';
  if (S.me.role === 'VENDOR_COORD') {
    const d = await api('GET', 'reports/dashboard?' + qs({ from: addDays(localDay(), -29), to: localDay() })); const v = d.vendor || {};
    uc = `<div class="kpis"><div class="kpi"><span>Response met (30 days)</span><b>${v.respondMet == null ? '—' : v.respondMet + ' %'}</b></div><div class="kpi"><span>Workaround met</span><b>${v.restoreMet == null ? '—' : v.restoreMet + ' %'}</b></div><div class="kpi"><span>Permanent fix met</span><b>${v.fixMet == null ? '—' : v.fixMet + ' %'}</b></div><div class="kpi"><span>Returned to SPAR</span><b>${v.returned || 0}</b></div></div>`;
  }
  return `<div class="page-h"><div><h1>Vendor support – ${esc(S.me.user.orgName)}</h1><p>Tickets SPAR IT passed to you. Accept new tickets quickly; give a workaround, then the permanent fix.</p></div></div>
    <div class="kpis"><a class="kpi" href="#/tickets?view=vendor"><span>In your queue</span><b>${queue.length}</b></a><a class="kpi" href="#/tickets?view=vendor"><span>Waiting to be accepted</span><b style="color:${waiting.length ? 'var(--red)' : 'inherit'}">${waiting.length}</b></a>
      <a class="kpi" href="#/tickets?view=mine"><span>Mine</span><b>${mine.length}</b></a><a class="kpi" href="#/tickets?view=breaching"><span>Breaching soon</span><b style="color:${breaching.length ? 'var(--amber)' : 'inherit'}">${breaching.length}</b></a></div>${uc}
    <div class="panel"><h3>Waiting to be accepted</h3>${ticketTable(waiting, false, { noTools: true, empty: 'Nothing waiting.' })}</div>
    <div class="panel"><h3>Your queue</h3>${ticketTable(queue, false)}</div>`;
}

/* ---------------------------------------------------------------- knowledge */
VIEW.kb = async r => {
  if (r.parts[1] === 'edit') return kbEdit(r.parts[2]);
  if (r.parts[1]) {
    const k = await api('GET', 'kb/' + r.parts[1]);
    const canEdit = S.me.isSpar || (S.me.isVendor && k.authorId === S.me.user.id);
    return `<div class="page-h"><div><h1>${esc(k.title)}</h1><p>${esc(k.number)} · ${esc(k.service || 'All services')} · updated ${fd(k.updatedAt)}${S.me.isIr ? '' : ` · <span class="badge">${esc(k.audience)}</span> <span class="badge ${k.status === 'PUBLISHED' ? 'b-green' : 'b-amber'}">${esc(k.status)}</span>`}</p></div>
      <div class="actions"><a class="btn" href="#/kb">Back</a>${canEdit ? `<a class="btn" href="#/kb/edit/${k.id}">Edit</a>` : ''}<button class="btn" data-act="print">Print</button></div></div>
      <div class="panel"><div class="pb">${[['Symptoms', k.symptoms], ['Cause', k.cause], ['Quick fix / workaround', k.workaround], ['Solution', k.resolution]].filter(x => x[1]).map(([h, t]) => `<h3 style="margin:10px 0 4px">${h}</h3><div style="white-space:pre-wrap">${esc(t)}</div>`).join('')}</div></div>
      <div class="panel no-print"><div class="pb">Did this help? <button class="btn sm" data-act="kb-fb" data-id="${k.id}" data-h="1">Yes</button> <button class="btn sm" data-act="kb-fb" data-id="${k.id}" data-h="0">No</button> ${S.me.isVendor ? '' : '<a class="btn sm" href="#/new">Still need help – report it</a>'}</div></div>`;
  }
  const manage = S.me.isSpar && r.q.manage === '1';
  const rows = await api('GET', 'kb?' + qs({ q: r.q.q || '', manage: manage ? 1 : '' }));
  return `<div class="page-h"><div><h1>${S.me.isIr ? 'Self-help' : 'Knowledge'}</h1><p>${S.me.isIr ? 'Quick fixes for common store problems.' : 'Articles for stores (public), partners and SPAR IT (internal).'}</p></div>
    <div class="actions">${S.me.isSpar || S.me.isVendor ? `<a class="btn pri" href="#/kb/edit">${ic('plus', 15)} New article</a>` : ''}${S.me.isSpar ? `<a class="btn" href="#/kb?${manage ? '' : 'manage=1'}">${manage ? 'Published only' : 'All incl. drafts'}</a>` : ''}</div></div>
    <form data-submit="kb-search" class="rf-bar"><div style="max-width:420px;flex:1 1 300px"><label for="kbQ">Search</label><input class="inp" id="kbQ" value="${attr(r.q.q || '')}" placeholder="e.g. printer red light"></div><div style="flex:0 0 auto"><label>&nbsp;</label><button class="btn" type="submit">Search</button></div></form>
    <div class="panel">${table([{ h: 'Article', f: k => `${k.pinned ? `<span class="badge b-blue">${esc(tr('Pinned'))}</span> ` : ''}<b>${esc(k.title)}</b><div class="small muted">${esc(k.number)}${k.service ? ' · ' + esc(k.service) : ''}${!S.me.isIr && (k.publishFrom || k.hideAfter) ? ` · ${k.publishFrom ? esc(tr('from')) + ' ' + fdt(k.publishFrom) : ''}${k.hideAfter ? ' ' + esc(tr('until')) + ' ' + fdt(k.hideAfter) : ''}` : ''}</div>` }, { h: 'Symptoms', f: k => `<span class="small">${esc((k.symptoms || '').slice(0, 140))}</span>` }]
      .concat(S.me.isIr ? [] : [{ h: 'Audience', f: k => `<span class="badge">${esc(k.audience)}</span>` }, { h: 'Status', f: k => `<span class="badge ${k.status === 'PUBLISHED' ? 'b-green' : 'b-amber'}">${esc(k.status)}</span>` }, { h: 'Use', num: 1, f: k => `${k.views} views · ${k.helpful}👍 ${k.notHelpful}👎`, v: k => k.views }]),
      rows, { href: k => '#/kb/' + k.id, empty: 'No articles found.' })}</div>`;
};
ACT['kb-search'] = () => go('#/kb?' + qs(Object.assign({}, S.route.q, { q: $('#kbQ').value })));
ACT['kb-fb'] = async el => { await api('POST', `kb/${el.dataset.id}/feedback`, { helpful: el.dataset.h === '1' }); toast('Thank you for the feedback.'); };
ACT.print = () => window.print();
async function kbEdit(id) {
  const cat = await catalogue();
  let k = { title: '', audience: 'PUBLIC', status: 'DRAFT', serviceId: '', symptoms: '', cause: '', workaround: '', resolution: '', keywords: '' };
  if (id) k = await api('GET', 'kb/' + id); else { const d = sessionStorage.getItem('kbDraft'); if (d) { Object.assign(k, JSON.parse(d)); sessionStorage.removeItem('kbDraft'); } }
  const ta = (key, l, rows) => `<div class="full"><label class="f" for="kb_${key}">${l}</label><textarea class="inp" id="kb_${key}" rows="${rows || 4}">${esc(k[key] || '')}</textarea></div>`;
  const auds = S.me.isVendor ? [['PUBLIC', 'Public – stores'], ['PARTNER', 'Partner – SPAR and vendor']] : [['PUBLIC', 'Public – stores'], ['PARTNER', 'Partner – SPAR and vendor'], ['INTERNAL', 'Internal – SPAR IT']];
  return `<div class="page-h"><div><h1>${id ? 'Edit article' : 'New article'}</h1><p>${S.me.isVendor ? 'Your article goes to SPAR IT for review before it is published.' : S.me.isSup ? '' : 'Public articles are reviewed by a supervisor before publishing.'}</p></div><div class="actions"><a class="btn" href="#/kb">Cancel</a></div></div>
    <div class="panel"><div class="pb"><input type="hidden" id="kb_id" value="${attr(k.id || '')}"><div class="fgrid">
      <div class="full"><label class="f req" for="kb_title">Title</label><input class="inp" id="kb_title" value="${attr(k.title)}" placeholder="Describe the problem as a store would say it"></div>
      <div><label class="f" for="kb_aud">Audience</label><select class="inp" id="kb_aud">${auds.map(o => `<option value="${o[0]}" ${k.audience === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></div>
      <div><label class="f" for="kb_svc">Service</label><select class="inp" id="kb_svc"><option value="">All services</option>${cat.services.map(s => `<option value="${s.id}" ${s.id === k.serviceId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
      ${ta('symptoms', 'Symptoms (what the store sees)')}${ta('cause', 'Cause', 2)}${ta('workaround', 'Quick fix / workaround', 3)}${ta('resolution', 'Solution (step by step)', 7)}
      <div><label class="f" for="kb_keywords">Keywords (for search and smart assist)</label><input class="inp" id="kb_keywords" value="${attr(k.keywords || '')}"></div>
      ${S.me.isSpar ? `<div><label class="f" for="kb_status">Status</label><select class="inp" id="kb_status">${['DRAFT', 'REVIEW', 'PUBLISHED', 'RETIRED'].map(s => `<option value="${s}" ${k.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div><label class="f" for="kb_from">Show from (empty = at once)</label><input class="inp" type="datetime-local" id="kb_from" value="${attr(localInput(k.publishFrom))}"></div>
      <div><label class="f" for="kb_hide">Hide after (empty = never)</label><input class="inp" type="datetime-local" id="kb_hide" value="${attr(localInput(k.hideAfter))}"></div>
      <div><label class="chk" style="margin-top:28px"><input type="checkbox" id="kb_pinned" ${k.pinned ? 'checked' : ''}> Pinned – shown at the top of the list</label></div>` : ''}
      <input type="hidden" id="kb_review" value="${attr(k.reviewDate || '')}">
    </div><div style="margin-top:12px"><button class="btn pri" data-act="kb-save">Save</button></div></div></div>`;
}
/** A stored UTC time as the value of a datetime-local box (local time), or ''. */
function localInput(v) { const d = asDate(v); return d ? `${localDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}` : ''; }
ACT['kb-save'] = async () => {
  const g = id => ($('#' + id) || {}).value || '';
  const r = await api('POST', 'kb', { id: g('kb_id') ? +g('kb_id') : null, title: g('kb_title'), audience: g('kb_aud'), serviceId: g('kb_svc') ? +g('kb_svc') : null, symptoms: g('kb_symptoms'), cause: g('kb_cause'), workaround: g('kb_workaround'), resolution: g('kb_resolution'), keywords: g('kb_keywords'), status: g('kb_status') || 'REVIEW',
    reviewDate: g('kb_review') || null, pinned: !!($('#kb_pinned') || {}).checked,
    publishFrom: g('kb_from') ? new Date(g('kb_from')).toISOString() : null, hideAfter: g('kb_hide') ? new Date(g('kb_hide')).toISOString() : null });
  toast('Article saved.'); go('#/kb/' + r.id);
};

/* ---------------------------------------------------------------- service status / announcements */
VIEW.status = async () => {
  const cat = await catalogue(true);
  return `<div class="page-h"><div><h1>Service status and announcements</h1><p>Banners appear on every store's home page – outages, degraded service and planned maintenance (e.g. vendor release nights).</p></div>${S.me.isSpar ? `<div class="actions"><button class="btn pri" data-act="ann-new">${ic('plus', 15)} New announcement</button></div>` : ''}</div>
    ${banners(cat) || '<div class="alert ok">All services are running normally.</div>'}
    <div class="panel"><h3>Current and planned</h3>${table([{ h: 'Title', f: a => `<b>${esc(a.title)}</b><div class="small">${esc(a.body || '')}</div>` }, { h: 'Type', f: a => `<span class="badge">${esc(a.severity)}</span>` }, { h: 'Service', f: a => esc(a.service || 'All') }, { h: 'From', f: a => fdt(a.startsAt) }, { h: 'Until', f: a => a.endsAt ? fdt(a.endsAt) : 'until ended' },
      { h: '', f: a => S.me.isSpar ? `<button class="btn sm" data-act="ann-end" data-id="${a.id}">End now</button>` : '' }], cat.announcements, { empty: 'No announcements.', noTools: true })}</div>`;
};
ACT['ann-new'] = async () => {
  const cat = await catalogue();
  modal('New announcement', `<label class="f" for="anT">Title</label><input class="inp" id="anT"><label class="f" for="anB">Details</label><textarea class="inp" id="anB" rows="3"></textarea>
    <div class="fgrid"><div><label class="f" for="anS">Type</label><select class="inp" id="anS"><option value="OUTAGE">Outage</option><option value="DEGRADED">Degraded</option><option value="MAINTENANCE">Planned maintenance</option><option value="INFO">Information</option></select></div>
    <div><label class="f" for="anV">Service</label><select class="inp" id="anV"><option value="">All</option>${cat.services.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>
    <div><label class="f" for="anF">From</label><input class="inp" type="datetime-local" id="anF"></div><div><label class="f" for="anU">Until (optional)</label><input class="inp" type="datetime-local" id="anU"></div></div>`,
  [{ label: 'Cancel' }, { label: 'Publish', cls: 'pri', run: async ov => { await api('POST', 'announcements', { title: val(ov, '#anT'), body: val(ov, '#anB'), severity: val(ov, '#anS'), serviceId: val(ov, '#anV') ? +val(ov, '#anV') : null, startsAt: val(ov, '#anF'), endsAt: val(ov, '#anU') }); toast('Published.'); S.cat = null; render(); } }], 'wide');
};
ACT['ann-end'] = async el => { await api('POST', `announcements/${el.dataset.id}/end`, {}); toast('Ended.'); S.cat = null; render(); };

/* ---------------------------------------------------------------- users (SPAR supervisors: everyone; IR owners and vendor coordinators: their own people) */
const ROLE_L = { IR_OWNER: 'Store owner', IR_MANAGER: 'Store manager', IR_STAFF: 'Store staff', VENDOR_COORD: 'Vendor coordinator', VENDOR_AGENT: 'Vendor agent', SPAR_AGENT: 'SPAR IT agent', SPAR_SUPERVISOR: 'SPAR IT supervisor', SPAR_ADMIN: 'SPAR IT administrator', MD_PROCESSOR: 'Master Data processor', MD_APPROVER: 'Master Data approver' };
let USERS = [], ORGS = [];
VIEW.users = async () => {
  USERS = await api('GET', 'users');
  if (S.me.isSup) ORGS = await api('GET', 'admin/orgs');
  return `<div class="page-h"><div><h1>${S.me.isSup ? 'Users' : 'Our users'}</h1><p>${S.me.isSup ? 'Everyone with access: SPAR IT, vendor and SaveMor store people.' : 'Invite your people, change their role or switch them off when they leave. You confirm this list every quarter.'}</p></div><div class="actions"><button class="btn pri" data-act="user-edit">${ic('plus', 15)} Invite a person</button></div></div>
    <div class="panel">${table([{ h: 'Name', f: u => `<b>${esc(u.name)}</b><div class="small muted mono">${esc(u.userName)}</div>`, v: u => u.name }, { h: 'Organisation', f: u => esc(u.org) + `<div class="small muted">${esc(u.orgType)}</div>`, v: u => u.org },
      { h: 'Role', f: u => esc(ROLE_L[u.role] || u.role) + (u.onCall ? ' <span class="badge b-red">on call</span>' : '') }, { h: 'Contact', f: u => esc([u.email, u.mobile].filter(Boolean).join(' · ')) },
      { h: 'Status', f: u => `<span class="badge ${u.status === 'ACTIVE' ? 'b-green' : u.status === 'INVITED' ? 'b-amber' : ''}">${esc(u.status)}</span>${u.invitePending ? '<div class="small muted">invitation sent</div>' : ''}`, v: u => u.status }, { h: 'Last sign-in', f: u => u.lastSignIn ? fdt(u.lastSignIn) : '<span class="muted">never</span>', v: u => u.lastSignIn || '' },
      { h: '', f: u => `<button class="btn sm" data-act="user-edit" data-id="${u.id}">Edit</button> <button class="btn sm" data-act="user-invite" data-id="${u.id}">${u.status === 'INVITED' ? 'Resend invitation' : 'Password link'}</button>` }], USERS, { empty: 'No users yet.' })}</div>`;
};
ACT['user-edit'] = async el => {
  const u = el.dataset.id ? USERS.find(x => x.id === +el.dataset.id) : { orgId: S.me.user.orgId, role: S.me.canGrant[S.me.canGrant.length - 1], status: 'INVITED' };
  const cat = await catalogue();
  const roles = S.me.canGrant;
  const orgs = S.me.isSup ? ORGS.filter(o => o.status === 'ACTIVE') : [{ id: S.me.user.orgId, name: S.me.user.orgName, type: S.me.user.orgType }];
  const sites = id => (S.me.isSpar ? cat.sites : cat.sites).filter(s => s.orgId === id);
  const mySites = String(u.sites || '').split(',').filter(Boolean).map(Number);
  modal(u.id ? 'Edit ' + u.name : 'Invite a person', `<div class="fgrid">
    ${S.me.isSup && !u.id ? `<div class="full"><label class="f" for="ueO">Organisation</label><select class="inp" id="ueO" data-change="ue-org">${orgs.map(o => `<option value="${o.id}" ${o.id === u.orgId ? 'selected' : ''}>${esc(o.name)} (${esc(o.type)})</option>`).join('')}</select></div>` : `<input type="hidden" id="ueO" value="${u.orgId}">`}
    <div><label class="f req" for="ueN">Full name</label><input class="inp" id="ueN" value="${attr(u.name || '')}"></div>
    ${u.id ? `<div><label class="f">User name</label><div class="mono" style="padding:8px 0">${esc(u.userName)}</div></div>` : `<div><label class="f req" for="ueU">User name</label><input class="inp" id="ueU" placeholder="e.g. nimal.perera"></div>`}
    <div><label class="f req" for="ueE">E-mail</label><input class="inp" id="ueE" type="email" value="${attr(u.email || '')}"></div><div><label class="f" for="ueM">Mobile</label><input class="inp" id="ueM" value="${attr(u.mobile || '')}"></div>
    <div><label class="f" for="ueR">Role</label><select class="inp" id="ueR">${roles.map(r => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${esc(ROLE_L[r])}</option>`).join('')}</select></div>
    <div><label class="f" for="ueJ">Job title</label><input class="inp" id="ueJ" value="${attr(u.jobTitle || '')}"></div>
    ${u.id ? `<div><label class="f" for="ueS">Status</label><select class="inp" id="ueS">${['ACTIVE', 'SUSPENDED', 'INACTIVE'].map(s => `<option value="${s}" ${u.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>` : ''}
    <div class="full" id="ueSites">${sitePicker(sites(u.orgId), mySites)}</div>
    ${S.me.isSup ? `<div><label class="chk"><input type="checkbox" id="ueC" ${u.onCall ? 'checked' : ''}> On call (SPAR IT – urgent alerts)</label></div>` : ''}
    </div><p class="small muted">${u.id ? '' : 'An invitation e-mail with a link (valid 72 hours) lets the person choose their own password.'}</p>`,
  [{ label: 'Cancel' }, { label: u.id ? 'Save' : 'Send invitation', cls: 'pri', run: async ov => {
    const r = await api('POST', 'users', { id: u.id || null, orgId: +val(ov, '#ueO'), name: val(ov, '#ueN'), userName: val(ov, '#ueU'), email: val(ov, '#ueE'), mobile: val(ov, '#ueM'), role: val(ov, '#ueR'), jobTitle: val(ov, '#ueJ'), status: val(ov, '#ueS') || null,
      sites: $$('#ueSites input[type=checkbox]:checked', ov).map(c => +c.value), onCall: !!val(ov, '#ueC') });
    if (r.inviteLink) showLink(r.inviteLink); else toast(r.mailed ? 'Invitation e-mailed.' : 'Saved.');
    render();
  } }], 'wide');
};
function sitePicker(sites, chosen) {
  if (!sites.length) return '';
  return `<label class="f">Stores <span class="muted">(none ticked = all stores of the organisation)</span></label><div style="display:flex;flex-wrap:wrap;gap:4px 16px">${sites.map(s => `<label class="chk"><input type="checkbox" value="${s.id}" ${chosen.includes(s.id) ? 'checked' : ''}> ${esc(s.name)}</label>`).join('')}</div>`;
}
ACT['ue-org'] = async el => { const cat = await catalogue(); $('#ueSites').innerHTML = sitePicker(cat.sites.filter(s => s.orgId === +el.value), []); };
function showLink(link) {
  modal('Invitation link', `<div class="alert warn">E-mail is not set up yet, so pass this link to the person yourself (in person, by phone or a private message – not a group). It works once and expires in 72 hours.</div><input class="inp mono" readonly value="${attr(link)}" id="lnk">`,
    [{ label: 'Copy', cls: 'pri', run: () => { navigator.clipboard && navigator.clipboard.writeText(link); toast('Copied.'); return false; } }, { label: 'Close' }], 'wide');
}
ACT['user-invite'] = async el => { const r = await api('POST', `users/${el.dataset.id}/invite`, {}); if (r.link) showLink(r.link); else toast('Link e-mailed to the person.'); render(); };

/* ---------------------------------------------------------------- my profile */
VIEW.profile = () => {
  const u = S.me.user;
  return `<div class="page-h"><div><h1>My profile</h1><p>${esc(u.orgName)} · ${esc(S.me.roleLabel)}</p></div></div>
    <div class="grid2"><div class="panel"><h3>My details</h3><div class="pb"><div class="fgrid">
      <div class="full"><label class="f req" for="prN">Name</label><input class="inp" id="prN" value="${attr(u.name)}"></div>
      <div><label class="f" for="prE">E-mail</label><input class="inp" id="prE" type="email" value="${attr(u.email || '')}"></div><div><label class="f" for="prM">Mobile</label><input class="inp" id="prM" value="${attr(u.mobile || '')}"></div>
      <div class="full"><label class="f" for="prJ">Job title</label><input class="inp" id="prJ" value="${attr(u.jobTitle || '')}"></div>
      <div class="full"><label class="chk"><input type="checkbox" id="prX" ${u.notifyEmail ? 'checked' : ''}> E-mail me about my tickets (you always see notifications here)</label></div></div>
      <div style="margin-top:10px"><button class="btn pri" data-act="profile-save">Save</button> <button class="btn" data-act="change-password">Change password</button></div></div></div>
    <div class="panel"><h3>Account</h3><div class="pb"><dl class="kv"><dt>User name</dt><dd class="mono">${esc(u.userName)}</dd><dt>Organisation</dt><dd>${esc(u.orgName)}</dd><dt>Role</dt><dd>${esc(S.me.roleLabel)}</dd>
      ${S.me.sites.length ? `<dt>Stores</dt><dd>${esc(S.me.sites.map(s => s.name).join(', '))}</dd>` : ''}${u.supportPlan && S.me.isIr ? `<dt>Support plan</dt><dd>${esc(u.supportPlan)}</dd>` : ''}</dl>
      <p class="small muted">Your personal data is used only to handle your tickets (Sri Lanka PDPA No. 9 of 2022). See Privacy and my data below.</p></div></div></div>`;
};
ACT['profile-save'] = async () => { await api('PUT', 'me', { name: $('#prN').value, email: $('#prE').value, mobile: $('#prM').value, jobTitle: $('#prJ').value, notifyEmail: $('#prX').checked }); toast('Saved.'); S.me = null; render(); };

/* ---------------------------------------------------------------- our stores (IR owner) */
VIEW.stores = async () => {
  const [sites, items] = await Promise.all([api('GET', 'admin/sites'), api('GET', 'admin/items')]);
  return `<div class="page-h"><div><h1>Our stores</h1><p>Store details and the devices SPAR IT and the vendor know about. Tell SPAR IT about changes (Report a problem › Other / questions).</p></div></div>
    ${sites.map(s => `<div class="panel"><h3>${esc(s.name)} <span class="small muted">${esc(s.code)}</span></h3><div class="pb"><dl class="kv"><dt>Address</dt><dd>${esc([s.address, s.city].filter(Boolean).join(', ') || '—')}</dd><dt>Phone</dt><dd>${esc(s.phone || '—')}</dd><dt>Opening hours</dt><dd>${esc(s.openingHours || '—')}</dd></dl></div>
      ${table([{ h: 'Device', f: x => `<b>${esc(x.name)}</b> <span class="small muted">${esc(x.kind)}</span>` }, { h: 'Model', f: x => esc(x.model || '') }, { h: 'Serial', f: x => `<span class="mono small">${esc(x.serial || '')}</span>` }, { h: 'Version', f: x => esc(x.version || '') }], items.filter(x => x.siteId === s.id && x.status === 'ACTIVE'), { noTools: true, empty: 'No devices recorded.' })}</div>`).join('') || '<div class="empty">No stores recorded yet.</div>'}`;
};
