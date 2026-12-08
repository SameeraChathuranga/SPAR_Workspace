/* SPAR – Business Requests, phase 2: richer form fields and the Request Catalogue.
   Adds field types to the Digital Forms designer and engine without touching the existing ones:
     number   – a plain number
     money    – an amount with a currency (LKR by default)
     table    – line items: columns from f.columns [{k,l,t:'text'|'number'|'money',calc:'a*b'}]; amount = qty × unit price;
                stored as d[k] = rows and d[k+'_total'] = sum of the money column (or the last number column)
     lookup   – pick from a register: suppliers, budgets, assets, locations, departments, costCentres, designations, users
     file     – attach files (quotations, photos); stored in the files register, ids kept in d[k] and on the request
   Stage conditions: stage.cond = {k, op, v} – the stage is used only when the condition holds when the form is submitted
     (e.g. total > 500000 → CEO approval). Forms get a category, used by the Request Catalogue (module "reqcat"). */
(function () {
  'use strict';
  const F = window.SPAR_FORMS;
  const list = k => (DB[k] || (DB[k] = []));
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur == null ? '' : cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  const n2 = v => { const x = Number(String(v == null ? '' : v).replace(/,/g, '')); return isFinite(x) ? x : 0; };
  const money = (v, cur) => (cur || 'LKR') + ' ' + n2(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmt = (v, t, cur) => v === '' || v == null ? '' : t === 'money' ? money(v, cur) : t === 'number' ? n2(v).toLocaleString('en-LK') : String(v);

  const CATEGORIES = [['', '— none —'], ['IT', 'IT'], ['HR', 'HR & people'], ['CAPEX', 'Capital expenditure (CAPEX)'], ['OPEX', 'Operating expenditure (OPEX)'], ['PROC', 'Procurement'],
    ['VENDOR', 'Vendors & suppliers'], ['OPS', 'Store operations'], ['MKT', 'Marketing'], ['FIN', 'Finance'], ['ASSET', 'Assets'], ['FM', 'Maintenance & facilities'], ['OTHER', 'Other']];
  const catName = c => ((CATEGORIES.find(x => x[0] === c) || [])[1]) || 'Other requests';
  /** The SPAR standard forms carry no category: IT-F-… forms are IT, HR-F-… are HR. */
  const catOf = m => m.category || (/^IT-/i.test(m.docNo || '') ? 'IT' : /^HR-/i.test(m.docNo || '') ? 'HR' : /^FIN-/i.test(m.docNo || '') ? 'FIN' : '');

  /* ---- look-up registers */
  const active = c => list(c).filter(x => !x.status || x.status === 'ACTIVE' || x.status === 'APPROVED');
  const LOOKUPS = {
    suppliers: ['Supplier', () => active('suppliers').map(x => [x.id, (x.code ? x.code + ' ' : '') + (x.name || x.legalName || x.id)])],
    budgets: ['Budget line', () => list('budgets').filter(b => !['SUPERSEDED', 'CANCELLED', 'CLOSED'].includes(b.status)).map(b => [b.id, [b.code || b.budgetNo, b.name || b.title || b.description, b.fiscalYear].filter(Boolean).join(' – ') || b.id])],
    assets: ['Asset', () => list('items').filter(i => i.status !== 'DISPOSED' && i.tag).map(i => [i.id, i.tag + ' ' + (i.name || i.model || '')])],
    locations: ['Location', () => active('locations').map(x => [x.id, x.name])],
    departments: ['Department', () => active('departments').map(x => [x.id, x.name])],
    costCentres: ['Cost centre', () => active('costCentres').map(x => [x.id, (x.code ? x.code + ' ' : '') + (x.name || x.id)])],
    designations: ['Designation', () => active('designations').map(x => [x.id, x.name])],
    users: ['Person', () => (DB.users || []).filter(u => u.status === 'ACTIVE').map(u => [u.id, u.name])]
  };
  const lkName = (src, id) => { if (!id) return ''; const L = LOOKUPS[src]; const r = L ? L[1]().find(x => x[0] === id) : null; return r ? r[1] : (src === 'assets' ? nm('items', id) : nm(src, id)) || id; };

  /* ---- line-item columns */
  const DEF_COLS = [{ k: 'item', l: 'Item / description' }, { k: 'qty', l: 'Qty', t: 'number' }, { k: 'price', l: 'Unit price', t: 'money' }, { k: 'amount', l: 'Amount', t: 'money', calc: 'qty*price' }];
  const colsOf = f => (f.columns && f.columns.length ? f.columns : DEF_COLS);
  const calc = (c, row) => { if (!c.calc) return row[c.k]; const [a, b] = String(c.calc).split('*'); return n2(row[a]) * n2(b == null ? 1 : row[b]); };
  const totalCol = cols => cols.filter(c => c.t === 'money').pop() || cols.filter(c => c.t === 'number').pop();
  const parseCols = text => String(text || '').split('\n').map(x => x.trim()).filter(Boolean).map(line => {
    const [k, l, t, c] = line.split('|').map(x => (x || '').trim());
    return Object.assign({ k: k.replace(/[^A-Za-z0-9_]/g, ''), l: l || k }, ['number', 'money'].includes(t) ? { t } : {}, c ? { calc: c.replace(/\s/g, '') } : {});
  }).filter(c => c.k);

  function tableRow(f, row) {
    return `<tr>${colsOf(f).map(c => c.calc ? `<td class="num" data-calc="${esc(c.k)}">${esc(fmt(calc(c, row), c.t, f.cur))}</td>`
      : `<td><input class="inp" data-col="${esc(c.k)}" ${c.t ? 'type="number" step="any" min="0"' : ''} value="${esc(row[c.k] == null ? '' : row[c.k])}" aria-label="${esc(c.l)}" style="min-width:${c.t ? 80 : 160}px"></td>`).join('')}
      <td><button type="button" class="btn sm" title="Remove line" aria-label="Remove line" onclick="sparFxDel(this)">✕</button></td></tr>`;
  }
  function readTable(box, f) {
    const cols = colsOf(f), rows = [];
    $$('tbody tr', box).forEach(tr => {
      const r = {}; cols.filter(c => !c.calc).forEach(c => { const el = tr.querySelector(`[data-col="${c.k}"]`); const v = el ? el.value.trim() : ''; r[c.k] = c.t && v !== '' ? n2(v) : v; });
      cols.filter(c => c.calc).forEach(c => { r[c.k] = calc(c, r); });
      if (cols.some(c => !c.calc && r[c.k] !== '' && r[c.k] != null)) rows.push(r);
    });
    const tc = totalCol(cols), total = tc ? rows.reduce((s, r) => s + n2(r[tc.k]), 0) : 0;
    return { rows, total };
  }
  window.sparFxRecalc = function (box) {
    const f = JSON.parse(box.dataset.f), cols = colsOf(f);
    $$('tbody tr', box).forEach(tr => { const r = {}; $$('[data-col]', tr).forEach(el => { r[el.dataset.col] = el.value; }); cols.filter(c => c.calc).forEach(c => { const td = tr.querySelector(`[data-calc="${c.k}"]`); if (td) td.textContent = fmt(calc(c, r), c.t, f.cur); }); });
    const { total } = readTable(box, f), t = box.querySelector('[data-total]'); if (t) t.textContent = fmt(total, (totalCol(cols) || {}).t || 'number', f.cur);
    const vi = box.querySelector('[data-vat]'); if (vi) { const v = vatOf(total, vi.value); box.querySelector('[data-vatamt]').textContent = fmt(v.vat, 'money', f.cur); box.querySelector('[data-gross]').textContent = fmt(v.gross, 'money', f.cur); }
  };
  const vatOf = (total, rate) => { const r = n2(rate), vat = Math.round(n2(total) * r) / 100; return { rate: r, vat, gross: Math.round((n2(total) + vat) * 100) / 100 }; };
  window.sparFxAdd = function (btn) { const box = btn.closest('[data-fxt]'), f = JSON.parse(box.dataset.f); $('tbody', box).insertAdjacentHTML('beforeend', tableRow(f, {})); };
  window.sparFxDel = function (btn) { const box = btn.closest('[data-fxt]'); btn.closest('tr').remove(); if (!$$('tbody tr', box).length) sparFxAdd(box.querySelector('[data-add]')); sparFxRecalc(box); };

  /* ---- file attachments: uploaded as soon as they are chosen, ids kept in a hidden input */
  /* allowed file types of a file field: f.accept = 'pdf,jpg,png' (default: PDF and images) */
  const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
  const acceptOf = f => f && f.accept ? f.accept.split(',').map(x => MIME[x.trim().toLowerCase()] || '.' + x.trim()).join(',') : 'application/pdf,image/*';
  const typeOk = (file, accept) => !accept || accept.split(',').some(x => { x = x.trim().toLowerCase(); return (MIME[x] && file.type === MIME[x]) || String(file.name).toLowerCase().endsWith('.' + x); });
  window.sparFxFiles = async function (inp) {
    const box = inp.closest('[data-fxf]'), hid = box.querySelector('input[type=hidden]'), out = box.querySelector('[data-files]'), note = box.querySelector('[data-note]');
    if (!inp.files.length) return;
    const bad = [...inp.files].find(x => !typeOk(x, box.dataset.accept));
    if (bad) { toast(`${bad.name}: only ${String(box.dataset.accept).toUpperCase().split(',').join(', ')} files are accepted here.`, 'err'); inp.value = ''; return; }
    note.textContent = 'Uploading…';
    try {
      const prepared = await FileService.prepare(inp.files, box.dataset.cat || 'ATC-OTHER');
      const ids = JSON.parse(hid.value || '[]').concat(prepared.map(p => FileService.storeLocal(p)));
      hid.value = JSON.stringify(ids); out.innerHTML = filesList(ids, true); note.textContent = '';
    } catch (e) { note.textContent = ''; toast(e.message, 'err'); }
    inp.value = '';
  };
  window.sparFxUnfile = function (btn, id) { const box = btn.closest('[data-fxf]'), hid = box.querySelector('input[type=hidden]'); const ids = JSON.parse(hid.value || '[]').filter(x => x !== id); hid.value = JSON.stringify(ids); box.querySelector('[data-files]').innerHTML = filesList(ids, true); };
  const fileName = id => ((Q.get('files', id) || {}).name) || 'File';
  const filesList = (ids, edit) => (ids || []).map(id => `<span class="badge" style="margin:2px 4px 2px 0">📎 ${esc(fileName(id))}${edit ? ` <button type="button" class="btn sm" style="padding:0 4px" aria-label="Remove ${esc(fileName(id))}" onclick="sparFxUnfile(this,'${esc(id)}')">✕</button>` : ''}</span>`).join('') || (edit ? '<span class="small muted">No files yet.</span>' : '');

  /* ---- inputs for the request form */
  const input = {
    number: (f, v) => `<input class="inp" name="fe_${esc(f.k)}" id="fe_${esc(f.k)}" type="number" step="any" value="${esc(v == null ? '' : v)}">`,
    money: (f, v) => `<div style="display:flex;gap:6px;align-items:center"><span class="small muted">${esc(f.cur || 'LKR')}</span><input class="inp" name="fe_${esc(f.k)}" id="fe_${esc(f.k)}" type="number" step="0.01" min="0" value="${esc(v == null ? '' : v)}"></div>`,
    lookup: (f, v) => { const L = LOOKUPS[f.lk]; const rows = L ? L[1]().sort((a, b) => String(a[1]).localeCompare(b[1])) : [];
      return `<select class="inp" name="fe_${esc(f.k)}" id="fe_${esc(f.k)}"><option value="">${L ? 'Select ' + esc(L[0].toLowerCase()) + '…' : 'Look-up not set in the design'}</option>${opt(rows, v)}</select>`; },
    table: (f, v, all) => { const rows = Array.isArray(v) && v.length ? v : [{}], cols = colsOf(f), tc = totalCol(cols), tot = rows.reduce((s, r) => s + n2(r[(tc || {}).k]), 0);
      const hasVat = f.vat != null && f.vat !== '' && tc, rate = all && all[f.k + '_vatRate'] != null ? all[f.k + '_vatRate'] : f.vat, vv = hasVat ? vatOf(tot, rate) : null, span = cols.length - 1;
      return `<div data-fxt="${esc(f.k)}" data-f="${esc(JSON.stringify({ k: f.k, columns: f.columns, cur: f.cur, vat: f.vat }))}" oninput="sparFxRecalc(this)" style="overflow-x:auto">
        <table class="tbl" style="width:100%"><thead><tr>${cols.map(c => `<th${c.t ? ' class="num"' : ''}>${esc(c.l)}</th>`).join('')}<th></th></tr></thead><tbody>${rows.map(r => tableRow(f, r)).join('')}</tbody>
        ${tc ? `<tfoot><tr><td colspan="${span}" style="text-align:right"><b>Total${hasVat ? ' (excluding VAT)' : ''}</b></td><td class="num"><b data-total>${esc(fmt(tot, tc.t, f.cur))}</b></td><td></td></tr>
          ${hasVat ? `<tr><td colspan="${span}" style="text-align:right">VAT <input class="inp" data-vat type="number" step="0.01" min="0" max="100" value="${esc(vv.rate)}" style="width:80px;display:inline-block" aria-label="VAT percent"> %</td><td class="num" data-vatamt>${esc(fmt(vv.vat, 'money', f.cur))}</td><td></td></tr>
          <tr><td colspan="${span}" style="text-align:right"><b>Total (including VAT)</b></td><td class="num"><b data-gross>${esc(fmt(vv.gross, 'money', f.cur))}</b></td><td></td></tr>` : ''}</tfoot>` : ''}</table>
        <button type="button" class="btn sm" data-add onclick="sparFxAdd(this)">${ic('plus')}Add line</button></div>`; },
    file: (f, v) => { const ids = Array.isArray(v) ? v : [], acc = acceptOf(f);
      return `<div data-fxf="${esc(f.k)}" data-accept="${esc(f.accept || '')}"><input type="hidden" name="fe_${esc(f.k)}" value="${esc(JSON.stringify(ids))}"><div data-files>${filesList(ids, true)}</div>
        <input class="inp" type="file" id="fe_${esc(f.k)}" multiple accept="${esc(acc)}" onchange="sparFxFiles(this)" style="margin-top:4px"><span class="small muted" data-note></span>
        <div class="small muted">${esc(f.hint || (f.accept ? 'Allowed: ' + f.accept.toUpperCase().split(',').join(', ') + '.' : 'PDF or image. Quotations, photos or other supporting documents.'))}</div></div>`; }
  };
  /* ---- read back: returns an object merged into the form data */
  const read = {
    number: (f, root) => { const el = root.querySelector(`[name="fe_${f.k}"]`), v = el ? el.value.trim() : ''; return { [f.k]: v === '' ? '' : n2(v) }; },
    lookup: (f, root) => { const el = root.querySelector(`[name="fe_${f.k}"]`), v = el ? el.value : ''; return { [f.k]: v, [f.k + '_name']: v ? lkName(f.lk, v) : '' }; },
    table: (f, root, check) => { const box = root.querySelector(`[data-fxt="${f.k}"]`); if (!box) return {}; const { rows, total } = readTable(box, f);
      if (check) rows.forEach((r, i) => colsOf(f).filter(c => !c.calc && !c.t).slice(0, 1).forEach(c => { if (!r[c.k]) throw new Error(`${f.l}: line ${i + 1} needs “${c.l}”.`); }));
      const vi = box.querySelector('[data-vat]'); if (!vi) return { [f.k]: rows, [f.k + '_total']: total };
      const v = vatOf(total, vi.value); return { [f.k]: rows, [f.k + '_total']: total, [f.k + '_vatRate']: v.rate, [f.k + '_vat']: v.vat, [f.k + '_gross']: v.gross }; },
    file: (f, root) => { const el = root.querySelector(`[name="fe_${f.k}"]`); let ids = []; try { ids = JSON.parse(el ? el.value : '[]'); } catch (e) { } return { [f.k]: ids }; }
  };
  read.money = read.number;

  /* ---- printed / viewed form (F.render) */
  const print = {
    number: (f, d, blank, e) => `<div class="v">${blank ? '' : e(fmt(d[f.k], 'number'))}</div>`,
    money: (f, d, blank, e) => `<div class="v">${blank ? '' : e(d[f.k] === '' || d[f.k] == null ? '' : money(d[f.k], f.cur))}</div>`,
    lookup: (f, d, blank, e) => `<div class="v">${blank ? '' : e(d[f.k + '_name'] || lkName(f.lk, d[f.k]))}</div>`,
    file: (f, d, blank, e) => `<div class="v">${blank ? '(attach separately)' : e((d[f.k] || []).map(fileName).join(', ') || '—')}</div>`,
    table: (f, d, blank, e) => { const cols = colsOf(f), tc = totalCol(cols), rows = blank ? [{}, {}, {}, {}, {}] : (d[f.k] || []);
      const td = 'border:1px solid #9aa;padding:2px 5px;font-size:8pt';
      return `<table style="width:100%;border-collapse:collapse;margin-top:3px"><thead><tr>${cols.map(c => `<th style="${td};text-align:${c.t ? 'right' : 'left'};background:#eef2ef">${e(c.l)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(r => `<tr>${cols.map(c => `<td style="${td};height:14px;text-align:${c.t ? 'right' : 'left'}">${blank ? '' : e(fmt(r[c.k], c.t, f.cur))}</td>`).join('')}</tr>`).join('')}</tbody>
        ${tc ? `<tfoot><tr><td colspan="${cols.length - 1}" style="${td};text-align:right"><b>Total${f.vat != null && f.vat !== '' ? ' (excluding VAT)' : ''}</b></td><td style="${td};text-align:right"><b>${blank ? '' : e(fmt(d[f.k + '_total'], tc.t, f.cur))}</b></td></tr>
          ${f.vat != null && f.vat !== '' ? `<tr><td colspan="${cols.length - 1}" style="${td};text-align:right">VAT ${blank ? '____' : e(d[f.k + '_vatRate'] == null ? f.vat : d[f.k + '_vatRate'])} %</td><td style="${td};text-align:right">${blank ? '' : e(fmt(d[f.k + '_vat'], 'money', f.cur))}</td></tr><tr><td colspan="${cols.length - 1}" style="${td};text-align:right"><b>Total (including VAT)</b></td><td style="${td};text-align:right"><b>${blank ? '' : e(fmt(d[f.k + '_gross'], 'money', f.cur))}</b></td></tr>` : ''}</tfoot>` : ''}</table>`; }
  };
  const FULL = ['table', 'file'];

  /* ---- stage conditions */
  const OPS = [['>', 'is more than'], ['>=', 'is at least'], ['<', 'is less than'], ['<=', 'is at most'], ['=', 'is'], ['!=', 'is not'], ['set', 'is filled in']];
  function condOk(st, d) {
    const c = st && st.cond; if (!c || !c.k) return true;
    const raw = d[c.k], num = typeof raw === 'number' || (c.op !== '=' && c.op !== '!=' && c.op !== 'set');
    const a = Array.isArray(raw) ? raw : num ? n2(raw) : String(raw == null ? '' : raw), b = num ? n2(c.v) : String(c.v == null ? '' : c.v);
    switch (c.op) {
      case '>': return a > b; case '>=': return a >= b; case '<': return a < b; case '<=': return a <= b;
      case '=': return Array.isArray(a) ? a.includes(b) : String(a) === String(b);
      case '!=': return Array.isArray(a) ? !a.includes(b) : String(a) !== String(b);
      case 'set': return Array.isArray(a) ? a.length > 0 : a !== '' && a != null && a !== 0;
      default: return true;
    }
  }
  /** Keys a condition can test: every field, plus the total of each line-item table. */
  const condKeys = d => (d.sections || []).flatMap(s => (s.fields || []).flatMap(f => f.t === 'table' ? [[f.k + '_total', (f.l || f.k) + ' – total']].concat(f.vat != null && f.vat !== '' ? [[f.k + '_gross', (f.l || f.k) + ' – total incl. VAT']] : []) : f.t === 'quotes' ? [[f.k + '_chosen', (f.l || f.k) + ' – chosen amount']] : [[f.k, f.l || f.k]]));
  const condText = (st, d) => { const c = st.cond; if (!c || !c.k) return ''; const k = condKeys(d).find(x => x[0] === c.k); return 'Only when ' + (k ? k[1] : c.k) + ' ' + ((OPS.find(o => o[0] === c.op) || [])[1] || c.op) + (c.op === 'set' ? '' : ' ' + c.v); };
  window.sparFxCond = function (el) { const box = el.closest('[data-cond]'), k = box.querySelector('[data-ck]').value, op = box.querySelector('[data-cop]').value, v = box.querySelector('[data-cv]').value.trim();
    fdSet(`stages.${box.dataset.cond}.cond`, k ? { k, op, v } : undefined); };
  function condUi(i, st, d) {
    const c = st.cond || {};
    return `<div class="full" data-cond="${i}"><label class="f">Use this stage</label><div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
      <select class="inp" style="max-width:280px" data-ck onchange="sparFxCond(this);fdRe()" aria-label="Only when field"><option value="">Always</option>${opt(condKeys(d), c.k || '')}</select>
      ${c.k ? `<select class="inp" style="max-width:160px" data-cop onchange="sparFxCond(this)" aria-label="Condition">${opt(OPS, c.op || '>')}</select>
      <input class="inp" style="max-width:160px" data-cv value="${esc(c.v == null ? '' : c.v)}" placeholder="value, e.g. 500000" onchange="sparFxCond(this)" aria-label="Value">
      <span class="small muted">e.g. CEO approval only when the total is more than 500000</span>` : '<input type="hidden" data-cop value=">"><input type="hidden" data-cv value="">'}</div></div>`;
  }

  /* ---- designer: settings for the new field types */
  function designer(p, f) {
    if (f.t === 'money' || f.t === 'table') {
      const cur = `<div><label class="f">Currency</label><select class="inp" onchange="fdSet('${p}.cur',this.value==='LKR'?undefined:this.value)">${opt([['LKR', 'LKR'], ['USD', 'USD'], ['EUR', 'EUR'], ['GBP', 'GBP'], ['INR', 'INR']], f.cur || 'LKR')}</select></div>`;
      if (f.t === 'money') return cur;
      return cur + `<div class="full"><label class="f">Columns – one per line, “key | Label | number or money | calculation” (e.g. amount | Amount | money | qty*price). Leave empty for item, qty, unit price, amount.</label>
        <textarea class="inp mono" style="min-height:80px" onchange="fdSet('${p}.columns',sparFxCols(this.value));fdRe()">${esc((f.columns || []).map(c => [c.k, c.l, c.t || '', c.calc || ''].join(' | ').replace(/( \| )+$/, '')).join('\n'))}</textarea>
        <div class="small muted">The total is saved as “${esc(f.k)}_total” and can be used in stage conditions.</div></div>
        <div><label class="f">VAT % (empty = no VAT lines)</label><input class="inp" type="number" min="0" max="100" step="0.01" value="${esc(f.vat == null ? '' : f.vat)}" onchange="fdSet('${p}.vat',this.value===''?undefined:Number(this.value));fdRe()"></div>`;
    }
    if (f.t === 'lookup') return `<div><label class="f">Look up from <span class="req">*</span></label><select class="inp" onchange="fdSet('${p}.lk',this.value)"><option value="">Select…</option>${opt(Object.entries(LOOKUPS).map(([k, v]) => [k, v[0] + ' register']), f.lk || '')}</select></div>`;
    return '';
  }
  window.sparFxCols = text => { const c = parseCols(text); return c.length ? c : undefined; };
  function problems(f) {
    const p = [];
    if (f.t === 'lookup' && !LOOKUPS[f.lk]) p.push(`Choose the register “${f.l}” looks up from.`);
    if (f.t === 'table') { const cols = colsOf(f), ks = cols.map(c => c.k); if (new Set(ks).size !== ks.length) p.push(`“${f.l}” has two columns with the same key.`);
      cols.filter(c => c.calc).forEach(c => String(c.calc).split('*').forEach(x => { if (!ks.includes(x)) p.push(`“${f.l}”: the calculation of ${c.l} uses “${x}”, which is not a column.`); })); }
    return p;
  }

  /* ---- budget line with a live position: allocated, used, remaining before and after this request (phase 3)
     f.amt = the data key of the amount (e.g. items_total or estimate). Used = paid and committed invoices plus the open
     commitments of approved requests (budgetCommitments). */
  const amountIn = (root, key) => {
    if (!key || !root) return 0;
    const box = /_total$/.test(key) ? root.querySelector(`[data-fxt="${key.replace(/_total$/, '')}"]`) : null;
    if (box) return readTable(box, JSON.parse(box.dataset.f)).total;
    const el = root.querySelector(`[name="fe_${key}"]`); if (el) return n2(el.value);
    const fb = root.querySelector(`[data-amt="${key}"]`); return fb ? n2(fb.dataset.amtv) : 0;   // amount filled in at an earlier stage
  };
  /* Budget position of a request against an approved budget line (Finance › Budgets, spar-budget.js):
     department budget = all active budgets of the department in the same financial year; category budget = those of them that share
     a category with this line; annual budget = this line; utilised = paid (actual); approved = committed (approved requests and
     invoices in approval); status: WITHIN (✅), LIMIT (⚠ – the line's warning threshold is reached) or EXCEEDED (❌). */
  const BSTATUS = { WITHIN: ['✅ Within budget', 'green'], LIMIT: ['⚠ Budget limit reached', 'amber'], EXCEEDED: ['❌ Budget exceeded', 'red'] };
  function budgetPos(budgetId, amount) {
    const b = Q.get('budgets', budgetId), B = window.SPAR_BUDGET; if (!b || !B) return null;
    const u = B.usage(b), remaining = n2(u.remaining), amt = n2(amount), after = Math.round((remaining - amt) * 100) / 100;
    const peers = list('budgets').filter(x => x.status === 'ACTIVE' && x.departmentId === b.departmentId && x.fiscalYear === b.fiscalYear);
    const cats = b.categoryIds || [], catPeers = cats.length ? peers.filter(x => (x.categoryIds || []).some(c => cats.includes(c))) : [b];
    const sum = arr => Math.round(arr.reduce((n, x) => n + n2(x === b ? u.allocated : B.usage(x).allocated), 0) * 100) / 100;
    const allocated = n2(u.allocated), pctAfter = allocated > 0 ? (allocated - after) / allocated * 100 : 100, thr = n2(b.thresholdPct) || n2(safeSet().thresholdPct) || 90;
    const status = after < 0 ? 'EXCEEDED' : pctAfter >= thr ? 'LIMIT' : 'WITHIN';
    return { b, allocated, used: n2(u.committed) + n2(u.actual), utilised: n2(u.actual), approved: n2(u.committed), remaining, amount: amt, after,
      department: sum(peers), category: sum(catPeers), categoryName: cats.map(c => nm('invoiceCategories', c)).join(', '), fy: b.fiscalYear, status };
  }
  const safeSet = () => { try { return window.SPAR_BUDGET.settings() || {}; } catch (e) { return {}; } };
  const budgetPanel = p => !p ? '' : `<table class="small" style="width:100%;max-width:560px;margin-top:6px;border-collapse:collapse">
    ${[['Department budget (' + nm('departments', p.b.departmentId) + ', FY ' + (p.fy || '') + ')', p.department], ['Category budget' + (p.categoryName ? ' (' + p.categoryName + ')' : ''), p.category], ['Annual budget – this line (' + (p.b.budgetNo || '') + ')', p.allocated],
      ['Utilised (paid)', p.utilised], ['Approved / committed', p.approved], ['Remaining budget', p.remaining], ['Requested amount', p.amount]].map(([l, v]) => `<tr><td>${esc(l)}</td><td class="num">${esc(money(v))}</td></tr>`).join('')}
    <tr><td><b>Remaining after this request</b></td><td class="num"><b style="color:${p.after < 0 ? 'var(--red)' : 'inherit'}">${esc(money(p.after))}</b></td></tr>
    <tr><td><b>Status</b></td><td class="num">${badge(...BSTATUS[p.status])}</td></tr></table>
    ${p.status === 'EXCEEDED' ? '<div class="alert err" style="margin-top:6px">Budget exception: this request is more than the remaining budget. It can still be submitted with a justification; the approvers see the exception.</div>' : p.status === 'LIMIT' ? '<div class="alert warn" style="margin-top:6px">This request takes the budget line past its warning limit.</div>' : ''}`;
  window.sparFxBudget = function (root) {
    $$('[data-fxb]', root || document).forEach(box => { const sel = box.querySelector('select'), out = box.querySelector('[data-budpanel]'); if (!sel || !out) return;
      out.innerHTML = sel.value ? budgetPanel(budgetPos(sel.value, amountIn(box.closest('.modal-b') || document, box.dataset.amt))) : '<span class="small muted">Choose the budget line to see what is left.</span>'; });
  };
  ['input', 'change'].forEach(t => document.addEventListener(t, e => { const m = e.target && e.target.closest && e.target.closest('.modal-b'); if (m && m.querySelector('[data-fxb]')) setTimeout(() => sparFxBudget(m), 0); }));
  input.budget = (f, v, all) => { const rows = list('budgets').filter(b => b.status === 'ACTIVE').map(b => [b.id, [b.budgetNo, b.name].filter(Boolean).join(' – ')]);
    setTimeout(() => sparFxBudget(), 50);
    return `<div data-fxb="${esc(f.k)}" data-amt="${esc(f.amt || '')}" data-amtv="${esc((all || {})[f.amt] || 0)}"><select class="inp" name="fe_${esc(f.k)}" id="fe_${esc(f.k)}" onchange="sparFxBudget()"><option value="">${rows.length ? 'Select the budget line…' : 'No active budget visible to you – Finance chooses it'}</option>${opt(rows, v)}</select><div data-budpanel></div></div>`; };
  read.budget = (f, root) => { const el = root.querySelector(`[name="fe_${f.k}"]`), v = el ? el.value : ''; const p = v ? budgetPos(v, amountIn(root, f.amt)) : null;
    return { [f.k]: v, [f.k + '_name']: p ? [p.b.budgetNo, p.b.name].filter(Boolean).join(' – ') : '', [f.k + '_check']: p ? { allocated: p.allocated, used: p.used, utilised: p.utilised, approved: p.approved, remaining: p.remaining, amount: p.amount, after: p.after,
      department: p.department, category: p.category, categoryName: p.categoryName, fy: p.fy, status: p.status, at: today() } : null }; };
  print.budget = (f, d, blank, e) => { if (blank) return '<div class="v"></div>'; const c = d[f.k + '_check'];
    return `<div class="v">${e(d[f.k + '_name'] || '—')}${c ? `<br><small>On ${e(c.at)}: remaining ${e(money(c.remaining))}, this request ${e(money(c.amount))}, after ${e(money(c.after))}${c.after < 0 ? ' – OVER BUDGET' : ''}</small>` : ''}</div>`; };

  /* ---- quotations with a comparison (CAPEX form items 13–15): supplier names and addresses, f.min (default 3) quotations or the
     reason why fewer were obtained, and the recommendation / justification when the chosen one is not the lowest */
  const supAddr = id => { const s = id ? Q.get('suppliers', id) : null; return s ? s.address || '' : ''; };
  const qRow = (q, k, i) => `<tr><td><select class="inp" data-q="supplierId" aria-label="Supplier" onchange="var a=this.closest('tr').querySelector('[data-q=address]');if(this.value&&!a.value)a.placeholder='Address from the Supplier Master'"><option value="">Other – type the name</option>${opt(LOOKUPS.suppliers[1]().sort((a, b) => String(a[1]).localeCompare(b[1])), q.supplierId || '')}</select>
      <input class="inp" data-q="supplier" placeholder="Supplier name (if not in the list)" value="${esc(q.supplierId ? '' : q.supplier || '')}" style="margin-top:3px">
      <input class="inp" data-q="address" placeholder="${q.supplierId ? 'Address from the Supplier Master' : 'Supplier address'}" value="${esc(q.address || '')}" style="margin-top:3px">
      <input class="inp" data-q="contact" placeholder="Contact person" value="${esc(q.contact || '')}" style="margin-top:3px" aria-label="Contact person"></td>
    <td><input class="inp" data-q="amount" type="number" step="0.01" min="0" value="${esc(q.amount == null ? '' : q.amount)}" aria-label="Quoted amount" style="min-width:110px"></td>
    <td><input class="inp" data-q="delivery" value="${esc(q.delivery || '')}" placeholder="e.g. 2 weeks" aria-label="Delivery"></td><td><input class="inp" data-q="note" value="${esc(q.note || '')}" placeholder="warranty, terms…" aria-label="Notes"></td>
    <td><input type="hidden" data-q="files" value="${esc(JSON.stringify(q.fileIds || []))}"><div data-qf class="small">${filesList(q.fileIds || [], false)}</div>
      <input type="file" accept="application/pdf,image/jpeg,image/png" aria-label="Upload the quotation" onchange="sparFxQFile(this)" style="max-width:180px;font-size:12px"></td>
    <td style="text-align:center"><input type="radio" name="fxq_${esc(k)}" data-q="chosen" ${q.chosen ? 'checked' : ''} aria-label="Recommended supplier"></td><td><button type="button" class="btn sm" aria-label="Remove quotation" onclick="this.closest('tr').remove()">✕</button></td></tr>`;
  /* the quotation document of one supplier (PDF / JPG / PNG), kept in the platform's file store; only its id is in the form */
  window.sparFxQFile = async function (inp) {
    const tr = inp.closest('tr'), hid = tr.querySelector('[data-q="files"]'), out = tr.querySelector('[data-qf]'); if (!inp.files.length) return;
    const bad = [...inp.files].find(x => !typeOk(x, 'pdf,jpg,png')); if (bad) { toast(bad.name + ': only PDF, JPG or PNG quotations are accepted.', 'err'); inp.value = ''; return; }
    out.textContent = 'Uploading…';
    try { const prepared = await FileService.prepare(inp.files, 'ATC-OTHER'); const ids = JSON.parse(hid.value || '[]').concat(prepared.map(p => FileService.storeLocal(p))); hid.value = JSON.stringify(ids); out.innerHTML = filesList(ids, false); inp.value = ''; }
    catch (e) { out.innerHTML = filesList(JSON.parse(hid.value || '[]'), false); toast(e.message, 'err'); }
  };
  window.sparFxQAdd = (btn, k) => btn.closest('[data-fxq]').querySelector('tbody').insertAdjacentHTML('beforeend', qRow({}, k));
  input.quotes = (f, v, d) => { const rows = Array.isArray(v) && v.length ? v : Array.from({ length: f.min || 3 }, () => ({})); d = d || {};
    const notLbl = esc(((f._nos || {})[f.k + '_not'] ? f._nos[f.k + '_not'] + '. ' : '') + ((f.labels || {}).not || 'Recommendation and justification for the purchase if not the lowest quotation'));
    return `<div data-fxq="${esc(f.k)}" style="overflow-x:auto"><table class="tbl" style="width:100%"><thead><tr><th>Supplier, address and contact person</th><th class="num">Quoted amount (${esc(f.cur || 'LKR')})</th><th>Delivery</th><th>Notes</th><th>Quotation file</th><th>Recommended</th><th></th></tr></thead><tbody>${rows.map((q, i) => qRow(q, f.k, i)).join('')}</tbody></table>
      <button type="button" class="btn sm" onclick="sparFxQAdd(this,'${esc(f.k)}')">${ic('plus')}Add quotation</button>
      <label class="f" style="margin-top:8px" for="fxqw_${esc(f.k)}">${esc(((f._nos || {})[f.k + '_why'] ? f._nos[f.k + '_why'] + '. ' : '') + ((f.labels || {}).why || 'Reasons why ' + (f.min || 3) + ' quotations have not been obtained (if fewer)'))}</label><textarea class="inp" id="fxqw_${esc(f.k)}" data-qwhy>${esc(d[f.k + '_why'] || '')}</textarea>
      ${f.recBy === 'AUTHORITY' ? `<div class="f" style="margin-top:8px">${notLbl}</div><div class="small muted" data-qauth>Filled in and signed by the recommendation authority of your department’s approval route (shown under “Workflow after you submit”) – only when the recommended supplier is not the lowest quotation.</div>`
        : `<label class="f" style="margin-top:8px" for="fxqn_${esc(f.k)}">${notLbl}</label><textarea class="inp" id="fxqn_${esc(f.k)}" data-qnot>${esc(d[f.k + '_whyNotLowest'] || '')}</textarea>`}
      <div class="small muted">Upload each supplier’s quotation (PDF, JPG or PNG) on its line; the comparison and other papers go in the supporting documents.</div></div>`; };
  read.quotes = (f, root, check) => { const box = root.querySelector(`[data-fxq="${f.k}"]`); if (!box) return {};
    const rows = $$('tbody tr', box).map(tr => { const g = k => tr.querySelector(`[data-q="${k}"]`); const sid = g('supplierId').value;
      let fileIds = []; try { fileIds = JSON.parse((g('files') || {}).value || '[]'); } catch (e) { /* none */ }
      return { supplierId: sid, supplier: sid ? lkName('suppliers', sid) : g('supplier').value.trim(), address: g('address').value.trim() || supAddr(sid), contact: g('contact') ? g('contact').value.trim() : '', amount: g('amount').value === '' ? '' : n2(g('amount').value), delivery: g('delivery').value.trim(), note: g('note').value.trim(), fileIds, chosen: g('chosen').checked }; })
      .filter(q => q.supplier || q.amount !== '');
    const why = ((box.querySelector('[data-qwhy]') || {}).value || '').trim(), not = ((box.querySelector('[data-qnot]') || {}).value || '').trim(), priced = rows.filter(q => q.amount !== '' && q.amount > 0);
    const lowest = priced.length ? Math.min(...priced.map(q => q.amount)) : 0, chosen = rows.find(q => q.chosen);
    if (check) {
      rows.forEach((q, i) => { if (!q.supplier) throw new Error(`${f.l}: quotation ${i + 1} needs the supplier.`); if (q.amount === '') throw new Error(`${f.l}: enter the amount of ${q.supplier}.`); });
      if (f.recBy === 'AUTHORITY') rows.forEach(q => { if (!q.contact) throw new Error(`${f.l}: enter the contact person of ${q.supplier}.`); if (!q.fileIds.length) throw new Error(`${f.l}: upload the quotation of ${q.supplier} (PDF, JPG or PNG).`); });
      if (rows.length && !chosen) throw new Error(`${f.l}: tick the recommended supplier.`);
      if (rows.length < (f.min || 3) && !why) throw new Error(`${f.l}: ${f.min || 3} quotations are needed – or give the reasons why they have not been obtained.`);
      if (f.recBy !== 'AUTHORITY' && chosen && chosen.amount > lowest && !not) throw new Error(`${f.l}: the chosen quotation is not the lowest – give the recommendation and justification.`);
    }
    return { [f.k]: rows, [f.k + '_why']: why, [f.k + '_whyNotLowest']: not, [f.k + '_lowest']: lowest, [f.k + '_chosen']: chosen ? chosen.amount : '', [f.k + '_chosenSupplier']: chosen ? chosen.supplier : '' }; };
  print.quotes = (f, d, blank, e) => { const rows = blank ? [{}, {}, {}] : (d[f.k] || []), low = d[f.k + '_lowest'], td = 'border:1px solid #9aa;padding:2px 5px;font-size:8pt';
    const nos = f._nos || {}, line = (l, v, key, h) => `<div style="border:1px solid #222;margin-top:6px;padding:3px 6px;min-height:${h}px;font-size:8pt"><b>${nos[key] ? e(nos[key] + '. ') : ''}${e(l)}</b><div style="font-size:9pt;margin-top:3px;white-space:pre-wrap">${blank ? '' : e(v || '')}</div></div>`;
    return `<table style="width:100%;border-collapse:collapse;margin-top:3px"><thead><tr>${['', 'Supplier name and address', 'Amount', 'Delivery', 'Notes', ''].map(h => `<th style="${td};background:#eef2ef;text-align:left">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((q, i) => `<tr${q.chosen ? ' style="font-weight:700"' : ''}>
      <td style="${td};width:14px">${i + 1}.</td><td style="${td};height:14px">${blank ? '' : e(q.supplier || '') + (q.address ? `<div style="font-weight:400">${e(q.address)}</div>` : '')}</td><td style="${td};text-align:right">${blank ? '' : e(money(q.amount, f.cur))}</td><td style="${td}">${blank ? '' : e(q.delivery || '')}</td><td style="${td}">${blank ? '' : e(q.note || '')}</td>
      <td style="${td}">${blank ? '' : [q.chosen ? 'CHOSEN' : '', q.amount === low && low ? 'lowest' : ''].filter(Boolean).join(', ')}</td></tr>`).join('')}</tbody></table>
      ${line((f.labels || {}).why || 'Reasons why ' + (f.min || 3) + ' quotations have not been obtained', d[f.k + '_why'], f.k + '_why', 40)}${line((f.labels || {}).not || 'Recommendation and justification if not the lowest quotation', d[f.k + '_whyNotLowest'], f.k + '_not', 70)}`; };
  FULL.push('budget', 'quotes');

  /* ---- supporting documents by category (CAPEX): each upload is kept in the platform's file store (files: name, type, size,
     who, when); the form keeps only [{ cat, fileId }]. f.cats = [[code, label]] */
  const DOC_CATS = [['QUOTATION', 'Quotations'], ['BOQ', 'BOQ'], ['SPEC', 'Technical specifications'], ['DRAWING', 'Drawings'], ['PROPOSAL', 'Vendor proposals'], ['EMAIL', 'Approval e-mails'], ['OTHER', 'Supporting documents']];
  const catsOf = f => f.cats || DOC_CATS;
  const docLine = (r, f, edit) => `<div class="small" style="padding:2px 0" data-doc='${esc(JSON.stringify(r))}'>${badge(esc((catsOf(f).find(c => c[0] === r.cat) || [r.cat, r.cat])[1]))} 📎 ${esc(fileName(r.fileId))}${edit ? ` <button type="button" class="btn sm" style="padding:0 6px" aria-label="Remove ${esc(fileName(r.fileId))}" onclick="this.closest('[data-doc]').remove()">✕</button>` : ''}</div>`;
  input.docs = (f, v) => { const rows = Array.isArray(v) ? v : [];
    return `<div data-fxd="${esc(f.k)}" data-f='${esc(JSON.stringify({ cats: f.cats || null }))}'><div data-docs>${rows.map(r => docLine(r, f, true)).join('') || ''}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:4px"><select class="inp" data-dcat style="max-width:240px" aria-label="Kind of document">${opt(catsOf(f), 'OTHER')}</select>
      <input type="file" multiple accept="application/pdf,image/jpeg,image/png,.doc,.docx,.xls,.xlsx,.dwg,.msg,.eml" onchange="sparFxDoc(this)" aria-label="Upload documents"><span class="small muted" data-note></span></div>
      <div class="small muted">Quotations, BOQ, technical specifications, drawings, vendor proposals, approval e-mails and other supporting documents.</div></div>`; };
  window.sparFxDoc = async function (inp) {
    const box = inp.closest('[data-fxd]'), cat = box.querySelector('[data-dcat]').value, note = box.querySelector('[data-note]'), f = Object.assign({ k: box.dataset.fxd }, JSON.parse(box.dataset.f || '{}'));
    if (!inp.files.length) return; note.textContent = 'Uploading…';
    try { const prepared = await FileService.prepare(inp.files, 'ATC-OTHER'); prepared.forEach(p => box.querySelector('[data-docs]').insertAdjacentHTML('beforeend', docLine({ cat, fileId: FileService.storeLocal(p) }, f.cats ? f : {}, true))); note.textContent = ''; inp.value = ''; }
    catch (e) { note.textContent = ''; toast(e.message, 'err'); }
  };
  read.docs = (f, root) => { const box = root.querySelector(`[data-fxd="${f.k}"]`); if (!box) return {};
    return { [f.k]: $$('[data-doc]', box).map(el => { try { return JSON.parse(el.dataset.doc); } catch (e) { return null; } }).filter(Boolean) }; };
  print.docs = (f, d, blank, e) => `<div class="v">${blank ? '(attach separately)' : ((d[f.k] || []).map(r => e((catsOf(f).find(c => c[0] === r.cat) || [r.cat, r.cat])[1] + ': ' + fileName(r.fileId))).join('<br>') || '—')}</div>`;
  FULL.push('docs');
  function designerExtra(p, f) {
    if (f.t === 'budget') return `<div><label class="f">Amount taken from</label><input class="inp mono" value="${esc(f.amt || '')}" placeholder="e.g. items_total" onchange="fdSet('${p}.amt',this.value.trim()||undefined)" title="The data key of the amount, e.g. items_total for a line-item table called items"></div>`;
    if (f.t === 'quotes') return `<div><label class="f">Quotations needed</label><input class="inp" type="number" min="1" max="6" value="${esc(f.min || 3)}" onchange="fdSet('${p}.min',Number(this.value)||3)"></div>`;
    return '';
  }

  window.SPAR_FX = { BSTATUS, DOC_CATS, input, read, print, FULL, condOk, condText, condUi, designer: (p, f) => designer(p, f) + designerExtra(p, f), problems, CATEGORIES, catName, LOOKUPS, lkName, budgetPos, budgetPanel, money,
    TYPES: [['number', 'Number'], ['money', 'Amount (money)'], ['table', 'Line items (qty × price)'], ['lookup', 'Look-up (supplier, budget, asset…)'], ['file', 'File attachments'], ['budget', 'Budget line (shows what is left)'], ['quotes', 'Quotations (comparison)']] };

  /* ---- Request Catalogue: every form the user may start, grouped by category */
  MODULES.push({ k: 'reqcat', l: 'Request Catalogue', i: 'form', p: ['FORM_SUBMIT', 'FORM_PROCESS', 'FORM_APPROVE'], g: 'Documents' });
  if (typeof sortModules === 'function') sortModules();
  let CQ = '';
  window.sparReqQ = v => { CQ = v; const b = document.getElementById('reqCards'); if (b) b.innerHTML = cards(); };
  function cards() {
    const q = CQ.trim().toLowerCase();
    const forms = F.keys().map(k => F.def(k)).filter(m => m && hasPermission(m.startPerm || 'FORM_SUBMIT'))
      .filter(m => !q || [m.title, m.docNo, m.purpose, catName(catOf(m))].join(' ').toLowerCase().includes(q));
    if (!forms.length) return `<div class="alert info">${q ? 'No request matches “' + esc(CQ) + '”.' : 'Your role cannot start any request.'}</div>`;
    const groups = {}; forms.forEach(m => { const c = catOf(m); (groups[c] = groups[c] || []).push(m); });
    const order = CATEGORIES.map(c => c[0]).filter(c => c).concat(['']);
    return order.filter(c => groups[c]).map(c => `<h3 style="margin:16px 0 8px">${esc(c ? catName(c) : 'Other requests')} <span class="small muted">(${groups[c].length})</span></h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px">${groups[c].sort((a, b) => a.title.localeCompare(b.title)).map(m => { const stages = F.activeStages(m);
        return `<div class="panel" style="margin:0;display:flex;flex-direction:column"><div class="pb" style="flex:1;display:flex;flex-direction:column;gap:6px"><span class="small muted mono">${esc(m.docNo)} · ${esc(m.prefix || '')}</span><b>${esc(m.title)}</b>
          <span class="small muted">${esc(m.purpose || '')}</span><span class="small">${stages.length ? 'Approvals: ' + stages.map(x => esc(x.name) + (x.cond && x.cond.k ? '*' : '')).join(' → ') : 'No approval needed'}</span>
          ${stages.some(x => x.cond && x.cond.k) ? '<span class="small muted">* only for some requests, e.g. above an amount</span>' : ''}
          <div style="margin-top:auto;padding-top:6px;display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm pri" onclick="formNew('${esc(m.key)}')">Fill in online</button><button class="btn sm" onclick="formBlank('${esc(m.key)}')">${ic('download')}Blank form</button></div></div></div>`; }).join('')}</div>`).join('');
  }
  VIEWS.reqcat = function () {
    const mine = list('formSubmissions').filter(s => s.requesterId === CU.id && s.status !== 'DRAFT'), open = mine.filter(s => s.status === 'PENDING').length;
    return pageHead('Request catalogue', 'Everything you can ask for, in one place. Choose a request, fill it in online and it goes to the right approvers automatically.',
      `<button class="btn" onclick="go('eforms',{t:'mine'})">${ic('form')}My requests${open ? ' (' + open + ' open)' : ''}</button><button class="btn" onclick="go('eforms',{t:'todo'})">Waiting for me</button>`) +
      `<div class="t-tools"><input class="inp" type="search" style="max-width:360px" placeholder="Search requests…" aria-label="Search requests" value="${esc(CQ)}" oninput="sparReqQ(this.value)"></div><div id="reqCards">${cards()}</div>`;
  };
})();
