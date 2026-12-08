/* IR Helpdesk reports on the SPAR corporate reporting standard (js/report-core.js). Loaded last: replaces the Reports page and
   the report maker's result with standard report documents. The period and filter bar applies to every report type. */
'use strict';
SparReport.config({
  org: () => brandName(), system: () => 'Partner Portal', logo: () => '/api/brand/logo', brand: () => brandHex(),
  by: () => (S.me && S.me.user ? S.me.user.name + ' (' + S.me.user.orgName + ')' : ''), t: s => tr(s),
  // what leaves the system is written in the audit log
  onExport: (doc, format) => { const t = (doc.sections || []).find(s => s.type === 'table'); api('POST', 'reports/exported', { title: doc.title, format, rows: t ? t.rows.length : 0 }).catch(() => { }); },
});
let RS_TYPE = 'summary';
const RS_FIELDS = ['number', 'title', 'org', 'site', 'provider', 'service', 'requestType', 'priority', 'status', 'open', 'assignee', 'team', 'vendor', 'vendorStatus', 'created', 'resolved', 'ageDays', 'responseMin', 'resolveHours', 'slaMet', 'vendorMet', 'csat', 'reopened', 'major', 'source', 'extNumber', 'extState', 'accepted', 'acceptMin', 'rejectCode', 'transfers', 'toMypos', 'toSpar', 'transferCode', 'collabs', 'collabHours', 'loggedBy', 'hour'];
const rsPct = (a, b) => b ? Math.round(a / b * 1000) / 10 + ' %' : null;
const rsAvg = a => { const v = a.filter(x => x !== '' && x != null && !isNaN(+x)).map(Number); return v.length ? Math.round(v.reduce((s, n) => s + n, 0) / v.length * 10) / 10 : null; };
const rsBars = (rows, title, k, top) => { const m = new Map(); rows.forEach(r => { const x = r[k] || '(none)'; m.set(x, (m.get(x) || 0) + 1); }); return { type: 'bars', title, drill: 1, rows: [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, top || 10) }; };
const rsApiBars = (title, rows) => ({ type: 'bars', title, drill: 1, rows: (rows || []).map(x => ({ label: x.label, value: x.count })) });
const rsLink = r => '#/ticket/' + r.__id;
const rsTicketCols = keys => keys.map(k => ({ number: { k, l: 'Ticket no.' }, title: { k, l: 'Title', wrap: 1 }, org: { k, l: 'IR organisation' }, site: { k, l: 'Store' }, provider: { k, l: 'Support' }, service: { k, l: 'Topic' }, requestType: { k, l: 'Issue type' }, priority: { k, l: 'Priority', type: 'status' }, status: { k, l: 'Status', type: 'status' }, assignee: { k, l: 'Assigned to' }, vendor: { k, l: 'Vendor' }, created: { k, l: 'Created', type: 'date' }, resolved: { k, l: 'Resolved', type: 'date' }, ageDays: { k, l: 'Age (days)', type: 'num' }, responseMin: { k, l: 'First response (min)', type: 'num' }, resolveHours: { k, l: 'Resolution (hours)', type: 'num' }, slaMet: { k, l: 'SLA met', type: 'status' }, csat: { k, l: 'Rating (1–5)', type: 'num' }, reopened: { k, l: 'Reopened', type: 'num' } }[k]));
/** A summary table: one row per value of a field, with volume, SLA and speed. */
function rsPerf(rows, k, label) {
  const m = new Map(); rows.forEach(r => { const x = r[k] || '(none)'; if (!m.has(x)) m.set(x, []); m.get(x).push(r); });
  const out = [...m.entries()].map(([name, xs]) => {
    const base = xs.filter(r => r.slaMet), met = base.filter(r => r.slaMet === 'Yes').length;
    return { name, tickets: xs.length, open: xs.filter(r => r.open === 'Open').length, resolved: xs.filter(r => r.resolved).length, sla: base.length ? Math.round(met / base.length * 1000) / 10 : '', resp: rsAvg(xs.map(r => r.responseMin)), hours: rsAvg(xs.map(r => r.resolveHours)), csat: rsAvg(xs.map(r => r.csat)) };
  }).sort((a, b) => b.tickets - a.tickets);
  return { type: 'table', title: label, cols: [{ k: 'name', l: label }, { k: 'tickets', l: 'Tickets', type: 'num', total: 'sum' }, { k: 'open', l: 'Open', type: 'num', total: 'sum' }, { k: 'resolved', l: 'Resolved', type: 'num', total: 'sum' }, { k: 'sla', l: 'SLA met %', type: 'pct' }, { k: 'resp', l: 'First response (min)', type: 'num' }, { k: 'hours', l: 'Resolution (hours)', type: 'num' }, { k: 'csat', l: 'Rating (1–5)', type: 'num' }], rows: out };
}
const rsCoreKpis = rows => {
  const open = rows.filter(r => r.open === 'Open'), res = rows.filter(r => r.resolved), base = rows.filter(r => r.slaMet), met = base.filter(r => r.slaMet === 'Yes').length;
  return [{ l: 'Tickets', v: rows.length }, { l: 'Open now', v: open.length }, { l: 'Resolved', v: res.length }, { l: 'SLA met', v: rsPct(met, base.length), sub: base.length + ' resolved with SLA', tone: base.length && met / base.length < 0.8 ? 'warn' : '' }, { l: 'Resolution time', v: rsAvg(rows.map(r => r.resolveHours)) == null ? null : rsAvg(rows.map(r => r.resolveHours)) + ' h', sub: 'average' }];
};
const RS_TYPES = () => {
  const m = S.me, all = [
    ['summary', 'Executive summary', 1], ['register', 'Ticket register', 1], ['open', 'Open tickets and ageing', 1], ['sla', 'SLA performance', 1],
    ['stores', 'Store performance', !m.isVendor], ['services', 'Topic and issue analysis', 1], ['orgs', 'IR organisation performance', m.isSpar],
    ['vendor', 'Vendor underpinning contract (UC)', m.isSpar || m.role === 'VENDOR_COORD'], ['csat', 'Customer satisfaction', 1],
    ['issues', 'Repeated issues and locations', 1], ['channels', 'Submission channels', 1], ['routing', 'Routing, transfers and rejections', !m.isIr], ['ext', 'myPOS ticket reconciliation', !m.isIr], ['team', 'Team workload', !m.isIr],
  ];
  return all.filter(x => x[2]);
};
const RS_BUILD = {
  issues: rows => {
    const key = r => (r.site || '') + ' | ' + (r.requestType || r.service), m = new Map(); rows.forEach(r => { const k = key(r); m.set(k, (m.get(k) || []).concat(r)); });
    const rep = [...m.entries()].filter(x => x[1].length > 1).map(([k, xs]) => ({ store: xs[0].site, issue: xs[0].requestType || xs[0].service, tickets: xs.length, open: xs.filter(r => r.open === 'Open').length, last: xs.map(r => r.created).sort().pop() })).sort((a, b) => b.tickets - a.tickets);
    const stores = new Set(rows.map(r => r.site).filter(Boolean)).size;
    return { kpis: [{ l: 'Tickets', v: rows.length }, { l: 'Stores with tickets', v: stores }, { l: 'Tickets per store', v: stores ? Math.round(rows.length / stores * 10) / 10 : null, sub: 'in this period' }, { l: 'Repeated issues', v: rep.length, sub: 'same issue, same store', tone: rep.length ? 'warn' : '' }],
      sections: [rsBars(rows, 'Stores with most tickets', 'site'), rsBars(rows, 'Top topics', 'service'), rsBars(rows, 'Top issues', 'requestType'), { type: 'bars', title: 'Peak hours', rows: [...Array(24).keys()].map(h => ({ label: String(h).padStart(2, '0') + ':00', value: rows.filter(r => +r.hour === h).length })).filter(x => x.value) }, { type: 'table', title: 'Repeated issues by store', note: 'A high count is a place to look, not a judgement of the store.', cols: [{ k: 'store', l: 'Store' }, { k: 'issue', l: 'Issue' }, { k: 'tickets', l: 'Tickets', type: 'num', total: 'sum' }, { k: 'open', l: 'Open', type: 'num', total: 'sum' }, { k: 'last', l: 'Latest', type: 'date' }], rows: rep, empty: 'No issue repeated at the same store in this period.' }] };
  },
  channels: rows => {
    const n = c => rows.filter(r => r.source === c).length;
    return { kpis: [{ l: 'Partner Portal', v: n('Partner Portal') }, { l: 'Phone Call', v: n('Phone Call') }, { l: 'WhatsApp', v: n('WhatsApp') }, { l: 'Email', v: n('Email') }, { l: 'In Person', v: n('In Person') }], sections: [rsBars(rows, 'By submission channel', 'source'), rsBars(rows.filter(r => r.source !== 'Partner Portal'), 'Logged on behalf, by store', 'site'), rsPerf(rows, 'source', 'Submission channel')] };
  },
  routing: rows => {
    const moved = rows.filter(r => +r.transfers > 0), rej = rows.filter(r => r.rejectCode);
    return { kpis: [{ l: 'Transferred', v: moved.length, sub: rsPct(moved.length, rows.length) }, { l: 'SPAR to myPOS', v: rows.reduce((n, r) => n + (+r.toMypos || 0), 0) }, { l: 'myPOS to SPAR', v: rows.reduce((n, r) => n + (+r.toSpar || 0), 0) }, { l: 'Rejected by myPOS', v: rej.length, tone: rej.length ? 'warn' : '' }, { l: 'Time to accept', v: rsAvg(rows.map(r => r.acceptMin)) == null ? null : rsAvg(rows.map(r => r.acceptMin)) + ' min', sub: 'average' }, { l: 'Master Data involved', v: rows.filter(r => +r.collabs > 0).length, sub: rsAvg(rows.map(r => r.collabHours)) == null ? '' : rsAvg(rows.map(r => r.collabHours)) + ' h to answer' }],
      sections: [rsBars(moved, 'Top transfer reasons', 'transferCode'), rsBars(rej, 'Top reject reasons', 'rejectCode'), { type: 'table', title: 'Transferred and rejected tickets', cols: rsTicketCols(['number', 'title', 'site', 'provider', 'status', 'created']).concat({ k: 'transfers', l: 'Transfers', type: 'num' }, { k: 'transferCode', l: 'Transfer reason' }, { k: 'rejectCode', l: 'Reject reason' }), rows: rows.filter(r => +r.transfers > 0 || r.rejectCode), link: rsLink, empty: 'None in this period.' }], orientation: 'landscape' };
  },
  ext: rows => {
    const my = rows.filter(r => r.extState), miss = my.filter(r => r.extState === 'Missing');
    return { kpis: [{ l: 'myPOS tickets', v: my.length }, { l: 'Number recorded', v: my.filter(r => r.extState === 'Recorded').length }, { l: 'Missing', v: miss.length, tone: miss.length ? 'bad' : '' }, { l: 'Exception recorded', v: my.filter(r => /^Exception/.test(r.extState)).length }, { l: 'Not accepted yet', v: my.filter(r => /^Not accepted/.test(r.extState)).length }],
      sections: [rsBars(my, 'State of the myPOS number', 'extState'), { type: 'table', title: 'Reconciliation', cols: [{ k: 'number', l: 'SaveMor ticket no.' }, { k: 'extNumber', l: 'myPOS ticket no.' }, { k: 'extState', l: 'State', type: 'status' }, { k: 'site', l: 'Store' }, { k: 'status', l: 'Status', type: 'status' }, { k: 'accepted', l: 'Accepted', type: 'date' }, { k: 'resolved', l: 'Resolved', type: 'date' }], rows: my, link: rsLink, empty: 'No myPOS tickets in this period.' }], orientation: 'landscape' };
  },
  team: rows => {
    const open = rows.filter(r => r.open === 'Open');
    return { subtitle: 'Operational context only: not a measure of any one person.', kpis: [{ l: 'Open', v: open.length }, { l: 'Not assigned', v: open.filter(r => !r.assignee).length, tone: open.some(r => !r.assignee) ? 'warn' : '' }, { l: 'Resolved', v: rows.filter(r => r.resolved).length }, { l: 'Reopened', v: rows.filter(r => +r.reopened > 0).length }], sections: [rsBars(open, 'Open by person', 'assignee'), rsBars(rows, 'Tickets by team', 'team'), rsPerf(rows, 'team', 'Team'), rsPerf(rows, 'assignee', 'Assigned to')] };
  },
  summary: async () => {
    const d = await api('GET', 'reports/dashboard?' + qs(RF)), k = d.kpi, v = d.vendor, m = S.me;
    const pct = x => x == null ? null : x + ' %';
    const kpis = [{ l: 'Tickets', v: k.tickets }, { l: 'Open now', v: k.open, sub: k.overdue + ' past due', tone: k.overdue ? 'warn' : '' }, { l: 'Resolved', v: k.resolved }, { l: 'SLA met', v: pct(k.slaMet), sub: k.slaBase + ' resolved with SLA' },
      { l: 'First response', v: k.firstResponseMin == null ? null : Math.round(k.firstResponseMin) + ' min', sub: 'average' }, { l: 'Resolution time', v: k.resolveHours == null ? null : k.resolveHours + ' h', sub: 'average' }, { l: 'Satisfaction', v: k.csat == null ? null : k.csat + ' / 5', sub: k.csatCount + ' ratings' }, { l: 'Reopened', v: k.reopened, sub: k.reopenRate == null ? '' : k.reopenRate + ' %' }, { l: 'Not assigned', v: k.unassigned, tone: k.unassigned ? 'warn' : '' }];
    if (!m.isIr) kpis.push({ l: 'Pending myPOS review', v: k.pendingReview, tone: k.pendingReview ? 'warn' : '' }, { l: 'Rejected', v: k.rejected }, { l: 'Transferred', v: k.transferred, sub: k.transferRate == null ? '' : k.transferRate + ' %' }, { l: 'Time to accept', v: k.acceptMin == null ? null : Math.round(k.acceptMin) + ' min', sub: 'average' }, { l: 'Missing myPOS number', v: k.extMissing, tone: k.extMissing ? 'bad' : '' }, { l: 'Waiting: SPAR / Master Data', v: k.waitingSpar + ' / ' + k.waitingMd });
    if (m.isSpar) kpis.push({ l: 'First-contact resolution', v: pct(k.fcr) }, { l: 'Major incidents', v: k.major, tone: k.major ? 'bad' : '' });
    const sections = [{ type: 'trend', title: 'Created and resolved per day', x: (d.trend || []).map(x => x.day), series: [{ l: 'Created', vals: (d.trend || []).map(x => x.created) }, { l: 'Resolved', vals: (d.trend || []).map(x => x.resolved) }] },
      rsApiBars('By topic', d.byService), rsApiBars('Top issues', d.byType), rsApiBars('By priority', d.byPriority), rsApiBars('By support area', d.byProvider), rsApiBars('By submission channel', d.byChannel)];
    if (!m.isVendor) sections.push(rsApiBars('Stores with most tickets', d.bySite));
    if (m.isSpar) sections.push(rsApiBars('IR organisations', d.byOrg), rsApiBars('By team', d.byTeam));
    sections.push(rsApiBars('Open tickets by age', d.age), rsApiBars('By status', d.byStatus));
    if (v) sections.push({ type: 'kv', title: 'Vendor underpinning contract (UC)', rows: [['Tickets passed to vendor', v.tickets], ['Response met', pct(v.respondMet) || '—'], ['Workaround met', pct(v.restoreMet) || '—'], ['Permanent fix met', pct(v.fixMet) || '—'], ['Returned to SPAR', v.returned], ['Open with vendor', v.open + ' (' + v.awaitingAccept + ' not accepted)']] });
    return { title: m.isVendor ? 'UC performance' : 'Executive summary', kpis, sections };
  },
  register: rows => ({ kpis: rsCoreKpis(rows), sections: [{ type: 'table', title: 'Tickets', cols: rsTicketCols(['number', 'title', 'site', 'provider', 'service', 'priority', 'status', 'assignee', 'created', 'resolved']), rows, link: rsLink }], orientation: 'landscape' }),
  open: rows => {
    const open = rows.filter(r => r.open === 'Open').sort((a, b) => (+b.ageDays || 0) - (+a.ageDays || 0));
    return { kpis: [{ l: 'Open tickets', v: open.length }, { l: 'Critical and high', v: open.filter(r => /Critical|High/.test(r.priority)).length, tone: 'warn' }, { l: 'Not assigned', v: open.filter(r => !r.assignee).length }, { l: 'Over 7 days', v: open.filter(r => +r.ageDays > 7).length, tone: open.some(r => +r.ageDays > 7) ? 'bad' : '' }, { l: 'Average age', v: rsAvg(open.map(r => r.ageDays)) == null ? null : rsAvg(open.map(r => r.ageDays)) + ' days' }],
      sections: [rsBars(open, 'By priority', 'priority'), rsBars(open, 'By store', 'site'), { type: 'table', title: 'Open tickets, oldest first', cols: rsTicketCols(['number', 'title', 'site', 'priority', 'status', 'assignee', 'created', 'ageDays']), rows: open, link: rsLink }], orientation: 'landscape' };
  },
  sla: rows => {
    const base = rows.filter(r => r.slaMet), met = base.filter(r => r.slaMet === 'Yes').length, missed = base.filter(r => r.slaMet === 'No');
    return { kpis: [{ l: 'Resolved with SLA', v: base.length }, { l: 'SLA met', v: rsPct(met, base.length), tone: base.length && met / base.length < 0.8 ? 'warn' : 'good' }, { l: 'SLA missed', v: missed.length, tone: missed.length ? 'bad' : '' }, { l: 'First response', v: rsAvg(rows.map(r => r.responseMin)) == null ? null : rsAvg(rows.map(r => r.responseMin)) + ' min', sub: 'average' }, { l: 'Resolution time', v: rsAvg(rows.map(r => r.resolveHours)) == null ? null : rsAvg(rows.map(r => r.resolveHours)) + ' h', sub: 'average' }],
      sections: [rsPerf(rows, 'priority', 'Priority'), rsPerf(rows, 'provider', 'Support team'), { type: 'table', title: 'Tickets that missed the SLA', cols: rsTicketCols(['number', 'title', 'site', 'priority', 'assignee', 'created', 'resolved', 'resolveHours']), rows: missed, link: rsLink, empty: 'No tickets missed the SLA in this period.' }] };
  },
  stores: rows => ({ kpis: [{ l: 'Stores with tickets', v: new Set(rows.map(r => r.site)).size }].concat(rsCoreKpis(rows)), sections: [rsBars(rows, 'Stores with most tickets', 'site'), rsBars(rows.filter(r => r.open === 'Open'), 'Stores with most open tickets', 'site'), rsPerf(rows, 'site', 'Store')] }),
  services: rows => ({ kpis: rsCoreKpis(rows), sections: [rsBars(rows, 'By topic', 'service'), rsBars(rows, 'Top issues', 'requestType'), rsPerf(rows, 'service', 'Topic'), rsPerf(rows, 'requestType', 'Issue type')] }),
  orgs: rows => ({ kpis: [{ l: 'IR organisations', v: new Set(rows.map(r => r.org)).size }].concat(rsCoreKpis(rows)), sections: [rsBars(rows, 'IR organisations with most tickets', 'org'), rsPerf(rows, 'org', 'IR organisation')] }),
  vendor: rows => {
    const v = rows.filter(r => r.vendor), base = v.filter(r => r.vendorMet), met = base.filter(r => r.vendorMet === 'Yes').length;
    return { kpis: [{ l: 'Tickets with the vendor', v: v.length }, { l: 'Open', v: v.filter(r => r.open === 'Open').length }, { l: 'Restore target met', v: rsPct(met, base.length), sub: base.length + ' restored' }, { l: 'Returned to SPAR', v: v.filter(r => /RETURNED/i.test(r.vendorStatus)).length }],
      sections: [rsBars(v, 'By vendor status', 'vendorStatus'), rsBars(v, 'By topic', 'service'), { type: 'table', title: 'Vendor tickets', cols: rsTicketCols(['number', 'title', 'site', 'vendor', 'priority', 'status', 'created', 'resolved']).concat({ k: 'vendorMet', l: 'UC met', type: 'status' }), rows: v, link: rsLink, empty: 'No tickets with a vendor in this period.' }], orientation: 'landscape' };
  },
  csat: rows => {
    const rated = rows.filter(r => r.csat !== '' && r.csat != null), low = rated.filter(r => +r.csat <= 2).sort((a, b) => +a.csat - +b.csat);
    const dist = [5, 4, 3, 2, 1].map(n => ({ label: n + ' / 5', value: rated.filter(r => +r.csat === n).length }));
    return { kpis: [{ l: 'Average rating', v: rsAvg(rated.map(r => r.csat)) == null ? null : rsAvg(rated.map(r => r.csat)) + ' / 5' }, { l: 'Ratings received', v: rated.length }, { l: 'Response rate', v: rsPct(rated.length, rows.filter(r => r.resolved).length), sub: 'of resolved tickets' }, { l: 'Low ratings (1–2)', v: low.length, tone: low.length ? 'bad' : '' }],
      sections: [{ type: 'bars', title: 'Ratings', rows: dist }, rsBars(rated, 'Rated tickets by store', 'site'), { type: 'table', title: 'Low ratings to follow up', cols: rsTicketCols(['number', 'title', 'site', 'service', 'assignee', 'resolved', 'csat']), rows: low, link: rsLink, empty: 'No low ratings in this period.' }] };
  },
};
function rsMeta() {
  const s = scopeInfo();
  return [['Period', s.period], ['Stores', s.storeLine.length > 170 ? s.storeLine.slice(0, 170) + '…' : s.storeLine], ['Filters', s.filters]];
}
async function rsRows() {
  const r = await api('POST', 'reports/run', { cols: RS_FIELDS, filters: [], groupBy: '', sort: '', dir: 'desc', limit: 20000, scope: Object.assign({}, RF) });
  return r.rows.map(row => { const o = { __id: row[row.length - 1] }; r.columns.forEach((c, i) => { o[c.key] = row[i] == null ? '' : row[i]; }); return o; });
}
VIEW.reports = async () => {
  await catalogue();
  const types = RS_TYPES(), m = S.me;
  if (!types.some(t => t[0] === RS_TYPE)) RS_TYPE = types[0][0];
  const label = types.find(t => t[0] === RS_TYPE)[1], build = RS_BUILD[RS_TYPE];
  const part = await (RS_TYPE === 'summary' ? build() : rsRows().then(build));
  const doc = Object.assign({ key: 'hd:' + RS_TYPE, category: 'IR Helpdesk', title: label, meta: rsMeta() }, part);
  const body = SparReport.html(doc);
  return `<div class="page-h no-print"><div><h1>${m.isVendor ? 'UC performance' : 'Reports'}</h1><p>${m.isIr ? 'Your stores' : m.isVendor ? 'Tickets passed to ' + esc(m.user.orgName) : 'All SaveMor stores'}</p></div>
      <div class="actions"><select class="inp" style="width:auto;max-width:280px" aria-label="${attr(tr('Choose report'))}" data-change="rs-type">${types.map(t => `<option value="${t[0]}" ${t[0] === RS_TYPE ? 'selected' : ''}>${esc(t[1])}</option>`).join('')}</select>${m.isSpar || m.role === 'IR_OWNER' ? '<a class="btn" href="#/maker">Report maker</a>' : ''}${SparReport.actions(doc.key)}</div></div>
    ${filterBar('rd')}${body}`;
};
ACT['rs-type'] = el => { RS_TYPE = el.value; render(); };
// a bar opens the tickets behind it, under the same filters
let RS_Q = '';
ACT['rs-drill'] = el => { RS_Q = el.dataset.q; RS_TYPE = 'register'; render(); };
const rsView = VIEW.reports;
VIEW.reports = async (...a) => { const h = await rsView(...a); if (RS_Q) { const q = RS_Q; RS_Q = ''; after(() => { const i = $('.sr-q'); if (i) { i.value = q; i.dispatchEvent(new Event('input', { bubbles: true })); } }); } return h; };

/* the report maker keeps its definition screen; its result is a standard report */
const rsMakerBase = VIEW.maker;
VIEW.maker = async (...a) => {
  const res = RM_RES; RM_RES = null;
  let page;
  try { page = await rsMakerBase(...a); } finally { RM_RES = res; }
  if (!res) return page;
  const title = RM.name || 'Custom report', F = RM_FIELDS || [];
  const fl = (RM.filters || []).map(x => { const f = F.find(y => y.key === x.field), o = f ? (OPS[f.type] || []).find(p => p[0] === x.op) : null; return (f ? f.label : x.field) + ' ' + (o ? o[1] : x.op) + (x.value ? ' ' + x.value : ''); });
  const meta = rsMeta(); if (fl.length) meta.push(['Conditions', fl.join(' · ')]);
  let doc;
  if (res.groups) {
    doc = { key: 'hd:maker', category: 'IR Helpdesk · Report maker', title, meta, kpis: [{ l: 'Tickets', v: res.total }, { l: 'Groups', v: res.groups.length }],
      orientation: RM.orientation || undefined, sections: (RM.chart === 'none' ? [] : [{ type: 'bars', title: res.groupLabel, rows: res.groups.slice(0, 15).map(g => ({ label: g.key, value: g.value })) }]).concat([{ type: 'table', title: res.groupLabel, cols: [{ k: 'key', l: res.groupLabel }, { k: 'value', l: res.valueLabel, type: 'num' }, { k: 'n', l: 'Tickets', type: 'num', total: 'sum' }], rows: res.groups }]) };
  } else {
    const rows = res.rows.map(row => { const o = { __id: row[row.length - 1] }; res.columns.forEach((c, i) => { o[c.key] = row[i] == null ? '' : row[i]; }); return o; });
    doc = { key: 'hd:maker', category: 'IR Helpdesk · Report maker', title, meta, kpis: [{ l: 'Tickets', v: res.total }, res.total > rows.length ? { l: 'Shown', v: rows.length } : null], orientation: RM.orientation || undefined,
      sections: [{ type: 'table', cols: res.columns.map(c => ({ k: c.key, l: c.label, type: c.type === 'number' ? 'num' : c.type === 'date' ? 'date' : /status|priority/i.test(c.key) ? 'status' : 'text', wrap: c.key === 'title' })), rows, link: rsLink }] };
  }
  return page + `<div class="actions no-print" id="rmOut" style="justify-content:flex-end;margin:0 0 8px">${SparReport.actions(doc.key)}</div>${SparReport.html(doc)}`;
};

/* ---------------------------------------------------------------- every other list and screen */
const rsTableDoc = (T, title) => ({ key: 'table', category: 'IR Helpdesk', title, fileName: title, meta: [['Report date', SparReport.fmtDate(localDay())], T.filter ? ['Rows containing', T.filter] : null].filter(Boolean),
  sections: [{ type: 'table', cols: T.cols.map((c, i) => ({ c, i })).filter(x => x.c.h).map(x => ({ k: 'c' + x.i, l: x.c.h, type: x.c.num ? 'num' : undefined })), rows: (T.shown || T.rows).map(r => { const o = {}; T.cols.forEach((c, i) => { if (!c.h) return; const v = c.v ? c.v(r) : stripTags(c.f(r)); o['c' + i] = typeof v === 'number' ? v : v == null ? '' : String(v); }); return o; }) }] });
const rsPageTitle = () => { const h = $('#view .page-h h1') || $('#view h1'); return h ? h.textContent.trim() : 'Helpdesk'; };
ACT['tbl-excel'] = el => { const T = TABLES.get(el.dataset.t); if (T) return SparReport.run(rsTableDoc(T, rsPageTitle()), 'xlsx'); };
ACT['tbl-pdf'] = el => { const T = TABLES.get(el.dataset.t); if (T) return SparReport.run(rsTableDoc(T, rsPageTitle()), 'pdf'); };
const rsTable = table;
table = function () { return String(rsTable.apply(this, arguments)).replace(/<button class="btn sm" data-act="tbl-excel" data-t="([^"]+)">/, '<button class="btn sm" data-act="tbl-pdf" data-t="$1">PDF</button>$&'); };
/* the Report button on working screens */
SparReport.config({
  pageReport: format => {
    const root = $('#view'); if (!root) return;
    const title = rsPageTitle(), doc = SparReport.fromElement(root, { key: 'screen', category: 'IR Helpdesk', title, fileName: title, meta: [['Report date', SparReport.fmtDate(localDay())]] });
    if (!doc.sections.length && !doc.kpis.length) { toast('There is nothing on this screen to report.', 'err'); return; }
    return SparReport.run(doc, format);
  },
});
for (const v of ['home', 'tickets', 'md', 'status', 'orgs', 'stores', 'users']) {
  const base = VIEW[v]; if (!base) continue;
  VIEW[v] = async (...a) => { const h = await base(...a); return typeof h === 'string' && S.me && !S.me.isIr ? h.replace(/(<div class="page-h[^"]*">[\s\S]*?<div class="actions[^"]*">)/, '$1' + SparReport.pageMenu()) : h; };
}
/* test scenarios and one item request as standard reports */
ACT['tc-print'] = () => {
  const cases = (window.SPAR_TESTCASES || {})[TC_SET] || [], res = tcLoad(), L = Object.fromEntries(TC_RES);
  const done = c => (res[c[0]] || {}).r;
  return SparReport.run({ key: 'tests', category: 'Testing', title: TC_SET === 'savemor' ? 'Test scenarios – SaveMor Partner Portal' : 'Test scenarios – SPAR corporate system', meta: [['Test site', location.host]], orientation: 'landscape',
    kpis: [{ l: 'Scenarios', v: cases.length }, { l: 'Tested', v: cases.filter(done).length }, { l: 'Not tested', v: cases.filter(c => !done(c)).length }],
    sections: [{ type: 'table', cols: [{ k: 'id', l: 'ID' }, { k: 'area', l: 'Area' }, { k: 'who', l: 'Who' }, { k: 'steps', l: 'Steps', wrap: 1 }, { k: 'exp', l: 'Expected result', wrap: 1 }, { k: 'res', l: 'Result', type: 'status' }, { k: 'notes', l: 'Notes', wrap: 1 }], rows: cases.map(c => { const x = res[c[0]] || {}; return { id: c[0], area: c[1], who: c[2], steps: c[3], exp: c[4], res: x.r ? L[x.r] : '', notes: x.n || '' }; }) }] }, 'pdf');
};
/* a ticket as a standard report: A4 pages with the corporate header and "Page x of y", no browser date/URL margins,
   the conversation and devices as tables that continue across pages (no blank space, no empty last page) */
ACT['t-print'] = () => {
  const d = typeof TV !== 'undefined' && TV ? TV.data : null; if (!d) return;
  const t = d.ticket, i = d.info || {}, m = S.me;
  const chan = { PUBLIC: 'Partner-visible', PARTNER: 'Internal note', INTERNAL: 'SPAR internal' };
  const team = o => o === 'SPAR' ? 'SPAR IT' : o === 'VENDOR' ? (t.provider === 'MYPOS' ? 'myPOS' : 'Vendor') : o === 'IR' ? 'Partner' : '';
  let fields = []; try { fields = i.form ? JSON.parse(i.form) : []; } catch (e) { fields = []; }
  const form = t.form ? Object.entries(t.form).map(([k, v]) => [(fields.find(f => f.k === k) || { l: k }).l, v == null ? '' : String(v)]) : [];
  const cust = (d.sla || []).find(s => s.party === 'CUSTOMER');
  const slaText = !cust ? null : cust.restoredAt ? (asDate(cust.restoredAt) <= asDate(cust.restoreDue) ? 'Met' : 'Missed') : cust.stopped ? 'Stopped' : 'Running';
  const details = [
    ['Store', [i.site, i.siteCode].filter(Boolean).join(' · ') || '—'],
    m.isIr ? null : ['Organisation', [i.org, i.supportPlan].filter(Boolean).join(' · ') || '—'],
    ['Support', provName(t.provider)],
    ['Topic', (i.service || '—') + (i.requestType ? ' › ' + i.requestType : '')],
    ['Kind', t.kind === 'REQUEST' ? 'Service request' : 'Incident'],
    ['Reported by', [i.reporter, !m.isIr ? i.reporterMobile : ''].filter(Boolean).join(' · ') || '—'],
    ['Call-back', t.contactPhone || '—'],
    m.isIr ? null : ['Team', i.team || '—'],
    m.isIr ? null : ['Assigned', i.assignee || '—'],
    !m.isIr && t.vendorOrgId ? ['Vendor', [i.vendor, i.vendorAssignee, t.vendorRef].filter(Boolean).join(' · ')] : null,
    t.approvalStatus ? ['Approval', t.approvalStatus + (i.approver ? ' – ' + i.approver : '')] : null,
    ['Created', fdt(t.createdAt) + (m.isIr || !t.source ? '' : ' · ' + t.source)],
    ['First response', fdt(t.firstResponseAt)],
    ['Resolved', fdt(t.resolvedAt)],
    t.csatScore ? ['Rating', t.csatScore + ' of 5' + (t.csatComment ? ' – ' + t.csatComment : '')] : null,
    t.reopenCount ? ['Reopened', t.reopenCount + '×'] : null,
  ].filter(Boolean);
  const sections = [{ type: 'text', title: 'Description', text: t.description || '—' }];
  if (form.length) sections.push({ type: 'kv', title: 'Form details', rows: form });
  sections.push({ type: 'kv', title: 'Details', rows: details });
  const showVis = (d.channels || []).length > 1;
  const msgs = (d.messages || []).map(x => ({ at: fdt(x.createdAt), from: x.kind === 'SYSTEM' ? 'System' : [x.author || '', team(x.authorOrg) ? '(' + team(x.authorOrg) + ')' : ''].filter(Boolean).join(' '), vis: x.kind === 'SYSTEM' ? '' : (chan[x.channel] || x.channel || ''), text: x.body || '' }));
  if (msgs.length) sections.push({ type: 'table', title: 'Conversation', cols: [{ k: 'at', l: 'Date and time' }, { k: 'from', l: 'From' }].concat(showVis ? [{ k: 'vis', l: 'Visibility' }] : [], [{ k: 'text', l: 'Message', wrap: 1 }]), rows: msgs });
  if ((d.files || []).length) sections.push({ type: 'table', title: 'Attachments', cols: [{ k: 'name', l: 'File', wrap: 1 }, { k: 'kb', l: 'Size (KB)', type: 'num' }], rows: d.files.map(f => ({ name: f.name, kb: Math.max(1, Math.round((f.size || 0) / 1024)) })) });
  if (d.items && d.items.length) sections.push({ type: 'table', title: 'Store devices', cols: [{ k: 'n', l: 'Device' }, { k: 'k', l: 'Type' }, { k: 'mv', l: 'Model / version' }, { k: 'ip', l: 'IP address' }], rows: d.items.map(x => ({ n: x.name || '', k: x.kind || '', mv: [x.model, x.version].filter(Boolean).join(' · '), ip: x.ipAddress || '' })) });
  return SparReport.run({ key: 'ticket-' + t.id, category: 'Ticket', title: 'Ticket ' + t.number, subtitle: t.title, fileName: 'Ticket ' + t.number,
    kpis: [{ l: 'Status', v: stripTags(statusBadge(t.status)) }, { l: 'Priority', v: stripTags(prio(t.priority)) }, { l: 'Created', v: fdt(t.createdAt) }, { l: 'Resolved', v: fdt(t.resolvedAt) }, slaText ? { l: m.isIr ? 'Our promise to you' : 'Customer SLA', v: slaText, tone: slaText === 'Missed' ? 'bad' : slaText === 'Met' ? 'good' : '' } : null].filter(Boolean),
    sections }, 'pdf');
};
const rsMd = () => { const h = rsPageTitle(); return SparReport.run(SparReport.fromElement($('#view'), { key: 'md', category: 'Master Data', title: h, fileName: h, orientation: 'landscape' }), 'pdf'); };
ACT['md-print'] = rsMd;
