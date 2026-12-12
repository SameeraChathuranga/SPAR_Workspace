/* SPAR Workplace - visibility improvements (no server or database changes).
   1. Record history: a History button on assets, tickets, invoices, employees, access requests and transfers.
      It reads the server's existing change log (GET api/history/{collection}/{id}, needs AUDIT_VIEW) and shows
      who changed what, the old and new values and when.
   2. Approval tracker: the approval steps on requests and transfers show progress, who can approve the current
      step, how long it has been waiting and whether it is inside the reminder / escalation times.
   3. Global search also finds access requests, transfers, library documents and invoices.
   4. Asset QR labels: print one label from an asset, or a sheet of labels from the asset register.
   Loaded after spar-report-std.js. Every hook is wrapped so a failure here never breaks the screen itself. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined') return;
  const safe = (fn, fallback) => { try { return fn(); } catch (e) { console.error('[spar-insight]', e); return fallback; } };

  /* ================================================================ 1. RECORD HISTORY */
  const NOISE = new Set(['version', 'updatedAt', 'updatedBy', 'updatedDate', 'modifiedAt', 'modifiedBy', 'stampedAt', 'stampedBy', '_v', '_ts']);
  const utc = s => { s = String(s || ''); return s && !/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s + 'Z' : s; };
  const pick = (r, k) => r[k] !== undefined ? r[k] : r[k.charAt(0).toUpperCase() + k.slice(1)];
  const label = k => String(k).replace(/Id$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
  function show(k, v) {
    if (v === undefined || v === null || v === '') return '<span class="muted">—</span>';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (typeof v === 'object') { const j = JSON.stringify(v); return `<span class="mono small">${esc(j.length > 160 ? j.slice(0, 157) + '…' : j)}</span>`; }
    if (/By$/.test(k) || /^(userId|ownerUserId|assignedTo)$/.test(k)) { const n = safe(() => userName(v), ''); if (n && n !== v) return esc(n); }
    if (k === 'locationId' || /LocationId$/.test(k)) { const n = safe(() => nm('locations', v), ''); if (n && n !== '—') return esc(n); }
    return esc(String(v).length > 200 ? String(v).slice(0, 197) + '…' : v);
  }
  function diff(oldD, newD) {
    const keys = new Set([...Object.keys(oldD || {}), ...Object.keys(newD || {})]); const out = [];
    keys.forEach(k => { if (NOISE.has(k)) return; const a = oldD ? oldD[k] : undefined, b = newD ? newD[k] : undefined; if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ k, a, b }); });
    return out;
  }
  async function loadHistory(col, id) {
    const r = await fetch('api/history/' + encodeURIComponent(col) + '/' + encodeURIComponent(id), { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
    let d = null; try { d = await r.json(); } catch (e) { /* empty */ }
    if (!r.ok) throw new Error((d && d.message) || 'The change history could not be loaded (' + r.status + ').');
    return (d || []).map(x => { let data = pick(x, 'data'); try { data = typeof data === 'string' ? JSON.parse(data) : data; } catch (e) { data = null; }
      return { seq: pick(x, 'seq'), version: pick(x, 'version'), deleted: !!pick(x, 'isDeleted'), at: utc(pick(x, 'modifiedAt')), by: pick(x, 'modifiedBy'), ip: pick(x, 'clientIp'), data }; });
  }
  function historyHtml(rows) {
    if (!rows.length) return '<div class="empty">No changes have been recorded for this record yet. Changes made before the change log was switched on are not shown.</div>';
    const asc = rows.slice().sort((a, b) => a.seq - b.seq);
    const items = asc.map((r, i) => {
      const prev = i ? asc[i - 1].data : null;
      const ch = r.deleted ? null : diff(prev, r.data);
      const what = r.deleted ? badge('Deleted', 'red') : !prev ? badge('Created', 'green') : ch.length ? badge(ch.length + ' change' + (ch.length > 1 ? 's' : ''), 'blue') : badge('Saved, no visible change', '');
      const body = r.deleted || !prev ? (prev ? '' : `<div class="small muted">First recorded version.</div>`)
        : ch.length ? `<table class="t" style="margin-top:6px"><thead><tr><th>Field</th><th>Old value</th><th>New value</th></tr></thead><tbody>${ch.map(c => `<tr><td>${esc(label(c.k))}</td><td>${show(c.k, c.a)}</td><td><b>${show(c.k, c.b)}</b></td></tr>`).join('')}</tbody></table>` : '';
      return { r, html: `<div class="panel" style="margin:0 0 10px"><div class="pb" style="padding:10px 12px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${what}<b>${esc(fdt(r.at))}</b><span class="muted">by ${esc(safe(() => userName(r.by), r.by) || r.by || 'unknown')}</span><span class="small muted" style="margin-left:auto">Version ${esc(r.version)}${r.ip ? ' · ' + esc(r.ip) : ''}</span></div>${body}</div></div>` };
    });
    return `<p class="small muted" style="margin-top:0">${rows.length} recorded version${rows.length > 1 ? 's' : ''}, newest first${rows.length >= 200 ? ' (only the latest 200 are shown)' : ''}. Personal data is masked where your access requires it.</p>` + items.reverse().map(x => x.html).join('');
  }
  window.sparHistory = async function (col, id, title) {
    if (!hasPermission('AUDIT_VIEW')) { toast('You need the audit permission to see change history.', 'warn'); return; }
    const ov = openModal('Change history' + (title ? ' – ' + title : ''), '<div class="empty">Loading the change history…</div>', [{ label: 'Close' }], 'wide');
    const b = ov && ov.querySelector('.modal-b');
    try { const rows = await loadHistory(col, id); if (b) b.innerHTML = historyHtml(rows); }
    catch (e) { if (b) b.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; }
  };
  const histBtn = (col, id, title) => `<button class="btn" type="button" onclick="sparHistory('${col}','${String(id).replace(/'/g, '')}',${esc(JSON.stringify(String(title || '')))})">History</button>`;

  // detail screens: add the button to the page header after the screen renders
  const SCREENS = {
    'as-asset': () => { const a = Q.get('items', ROUTE.p.id); return a && ['items', a.id, a.tag || a.name]; },
    'hd-ticket': () => { const t = Q.get('helpdeskTickets', ROUTE.p.id); return t && ['helpdeskTickets', t.id, t.ticketNo]; },
    'inv': () => { const v = byId('invoices', ROUTE.p.id); return v && ['invoices', v.id, v.registerNo || v.invoiceNo]; },
    'emp360': () => { const m = ROUTE.p.id && byId('employeeMasters', ROUTE.p.id); return m && ['employeeMasters', m.id, m.fullName]; },
  };
  const baseRender = render;
  render = function () {
    const out = baseRender.apply(this, arguments);
    safe(() => {
      const root = document.getElementById('content'); if (!root) return;
      const f = SCREENS[ROUTE.m]; const t = f && hasPermission('AUDIT_VIEW') && f(); if (t) {
        const head = root.querySelector('.page-h');
        if (head && !head.querySelector('.hist-btn')) { let box = head.querySelector('.actions'); if (!box) { box = document.createElement('div'); box.className = 'actions'; head.appendChild(box); }
          box.insertAdjacentHTML('afterbegin', histBtn(t[0], t[1], t[2]).replace('class="btn"', 'class="btn hist-btn"')); }
      }
      if (ROUTE.m === 'as-asset' || ROUTE.m === 'as-register') addQrButtons(root);
      if (ROUTE.m === 'as-asset') oneModelRow(root);
    });
    return out;
  };
  // modal records: requests and transfers
  function addModalBtn(col, rec, title) {
    if (!rec || !hasPermission('AUDIT_VIEW')) return;
    const ov = document.querySelector('#modalRoot .overlay:last-child') || [...document.querySelectorAll('.overlay')].pop(); const f = ov && ov.querySelector('.modal-f'); if (!f) return;
    const el = document.createElement('button'); el.className = 'btn'; el.type = 'button'; el.textContent = 'History'; el.style.marginRight = 'auto';
    el.onclick = () => window.sparHistory(col, rec.id, title); f.insertBefore(el, f.firstChild);
  }
  if (typeof openRequest === 'function') { const base = openRequest; openRequest = function (id) { const r = base.apply(this, arguments); safe(() => { const x = byId('accessRequests', id); addModalBtn('accessRequests', x, x && x.requestNo); }); return r; }; }
  if (typeof openTransfer === 'function') { const base = openTransfer; openTransfer = function (id) { const r = base.apply(this, arguments); safe(() => { const x = byId('transfers', id); addModalBtn('transfers', x, x && x.transferNo); }); return r; }; }

  /* ================================================================ 2. APPROVAL TRACKER */
  const hoursSince = iso => iso ? (Date.now() - new Date(iso).getTime()) / 36e5 : 0;
  const dur = h => h < 1 ? Math.max(1, Math.round(h * 60)) + ' min' : h < 48 ? Math.round(h) + ' h' : Math.round(h / 24) + ' days';
  if (typeof wfSteps === 'function') {
    const baseSteps = wfSteps;
    wfSteps = function (wi) {
      const html = baseSteps.apply(this, arguments);
      return safe(() => {
        if (!wi || !wi.steps || !wi.steps.length) return html;
        const n = wi.steps.length, done = wi.steps.filter(s => s.state === 'APPROVED' || s.state === 'SKIPPED').length;
        const pct = Math.round(done / n * 100);
        let state = '', extra = '';
        if (wi.state === 'PENDING') {
          const s = wi.steps[wi.currentIndex]; if (!s) return html;
          const prev = wi.steps.slice(0, wi.currentIndex).reverse().find(x => x.actedDate);
          const since = (prev && prev.actedDate) || wi.createdDate, h = hoursSince(since);
          const def = DB.workflowSteps.find(x => x.id === s.stepId) || {};
          const esc8 = +def.escalateAfterHours || 0, rem = +def.remindAfterHours || 0;
          const sla = esc8 && h >= esc8 ? badge('Overdue – past escalation (' + esc8 + ' h)', 'red') : rem && h >= rem ? badge('Reminder due (' + rem + ' h)', 'amber') : esc8 || rem ? badge('On time', 'green') : badge('No time limit set', '');
          const who = usersWith(s.roleId, wi.locationId);
          const names = who.slice(0, 6).map(u => esc(u.name || u.fullName || userName(u.id))).join(', ') + (who.length > 6 ? ' and ' + (who.length - 6) + ' more' : '');
          state = `Step ${wi.currentIndex + 1} of ${n}: <b>${esc(s.name)}</b>`;
          extra = `<div class="small" style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">${sla}<span>Waiting ${dur(h)} (since ${esc(fdt(since))})</span></div>
            <div class="small" style="margin-top:4px">${who.length ? 'Can approve now: ' + names : '<span style="color:var(--red,#b42318)"><b>Nobody active can approve this step</b> – check the role and location in the workflow settings.</span>'}</div>`;
        } else {
          const last = wi.steps.filter(x => x.actedDate).map(x => x.actedDate).sort().pop();
          state = `${wi.state === 'APPROVED' ? 'Approved' : wi.state === 'REJECTED' ? 'Rejected' : esc(String(wi.state).toLowerCase())}${last ? ' – total time ' + dur((new Date(last) - new Date(wi.createdDate)) / 36e5) : ''}`;
        }
        const tone = wi.state === 'REJECTED' ? 'var(--red,#b42318)' : wi.state === 'APPROVED' ? 'var(--green,#067647)' : 'var(--brand,#c8102e)';
        return `<div class="wf-track" style="margin:0 0 8px"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap" class="small"><span>${state}</span><span class="muted">${done} of ${n} steps complete</span></div>
          <div role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" style="height:6px;border-radius:3px;background:var(--line,#e4e7ec);margin-top:4px;overflow:hidden"><div style="height:100%;width:${pct}%;background:${tone}"></div></div>${extra}</div>` + html;
      }, html);
    };
  }

  /* ================================================================ 3. SEARCH */
  if (typeof globalSearch === 'function') {
    const baseSearch = globalSearch;
    const modOk = k => safe(() => { const m = MODULES.find(x => x.k === k); return !!m && canSeeModule(m); }, false);
    globalSearch = function (q) {
      baseSearch.apply(this, arguments);
      safe(() => {
        const box = $('#gsearchRes'); const t = String(q || '').trim().toLowerCase(); if (!box || t.length < 2) return;
        const has = s => String(s || '').toLowerCase().includes(t); const out = [];
        const add = (type, lab, sub, act) => out.push(`<button onclick="$('#gsearchRes').classList.add('hidden');$('#gsearch').value='';${esc(act)}"><span class="badge" style="margin-right:6px">${esc(type)}</span><b>${esc(lab)}</b> <span class="small muted">${esc(sub)}</span></button>`);
        if (modOk('requests')) filterRecordsByScope(DB.accessRequests || []).filter(r => has(r.requestNo) || has(safe(() => empLabel(byId('employments', r.employmentId)), ''))).slice(0, 5)
          .forEach(r => add('Request', r.requestNo + ' ' + nm('requestTypes', r.requestTypeId), safe(() => empLabel(byId('employments', r.employmentId)), '') + ' · ' + r.statusCode, `openRequest('${r.id}')`));
        if (modOk('transfers')) filterRecordsByScope(DB.transfers || []).filter(x => has(x.transferNo) || has(safe(() => empLabel(byId('employments', x.employmentId)), ''))).slice(0, 5)
          .forEach(x => add('Transfer', x.transferNo, safe(() => empLabel(byId('employments', x.employmentId)), '') + ' · ' + nm('locations', x.fromLocationId) + ' → ' + nm('locations', x.toLocationId), `openTransfer('${x.id}')`));
        if (typeof window.docOpen === 'function') {
          const mine = new Set(safe(() => rolesOf(CU.id).map(r => r.id), []));
          Q.list('libraryDocs').filter(d => d.status === 'PUBLISHED' && (!(d.audienceRoleIds || []).length || d.audienceRoleIds.some(r => mine.has(r))) && (has(d.docNo) || has(d.title))).slice(0, 5)
            .forEach(d => add('Document', (d.docNo ? d.docNo + ' ' : '') + d.title, 'Version ' + (d.version || 1), `docOpen('${d.id}')`));
        }
        if (modOk('inv')) Q.list('invoices').filter(v => has(v.registerNo) || has(v.invoiceNo)).slice(0, 5)
          .forEach(v => add('Invoice', (v.registerNo || '') + (v.invoiceNo ? ' · ' + v.invoiceNo : ''), nm('departments', v.departmentId) + (v.stage ? ' · ' + v.stage : ''), `go('inv',{id:'${v.id}'})`));
        if (!out.length) return;
        const empty = box.querySelector('.empty'); if (empty) empty.remove();
        box.insertAdjacentHTML('beforeend', out.join('')); box.classList.remove('hidden');
      });
    };
    safe(() => { const g = document.getElementById('gsearch'); if (g) g.placeholder = 'Search people, assets, tickets, requests, documents, invoices (Ctrl+K)'; });
  }

  /* ================================================================ 5. ASSET FORMS: ONE MODEL FIELD, BRAND / MODEL PICK OR ADD NEW */
  // The asset form had two "Model" fields (catalogue list + free text). Now there is one Model box and one Brand box:
  // pick from the list (catalogue models and every brand / model already in the register) or type a new one.
  // A typed model that matches a catalogue model links the asset to it (assetModelId) and fills in the brand.
  const uniq = arr => [...new Set(arr.map(s => String(s || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  function brandModelLists(brand) {
    const assets = safe(() => Q.list('items').filter(i => i.categoryId === 'CAT-ASSET'), []), cat = safe(() => Q.active('assetModels'), []);
    const b = String(brand || '').trim().toLowerCase(), same = x => !b || String(x || '').trim().toLowerCase() === b;
    return {
      brands: uniq(assets.map(a => a.brand).concat(cat.map(m => m.brand || m.manufacturer))),
      makers: uniq(assets.map(a => a.manufacturer).concat(cat.map(m => m.manufacturer))),
      models: uniq(assets.filter(a => same(a.brand)).map(a => a.model).concat(cat.filter(m => same(m.brand || m.manufacturer)).map(m => m.name))),
    };
  }
  function enhanceBrandModel(root) {
    if (!root || root.dataset.bm) return; const brand = root.querySelector('[name="brand"]'), model = root.querySelector('[name="model"]'); if (!brand || !model) return;
    root.dataset.bm = '1';
    const maker = root.querySelector('[name="manufacturer"]'), catSel = root.querySelector('select[name="assetModelId"]');
    const uidp = 'bm' + Math.random().toString(36).slice(2, 8);
    const list = (el, key) => { if (!el) return; const dl = document.createElement('datalist'); dl.id = uidp + key; el.setAttribute('list', dl.id); el.setAttribute('autocomplete', 'off'); el.placeholder = 'Pick from the list or type a new one'; el.after(dl); return dl; };
    const dls = { brand: list(brand, 'b'), model: list(model, 'm'), maker: list(maker, 'k') };
    const fill = () => { const L = brandModelLists(brand.value); const o = a => a.map(v => `<option value="${esc(v)}"></option>`).join(''); dls.brand.innerHTML = o(L.brands); dls.model.innerHTML = o(L.models); if (dls.maker) dls.maker.innerHTML = o(L.makers); };
    fill(); brand.addEventListener('change', fill); brand.addEventListener('input', fill);
    if (catSel) {
      // keep the catalogue link, but as part of the one Model box
      const wrap = catSel.closest('div'); if (wrap) wrap.style.display = 'none';
      if (catSel.value && !model.value.trim()) model.value = safe(() => Q.nm('assetModels', catSel.value), '');
      const sync = () => {
        const t = model.value.trim().toLowerCase(), m = t && safe(() => Q.active('assetModels').find(x => String(x.name || '').trim().toLowerCase() === t), null);
        catSel.value = m ? m.id : '';
        if (m) { if (!brand.value.trim() && (m.brand || m.manufacturer)) { brand.value = m.brand || m.manufacturer; fill(); } if (maker && !maker.value.trim() && m.manufacturer) maker.value = m.manufacturer; }
      };
      model.addEventListener('change', sync); sync();
    }
    const help = document.createElement('div'); help.className = 'help'; help.textContent = 'New brand or model? Type it in – it is saved with the asset and offered in this list next time.';
    model.after(help);
  }
  if (typeof formModal === 'function') {
    const baseFormModal = formModal;
    formModal = function (o) {
      if (o && Array.isArray(o.fields)) o.fields.forEach(f => { if (f.k === 'model' && /^model$/i.test(f.label)) f.label = 'Model'; if (f.k === 'assetModelId') f.label = 'Catalogue model'; });
      const r = baseFormModal.apply(this, arguments);
      safe(() => { const ov = [...document.querySelectorAll('.overlay')].pop(); if (ov) enhanceBrandModel(ov.querySelector('.modal-b')); });
      return r;
    };
  }
  // any other form with Brand and Model boxes (e.g. bulk add) gets the same lists when it opens
  new MutationObserver(() => safe(() => document.querySelectorAll('.overlay .modal-b:not([data-bm])').forEach(b => { if (b.querySelector('[name="brand"]') && b.querySelector('[name="model"]')) enhanceBrandModel(b); })))
    .observe(document.body, { childList: true, subtree: true });
  // the asset page listed "Model" twice (catalogue model and typed model): show it once
  function oneModelRow(root) {
    const dts = [...root.querySelectorAll('dl.kv dt')].filter(dt => dt.textContent.trim() === 'Model'); if (dts.length < 2) return;
    const val = dt => (dt.nextElementSibling && dt.nextElementSibling.textContent.trim()) || '—';
    const [a, b] = dts, drop = val(a) === '—' || val(a) === val(b) ? a : val(b) === '—' ? b : null;
    if (drop) { drop.nextElementSibling && drop.nextElementSibling.remove(); drop.remove(); } else a.textContent = 'Catalogue model';
  }

  /* ================================================================ 4. ASSET QR LABELS */
  const assetLink = a => location.origin + location.pathname + '#go=' + encodeURIComponent(JSON.stringify({ m: 'hd-scan', p: { id: a.id } }));
  function labelHtml(a) {
    const loc = safe(() => nm('locations', a.locationId), '');
    return `<div class="lbl"><div class="qr">${SparQR.svg(assetLink(a), { size: 110 })}</div><div class="tx"><div class="tag">${esc(a.tag || a.id)}</div><div class="nm">${esc(a.name || '')}</div>${a.serialNo ? `<div class="sm">S/N ${esc(a.serialNo)}</div>` : ''}${loc && loc !== '—' ? `<div class="sm">${esc(loc)}</div>` : ''}<div class="org">SPAR asset – scan to view</div></div></div>`;
  }
  function printLabels(list) {
    if (!window.SparQR) { toast('The QR code generator is not loaded.', 'err'); return; }
    if (!list.length) { toast('There are no assets to print labels for.', 'warn'); return; }
    if (list.length > 300) { toast('Please filter the register to 300 assets or fewer before printing labels.', 'warn'); return; }
    const css = `@page{size:A4;margin:10mm}*{box-sizing:border-box}body{margin:0;font:11px Arial,Helvetica,sans-serif;color:#000}
      .sheet{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm}
      .lbl{display:flex;gap:3mm;align-items:center;border:1px dashed #999;border-radius:2mm;padding:2.5mm;height:34mm;break-inside:avoid;overflow:hidden}
      .qr svg{width:28mm;height:28mm;display:block}.tx{min-width:0}.tag{font-weight:700;font-size:13px}.nm{font-size:11px;margin-top:1mm;max-height:9mm;overflow:hidden}
      .sm{font-size:9px;color:#333;margin-top:.6mm;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.org{font-size:8px;color:#555;margin-top:1mm}`;
    const fr = document.createElement('iframe'); fr.setAttribute('aria-hidden', 'true'); fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(fr);
    const d = fr.contentDocument; d.open(); d.write(`<!doctype html><html><head><meta charset="utf-8"><title>Asset labels</title><style>${css}</style></head><body><div class="sheet">${list.map(labelHtml).join('')}</div></body></html>`); d.close();
    setTimeout(() => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e) { toast('Printing could not start: ' + e.message, 'err'); } setTimeout(() => fr.remove(), 60000); }, 250);
  }
  window.sparPrintAssetLabel = id => { const a = Q.get('items', id); if (a) printLabels([a]); };
  window.sparPrintRegisterLabels = () => safe(() => {
    const st = ROUTE.p.st || ''; let rows = assetList(); if (st) rows = rows.filter(a => a.lifecycleStageId === st);
    // respect the register's own text filter when one is typed
    const qEl = document.querySelector('#content .tbl-tools input, #content input[type=search]'); const qv = qEl && qEl.value.trim().toLowerCase();
    if (qv) rows = rows.filter(a => [a.tag, a.name, a.serialNo].some(v => String(v || '').toLowerCase().includes(qv)));
    printLabels(rows);
  });
  function addQrButtons(root) {
    if (!window.SparQR) return;
    const head = root.querySelector('.page-h'); if (!head || head.querySelector('.qr-btn')) return;
    let box = head.querySelector('.actions'); if (!box) { box = document.createElement('div'); box.className = 'actions'; head.appendChild(box); }
    if (ROUTE.m === 'as-asset') { const a = Q.get('items', ROUTE.p.id); if (!a) return; box.insertAdjacentHTML('afterbegin', `<button class="btn qr-btn" type="button" onclick="sparPrintAssetLabel('${a.id}')">Print QR label</button>`); }
    else box.insertAdjacentHTML('afterbegin', `<button class="btn qr-btn" type="button" onclick="sparPrintRegisterLabels()" title="Prints a label sheet for the assets shown">Print QR labels</button>`);
  }
})();
