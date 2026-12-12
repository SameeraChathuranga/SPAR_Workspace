/* spar-issuetypes.js - Report Issue: the store first picks the issue category (Maintenance or IT Related),
   then an issue type for it. The issue type lists are the ones used in the current GetConnectz system
   (gcId = its issue type number). Maintenance → ticket type FM, IT Related → ticket type INC.
   Other request types stay available for a person's own (non-store) reports. Loaded after spar-facility.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || !VIEWS['hd-report']) return;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  // [category code, category name, [[gcId, issue type], ...]]
  const GC_FM = [
    ['AC', 'AC', [[80, 'Not cooling'], [81, 'Not power on'], [82, 'Water leak'], [83, 'Make noise']]],
    ['REFRIG', 'Refrigeration', [[84, 'Not cooling'], [88, 'Lights burnt'], [87, 'Make noise'], [86, 'Water leak'], [85, 'Not power on'], [91, 'Drain block'], [89, 'Tripping'], [90, 'Temperature high'], [92, 'Vegetable misting'], [93, 'Glass broken'], [94, 'Doors not closing']]],
    ['BOH', 'BOH Kitchen', [[96, 'Not power on'], [95, 'Water leak'], [97, 'Not heating'], [98, 'Gas leak'], [99, 'No hot water'], [100, 'No water'], [102, 'Drain block'], [103, 'Lights burnt'], [104, 'Exhaust not working'], [106, 'Making noise'], [105, 'Power tripping'], [108, 'Switch broken'], [107, 'Tap broken'], [109, 'Handle broken'], [110, 'Strip curtains damaged'], [112, 'Oil leak'], [111, 'Hanging boards broken'], [113, 'There is a bad smell'], [114, 'Coffeeshop Equipments']]],
    ['GEN', 'General', [[115, 'Generator not switching on'], [116, 'Power not transferring'], [117, 'Indicate a warning'], [118, 'Handles Broken'], [119, 'Floor damaged'], [120, 'Lights burnt'], [121, 'Power tripping'], [122, 'Hoarding damaged'], [123, 'Flags damaged'], [124, 'Signs damaged'], [126, 'Door not closing'], [125, 'Walls damaged'], [127, 'Door not opening'], [128, 'Air curtain defective'], [130, 'Pressure pump issue'], [129, 'No water pressure'], [131, 'Water pump issue'], [132, 'Hoist not working'], [134, 'Sign boards lights not working'], [133, 'Parking lights not working'], [135, 'Treatment plant issue'], [136, 'Water over flow'], [137, 'Pressure hose not working'], [138, 'Door beading broken'], [139, 'Customer trolley broken'], [140, 'SS tables damage'], [141, 'Cupboard damage'], [142, 'Turnstile not working'], [143, 'Commod broken'], [144, 'Wash basin broken'], [145, 'Need service'], [146, 'Staff lockers damage'], [147, 'Cladding sheet damage'], [148, 'Over heating'], [149, 'Tiles damage'], [150, 'Fire panel not working'], [151, 'Fire system alarming'], [153, 'Paving broken'], [152, 'Extinguisher expired'], [154, 'Jack trolley broken'], [155, 'Gully issues'], [156, 'PHI concerns'], [157, 'CIA issues'], [158, 'Excises issues'], [159, 'Flags and boards or signage issues'], [160, 'Paint, look & feel']]],
    ['BH', 'Boarding House', [[189, 'Carpentry'], [195, 'Grounds & Outdoor Cleaning'], [190, 'Electrical'], [196, 'Painting & Surface Finishing'], [191, 'Furniture'], [192, 'Pest Control'], [193, 'Roofing'], [188, 'Plumbing'], [194, 'Safety']]]
  ];
  // IT Related issue types, under the existing IT categories (their asset, system and network rules still apply)
  const GC_IT = [[38, 'Printers', 'HW'], [41, 'UPS Power', 'HW'], [37, 'Software', 'SYS'], [35, 'CCTV', 'HW'], [40, 'PABX', 'HW'], [34, 'Scales', 'HW'], [44, 'Miscellaneous Items', 'HW'], [31, 'Servers', 'HW'], [32, 'Desktop', 'HW'],
    [43, 'Wireless Access Points', 'HW'], [42, 'Access Controllers', 'HW'], [33, 'Laptop', 'HW'], [36, 'PA System', 'HW'], [39, 'VPN or Internet Links', 'NET']];
  const AREAS = [['FM', 'Maintenance', 'FM', 'settings', 'Building, AC, refrigeration, kitchen, power, water and boarding house'],
    ['IT', 'IT Related', 'INC', 'laptop', 'Computers, POS, printers, scales, CCTV, network and software']];

  /* --------------------------------------------------------------- data (runs when a data administrator signs in) */
  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) {
      d = base(d);
      safe(() => {
        d.settings.seeds = d.settings.seeds || {};
        if (d.settings.seeds.getconnectz1) return;
        if (!d.ticketTypes.some(t => t.code === 'FM')) return;   // facility seed has not run yet
        const now = new Date().toISOString();
        // the earlier maintenance list is replaced by the GetConnectz one (kept but inactive, so old tickets still show it)
        d.ticketCategories.filter(c => /^FM_/.test(c.code)).forEach(c => { c.status = 'INACTIVE'; c.modifiedDate = now; });
        d.ticketSubcategories.filter(s => /^TCA-FM_/.test(s.categoryId)).forEach(s => { s.status = 'INACTIVE'; s.modifiedDate = now; });
        GC_FM.forEach(([c, n, subs], i) => {
          const code = 'FMG_' + c, catId = 'TCA-' + code;
          if (!d.ticketCategories.some(x => x.id === catId)) d.ticketCategories.push(Object.assign(mk('TCA', [[code, n, { requiresPhoto: true, defaultSupportGroupId: 'SG-FM', assignmentRule: 'GROUP_QUEUE', ticketTypeCodes: 'FM' }]])[0], { order: 200 + i * 10 }));
          subs.forEach(([gc, s], j) => { const sc = code + '_' + gc; if (!d.ticketSubcategories.some(x => x.code === sc)) d.ticketSubcategories.push(Object.assign(mk('TSC', [[sc, s, { categoryId: catId, issueArea: 'FM', gcId: gc }]])[0], { order: (j + 1) * 10 })); });
        });
        GC_IT.forEach(([gc, n, cat], j) => {
          const sc = 'IT_' + gc;
          if (d.ticketCategories.some(x => x.id === 'TCA-' + cat) && !d.ticketSubcategories.some(x => x.code === sc))
            d.ticketSubcategories.push(Object.assign(mk('TSC', [[sc, n, { categoryId: 'TCA-' + cat, issueArea: 'IT', gcId: gc }]])[0], { order: 500 + (j + 1) * 10 }));
        });
        d.settings.seeds.getconnectz1 = today();
      });
      // IT issue types list only the matching kinds of hardware (asset and accessory types, matched by name; editable afterwards)
      safe(() => {
        if (d.settings.seeds.gcAssets1 || !d.settings.seeds.getconnectz1) return;
        const MATCH = { 38: /printer|copier/i, 41: /\bups\b|surge/i, 35: /cctv|ip camera|nvr|dvr/i, 40: /pabx|ip phone|desk \/ ip/i, 34: /scale/i, 31: /\bserver\b|nas storage|firewall/i,
          32: /desktop|monitor|keyboard|pos terminal|customer display|cash drawer|barcode scanner|handheld scanner|computer accessory|hard disk|web camera/i,
          43: /access point|wi-?fi/i, 42: /door access|fingerprint|turnstile/i, 33: /laptop|docking|tablet/i, 36: /pa \/ sound|sound system|speaker|amplifier/i };
        const types = [].concat(d.assetTypes || [], d.accessoryTypes || []).filter(t => t.status !== 'INACTIVE');
        d.ticketSubcategories.filter(s => s.issueArea === 'IT' && MATCH[s.gcId]).forEach(s => {
          if (Array.isArray(s.assetTypeIds) && s.assetTypeIds.length) return;
          s.assetTypeIds = types.filter(t => MATCH[s.gcId].test(t.name) && !(s.gcId === 38 && /scale/i.test(t.name))).map(t => t.id);
          s.modifiedDate = new Date().toISOString();
        });
        d.settings.seeds.gcAssets1 = today();
      });
      safe(() => {   // fingerprint devices were listed under Printers by the first match
        if (d.settings.seeds.gcAssets2 || !d.settings.seeds.gcAssets1) return;
        const fp = new Set([].concat(d.assetTypes || [], d.accessoryTypes || []).filter(t => /fingerprint/i.test(t.name)).map(t => t.id));
        d.ticketSubcategories.filter(s => s.issueArea === 'IT' && s.gcId === 38 && Array.isArray(s.assetTypeIds)).forEach(s => {
          const keep = s.assetTypeIds.filter(id => !fp.has(id)); if (keep.length !== s.assetTypeIds.length) { s.assetTypeIds = keep; s.modifiedDate = new Date().toISOString(); }
        });
        d.settings.seeds.gcAssets2 = today();
      });
      return d;
    };
  }
  // which kinds of hardware an issue type lists (blank = all hardware)
  safe(() => {
    const m = CONFIG_META.find(x => x.key === 'ticketSubcategories');
    if (m && !m.fields.some(f => f.k === 'assetTypeIds')) {
      const f = { k: 'assetTypeIds', label: 'Hardware listed for this issue type (blank = all)', type: 'multi' };
      Object.defineProperty(f, 'opts', { enumerable: true, get: () => [].concat(Q.active('assetTypes'), Q.active('accessoryTypes')).map(t => ({ v: t.id, l: t.name })) });
      m.fields.push(f);
    }
  });
  // administrators choose which Report Issue list a subcategory appears in (Helpdesk configuration › Issue subcategories)
  safe(() => {
    const m = CONFIG_META.find(x => x.key === 'ticketSubcategories');
    if (m && !m.fields.some(f => f.k === 'issueArea')) m.fields.push({ k: 'issueArea', label: 'Report Issue list', type: 'select', opts: [{ v: '', l: 'Not listed' }, { v: 'FM', l: 'Maintenance' }, { v: 'IT', l: 'IT Related' }] });
  });

  /* --------------------------------------------------------------- form */
  const typeId = code => safe(() => Q.active('ticketTypes', t => t.code === code)[0].id, '');
  const areaOf = () => { const c = safe(() => Q.get('ticketTypes', HDF.ticketTypeId).code, ''); const a = AREAS.find(x => x[2] === c); return a ? a[0] : (c ? 'OTHER' : ''); };
  const issueTypes = area => Q.active('ticketSubcategories', s => s.issueArea === area && safe(() => Q.get('ticketCategories', s.categoryId).status === 'ACTIVE', false))
    .sort((a, b) => (a.order || 0) - (b.order || 0));
  window.gcArea = a => {
    safe(() => hdfKeep());
    const ar = AREAS.find(x => x[0] === a), id = ar ? typeId(ar[2]) : '';
    if (!id) return toast('This issue category is not set up yet. Ask the system administrator.', 'warn');
    Object.assign(HDF, { ticketTypeId: id, categoryId: '', subcategoryId: '', issuePicked: false, areaPicked: true });
    render();
  };
  window.gcOther = v => { safe(() => hdfKeep()); if (!v) return; Object.assign(HDF, { ticketTypeId: v, categoryId: '', subcategoryId: '', issuePicked: false, areaPicked: true }); render(); };
  window.gcIssue = v => {
    safe(() => hdfKeep());
    const s = Q.get('ticketSubcategories', v);
    Object.assign(HDF, { categoryId: s ? s.categoryId : HDF.categoryId, subcategoryId: s ? s.id : '', issuePicked: !!s });
    render();
  };

  const baseView = VIEWS['hd-report'];
  VIEWS['hd-report'] = function () {
    const html = baseView.apply(this, arguments);
    if (!HDF) return html;
    const tpl = document.createElement('template'); tpl.innerHTML = html;
    const typeSel = tpl.content.querySelector('select#rpType'); if (!typeSel) return html;
    const area = HDF.areaPicked || HDF.issuePicked ? areaOf() : '';
    // step 1: the issue category
    const others = HDF.kind !== 'STORE' ? Q.active('ticketTypes', t => t.reportable && !AREAS.some(a => a[2] === t.code)) : [];
    const box = typeSel.parentElement; box.className = 'full gc-areabox';
    box.innerHTML = `<label class="f">Issue category <span class="req">*</span></label>
      <div class="gc-areas" role="group" aria-label="Issue category">${AREAS.map(([k, l, , i, d]) => `<button type="button" class="gc-area" aria-pressed="${area === k}" onclick="gcArea('${k}')"><span class="gc-ai">${ic(i)}</span><span><b>${esc(l)}</b><small>${esc(d)}</small></span></button>`).join('')}</div>
      ${others.length ? `<div class="gc-other"><label class="f" for="gcOther">Or another request type</label><select class="inp" id="gcOther" onchange="gcOther(this.value)"><option value="">—</option>${others.map(t => `<option value="${t.id}" ${area === 'OTHER' && t.id === HDF.ticketTypeId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>` : ''}
      <input type="hidden" id="rpType" value="${esc(HDF.ticketTypeId || '')}">`;
    if (area === 'OTHER') return tpl.innerHTML;   // other request types keep their own category and subcategory fields
    // step 2: the issue type for the chosen category
    const catSel = tpl.content.querySelector('select#rpCat'), subSel = tpl.content.querySelector('select#rpSub');
    if (!catSel) return tpl.innerHTML;
    if (subSel) subSel.parentElement.remove();
    if (area === 'FM') { const app = tpl.content.querySelector('#rpApp'); if (app) app.parentElement.remove(); }   // not asked for maintenance
    const cb = catSel.parentElement; cb.className = 'full gc-typebox';
    const picked = HDF.issuePicked && HDF.subcategoryId;
    // maintenance issue types carry their main type, as in GetConnectz: "AC-Water leak", "Boarding House Plumbing"
    const label = s => { if (s.issueArea !== 'FM') return s.name; const c = Q.get('ticketCategories', s.categoryId); return !c ? s.name : c.code === 'FMG_BH' ? c.name + ' ' + s.name : c.name + '-' + s.name; };
    const opt = s => `<option value="${s.id}" ${picked && s.id === HDF.subcategoryId ? 'selected' : ''}>${esc(label(s))}</option>`;
    let opts = '';
    if (area) {
      const list = issueTypes(area);
      const cats = [...new Set(list.map(s => s.categoryId))].map(id => Q.get('ticketCategories', id)).filter(Boolean).sort((a, b) => (a.order || 0) - (b.order || 0));
      opts = area === 'FM' && cats.length > 1
        ? cats.map(c => `<optgroup label="${esc(c.name)}">${list.filter(s => s.categoryId === c.id).map(opt).join('')}</optgroup>`).join('')
        : list.map(opt).join('');
    }
    cb.innerHTML = area
      ? `<label class="f" for="gcType">Issue type <span class="req">*</span></label><select class="inp" id="gcType" onchange="gcIssue(this.value)"><option value="">Select issue type</option>${opts}</select>
         <input type="hidden" id="rpCat" value="${picked ? esc(HDF.categoryId) : ''}"><input type="hidden" id="rpSub" value="${picked ? esc(HDF.subcategoryId) : ''}">`
      : `<div class="alert info" style="margin:0">Choose <b>Maintenance</b> or <b>IT Related</b> in step 1 first.</div><input type="hidden" id="rpCat" value=""><input type="hidden" id="rpSub" value="">`;
    // affected hardware: only the kinds that match the issue type, with a search box
    const radios = [...tpl.content.querySelectorAll('input[name="rpAsset"]')];
    const abox = (radios[0] && radios[0].closest('.fset')) || (tpl.content.querySelector('#rpNF') && tpl.content.querySelector('#rpNF').closest('.fset'));
    if (abox) {
      if (!picked) abox.remove();
      else {
        const sub = Q.get('ticketSubcategories', HDF.subcategoryId), allowed = sub && Array.isArray(sub.assetTypeIds) && sub.assetTypeIds.length ? new Set(sub.assetTypeIds) : null;
        let left = radios.length;
        if (allowed) radios.forEach(r => { const a = Q.get('items', r.value); if (!a || !allowed.has(a.typeId)) { r.closest('tr').remove(); left--; } });
        const wrap = abox.querySelector('.tbl-wrap');
        if (wrap && left > 0) wrap.insertAdjacentHTML('beforebegin', `<div class="gc-asbar"><input class="inp" type="search" placeholder="Search tag, brand, model or serial number" oninput="gcAssetSearch(this.value)" aria-label="Search the hardware list"><span class="small muted" id="gcAsN">${left} ${sub ? esc(sub.name.toLowerCase()) : ''} item${left === 1 ? '' : 's'}</span></div>`);
        if (wrap && left <= 0) wrap.outerHTML = `<div class="alert info" style="margin:6px 0 0">No ${sub ? esc(sub.name.toLowerCase()) : 'matching'} hardware is registered for this location. Tick <b>Asset not found in the register</b> and describe it.</div>`;
      }
    }
    return tpl.innerHTML;
  };
  // the issue category must be chosen before moving on from step 1
  const baseRender = render;
  render = function () {
    const out = baseRender.apply(this, arguments);
    safe(() => {
      if (ROUTE.m !== 'hd-report' || !HDF) return;
      const next = document.querySelector('.hx-nav [data-hx="next"]'); if (!next || next.dataset.gc) return;
      next.dataset.gc = '1';
      next.addEventListener('click', e => {
        if (HDF.step === 1 && !(HDF.areaPicked || HDF.issuePicked)) { e.stopImmediatePropagation(); e.preventDefault(); toast('Choose the issue category: Maintenance or IT Related.', 'warn'); }
      }, true);
    });
    return out;
  };

  window.gcAssetSearch = v => {
    const s = String(v || '').trim().toLowerCase(); let n = 0;
    document.querySelectorAll('input[name="rpAsset"]').forEach(r => { const tr = r.closest('tr'); const hit = !s || tr.textContent.toLowerCase().includes(s); tr.hidden = !hit; if (hit) n++; });
    const c = document.getElementById('gcAsN'); if (c) c.textContent = n + (s ? ' found' : ' items');
  };
  const css = document.createElement('style');
  css.textContent = `.gc-asbar{display:flex;gap:10px;align-items:center;margin:6px 0 8px}.gc-asbar .inp{max-width:360px}
  .gc-areas{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-top:4px}
  .gc-area{display:flex;align-items:center;gap:12px;text-align:left;padding:14px;border:2px solid var(--line);border-radius:12px;background:var(--panel);color:inherit;font:inherit;cursor:pointer;transition:border-color .15s,transform .15s}
  .gc-area:hover{transform:translateY(-1px);border-color:var(--green-m,var(--green))}
  .gc-area[aria-pressed="true"]{border-color:var(--green);background:var(--green-l)}
  .gc-area b{display:block;font-size:15px}.gc-area small{color:var(--muted);font-size:12px}
  .gc-ai{width:40px;height:40px;border-radius:10px;display:grid;place-items:center;background:var(--green-l);color:var(--green-d,var(--green));flex:none}.gc-ai svg{width:22px;height:22px}
  .gc-other{margin-top:10px;max-width:360px}`;
  document.head.appendChild(css);
})();
