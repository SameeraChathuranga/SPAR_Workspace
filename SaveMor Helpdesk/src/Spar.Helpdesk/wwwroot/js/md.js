/* SaveMor Partner Portal – Master Data (SRS 3.7 – 3.9).
   Item requests: stores ask the Master Data team for new items, item changes, price changes and delisting (MD-yyyy-nnnnnnn,
   several item lines, checked as they are typed); the team reviews line by line (approve, complete with a SaveMor item
   code, ask the store, reject with a reason). Master files: suppliers, hierarchy, items and barcodes loaded from Excel / CSV
   with a preview, a second person to apply and rollback. Loaded after manage.js. */
'use strict';
// Master Data processors and approvers start on Item requests (no IT dashboard)
const mdBaseHome = VIEW.home;
VIEW.home = r => (S.me && S.me.isMdRole ? VIEW.md(r) : mdBaseHome(r));
const MD_TYPES = { NEW_ITEM: 'New item', CHANGE_ITEM: 'Change an item', PRICE_CHANGE: 'Price change', DELIST: 'Delist an item' };
const MD_TYPE_HELP = { NEW_ITEM: 'A product that is not sold yet – with barcode, supplier, category, cost and selling price.', CHANGE_ITEM: 'Change the description, barcode, supplier, category or unit of an existing item.', PRICE_CHANGE: 'A new selling price (and cost) for an existing item.', DELIST: 'Stop selling an existing item.' };
const MD_STATUS = { DRAFT: ['Draft', ''], SUBMITTED: ['Submitted', 'b-blue'], IN_REVIEW: ['In review', 'b-blue'], WAITING_PARTNER: ['Waiting for you', 'b-amber'], COMPLETED: ['Completed', 'b-green'], REJECTED: ['Rejected', 'b-red'], PARTLY_COMPLETED: ['Partly completed', 'b-violet'] };
const MD_LINE = { DRAFT: ['Draft', ''], IN_REVIEW: ['In review', 'b-blue'], APPROVED: ['Approved', 'b-green'], QUESTION: ['Question', 'b-amber'], COMPLETED: ['Completed', 'b-green'], REJECTED: ['Rejected', 'b-red'] };
const MD_REASONS = { DUPLICATE: 'Duplicate item', MISSING_INFO: 'Information missing', NO_REPLY: 'No reply from the store', NOT_IN_RANGE: 'Not in the range', PRICE_MARGIN: 'Price or margin not acceptable', SUPPLIER_NOT_APPROVED: 'Supplier not approved', OTHER: 'Other' };
const MD_UNITS = ['EA', 'PK', 'BOX', 'KG', 'G', 'L', 'ML', 'M'];
const mdBadge = (map, s) => { const x = map[s] || [s, '']; return `<span class="badge ${x[1]}">${esc(tr(x[0]))}</span>`; };
const money = v => v == null || v === '' ? '—' : Number(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let MD_LK = null, MD_CUR = null; // lookups (hierarchy, rules, stores, team) and the request on screen
const mdLookups = async () => MD_LK || (MD_LK = await api('GET', 'md/lookups'));
const mdReasonName = c => ((MD_LK.rejectReasons || []).find(r => r.code === c) || {}).name || MD_REASONS[c] || c || '';
const mdFields = type => (MD_LK.fields && MD_LK.fields[type]) || {};
const hier = code => (MD_LK.hierarchy || []).find(h => h.code === code);
// product hierarchy: 1 department › 2 sub department › 3 product class › 4 segment (items belong to a segment)
const MD_LEVELS = { 1: 'Department', 2: 'Sub department', 3: 'Product class', 4: 'Segment' };
const hierChain = code => { const out = []; for (let h = hier(code), n = 0; h && n < 6; h = hier(h.parent), n++) out.unshift(h); return out; };
const hierPath = code => code ? hierChain(code).map(h => h.name).join(' › ') || code : '';
const hierTax = code => { const c = hierChain(code).reverse().find(h => h.tax); return c ? c.tax : ''; };

/* searchable dropdown: a <select class="ss"> becomes a button; a click opens a search box with the list
   (type to filter, ↑ ↓ and Enter to choose, Esc to close). data-src="suppliers" searches the server. */
let SS_OPEN = null;
function ssEnhance(root) {
  (root || document).querySelectorAll('select.ss:not([data-ss])').forEach(sel => {
    sel.dataset.ss = '1'; sel.style.display = 'none';
    const wrap = document.createElement('div'); wrap.className = 'ss-wrap';
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'inp ss-btn'; btn.setAttribute('aria-haspopup', 'listbox');
    if (sel.id) { btn.id = sel.id + '_ss'; const lab = document.querySelector(`label[for="${sel.id}"]`); if (lab) lab.htmlFor = btn.id; }
    sel.after(wrap); wrap.appendChild(btn); sel._ssBtn = btn; ssSync(sel);
    btn.addEventListener('click', () => (SS_OPEN && SS_OPEN.parentElement === wrap ? ssClose() : ssOpen(sel)));
  });
}
function ssSync(sel) {
  const b = sel._ssBtn; if (!b) return; const o = sel.options[sel.selectedIndex], has = !!(o && o.value);
  b.textContent = has ? o.textContent : tr(sel.dataset.ph || 'Choose…'); b.classList.toggle('ss-empty', !has);
  b.disabled = !sel.dataset.src && [...sel.options].every(x => !x.value);
}
function ssClose() { if (SS_OPEN) { SS_OPEN.remove(); SS_OPEN = null; } }
function ssOpen(sel) {
  ssClose();
  const pop = document.createElement('div'); pop.className = 'ss-pop'; pop.setAttribute('role', 'listbox');
  pop.innerHTML = `<input class="inp ss-q" placeholder="${attr(tr('Search…'))}" aria-label="${attr(tr('Search'))}" autocomplete="off"><div class="ss-list"></div>`;
  sel._ssBtn.parentElement.appendChild(pop); SS_OPEN = pop;
  const q = pop.querySelector('.ss-q'), list = pop.querySelector('.ss-list'); let idx = 0, items = [], timer = null;
  const draw = () => {
    const s = q.value.trim().toLowerCase();
    items = [...sel.options].filter(o => o.value && (!s || o.textContent.toLowerCase().includes(s)));
    idx = Math.max(0, Math.min(idx, items.length - 1));
    list.innerHTML = items.length ? items.slice(0, 300).map((o, i) => `<div class="ss-opt${i === idx ? ' on' : ''}${o.value === sel.value ? ' sel' : ''}" data-i="${i}" role="option">${esc(o.textContent)}</div>`).join('')
      : `<div class="ss-none">${esc(tr(sel.dataset.src && q.value.trim().length < 2 ? 'Type at least 2 letters of the name or code' : 'Nothing found'))}</div>`;
    const on = list.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  };
  const pick = i => { const o = items[i]; if (!o) return; sel.value = o.value; ssSync(sel); ssClose(); sel.dispatchEvent(new Event('change', { bubbles: true })); sel._ssBtn.focus(); };
  q.addEventListener('input', () => {
    idx = 0;
    if (sel.dataset.src !== 'suppliers') { draw(); return; }
    clearTimeout(timer); const s = q.value.trim(); if (s.length < 2) { draw(); return; }
    timer = setTimeout(async () => {
      const r = await api('GET', 'md/suppliers?' + qs({ q: s })).catch(() => []), keep = sel.options[sel.selectedIndex];
      sel.innerHTML = '<option value=""></option>' + (keep && keep.value && !r.some(x => x.code === keep.value) ? keep.outerHTML : '') + r.map(x => `<option value="${attr(x.code)}" ${x.code === sel.value ? 'selected' : ''}>${esc(x.code + ' – ' + x.name)}</option>`).join('');
      draw();
    }, 200);
  });
  q.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { idx = Math.min(idx + 1, items.length - 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { idx = Math.max(idx - 1, 0); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(idx); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ssClose(); sel._ssBtn.focus(); }
  });
  list.addEventListener('mousedown', e => { const d = e.target.closest('.ss-opt'); if (d) { e.preventDefault(); pick(+d.dataset.i); } });
  draw(); q.focus();
}
document.addEventListener('mousedown', e => { if (SS_OPEN && !SS_OPEN.parentElement.contains(e.target)) ssClose(); });
// every dialog: its select.ss boxes become searchable once it is on screen
const ssBaseModal = modal;
modal = function () { const r = ssBaseModal.apply(this, arguments); setTimeout(() => ssEnhance(), 0); return r; };
function marginOf(cost, price) {
  const r = MD_LK.rules, c = parseFloat(cost), p = parseFloat(price); if (!(c >= 0) || !(p > 0)) return null;
  const net = r.pricesIncludeVat === false ? p : p / (1 + (+r.vatRate || 0) / 100);
  return Math.round((net - c) / net * 1000) / 10;
}
const marginHtml = m => m == null ? '' : `<span class="badge ${m < 0 ? 'b-red' : m < +MD_LK.rules.marginLow || m > +MD_LK.rules.marginHigh ? 'b-amber' : 'b-green'}">${m}%</span>`;

/* ---------------------------------------------------------------- list */
VIEW.md = async r => {
  await mdLookups();
  if (r.parts[1] === 'new') return mdNew();
  if (r.parts[1]) return mdDetail(+r.parts[1]);
  const isMd = MD_LK.access.md, f = r.q.f || 'OPEN';
  const rows = await api('GET', 'md/requests?' + qs({ status: f === 'ALL' ? '' : f }));
  const chips = [['OPEN', 'Open'], ['DONE', 'Finished'], ['ALL', 'All']].concat(isMd ? [['MINE', 'Mine'], ['UNASSIGNED', 'Not assigned']] : []);
  return `<div class="page-h"><div><h1>Item requests</h1><p>${isMd ? 'Requests from stores for new items, item changes, price changes and delisting.' : 'Ask the SaveMor Master Data team for a new item, a change, a new price or delisting.'}</p></div>
    <div class="actions">${S.me.isIr ? `<a class="btn pri" href="#/md/new">${ic('plus', 15)} New request</a>` : ''}${rows.some(x => x.status !== 'DRAFT') ? `<button class="btn" data-act="md-export" data-ids="${rows.filter(x => x.status !== 'DRAFT').map(x => x.id).join(',')}">${ic('xls', 15)} ${esc(tr('Export to Excel'))}</button>` : ''}${isMd ? `<button class="btn" data-act="md-codes">${esc(tr('Load new item codes'))}</button><a class="btn" href="#/mdfiles">Master files</a>` : ''}</div></div>
    <nav class="chips">${chips.map(([k, l]) => `<button data-act="go" data-href="#/md?f=${k}" aria-pressed="${f === k}">${esc(l)}</button>`).join('')}</nav>
    <div class="panel">${table([
      { h: 'Request', f: x => `<b>${esc(x.number || tr('Draft'))}</b><div class="small muted">${esc(tr(MD_TYPES[x.type] || x.type))}${x.title ? ' · ' + esc(x.title) : ''}</div>`, v: x => x.number || '' },
      { h: 'Store', f: x => `${esc(x.site)}${isMd ? `<div class="small muted">${esc(x.org)}</div>` : ''}` },
      { h: 'Lines', num: 1, f: x => x.lines, v: x => x.lines },
      { h: 'Status', f: x => mdBadge(MD_STATUS, x.status) + (x.questions ? ` <span class="small">${x.questions} ${esc(tr('question(s)'))}</span>` : '') },
      { h: isMd ? 'Working on it' : 'Made by', f: x => esc(isMd ? x.assignee || '—' : x.createdBy) },
      { h: 'Updated', f: x => fdt(x.updatedAt), v: x => x.updatedAt }], rows, { href: x => '#/md/' + x.id, empty: f === 'OPEN' ? 'No open requests.' : 'No requests.' })}</div>`;
};

/* ---------------------------------------------------------------- new request (stores) */
function mdNew() {
  if (!S.me.isIr) return '<div class="alert err">Item requests are made by stores.</div>';
  const sites = MD_LK.sites || [];
  return `<div class="page-h"><div><h1>New item request</h1><p>Choose what you need. You add the items on the next page and can check everything before you send it.</p></div><div class="actions"><a class="btn" href="#/md">Cancel</a></div></div>
    <div class="panel"><div class="pb"><div class="fgrid">
      <div class="full"><span class="f req">What do you need?</span>${MD_LK.types.map(k => [k, MD_TYPES[k]]).map(([k, l], i) => `<label class="chk" style="align-items:flex-start;margin:6px 0"><input type="radio" name="mdType" value="${k}" ${i === 0 ? 'checked' : ''}><span><b>${esc(tr(l))}</b><span class="small muted" style="display:block">${esc(tr(MD_TYPE_HELP[k]))}</span></span></label>`).join('')}</div>
      <div><label class="f req" for="mdSite">Store</label><select class="inp" id="mdSite">${sites.map(s => `<option value="${s.id}">${esc(s.name)} (${esc(s.code)})</option>`).join('')}</select></div>
      <div><label class="f" for="mdTitle">Short title (optional)</label><input class="inp" id="mdTitle" maxlength="200" placeholder="e.g. New local snacks from ABC Foods"></div>
    </div><div style="margin-top:12px"><button class="btn pri" data-act="md-create">Continue</button></div></div></div>`;
}
ACT['md-create'] = async () => {
  const type = ($('input[name=mdType]:checked') || {}).value;
  const r = await api('POST', 'md/requests', { type, siteId: +$('#mdSite').value, title: $('#mdTitle').value });
  go('#/md/' + r.id);
};

/* ---------------------------------------------------------------- one request */
async function mdDetail(id) {
  const d = MD_CUR = await api('GET', 'md/requests/' + id), r = d.request, h = d.head, type = r.type;
  const sup = c => c ? `${esc(c)}${d.supplierNames[c] ? `<div class="small muted">${esc(d.supplierNames[c])}</div>` : ''}` : '—';
  const probs = d.problems || [];
  const lineProbs = l => probs.filter(p => p.lineId === l.id);
  const result = l => l.status === 'COMPLETED' && type === 'NEW_ITEM' && l.itemCode ? esc(tr('Switched on for the store')) + `<div class="small mono">${esc(l.itemCode)}</div>` : l.status === 'COMPLETED' ? (l.newItemCode ? `${esc(tr('New item code'))} <b class="mono">${esc(l.newItemCode)}</b>` : esc(tr('Done')))
    : l.status === 'REJECTED' ? `<b>${esc(tr(mdReasonName(l.rejectReason)))}</b>${l.rejectNote ? `<div class="small">${esc(l.rejectNote)}</div>` : ''}`
    : l.status === 'QUESTION' || l.question ? `<div class="small"><b>${esc(tr('Question'))}:</b> ${esc(l.question || '')}</div>${l.answer ? `<div class="small"><b>${esc(tr('Answer'))}:</b> ${esc(l.answer)}</div>` : ''}` : '';
  const btn = (act, label, l, cls) => `<button class="btn sm ${cls || ''}" data-act="${act}" data-line="${l.id}">${esc(tr(label))}</button>`;
  const actions = l => {
    if (d.canEdit) return btn('md-line-edit', 'Edit', l) + btn('md-line-copy', 'Copy', l) + btn('md-line-remove', 'Remove', l);
    const out = [];
    if (d.canAnswer && l.status === 'QUESTION') out.push(btn('md-line-answer', 'Answer', l, 'pri'));
    if (d.canDecide) {
      if (l.status === 'IN_REVIEW') out.push(btn('md-decide-approve', 'Approve', l));
      if (['IN_REVIEW', 'APPROVED'].includes(l.status)) out.push(btn('md-decide-complete', 'Complete', l, 'pri'), btn('md-decide-ask', 'Ask the store', l));
      if (['IN_REVIEW', 'APPROVED', 'QUESTION'].includes(l.status)) out.push(btn('md-decide-reject', 'Reject', l));
      if (['APPROVED', 'QUESTION'].includes(l.status)) out.push(btn('md-decide-review', 'Back to review', l));
    }
    return out.join(' ');
  };
  const cols = [{ h: '#', f: l => l.lineNo, v: l => l.lineNo }]
    .concat(type !== 'NEW_ITEM' ? [{ h: 'Item code', f: l => `<span class="mono">${esc(l.itemCode || '—')}</span>` }] : [])
    .concat([['description', { h: 'Description', f: l => esc(l.description || '—') + (type === 'NEW_ITEM' && l.itemCode ? `<div><span class="badge b-blue">${esc(tr('Existing item'))} ${esc(l.itemCode)}</span></div>` : '') }], ['barcode', { h: 'Barcode', f: l => `<span class="mono">${esc(l.barcode || '—')}</span>` }], ['supplierCode', { h: 'Supplier', f: l => sup(l.supplierCode) }],
      ['subcatCode', { h: 'Segment', f: l => `<span class="small">${esc(hierPath(l.subcatCode) || '—')}</span>` }], ['uom', { h: 'Unit', f: l => esc(l.uom || '—') }],
      ['cost', { h: 'Cost', num: 1, f: l => money(l.cost) }], ['price', { h: 'Price', num: 1, f: l => money(l.price) }], ['price', { h: 'Margin', f: l => marginHtml(marginOf(l.cost, l.price)) }], ['reason', { h: 'Reason', f: l => `<span class="small">${esc(l.reason || '')}</span>` }]]
      // hidden fields (Admin › Master Data) are not shown – unless an older line still has a value in them
      .filter(([k]) => mdFields(type)[k] !== 'off' || d.lines.some(l => l[k] != null && l[k] !== '')).map(([, c]) => c))
    .concat([{ h: 'Status', f: l => mdBadge(MD_LINE, l.status) + lineProbs(l).map(p => `<div class="small" style="color:var(--${p.level === 'error' ? 'red' : 'amber'})">${esc(p.message)}</div>`).join('') },
      { h: 'Result', f: result }, { h: '', f: actions }]);
  const general = probs.filter(p => p.lineId == null);
  const errs = probs.filter(p => p.level === 'error').length, warns = probs.length - errs;
  const team = (MD_LK.team || []);
  return `<div class="page-h"><div><h1>${esc(r.number || tr('Draft item request'))}</h1>
      <p>${esc(tr(MD_TYPES[type]))} · ${esc(h.site)} (${esc(h.siteCode)})${r.title ? ' · ' + esc(r.title) : ''} · ${mdBadge(MD_STATUS, r.status)}</p></div>
    <div class="actions"><a class="btn" href="#/md">Back</a>
      ${d.canEdit ? `<button class="btn pri" data-act="md-line-add">${ic('plus', 15)} ${esc(tr('Add item line'))}</button><button class="btn" data-act="md-check">${esc(tr('Check'))}</button><button class="btn pri" data-act="md-submit">${esc(tr('Send to Master Data'))}</button><button class="btn" data-act="md-discard">${esc(tr('Throw away'))}</button>` : ''}
      ${d.access.md && !['COMPLETED', 'REJECTED', 'PARTLY_COMPLETED'].includes(r.status) && r.status !== 'DRAFT' ? `${r.assigneeId !== S.me.user.id ? `<button class="btn" data-act="md-take">${esc(tr('Take'))}</button>` : ''}${d.access.mdSup ? `<select class="inp" id="mdAssign" data-change="md-assign" style="width:auto"><option value="">${esc(tr('Assign to…'))}</option>${team.map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select>` : ''}` : ''}
      ${r.status !== 'DRAFT' ? `<button class="btn" data-act="md-export" data-ids="${r.id}">${ic('xls', 15)} ${esc(tr('Export to Excel'))}</button>` : ''}
      ${d.access.md && !d.canEdit ? `<button class="btn" data-act="md-codes">${esc(tr('Load new item codes'))}</button>` : ''}
      <button class="btn" data-act="md-print">PDF / Print</button></div></div>
    <div class="panel"><div class="pb"><dl class="kv" style="margin:0">
      <dt>${esc(tr('Store'))}</dt><dd>${esc(h.site)} – ${esc(h.org)}</dd><dt>${esc(tr('Made by'))}</dt><dd>${esc(h.createdBy)}, ${fdt(h.createdAt)}</dd>
      ${h.submittedAt ? `<dt>${esc(tr('Sent'))}</dt><dd>${fdt(h.submittedAt)}</dd>` : ''}<dt>${esc(tr('Working on it'))}</dt><dd>${esc(h.assignee || '—')}</dd>
      ${h.closedAt ? `<dt>${esc(tr('Finished'))}</dt><dd>${fdt(h.closedAt)}</dd>` : ''}</dl></div></div>
    ${d.canEdit && probs.length ? `<div class="alert ${errs ? 'err' : 'warn'}">${errs ? `${errs} ${esc(tr('problem(s) must be fixed before sending'))}` : ''}${errs && warns ? ' · ' : ''}${warns ? `${warns} ${esc(tr('warning(s) – Master Data will look at them'))}` : ''}<ul class="md-probs">${probs.map(p => `<li>${p.lineNo ? `<b>${esc(tr('Line'))} ${p.lineNo}</b> – ` : ''}${esc(p.message)}${p.level === 'warning' ? ` <span class="small">(${esc(tr('warning'))})</span>` : ''}</li>`).join('')}</ul></div>` : ''}
    ${d.canAnswer && d.lines.some(l => l.status === 'QUESTION') ? `<div class="alert warn">${esc(tr('Master Data has a question. Answer it on the line marked "Question" – you can correct only that line.'))}</div>` : ''}
    <div class="panel"><h3>${esc(tr('Item lines'))} (${d.lines.length}/${MD_LK.rules.maxLines})</h3>${table(cols, d.lines, { noTools: true, empty: d.canEdit ? 'No lines yet – click "Add item line".' : 'No lines.' })}</div>
    <div class="panel"><h3>${esc(tr('History'))}</h3><div class="pb">${d.events.length ? d.events.map(e => `<div style="padding:6px 0;border-bottom:1px solid var(--line)"><span class="small muted">${fdt(e.at)} · ${esc(e.who || 'System')}${e.internalOnly ? ' · ' + esc(tr('internal')) : ''}</span><div>${esc(e.text)}</div></div>`).join('') : '<p class="small muted">—</p>'}</div></div>`;
}
const mdLine = el => MD_CUR.lines.find(l => l.id === +el.dataset.line);
const mdReload = () => { MD_LK = null; render(); };

/* the line form: fields follow the kind of request; supplier search, dependent category lists and a live margin */
function mdLineForm(l, answering) {
  const type = MD_CUR.request.type, x = l || {};
  const chain = hierChain(x.subcatCode); // the chosen segment and the levels above it
  const inp = (k, label, v, extra, req) => `<div><label class="f ${req ? 'req' : ''}" for="ml_${k}">${esc(tr(label))}</label><input class="inp" id="ml_${k}" value="${attr(v == null ? '' : v)}" ${extra || ''}></div>`;
  // each field is Required, Optional or Hidden for this kind of request (Admin › Master Data)
  const cfg = mdFields(type), show = f => cfg[f] !== 'off', rq = f => cfg[f] === 'req' ? 'req' : '', chg = type === 'CHANGE_ITEM';
  return `${answering ? `<div class="alert warn"><b>${esc(tr('Question'))}:</b> ${esc(x.question || '')}</div>` : ''}<div class="fgrid">
    ${type !== 'NEW_ITEM' ? `<div class="full"><label class="f req" for="ml_itemCode">${esc(tr('SaveMor item code'))}</label><div style="display:flex;gap:6px"><input class="inp mono" id="ml_itemCode" value="${attr(x.itemCode || '')}" maxlength="20"><button type="button" class="btn" data-act="md-item-find">${esc(tr('Look up'))}</button></div><div class="small muted" id="ml_itemNow"></div></div>` : ''}
    ${type === 'NEW_ITEM' ? `<input type="hidden" id="ml_itemCode" value="${attr(x.itemCode || '')}"><div class="full" id="ml_existing">${x.itemCode ? mdExistingBanner(x.itemCode) : ''}</div>` : ''}
    ${show('description') ? inp('description', chg ? 'New description (if it changes)' : 'Description', x.description, 'maxlength="200"', rq('description')) : ''}
    ${show('barcode') ? inp('barcode', chg ? 'New barcode (if it changes)' : 'Barcode (EAN / UPC)', x.barcode, 'inputmode="numeric" maxlength="14"', rq('barcode')) : ''}
    ${type === 'NEW_ITEM' ? '<div class="full md-sug" id="ml_sug" aria-live="polite"></div>' : ''}
    ${show('supplierCode') ? `<div class="full"><label class="f ${rq('supplierCode')}" for="ml_supplier">${esc(tr('Supplier'))}</label><select class="inp ss" id="ml_supplier" data-src="suppliers" data-ph="Click and type a supplier name or code"><option value=""></option>${x.supplierCode ? `<option value="${attr(x.supplierCode)}" selected>${esc(x.supplierCode + (MD_CUR.supplierNames[x.supplierCode] ? ' – ' + MD_CUR.supplierNames[x.supplierCode] : ''))}</option>` : ''}</select></div>` : ''}
    ${show('subcatCode') ? [1, 2, 3, 4].map(lv => `<div><label class="f ${rq('subcatCode')}" for="ml_h${lv}">${esc(tr(MD_LEVELS[lv]))}</label><select class="inp ss" id="ml_h${lv}" data-change="md-hier" data-level="${lv}">${mdHierOpts(lv, lv === 1 ? null : chain[lv - 2] && chain[lv - 2].code, chain[lv - 1] && chain[lv - 1].code)}</select></div>`).join('') +
      `<div class="full small muted" id="ml_tax">${x.subcatCode && hierTax(x.subcatCode) ? esc(tr('Tax')) + ': ' + esc(hierTax(x.subcatCode)) : ''}</div>` : ''}
    ${show('uom') ? `<div><label class="f ${rq('uom')}" for="ml_uom">${esc(tr('Unit'))}</label><select class="inp ss" id="ml_uom"><option value=""></option>${(MD_LK.units || []).filter(u => u.active || u.code === x.uom).map(u => `<option value="${attr(u.code)}" ${x.uom === u.code ? 'selected' : ''}>${esc(u.code)} – ${esc(u.name)}</option>`).join('')}</select></div>` : ''}
    ${show('cost') ? inp('cost', `Cost price (without VAT)${type === 'PRICE_CHANGE' ? ' – if it changes' : ''}`, x.cost, 'type="number" step="0.01" min="0"', rq('cost')) : ''}
    ${show('price') ? inp('price', MD_LK.rules.pricesIncludeVat === false ? 'Selling price (without VAT)' : `Selling price (with ${MD_LK.rules.vatRate}% VAT)`, x.price, 'type="number" step="0.01" min="0"', rq('price')) + '<div class="full small" id="ml_margin"></div>' : ''}
    ${show('reason') ? `<div class="full"><label class="f ${rq('reason')}" for="ml_reason">${esc(tr(type === 'DELIST' ? 'Reason for delisting' : chg ? 'Why should it change?' : 'Reason / note'))}</label><textarea class="inp" id="ml_reason" rows="2" maxlength="500">${esc(x.reason || '')}</textarea></div>` : ''}
    ${answering ? `<div class="full"><label class="f req" for="ml_answer">${esc(tr('Your answer'))}</label><textarea class="inp" id="ml_answer" rows="3" maxlength="1000"></textarea></div>` : ''}
  </div>`;
}
function mdLineBody(ov) {
  const g = id => { const e = ov.querySelector('#ml_' + id); return e ? e.value.trim() : ''; };
  return { itemCode: g('itemCode'), description: g('description'), barcode: g('barcode').replace(/\s/g, ''), supplierCode: g('supplier'), subcatCode: g('h4'), uom: g('uom'), cost: g('cost'), price: g('price'), reason: g('reason') };
}
function mdOpenLine(l, answering) {
  modal(answering ? tr('Answer the question') : l ? tr('Item line') + ' ' + l.lineNo : tr('New item line'), mdLineForm(l, answering), [{ label: 'Cancel' }, { label: answering ? 'Send answer' : 'Save line', cls: 'pri', run: async ov => {
    const body = mdLineBody(ov);
    if (answering) { body.answer = ov.querySelector('#ml_answer').value; await api('POST', `md/requests/${MD_CUR.request.id}/lines/${l.id}/answer`, body); toast(tr('Answer sent. The line goes back to Master Data.')); }
    else { body.id = l ? l.id : null; await api('POST', `md/requests/${MD_CUR.request.id}/lines`, body); toast(tr('Line saved.')); }
    render();
  } }], 'wide');
  setTimeout(() => { ssEnhance(); mdMargin(); if (l && l.itemCode) ACT['md-item-find'](); }, 50);
}
function mdMargin() {
  const box = $('#ml_margin'); if (!box) return;
  const cost = ($('#ml_cost') || {}).value, price = ($('#ml_price') || {}).value, m = marginOf(cost === '' && MD_ITEM_NOW ? MD_ITEM_NOW.cost : cost, price);
  box.innerHTML = m == null ? '' : `${esc(tr('Margin on the price without VAT'))}: ${marginHtml(m)}${m < 0 ? ' ' + esc(tr('– below the cost')) : ''}`;
}
let MD_ITEM_NOW = null;
document.addEventListener('input', ev => {
  const id = ev.target.id;
  if (id === 'ml_cost' || id === 'ml_price') mdMargin();
  if ((id === 'ml_description' || id === 'ml_barcode') && $('#ml_sug')) { clearTimeout(MD_SUG_T); MD_SUG_T = setTimeout(mdSuggest, 300); }
});
/* similar items in the master file while a store types a new item (description, also misspelt; barcode) */
let MD_SUG_T = null, MD_SUG = [];
async function mdSuggest() {
  const box = $('#ml_sug'); if (!box || ($('#ml_itemCode') || {}).value) return;
  const q = ($('#ml_description') || {}).value || '', barcode = ($('#ml_barcode') || {}).value || '';
  if (q.trim().length < 3 && barcode.trim().length < 6) { box.innerHTML = ''; return; }
  MD_SUG = await api('GET', 'md/items/suggest?' + qs({ q, barcode })).catch(() => []);
  box.innerHTML = MD_SUG.length ? `<div class="md-sug-h">${esc(tr('Already in the master file? Choose it – Master Data then only switches it on for your store:'))}</div>` + MD_SUG.map((s, i) => `<button type="button" class="md-sug-i" data-act="md-use-item" data-i="${i}">
      <b>${esc(s.description)}</b><span class="mono">${esc(s.itemCode)}</span><span class="small muted">${esc([s.barcodes.join(', '), s.supplierName || s.supplierCode, hierPath(s.subcatCode), s.price != null ? tr('price') + ' ' + money(s.price) : ''].filter(Boolean).join(' · '))}${s.status !== 'ACTIVE' ? ' · ' + esc(s.status) : ''}</span></button>`).join('') : '';
}
const mdExistingBanner = code => `<div class="alert ok" style="margin:0"><b>${esc(tr('Existing item'))} <span class="mono">${esc(code)}</span></b> – ${esc(tr('Master Data only switches it on for your store; no new item is created.'))} <button type="button" class="btn sm" data-act="md-new-instead">${esc(tr('It is a different product – new item'))}</button></div>`;
ACT['md-use-item'] = el => {
  const s = MD_SUG[+el.dataset.i]; if (!s) return;
  const set = (id, v) => { const e = $('#ml_' + id); if (e) e.value = v == null ? '' : v; };
  $('#ml_itemCode').value = s.itemCode; $('#ml_existing').innerHTML = mdExistingBanner(s.itemCode); $('#ml_sug').innerHTML = '';
  set('description', s.description); const bc = ($('#ml_barcode') || {}).value; set('barcode', s.barcodes.includes(bc) ? bc : s.barcodes[0] || bc);
  set('cost', s.cost); set('price', s.price);
  const sup = $('#ml_supplier'); if (sup && s.supplierCode) { sup.innerHTML = `<option value=""></option><option value="${attr(s.supplierCode)}" selected>${esc(s.supplierCode + (s.supplierName ? ' – ' + s.supplierName : ''))}</option>`; ssSync(sup); }
  const chain = hierChain(s.subcatCode);
  for (let lv = 1; lv <= 4; lv++) { const sel = $('#ml_h' + lv); if (!sel) continue; sel.innerHTML = mdHierOpts(lv, lv === 1 ? null : chain[lv - 2] && chain[lv - 2].code, chain[lv - 1] && chain[lv - 1].code); ssSync(sel); }
  const tx = $('#ml_tax'); if (tx) tx.textContent = hierTax(s.subcatCode) ? tr('Tax') + ': ' + hierTax(s.subcatCode) : '';
  const uom = $('#ml_uom'); if (uom && s.uom) { if (![...uom.options].some(o => o.value === s.uom)) uom.insertAdjacentHTML('beforeend', `<option value="${attr(s.uom)}">${esc(s.uom)}</option>`); uom.value = s.uom; ssSync(uom); }
  MD_ITEM_NOW = s; mdMargin();
};
ACT['md-new-instead'] = () => { $('#ml_itemCode').value = ''; $('#ml_existing').innerHTML = ''; MD_ITEM_NOW = null; mdSuggest(); };
/** Options of one hierarchy level: only the children of the chosen parent (level 1: all departments). */
function mdHierOpts(level, parent, selected) {
  if (level > 1 && !parent) return '<option value=""></option>';
  return '<option value=""></option>' + (MD_LK.hierarchy || []).filter(h => h.level === level && (level === 1 || h.parent === parent))
    .map(h => `<option value="${attr(h.code)}" ${h.code === selected ? 'selected' : ''}>${esc(h.name)} (${esc(h.code)})</option>`).join('');
}
// choosing a level loads the next one with its children only, and empties the levels below
ACT['md-hier'] = el => {
  const lv = +el.dataset.level;
  for (let n = lv + 1; n <= 4; n++) { const s = $('#ml_h' + n); if (!s) continue; s.innerHTML = mdHierOpts(n, n === lv + 1 ? el.value : null, null); ssSync(s); }
  const seg = ($('#ml_h4') || {}).value, t = seg ? hierTax(seg) : el.value ? hierTax(el.value) : '';
  const box = $('#ml_tax'); if (box) box.textContent = t ? tr('Tax') + ': ' + t : '';
  const next = $('#ml_h' + (lv + 1)); if (next && el.value && next.options.length > 1 && next._ssBtn) setTimeout(() => ssOpen(next), 0);
};
ACT['md-item-find'] = async () => {
  const code = ($('#ml_itemCode') || {}).value; const box = $('#ml_itemNow'); if (!code || !box) return;
  try {
    const r = await api('GET', 'md/items/' + encodeURIComponent(code.trim())); MD_ITEM_NOW = r.item;
    box.innerHTML = `${esc(tr('Now'))}: <b>${esc(r.item.description)}</b> · ${esc(r.item.supplierName || r.item.supplierCode || '')} · ${esc(hierPath(r.item.subcatCode))} · ${esc(r.item.uom || '')} · ${esc(tr('cost'))} ${money(r.item.cost)} · ${esc(tr('price'))} ${money(r.item.price)}${r.barcodes.length ? ' · ' + r.barcodes.map(esc).join(', ') : ''}${r.item.status !== 'ACTIVE' ? ' · <b>' + esc(r.item.status) + '</b>' : ''}`;
    mdMargin();
  } catch (e) { MD_ITEM_NOW = null; box.innerHTML = `<span style="color:var(--red)">${esc(e.message)}</span>`; }
};
ACT['md-line-add'] = () => { MD_ITEM_NOW = null; mdOpenLine(null, false); };
ACT['md-line-edit'] = el => { MD_ITEM_NOW = null; mdOpenLine(mdLine(el), false); };
ACT['md-line-answer'] = el => { MD_ITEM_NOW = null; mdOpenLine(mdLine(el), true); };
ACT['md-line-copy'] = async el => { await api('POST', `md/requests/${MD_CUR.request.id}/lines/${el.dataset.line}/copy`); toast(tr('Line copied – add the barcode.')); render(); };
ACT['md-line-remove'] = el => confirmBox(tr('Remove the line'), tr('The line is taken out of this draft.'), 'Remove', async () => { await api('POST', `md/requests/${MD_CUR.request.id}/lines/${el.dataset.line}/remove`); render(); }, true);
ACT['md-check'] = async () => { const p = await api('POST', `md/requests/${MD_CUR.request.id}/check`); toast(p.some(x => x.level === 'error') ? tr('Some lines need fixing – see the red notes.') : p.length ? tr('No errors. Master Data will look at the warnings.') : tr('Everything looks right.'), p.some(x => x.level === 'error') ? 'err' : ''); render(); };
ACT['md-submit'] = () => confirmBox(tr('Send to Master Data'), tr('After sending you cannot change the request, except a line Master Data asks you about.'), 'Send', async () => {
  try { const r = await api('POST', `md/requests/${MD_CUR.request.id}/submit`); toast(tr('Sent as') + ' ' + r.number); }
  catch (e) { toast(e.message, 'err'); }
  render();
});
ACT['md-discard'] = () => confirmBox(tr('Throw away the draft'), tr('The draft and its lines are not sent.'), 'Throw away', async () => { await api('POST', `md/requests/${MD_CUR.request.id}/discard`); go('#/md'); }, true);
ACT['md-take'] = async () => { await api('POST', `md/requests/${MD_CUR.request.id}/take`, {}); toast(tr('The request is yours.')); render(); };
ACT['md-assign'] = async el => { if (!el.value) return; await api('POST', `md/requests/${MD_CUR.request.id}/take`, { userId: +el.value }); toast(tr('Assigned.')); render(); };
async function mdDecide(el, body) { const r = await api('POST', `md/requests/${MD_CUR.request.id}/lines/${el.dataset.line}/decide`, body); toast(tr('Saved.') + (['COMPLETED', 'REJECTED', 'PARTLY_COMPLETED'].includes(r.status) ? ' ' + tr('The request is finished and the store is told.') : '')); render(); }
ACT['md-decide-approve'] = el => mdDecide(el, { action: 'approve' });
ACT['md-decide-review'] = el => mdDecide(el, { action: 'review' });
ACT['md-decide-complete'] = el => {
  const l = mdLine(el);
  if (MD_CUR.request.type === 'NEW_ITEM' && l.itemCode) return confirmBox(tr('Switch on for the store'), esc(tr('Item')) + ' <b>' + esc(l.itemCode) + '</b> ' + esc(tr('is already in the master file. Switch it on for')) + ' <b>' + esc(MD_CUR.head.site) + '</b>?', 'Switch on', () => mdDecide(el, { action: 'complete' }));
  if (MD_CUR.request.type !== 'NEW_ITEM') return confirmBox(tr('Complete the line'), tr('The change is done in the master data system.'), 'Complete', () => mdDecide(el, { action: 'complete' }));
  modal(tr('Complete – new item code'), `<p class="small muted" style="margin-top:0">${esc(l.description || '')} · <span class="mono">${esc(l.barcode || '')}</span></p><label class="f req" for="mdCode">${esc(tr('SaveMor item code'))}</label><input class="inp mono" id="mdCode" maxlength="20">`,
    [{ label: 'Cancel' }, { label: 'Complete', cls: 'pri', run: ov => mdDecide(el, { action: 'complete', itemCode: val(ov, '#mdCode') }) }]);
};
ACT['md-decide-ask'] = el => modal(tr('Ask the store'), `<label class="f req" for="mdQ">${esc(tr('Question'))}</label><textarea class="inp" id="mdQ" rows="3" maxlength="1000" placeholder="${attr(tr('e.g. Please send the correct barcode from the pack.'))}"></textarea>`,
  [{ label: 'Cancel' }, { label: 'Send question', cls: 'pri', run: ov => mdDecide(el, { action: 'ask', question: val(ov, '#mdQ') }) }]);
ACT['md-decide-reject'] = el => modal(tr('Reject the line'), `<label class="f req" for="mdR">${esc(tr('Reason'))}</label><select class="inp ss" id="mdR">${MD_LK.rejectReasons.filter(r => r.active).map(r => `<option value="${attr(r.code)}">${esc(tr(r.name))}${r.note ? ' *' : ''}</option>`).join('')}</select>
  <label class="f" for="mdN" style="margin-top:8px">${esc(tr('Note for the store (needed for reasons marked *)'))}</label><textarea class="inp" id="mdN" rows="2" maxlength="500"></textarea>`,
  [{ label: 'Cancel' }, { label: 'Reject', cls: 'pri', run: ov => mdDecide(el, { action: 'reject', reason: val(ov, '#mdR'), note: val(ov, '#mdN') }) }]);

/* ---------------------------------------------------------------- master files and imports (Master Data team) */
const MD_KINDS = { SUPPLIERS: 'Suppliers', HIERARCHY: 'Product hierarchy', ITEMS: 'Items', BARCODES: 'Item barcodes' };
const IMP_STATUS = { CHECKED: ['Checked – waiting', 'b-amber'], APPLIED: ['Applied', 'b-green'], ROLLED_BACK: ['Rolled back', 'b-violet'], CANCELLED: ['Cancelled', ''] };
let MD_FILES = null;
async function mdFilesTab() {
  const f = MD_FILES = await api('GET', 'md/files'), n = f.counts;
  const tile = (k, cnt, at) => `<div class="panel" style="margin:0"><div class="pb"><div class="small muted">${esc(tr(MD_KINDS[k]))}</div><div style="font-size:24px;font-weight:700">${Number(cnt).toLocaleString()}</div><div class="small muted">${at ? esc(tr('updated')) + ' ' + fdt(at) : esc(tr('not loaded yet'))}</div></div></div>`;
  return `<div class="page-h"><div><h1>Master files</h1><p>Suppliers, product hierarchy, items and barcodes used to check item requests. Load them from Excel (.xlsx) or CSV: the file is checked first, a Master Data approver (another person) applies it, and it can be rolled back. Records missing from a file are never deleted; empty cells keep the current value.</p></div><div class="actions"><a class="btn" href="#/md">Item requests</a></div></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px;margin-bottom:12px">${tile('SUPPLIERS', n.suppliers, n.suppliersAt)}${tile('HIERARCHY', n.hierarchy, n.hierarchyAt)}${tile('ITEMS', n.items, n.itemsAt)}${tile('BARCODES', n.barcodes, n.barcodesAt)}</div>
    <div class="panel"><h3>${esc(tr('Load a file'))}</h3><div class="pb"><div class="fgrid">
      <div><label class="f" for="impKind">${esc(tr('The file holds'))}</label><select class="inp" id="impKind">${f.kinds.map(k => `<option value="${k.code}">${esc(tr(MD_KINDS[k.code]))}</option>`).join('')}</select></div>
      <div><label class="f" for="impFile">${esc(tr('File (.xlsx or .csv)'))}</label><input class="inp" type="file" id="impFile" accept=".xlsx,.csv"></div>
      <div class="full small muted">${esc(tr('Load in this order: suppliers, product hierarchy, items, barcodes. Keep codes as text in Excel so leading zeros stay.'))} ${f.kinds.map(k => `<button type="button" class="btn sm" data-act="imp-template" data-k="${k.code}">${esc(tr('Template'))}: ${esc(tr(MD_KINDS[k.code]))}</button>`).join(' ')}</div>
    </div><div style="margin-top:10px"><button class="btn pri" data-act="imp-check">${esc(tr('Check the file'))}</button></div><div id="impResult"></div></div></div>
    <div class="panel"><h3>${esc(tr('Imports'))}</h3>${table([
      { h: 'File', f: x => `<b>${esc(x.fileName)}</b><div class="small muted">#${x.id} · ${esc(tr(MD_KINDS[x.kind] || x.kind))}</div>` },
      { h: 'Status', f: x => mdBadge(IMP_STATUS, x.status) },
      { h: 'Rows', f: x => `<span class="small">${x.rowsTotal} · ${esc(tr('new'))} ${x.newRows} · ${esc(tr('changed'))} ${x.changedRows} · ${esc(tr('same'))} ${x.sameRows}${x.errorRows ? ` · <b style="color:var(--red)">${esc(tr('errors'))} ${x.errorRows}</b>` : ''}</span>` },
      { h: 'Loaded', f: x => `${esc(x.uploadedBy)}<div class="small muted">${fdt(x.uploadedAt)}</div>`, v: x => x.uploadedAt },
      { h: 'Applied', f: x => x.appliedAt ? `${esc(x.appliedBy || '')}<div class="small muted">${fdt(x.appliedAt)}</div>` : '—' },
      { h: '', f: x => [x.errorRows ? `<a class="btn sm" href="/api/md/imports/${x.id}/errors">${esc(tr('Error report'))}</a>` : '',
        x.status === 'CHECKED' && !x.errorRows && f.access.mdSup && x.uploadedById !== f.me ? `<button class="btn sm pri" data-act="imp-op" data-op="apply" data-id="${x.id}">${esc(tr('Apply'))}</button>` : '',
        x.status === 'CHECKED' && !x.errorRows && x.uploadedById === f.me ? `<span class="small muted">${esc(tr('Another person applies it'))}</span>` : '',
        x.status === 'CHECKED' ? `<button class="btn sm" data-act="imp-op" data-op="cancel" data-id="${x.id}">${esc(tr('Cancel'))}</button>` : '',
        x.status === 'APPLIED' && f.access.mdSup ? `<button class="btn sm" data-act="imp-op" data-op="rollback" data-id="${x.id}">${esc(tr('Roll back'))}</button>` : ''].join(' ') }], f.imports, { noTools: true, empty: 'No files loaded yet.' })}</div>`;
};
ACT['imp-template'] = el => {
  const k = MD_FILES.kinds.find(x => x.code === el.dataset.k);
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + k.template + '\r\n'], { type: 'text/csv' })); a.download = `template-${k.code.toLowerCase()}.csv`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
};
ACT['imp-check'] = async () => {
  const input = $('#impFile'); if (!input.files || !input.files[0]) { toast(tr('Choose the file first.'), 'err'); return; }
  const files = await readFiles(input, 10), box = $('#impResult');
  box.innerHTML = `<p class="small muted">${esc(tr('Checking…'))}</p>`;
  const r = await api('POST', 'md/imports', { kind: $('#impKind').value, fileName: files[0].name, data: files[0].data });
  box.innerHTML = `<div class="alert ${r.errorRows ? 'err' : 'ok'}" style="margin-top:10px">${esc(tr('Checked'))}: ${esc(tr('new'))} ${r.new} · ${esc(tr('changed'))} ${r.changed} · ${esc(tr('unchanged'))} ${r.same} · ${esc(tr('rows with errors'))} ${r.errorRows}.
      ${r.errorRows ? esc(tr('Correct the file and load it again – a file with errors cannot be applied.')) : esc(tr('Nothing has changed yet. A Master Data approver (another person) applies it in the list below.'))}</div>
    ${r.errors.length ? table([{ h: 'Row', f: x => x.row, v: x => x.row }, { h: 'Column', f: x => esc(x.column) }, { h: 'Problem', f: x => esc(x.message) }], r.errors, { noTools: true }) : ''}`;
  setTimeout(async () => { const keep = box.innerHTML; await render(); const b = $('#impResult'); if (b) b.innerHTML = keep; }, 50);
};
ACT['imp-op'] = el => {
  const op = el.dataset.op, txt = { apply: ['Apply the import', 'The master file is updated with this file, all-or-nothing. It can be rolled back later while nobody changed or used the new records.', 'Apply'], cancel: ['Cancel the import', 'Nothing was changed; the check is thrown away.', 'Cancel import'], rollback: ['Roll back the import', 'The records are put back as they were before this import.', 'Roll back'] }[op];
  confirmBox(tr(txt[0]), tr(txt[1]), txt[2], async () => { await api('POST', `md/imports/${el.dataset.id}/${op}`); toast(tr('Done.')); render(); }, op !== 'apply');
};

/* ---------------------------------------------------------------- Master files tabs: files, hierarchy, suppliers, units and reasons */
const MDF_TABS = [['files', 'Files and imports'], ['hier', 'Product hierarchy'], ['sup', 'Suppliers'], ['lists', 'Units and reasons']];
const MD_LEVEL = MD_LEVELS;
VIEW.mdfiles = async r => {
  await mdLookups();
  const tab = r.q.t || 'files', sup = MD_LK.access.mdSup;
  const chips = `<nav class="chips">${MDF_TABS.map(([k, l]) => `<button data-act="go" data-href="#/mdfiles?t=${k}" aria-pressed="${tab === k}">${esc(tr(l))}</button>`).join('')}</nav>`;
  if (tab === 'files') { const html = await mdFilesTab(), i = html.indexOf('<div style="display:grid'); return html.slice(0, i) + chips + html.slice(i); }
  const head = `<div class="page-h"><div><h1>${esc(tr('Master files'))}</h1><p>${esc(tr(sup ? 'Lists used on item requests. Values are switched off, never deleted, so older requests keep them.' : 'Lists used on item requests. A Master Data approver changes them.'))}</p></div><div class="actions"><a class="btn" href="#/md">${esc(tr('Item requests'))}</a></div></div>` + chips;
  if (tab === 'hier') {
    const rows = MDF_HIER = await api('GET', 'md/hierarchy'), by = c => rows.find(x => x.code === c);
    // department > category > subcategory, in that order
    const ordered = [], walk = (lv, parent) => rows.filter(x => x.level === lv && (lv === 1 || x.parent === parent)).forEach(x => { ordered.push(x); if (lv < 4) walk(lv + 1, x.code); }); walk(1, null);
    rows.filter(x => !ordered.includes(x)).forEach(x => ordered.push(x));
    return head + `<div class="panel"><h3 style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">${esc(tr('Department › sub department › product class › segment'))}${sup ? `<span><button class="btn sm pri" data-act="mdh-edit" data-level="1">${ic('plus', 14)} ${esc(tr('Department'))}</button></span>` : ''}</h3>
      ${table([{ h: 'Name', f: x => `<span style="padding-left:${(x.level - 1) * 22}px">${x.level === 1 ? '<b>' : ''}${esc(x.name)}${x.level === 1 ? '</b>' : ''}</span>` },
        { h: 'Code', f: x => `<span class="mono">${esc(x.code)}</span>` }, { h: 'Level', f: x => esc(tr(MD_LEVEL[x.level])) },
        { h: 'Tax', f: x => { let h = x; while (h && !h.tax) h = by(h.parent); return h && h !== x ? `<span class="muted">${esc(h.tax)}</span>` : esc(x.tax || ''); } },
        { h: 'Status', f: x => x.status === 'ACTIVE' ? `<span class="badge b-green">${esc(tr('Active'))}</span>` : `<span class="badge">${esc(tr('Inactive'))}</span>` },
        { h: '', f: x => sup ? `<button class="btn sm" data-act="mdh-edit" data-code="${attr(x.code)}">${esc(tr('Edit'))}</button>${x.level < 4 && x.status === 'ACTIVE' ? ` <button class="btn sm" data-act="mdh-edit" data-level="${x.level + 1}" data-parent="${attr(x.code)}">+ ${esc(tr(MD_LEVEL[x.level + 1]))}</button>` : ''}` : '' }],
        ordered, { noTools: true, empty: 'No departments yet. Add one here or load the product hierarchy file (levels 1 department, 2 sub department, 3 product class, 4 segment).' })}</div>`;
  }
  if (tab === 'sup') {
    const q = r.q.q || '', rows = MDF_SUP = await api('GET', 'md/suppliers/all?' + qs({ q }));
    return head + `<form data-submit="mds-search" class="rf-bar"><div style="max-width:380px;flex:1 1 260px"><label for="mdsQ">${esc(tr('Search'))}</label><input class="inp" id="mdsQ" value="${attr(q)}"></div><div style="flex:0 0 auto"><label>&nbsp;</label><button class="btn" type="submit">${esc(tr('Search'))}</button></div>${sup ? `<div style="flex:0 0 auto"><label>&nbsp;</label><button type="button" class="btn pri" data-act="mds-edit">${ic('plus', 14)} ${esc(tr('Supplier'))}</button></div>` : ''}</form>
      <div class="panel">${table([{ h: 'Supplier', f: x => `<b>${esc(x.name)}</b>` }, { h: 'Code', f: x => `<span class="mono">${esc(x.code)}</span>` }, { h: 'Items', num: 1, f: x => x.items, v: x => x.items },
        { h: 'Status', f: x => x.status === 'ACTIVE' ? `<span class="badge b-green">${esc(tr('Active'))}</span>` : `<span class="badge">${esc(tr('Inactive'))}</span>` },
        { h: '', f: x => sup ? `<button class="btn sm" data-act="mds-edit" data-code="${attr(x.code)}">${esc(tr('Edit'))}</button>` : '' }], rows, { noTools: true, empty: 'No suppliers found.' })}</div>`;
  }
  // units and rejection reasons
  MDF_UNITS = (MD_LK.units || []).map(x => Object.assign({}, x)); MDF_REASONS = (MD_LK.rejectReasons || []).map(x => Object.assign({}, x));
  const listTable = (rows, kind, note) => `<div class="tbl-wrap"><table class="t"><thead><tr><th>${esc(tr('Code'))}</th><th>${esc(tr('Name'))}</th><th>${esc(tr('Active'))}</th>${note ? `<th>${esc(tr('Note needed'))}</th>` : ''}</tr></thead><tbody>
    ${rows.map((x, i) => `<tr><td data-l="${attr(tr('Code'))}" class="mono">${esc(x.code)}</td><td data-l="${attr(tr('Name'))}">${sup ? `<input class="inp" id="mdl_${kind}_n_${i}" value="${attr(x.name)}" maxlength="100">` : esc(x.name)}</td>
      <td data-l="${attr(tr('Active'))}"><input type="checkbox" id="mdl_${kind}_a_${i}" ${x.active ? 'checked' : ''} ${sup ? '' : 'disabled'} aria-label="${attr(tr('Active'))}"></td>
      ${note ? `<td data-l="${attr(tr('Note needed'))}"><input type="checkbox" id="mdl_${kind}_o_${i}" ${x.note ? 'checked' : ''} ${sup ? '' : 'disabled'} aria-label="${attr(tr('Note needed'))}"></td>` : ''}</tr>`).join('')}
    </tbody></table></div>${sup ? `<div class="actions" style="margin-top:8px"><input class="inp mono" id="mdl_${kind}_new" placeholder="${attr(tr('New code'))}" maxlength="30" style="max-width:160px"><input class="inp" id="mdl_${kind}_newn" placeholder="${attr(tr('Name'))}" maxlength="100" style="max-width:260px"><button class="btn" data-act="mdl-add" data-k="${kind}">${esc(tr('Add'))}</button></div>` : ''}`;
  return head + `<div class="panel"><h3>${esc(tr('Units of measure'))}</h3><div class="pb">${listTable(MDF_UNITS, 'u', false)}</div></div>
    <div class="panel"><h3>${esc(tr('Rejection reasons'))}</h3><div class="pb"><p class="small muted" style="margin-top:0">${esc(tr('"Note needed": Master Data must write a note for the store when they use this reason.'))}</p>${listTable(MDF_REASONS, 'r', true)}</div></div>
    ${sup ? `<button class="btn pri" data-act="mdl-save">${esc(tr('Save the lists'))}</button>` : ''}`;
};
let MDF_HIER = [], MDF_SUP = [], MDF_UNITS = [], MDF_REASONS = [];
ACT['mds-search'] = () => go('#/mdfiles?' + qs({ t: 'sup', q: $('#mdsQ').value }));
ACT['mdh-edit'] = el => {
  const x = el.dataset.code ? MDF_HIER.find(h => h.code === el.dataset.code) : { level: +el.dataset.level, parent: el.dataset.parent || '', status: 'ACTIVE' }, isNew = !el.dataset.code;
  const parents = MDF_HIER.filter(h => h.level === x.level - 1 && (h.status === 'ACTIVE' || h.code === x.parent));
  modal((isNew ? tr('Add') + ' – ' : tr('Edit') + ' – ') + tr(MD_LEVEL[x.level]), `<div class="fgrid">
    <div><label class="f req" for="mdhC">${esc(tr('Code'))}</label><input class="inp mono" id="mdhC" value="${attr(x.code || '')}" maxlength="20" ${isNew ? '' : 'disabled'}></div>
    <div><label class="f req" for="mdhN">${esc(tr('Name'))}</label><input class="inp" id="mdhN" value="${attr(x.name || '')}" maxlength="200"></div>
    ${x.level > 1 ? `<div><label class="f req" for="mdhP">${esc(tr(MD_LEVELS[x.level - 1]))}</label><select class="inp ss" id="mdhP">${parents.map(h => `<option value="${attr(h.code)}" ${h.code === x.parent ? 'selected' : ''}>${esc(h.name)} (${esc(h.code)})</option>`).join('')}</select></div>` : ''}
    ${x.level >= 1 ? `<div><label class="f" for="mdhT">${esc(tr(x.level === 1 ? 'Tax code (e.g. VAT18)' : 'Tax code (empty = same as the level above)'))}</label><input class="inp mono" id="mdhT" value="${attr(x.tax || '')}" maxlength="10"></div>` : ''}
    <div><label class="chk" style="margin-top:28px"><input type="checkbox" id="mdhA" ${x.status === 'ACTIVE' ? 'checked' : ''}> ${esc(tr('Active (shown on the forms)'))}</label></div></div>`,
  [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', run: async ov => {
    await api('POST', 'md/hierarchy', { isNew, code: val(ov, '#mdhC'), name: val(ov, '#mdhN'), level: x.level, parent: x.level > 1 ? val(ov, '#mdhP') : '', tax: val(ov, '#mdhT'), status: ov.querySelector('#mdhA').checked ? 'ACTIVE' : 'INACTIVE' });
    toast(tr('Saved.')); MD_LK = null; render();
  } }]);
};
ACT['mds-edit'] = el => {
  const x = el.dataset.code ? MDF_SUP.find(s => s.code === el.dataset.code) : { status: 'ACTIVE' }, isNew = !el.dataset.code;
  modal(isNew ? tr('Add a supplier') : tr('Edit the supplier'), `<div class="fgrid">
    <div><label class="f req" for="mdsC">${esc(tr('Supplier code'))}</label><input class="inp mono" id="mdsC" value="${attr(x.code || '')}" maxlength="20" ${isNew ? '' : 'disabled'}></div>
    <div><label class="f req" for="mdsN">${esc(tr('Supplier name'))}</label><input class="inp" id="mdsN" value="${attr(x.name || '')}" maxlength="200"></div>
    <div class="full"><label class="chk"><input type="checkbox" id="mdsA" ${x.status === 'ACTIVE' ? 'checked' : ''}> ${esc(tr('Active (offered on item requests)'))}</label></div></div>`,
  [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', run: async ov => {
    await api('POST', 'md/suppliers', { isNew, code: val(ov, '#mdsC'), name: val(ov, '#mdsN'), status: ov.querySelector('#mdsA').checked ? 'ACTIVE' : 'INACTIVE' });
    toast(tr('Saved.')); render();
  } }]);
};
function mdlRead() {
  const read = (rows, kind, note) => rows.map((x, i) => Object.assign({ code: x.code, name: ($('#mdl_' + kind + '_n_' + i) || {}).value || x.name, active: !!($('#mdl_' + kind + '_a_' + i) || {}).checked }, note ? { note: !!($('#mdl_' + kind + '_o_' + i) || {}).checked } : {}));
  return { units: read(MDF_UNITS, 'u', false), rejectReasons: read(MDF_REASONS, 'r', true) };
}
ACT['mdl-add'] = async el => {
  const k = el.dataset.k, code = $('#mdl_' + k + '_new').value.trim().toUpperCase(), name = $('#mdl_' + k + '_newn').value.trim();
  if (!code || !name) { toast(tr('Type the code and the name.'), 'err'); return; }
  const b = mdlRead(); (k === 'u' ? b.units : b.rejectReasons).push(Object.assign({ code, name, active: true }, k === 'r' ? { note: false } : {}));
  await api('PUT', 'md/lists', b); toast(tr('Added.')); MD_LK = null; render();
};
ACT['mdl-save'] = async () => { await api('PUT', 'md/lists', mdlRead()); toast(tr('Saved.')); MD_LK = null; render(); };

/* ---------------------------------------------------------------- export with every attribute; new item codes loaded back from the same file */
const MDX_COLS = [['number', 'Request'], ['typeName', 'Type'], ['requestStatusName', 'Request status'], ['storeCode', 'Store code'], ['store', 'Store'], ['createdBy', 'Requested by'], ['submittedAt', 'Sent'],
  ['lineNo', 'Line'], ['lineStatusName', 'Line status'], ['itemCode', 'Existing item code'], ['description', 'Description'], ['barcode', 'Barcode'], ['supplierCode', 'Supplier code'], ['supplierName', 'Supplier'],
  ['department', 'Department'], ['subDepartment', 'Sub department'], ['productClass', 'Product class'], ['segment', 'Segment'], ['tax', 'Tax'], ['uom', 'Unit'], ['cost', 'Cost price'], ['price', 'Selling price'], ['margin', 'Margin %'],
  ['reason', 'Reason / note'], ['question', 'Question'], ['answer', 'Answer'], ['result', 'Result'], ['rejectReasonName', 'Reject reason'], ['rejectNote', 'Reject note'], ['decidedBy', 'Decided by'], ['decidedAt', 'Decided']];
ACT['md-export'] = async el => {
  const ids = el.dataset.ids; if (!ids) return;
  const rows = await api('GET', 'md/export?' + qs({ ids }));
  if (!rows.length) { toast(tr('There are no lines to export.'), 'err'); return; }
  const team = !!(MD_LK && MD_LK.access && MD_LK.access.md);
  // the team gets "Complete (Y)" and an empty "New item code" to fill in; the store sees the codes it was given
  const cols = MDX_COLS.concat(team ? [['complete', 'Complete (Y)']] : []).concat([['newItemCode', 'New item code']]);
  const dt = v => v ? fdt(v) : '';
  const data = rows.map(x => {
    const o = Object.assign({}, x, { typeName: tr(MD_TYPES[x.type] || x.type), requestStatusName: tr((MD_STATUS[x.requestStatus] || [x.requestStatus])[0]), lineStatusName: tr((MD_LINE[x.lineStatus] || [x.lineStatus])[0]), submittedAt: dt(x.submittedAt), decidedAt: dt(x.decidedAt),
      result: x.lineStatus === 'COMPLETED' ? (x.newItemCode ? tr('New item') + ' ' + x.newItemCode : x.itemCode && x.type === 'NEW_ITEM' ? tr('Switched on for the store') : tr('Done')) : x.lineStatus === 'REJECTED' ? tr('Rejected') : '',
      complete: '' });
    return cols.map(([k]) => { const v = o[k]; return typeof v === 'number' ? v : v == null ? '' : String(v); });
  });
  const ids1 = [...new Set(rows.map(x => x.number))], base = ids1.length === 1 ? tr('Item request') + ' ' + ids1[0] : tr('Item requests') + ' (' + ids1.length + ')';
  const info = team ? tr('Fill in "New item code" for new items (or "Complete" = Y for the other lines) and load the file back with "Load new item codes". Keep the columns Request and Line.') : tr('Item request with every attribute and the result of each line.');
  await saveXlsx(base, [sheet(tr('Lines'), base, null, cols.map(c => tr(c[1])), data, { logo: await logoImg() })].map(s => { s.rows.splice(s.image ? 4 : 1, 0, [{ v: info, s: 'sub' }]); s.merges.push(`A${(s.image ? 4 : 1) + 1}:${SparXlsx.colName(Math.max(3, cols.length - 1))}${(s.image ? 4 : 1) + 1}`); s.freeze++; if (s.autoFilter) s.autoFilter = s.autoFilter.replace(/(\d+):/, (m, n) => (+n + 1) + ':').replace(/(\d+)$/, n => +n + 1); return s; }));
};
ACT['md-codes'] = () => modal(tr('Load new item codes'), `<p class="small muted" style="margin-top:0">${esc(tr('Use the file from "Export to Excel": fill in "New item code" for new items (or "Complete" = Y for lines that need no code) and load it here. Lines are completed together – if any row is wrong, nothing changes and every problem is listed.'))}</p>
  <label class="f req" for="mdcFile">${esc(tr('File (.xlsx or .csv)'))}</label><input class="inp" type="file" id="mdcFile" accept=".xlsx,.csv"><div id="mdcOut"></div>`,
  [{ label: 'Close' }, { label: 'Load', cls: 'pri', run: async ov => {
    const files = await readFiles(ov.querySelector('#mdcFile'), 10), out = ov.querySelector('#mdcOut');
    if (!files.length) throw new Error(tr('Choose the file first.'));
    out.innerHTML = `<p class="small muted">${esc(tr('Checking…'))}</p>`;
    // one request; the reply lists every problem when nothing could be changed
    const res = await fetch('/api/md/codes', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Helpdesk-Request': '1' }, body: JSON.stringify({ fileName: files[0].name, data: files[0].data }) });
    const r = await res.json().catch(() => ({ message: tr('Something went wrong.') }));
    if (res.ok) { toast(`${r.lines} ${tr('line(s) completed in')} ${r.requests} ${tr('request(s)')}${r.finished ? ' · ' + r.finished + ' ' + tr('request(s) finished – the stores are told') : ''}.`); MD_LK = null; render(); return; }
    out.innerHTML = `<div class="alert err" style="margin-top:10px">${esc(r.message || '')}${r.problems ? `<ul class="md-probs">${r.problems.slice(0, 100).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>`;
    return false;  } }]);