/* Reports: the period and filter bar used by every report, and the report maker's definition screen. The reports themselves are drawn by report-std.js. */
'use strict';
const RF = { from: '', to: '', org: '', site: '', service: '', priority: '', team: '', vendor: '', kind: '', state: '', provider: '', channel: '', ext: '' };
const PRESET = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['MTD', 'This month'], ['YTD', 'This year'], ['ALL', 'All time']];
function preset(p) { const t = localDay(); if (p === 'ALL') return ['', '']; if (p === 'MTD') return [t.slice(0, 8) + '01', t]; if (p === 'YTD') return [t.slice(0, 4) + '-01-01', t]; return [addDays(t, -(+p - 1)), t]; }
if (!RF.from) [RF.from, RF.to] = preset('30');
function filterBar(prefix) {
  const cat = S.cat, m = S.me;
  const sel = (k, l, opts) => `<div><label for="${prefix}_${k}">${esc(l)}</label><select class="inp" id="${prefix}_${k}" data-change="rf-set" data-k="${k}"><option value="">All</option>${opts.map(o => `<option value="${attr(o[0])}" ${String(RF[k]) === String(o[0]) ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></div>`;
  const orgs = [...new Map(cat.sites.map(s => [s.orgId, s.org])).entries()];
  return `<div class="rf-bar no-print"><div><label for="${prefix}_p">Period</label><select class="inp" id="${prefix}_p" data-change="rf-preset"><option value="">Custom…</option>${PRESET.map(o => `<option value="${o[0]}">${o[1]}</option>`).join('')}</select></div>
    <div><label for="${prefix}_from">From</label><input class="inp" type="date" id="${prefix}_from" value="${attr(RF.from)}" data-change="rf-set" data-k="from"></div><div><label for="${prefix}_to">To</label><input class="inp" type="date" id="${prefix}_to" value="${attr(RF.to)}" data-change="rf-set" data-k="to"></div>
    ${m.isSpar ? sel('org', 'IR organisation', orgs) : ''}${!m.isVendor && (m.isSpar || m.role === 'IR_OWNER') ? sel('site', 'Store', cat.sites.map(s => [s.id, s.name])) : ''}${sel('service', 'Service', cat.services.map(s => [s.id, s.name]))}
    ${sel('priority', 'Priority', PRIO_OPTS)}${sel('kind', 'Type', [['INCIDENT', 'Incidents'], ['REQUEST', 'Requests']])}${m.isSpar ? sel('team', 'Team', m.teams.map(t => [t.id, t.name])) + sel('vendor', 'Vendor', m.vendors.map(v => [v.id, v.name])) : ''}
    ${sel('provider', 'Support area', [['SPAR', 'SPAR'], ['MYPOS', 'myPOS']])}${sel('channel', 'Submission channel', (((cat.workflow || {}).requestMethods) || []).map(x => [x.code, x.label]))}${m.isIr ? '' : sel('ext', 'myPOS ticket number', [['missing', 'Missing']])}${sel('state', 'Status', [['OPEN', 'Open'], ['CLOSED', 'Resolved / closed']])}<div style="flex:0 0 auto"><label>&nbsp;</label><button class="btn" data-act="rf-reset">Reset</button></div></div>`;
}
ACT['rf-set'] = el => { RF[el.dataset.k] = el.value; render(); };
ACT['rf-preset'] = el => { if (!el.value) return; [RF.from, RF.to] = preset(el.value); render(); };
ACT['rf-reset'] = () => { Object.keys(RF).forEach(k => { RF[k] = ''; }); [RF.from, RF.to] = preset('30'); render(); };
const kpi = (l, v, sub) => `<div class="kpi"><span>${esc(l)}</span><b>${v == null ? '—' : esc(v)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;

/* ---------------------------------------------------------------- report maker */
const OPS = { text: [['eq', 'is'], ['ne', 'is not'], ['has', 'contains'], ['nhas', 'does not contain'], ['empty', 'is empty'], ['set', 'is not empty']], number: [['eq', '='], ['ne', '≠'], ['gt', '>'], ['ge', '≥'], ['lt', '<'], ['le', '≤'], ['empty', 'is empty']],
  date: [['eq', 'on'], ['ge', 'on or after'], ['le', 'on or before'], ['lastn', 'in the last N days'], ['empty', 'is empty'], ['set', 'is not empty']] };
let RM = { id: null, name: '', shared: false, cols: [], filters: [], groupBy: '', agg: 'count', aggField: '', sort: '', dir: 'desc', limit: 1000 }, RM_FIELDS = null, RM_RES = null;
VIEW.maker = async () => {
  if (!(S.me.isSpar || S.me.role === 'IR_OWNER' || S.me.role === 'IR_MANAGER' || S.me.role === 'VENDOR_COORD')) return '<div class="alert info">Reports are for owners, managers, coordinators and SPAR IT.</div>';
  await catalogue();
  RM_FIELDS = RM_FIELDS || await api('GET', 'reports/fields');
  const saved = await api('GET', 'reports/saved');
  const F = RM_FIELDS, opt = (arr, cur) => arr.map(o => `<option value="${attr(o[0])}" ${String(o[0]) === String(cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  return `<div class="page-h"><div><h1>Report maker</h1><p>Choose columns and filters, group and total, then export to Excel or print. Save reports to run them again. The period and scope filters at the top apply too.</p></div><div class="actions">${RM.id ? `<span class="badge">Editing: ${esc(RM.name)}</span>` : ''}<button class="btn" data-act="rm-new">New report</button></div></div>
    ${filterBar('rm')}
    <div class="grid2" style="align-items:start"><div class="panel no-print"><h3>Report definition</h3><div class="pb">
      <label class="f">Columns <span class="muted">(ticked order; none = standard columns)</span></label><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:0 10px;max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:6px 10px">${F.map(f => `<label class="chk small"><input type="checkbox" data-change="rm-col" value="${attr(f.key)}" ${RM.cols.includes(f.key) ? 'checked' : ''}> ${esc(f.label)}</label>`).join('')}</div>
      <label class="f" style="margin-top:12px">Filters <span class="muted">(all must match)</span></label>
      ${RM.filters.map((fl, i) => { const f = F.find(x => x.key === fl.field) || F[0]; return `<div style="display:grid;grid-template-columns:1.3fr 1fr 1.2fr auto;gap:6px;margin-bottom:6px"><select class="inp" data-change="rm-fil" data-i="${i}" data-k="field">${opt(F.map(x => [x.key, x.label]), fl.field)}</select><select class="inp" data-change="rm-fil" data-i="${i}" data-k="op">${opt(OPS[f.type], fl.op)}</select>
        ${['empty', 'set'].includes(fl.op) ? '<span></span>' : `<input class="inp" ${f.type === 'date' && fl.op !== 'lastn' ? 'type="date"' : f.type === 'number' || fl.op === 'lastn' ? 'type="number"' : ''} value="${attr(fl.value || '')}" data-change="rm-fil" data-i="${i}" data-k="value">`}<button class="btn sm" data-act="rm-fil-del" data-i="${i}" aria-label="Remove filter">✕</button></div>`; }).join('')}
      <button class="btn sm" data-act="rm-fil-add">+ Add filter</button>
      <div class="fgrid" style="margin-top:10px"><div><label class="f" for="rmG">Group by (summary)</label><select class="inp" id="rmG" data-change="rm-set" data-k="groupBy"><option value="">No grouping – list tickets</option>${opt(F.map(f => [f.key, f.label]), RM.groupBy)}</select></div>
        ${RM.groupBy ? `<div><label class="f" for="rmA">Value</label><select class="inp" id="rmA" data-change="rm-set" data-k="agg">${opt([['count', 'Count of tickets'], ['sum', 'Sum of'], ['avg', 'Average of'], ['max', 'Highest'], ['min', 'Lowest']], RM.agg)}</select></div>${RM.agg !== 'count' ? `<div><label class="f" for="rmAF">Of</label><select class="inp" id="rmAF" data-change="rm-set" data-k="aggField"><option value="">Choose…</option>${opt(F.filter(f => f.type === 'number').map(f => [f.key, f.label]), RM.aggField)}</select></div>` : ''}`
          : `<div><label class="f" for="rmS">Sort by</label><select class="inp" id="rmS" data-change="rm-set" data-k="sort"><option value="">Newest first</option>${opt(F.map(f => [f.key, f.label]), RM.sort)}</select></div>`}
        <div><label class="f" for="rmD">Order</label><select class="inp" id="rmD" data-change="rm-set" data-k="dir">${opt([['desc', 'Highest / newest first'], ['asc', 'Lowest / oldest first']], RM.dir)}</select></div></div>
      <div class="actions" style="margin-top:12px"><label class="small" for="rmO">Page</label><select class="inp" id="rmO" style="width:auto" data-change="rm-set" data-k="orientation">${opt([['', 'Automatic'], ['portrait', 'A4 portrait'], ['landscape', 'A4 landscape']], RM.orientation || '')}</select><label class="small" for="rmC">Chart</label><select class="inp" id="rmC" style="width:auto" data-change="rm-set" data-k="chart">${opt([['bar', 'Bar chart'], ['none', 'None']], RM.chart || 'bar')}</select><button class="btn pri" data-act="rm-run">Run report</button><button class="btn" data-act="rm-save">Save…</button></div></div></div>
    <div class="panel no-print"><h3>Saved reports</h3>${table([{ h: 'Report', f: r => `<b>${esc(r.name)}</b><div class="small muted">${r.shared ? 'shared' : 'private'} · ${esc(r.owner)}</div>` }, { h: '', f: r => `<button class="btn sm pri" data-act="rm-open" data-id="${r.id}" data-run="1">Run</button> <button class="btn sm" data-act="rm-open" data-id="${r.id}">Edit</button>${r.ownerId === S.me.user.id || S.me.isAdmin ? ` <button class="btn sm" data-act="rm-del" data-id="${r.id}">Delete</button>` : ''}` }], saved, { noTools: true, empty: 'No saved reports yet.' })}</div></div>`;
};
ACT['rm-new'] = () => { RM = { id: null, name: '', shared: false, cols: [], filters: [], groupBy: '', agg: 'count', aggField: '', sort: '', dir: 'desc', limit: 1000 }; RM_RES = null; render(); };
ACT['rm-col'] = el => { RM.cols = RM.cols.filter(x => x !== el.value); if (el.checked) RM.cols.push(el.value); };
ACT['rm-set'] = el => { RM[el.dataset.k] = el.value; RM_RES = null; render(); };
ACT['rm-fil-add'] = () => { RM.filters.push({ field: RM_FIELDS[0].key, op: 'eq', value: '' }); render(); };
ACT['rm-fil'] = el => { const f = RM.filters[+el.dataset.i]; f[el.dataset.k] = el.value; if (el.dataset.k === 'field') { const t = RM_FIELDS.find(x => x.key === el.value).type; f.op = OPS[t][0][0]; f.value = ''; render(); } else if (el.dataset.k === 'op') render(); };
ACT['rm-fil-del'] = el => { RM.filters.splice(+el.dataset.i, 1); render(); };
const rmDef = () => ({ orientation: RM.orientation || '', chart: RM.chart || 'bar', cols: RM.cols, filters: RM.filters, groupBy: RM.groupBy, agg: RM.agg, aggField: RM.aggField, sort: RM.sort, dir: RM.dir, limit: RM.limit, scope: Object.assign({}, RF) });
ACT['rm-run'] = async () => { RM_RES = await api('POST', 'reports/run', rmDef()); await render(); const o = $('#rmOut'); if (o) o.scrollIntoView({ behavior: 'smooth' }); };
ACT['rm-save'] = () => modal('Save report', `<label class="f" for="rsN">Name</label><input class="inp" id="rsN" value="${attr(RM.name)}"><label class="chk"><input type="checkbox" id="rsS" ${RM.shared ? 'checked' : ''}> Share with my organisation</label><p class="small muted">The period and filters at the top are saved with the report.</p>`,
  [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', run: async ov => { const r = await api('POST', 'reports/saved', { id: RM.id, name: val(ov, '#rsN'), shared: val(ov, '#rsS'), definition: rmDef() }); RM.id = r.id; RM.name = val(ov, '#rsN'); RM.shared = val(ov, '#rsS'); toast('Report saved.'); render(); } }]);
ACT['rm-open'] = async el => {
  const r = (await api('GET', 'reports/saved')).find(x => x.id === +el.dataset.id); if (!r) return;
  const d = JSON.parse(r.definition || '{}'); RM = Object.assign({ cols: [], filters: [], groupBy: '', agg: 'count', aggField: '', sort: '', dir: 'desc', limit: 1000 }, d, { id: r.id, name: r.name, shared: r.shared });
  if (d.scope) Object.assign(RF, d.scope);
  RM_RES = null; if (el.dataset.run) await ACT['rm-run'](); else render();
};
ACT['rm-del'] = el => confirmBox('Delete report', 'Delete this saved report?', 'Delete', async () => { await api('DELETE', 'reports/saved/' + el.dataset.id); toast('Deleted.'); render(); }, true);
