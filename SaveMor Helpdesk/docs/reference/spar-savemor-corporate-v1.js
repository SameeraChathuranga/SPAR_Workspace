/* =====================================================================
   SPAR Lifecycle – SPAR SaveMor (independent retailers) store portal
     • Brand switch: the same system opened at /savemor shows the SPAR
       SaveMor sign-in (logo, colours, wording from Administration ›
       Branding; GET /api/brand before sign-in). Store-portal users
       (permission IR_PORTAL) always see the SaveMor look.
     • Stores carry a brand (SPAR / SPAR SaveMor) – Configuration ›
       Locations. SaveMor tickets get a "SaveMor" badge in IT queues.
     • IR helpdesk catalogue: POS, Back office and Master data
       categories with subcategories, keywords (for smart assist),
       default impact / urgency and request fields (e.g. item code,
       barcode, new price, effective date for a price change).
     • Store portal home (ir-home): report a problem in a few clicks
       with smart assist (POST /api/helpdesk/suggest – category and
       priority suggestion learnt from past tickets, possible duplicates
       at the store, self-help articles), follow the store's tickets,
       search self-help.
     • SaveMor Stores & Users (ir-admin): portal address, SaveMor
       stores, store users created by SPAR IT (role SAVEMOR_IR, scope =
       their store, authorised store reporter, temporary password).
     • Branding (branding): SaveMor logo, colours and texts.
     Server side: IR users only receive their own store's helpdesk data
     (ScopeFilter.External) and may only write ticket records
     (AccessRules.ExternalWritable).
   ===================================================================== */
'use strict';
(function () {
  const X = window.SPARX;
  const list = k => (DB[k] || (DB[k] = []));
  const onPortalUrl = /^\/savemor\/?$/i.test(location.pathname);
  const DEF = { name: 'SPAR SaveMor', portalTitle: 'SaveMor IR Helpdesk', tagline: 'IT and system support for SPAR SaveMor independent retailers – POS, back office, master data and store IT.', primary: '#EC303F', dark: '#A3141F', accent: '#00843E', logo: 'brand/savemor-logo.jpg', mark: '', support: 'SPAR IT Service Desk' };
  const CACHE = 'spar_brand_v1';
  let BRANDS = { SAVEMOR: Object.assign({}, DEF) };
  try { const c = JSON.parse(localStorage.getItem(CACHE) || 'null'); if (c && c.SAVEMOR) BRANDS.SAVEMOR = Object.assign({}, DEF, strip(c.SAVEMOR)); } catch (e) { /* no cache */ }
  function strip(o) { const r = {}; Object.keys(o || {}).forEach(k => { if (o[k] !== '' && o[k] != null) r[k] = o[k]; }); return r; }
  const SM = () => Object.assign({}, DEF, strip(BRANDS.SAVEMOR), CU && DB && DB.settings && DB.settings.branding ? strip(DB.settings.branding.SAVEMOR) : {});
  fetch('api/brand', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => {
    if (!j || !j.brands) return; BRANDS = Object.assign({ SAVEMOR: {} }, j.brands);
    try { localStorage.setItem(CACHE, JSON.stringify({ SAVEMOR: Object.assign({}, BRANDS.SAVEMOR, { logo: String(BRANDS.SAVEMOR.logo || '').length < 150000 ? BRANDS.SAVEMOR.logo : '' }) })); } catch (e) { /* storage full */ }
    if (!CU && onPortalUrl && !document.getElementById('login').classList.contains('hidden')) brandLogin();
  }).catch(() => { /* offline */ });

  const isIR = (uid) => { const id = uid || (CU && CU.id); return !!id && hasPermission('IR_PORTAL', id) && !hasPermission('HELPDESK_VIEW_ALL', id); };
  window.sparIsIR = isIR;
  const locBrand = id => ((byId('locations', id) || {}).brand === 'SAVEMOR' ? 'SAVEMOR' : 'SPAR');
  window.sparLocBrand = locBrand;

  /** Text logo used until the official artwork is uploaded in Administration › Branding. */
  function wordmark(b) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 64"><text x="0" y="44" font-family="Arial Black,Arial,Helvetica,sans-serif" font-weight="900" font-size="40" fill="${b.accent}">SPAR</text><text x="122" y="44" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="38" fill="${b.primary}">SaveMor</text><rect x="122" y="52" width="160" height="5" rx="2.5" fill="${b.primary}"/></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  const markLogo = b => b.mark || b.logo || 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="${b.primary}"/><text x="32" y="44" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="800" font-size="34" fill="#fff">S</text></svg>`);
  const mix = (hex, pct) => { const n = parseInt(String(hex).replace('#', ''), 16); if (isNaN(n)) return hex; const r = n >> 16, g = (n >> 8) & 255, b = n & 255, f = c => Math.round(c + (255 - c) * pct); return `rgb(${f(r)},${f(g)},${f(b)})`; };
  const VARS = ['--green', '--green-d', '--green-l', '--green-m', '--brand-green', '--side'];
  let themed = false;
  function applyTheme(on) {
    const st = document.documentElement.style;
    if (!on) { if (themed) { VARS.forEach(v => st.removeProperty(v)); themed = false; const f = document.getElementById('logoFull'), m = document.getElementById('logoMini'); if (f && typeof LOGO_FULL !== 'undefined') f.src = LOGO_FULL; if (m && typeof LOGO_MARK !== 'undefined') m.src = LOGO_MARK; const t = document.querySelector('.app-t'); if (t) t.textContent = 'Lifecycle, Asset and Helpdesk'; } return; }
    const b = SM(); themed = true;
    st.setProperty('--green', b.primary); st.setProperty('--brand-green', b.primary); st.setProperty('--green-d', b.dark); st.setProperty('--green-l', mix(b.primary, 0.9)); st.setProperty('--green-m', mix(b.primary, 0.65)); st.setProperty('--side', b.dark);
    const f = document.getElementById('logoFull'), m = document.getElementById('logoMini');
    if (f) { f.src = b.logo || wordmark(b); f.alt = b.name; } if (m) { m.src = markLogo(b); m.alt = ''; }
    const t = document.querySelector('.app-t'); if (t) t.textContent = b.portalTitle;
    document.title = b.portalTitle + ' – ' + b.name;
    const gs = document.getElementById('gsearch'); if (gs && CU && isIR()) gs.placeholder = 'Search your tickets';
  }
  function brandLogin() {
    const b = SM(); applyTheme(true);
    const br = document.querySelector('#login .login-brand'); if (!br) return;
    br.innerHTML = `<div class="logo-plate"><img src="${esc(b.logo || wordmark(b))}" alt="${esc(b.name)}"></div><div><h1>${esc(b.portalTitle)}</h1><p>${esc(b.tagline)}</p></div><p class="small" style="opacity:.9">${esc(b.name)} · ${esc(b.support)}</p>`;
    br.style.background = `linear-gradient(160deg, ${b.primary}, ${b.dark})`;
    const h = document.querySelector('#login .login-form h2'); if (h) h.textContent = 'Store sign in';
    const p = document.querySelector('#login .login-form p.muted'); if (p) p.textContent = 'Use the user name and password given to your store by SPAR IT.';
  }
  const baseLogin = renderLogin;
  renderLogin = function () { baseLogin.apply(this, arguments); if (onPortalUrl) brandLogin(); else applyTheme(false); };
  const baseChrome = renderChrome;
  renderChrome = function () { baseChrome.apply(this, arguments); applyTheme(isIR() || (onPortalUrl && !CU)); };

  /* ---------------------------------------------------------------- catalogue, role, settings (data upgrade) */
  const F = (k, l, req, type) => ({ k, l, req: !!req, type: type || 'text' });
  const MDM_ITEM = [F('itemCode', 'Item code (if known)'), F('barcode', 'Barcode(s)', 1), F('description', 'Item description', 1), F('supplier', 'Supplier', 1), F('packSize', 'Unit / pack size', 1), F('cost', 'Cost price'), F('price', 'Selling price', 1), F('vat', 'VAT applicable (yes / no)'), F('effective', 'Effective date', 1, 'date')];
  const SUBS = [
    // POS – point of sale
    ['IRPOS_TILL', 'POS', 'POS / till not working or frozen', 'till pos counter frozen hang stuck restart blank screen not starting billing machine', 'LOCATION', 'CRIT', [F('till', 'Till / POS number', 1)]],
    ['IRPOS_CARD', 'POS', 'Card payment terminal (PIN pad)', 'card payment terminal pin pad visa master bank declined transaction ecr pos machine swipe tap', 'LOCATION', 'HIGH', [F('till', 'Till / POS number', 1), F('bank', 'Bank / terminal ID')]],
    ['IRPOS_PRINTER', 'POS', 'Receipt printer', 'receipt printer bill print paper jam not printing faded thermal', 'SINGLE', 'HIGH', [F('till', 'Till / POS number', 1)]],
    ['IRPOS_SCANNER', 'POS', 'Barcode scanner', 'scanner barcode scan not reading beep scanning gun', 'SINGLE', 'HIGH', [F('till', 'Till / POS number', 1)]],
    ['IRPOS_SCALE', 'POS', 'Weighing scale / label printer', 'scale weighing weight label sticker printer fresh produce kg', 'SINGLE', 'MED', [F('scale', 'Scale / location in store')]],
    ['IRPOS_DRAWER', 'POS', 'Cash drawer', 'cash drawer open not opening key locked', 'SINGLE', 'MED', [F('till', 'Till / POS number', 1)]],
    ['IRPOS_SW', 'POS', 'POS software error or slow', 'error message software slow login cashier user invoice void return refund discount', 'SINGLE', 'HIGH', [F('till', 'Till / POS number'), F('error', 'Exact error message')]],
    ['IRPOS_PRICE', 'POS', 'Wrong price or item not found at POS', 'price wrong item not found plu barcode not found mismatch shelf price', 'SINGLE', 'HIGH', [F('itemCode', 'Item code / barcode', 1), F('shelfPrice', 'Shelf price'), F('posPrice', 'Price shown at POS')]],
    ['IRPOS_DAYEND', 'POS', 'Day-end / Z-report at POS', 'day end z report shift close end of day cashier declaration', 'SINGLE', 'HIGH', [F('date', 'Business date', 1, 'date')]],
    // Back office
    ['IRBO_GRN', 'BO', 'Stock receiving / GRN posting', 'grn goods received note receiving posting delivery invoice stock in', 'SINGLE', 'MED', [F('grn', 'GRN / delivery note number'), F('supplier', 'Supplier')]],
    ['IRBO_ORDER', 'BO', 'Purchase orders / ordering', 'purchase order po ordering replenishment auto order supplier order', 'SINGLE', 'MED', [F('po', 'PO number'), F('supplier', 'Supplier')]],
    ['IRBO_STOCK', 'BO', 'Stock count / inventory', 'stock count inventory variance adjustment stock take negative stock', 'SINGLE', 'MED', [F('ref', 'Count / document reference')]],
    ['IRBO_REPORT', 'BO', 'Back-office reports', 'report sales report back office cannot open report wrong figures', 'SINGLE', 'LOW', [F('report', 'Report name', 1)]],
    ['IRBO_UPLOAD', 'BO', 'Sales upload / day-end not received', 'sales upload sync not updated day end server transfer missing sales', 'LOCATION', 'HIGH', [F('date', 'Business date', 1, 'date')]],
    ['IRBO_LOGIN', 'BO', 'Back-office PC or user login', 'back office pc computer login password locked user account system access', 'SINGLE', 'MED', [F('user', 'User name affected')]],
    // Master data
    ['IRMD_NEWITEM', 'MDM', 'New item (article) creation', 'new item article create add product listing barcode new product', 'SINGLE', 'MED', MDM_ITEM],
    ['IRMD_PRICE', 'MDM', 'Price change', 'price change new price increase reduce selling price update', 'SINGLE', 'MED', [F('itemCode', 'Item code / barcode', 1), F('description', 'Item description'), F('oldPrice', 'Current price'), F('newPrice', 'New price', 1), F('effective', 'Effective date', 1, 'date'), F('reason', 'Reason')]],
    ['IRMD_PROMO', 'MDM', 'Promotion set-up', 'promotion promo offer discount deal buy one get one bundle campaign', 'SINGLE', 'MED', [F('promo', 'Promotion name', 1), F('items', 'Items / barcodes', 1), F('offer', 'Offer (price / % / mechanic)', 1), F('start', 'Start date', 1, 'date'), F('end', 'End date', 1, 'date')]],
    ['IRMD_BARCODE', 'MDM', 'Add or change barcode', 'barcode add change ean extra barcode multipack', 'SINGLE', 'MED', [F('itemCode', 'Item code', 1), F('barcode', 'Barcode', 1), F('unit', 'Unit / pack')]],
    ['IRMD_DELIST', 'MDM', 'Block / delist item', 'delist block discontinue stop selling remove item', 'SINGLE', 'LOW', [F('itemCode', 'Item code / barcode', 1), F('effective', 'Effective date', 1, 'date'), F('reason', 'Reason', 1)]],
    ['IRMD_SUPPLIER', 'MDM', 'Supplier master change', 'supplier vendor master bank details new supplier address', 'SINGLE', 'LOW', [F('supplier', 'Supplier name / code', 1), F('change', 'What to change', 1)]],
    ['IRMD_USER', 'MDM', 'POS / system user (new, change, remove)', 'new user cashier user access create user remove user password reset pos user', 'SINGLE', 'MED', [F('person', 'Person name', 1), F('role', 'Role (cashier, supervisor…)', 1), F('action', 'New / change / remove', 1)]],
  ];
  const baseMigrate = migrateAll;
  migrateAll = function (d) {
    d = baseMigrate(d);
    X.ensurePermission(d, 'IR_PORTAL', 'SPAR SaveMor store portal (independent retailer)', 'Helpdesk');
    d.settings.seeds = d.settings.seeds || {};
    if (!d.settings.seeds.savemor1) {
      if (!d.systemRoles.some(r => r.code === 'SAVEMOR_IR')) d.systemRoles.push(mk('ROL', [['SAVEMOR_IR', 'SPAR SaveMor store (IR portal)', { description: 'Independent retailer store user: raises and follows helpdesk tickets of their own store only.' }]])[0]);
      ['IR_PORTAL', 'HELPDESK_REPORT_STORE', 'HELPDESK_VIEW_LOCATION', 'HELPDESK_VIEW_OWN', 'HELPDESK_REOPEN'].forEach(p => { if (d.permissions.some(x => x.code === p)) X.grantPermission(d, 'SAVEMOR_IR', p); });
      const add = (col, rows) => { d[col] = d[col] || []; mk(rows.prefix, rows.rows).forEach(r => { if (!d[col].some(x => x.code === r.code)) d[col].push(r); }); };
      add('storeReporterRoleTypes', { prefix: 'SRT', rows: [['IR_OWNER', 'IR store owner'], ['IR_MANAGER', 'IR store manager'], ['IR_STAFF', 'IR store staff (authorised)']] });
      add('supportGroups', { prefix: 'SG', rows: [['POS', 'POS and back-office support'], ['MDM', 'Master data team']] });
      add('ticketCategories', { prefix: 'TCA', rows: [
        ['POS', 'POS – point of sale', { defaultSupportGroupId: 'SG-POS', assignmentRule: 'GROUP_QUEUE', ticketTypeCodes: 'INC,SR' }],
        ['BO', 'Back office', { defaultSupportGroupId: 'SG-POS', assignmentRule: 'GROUP_QUEUE', ticketTypeCodes: 'INC,SR' }],
        ['MDM', 'Master data', { defaultSupportGroupId: 'SG-MDM', assignmentRule: 'GROUP_QUEUE', ticketTypeCodes: 'SR,CHG' }]] });
      add('ticketSubcategories', { prefix: 'TSC', rows: SUBS.map(s => [s[0], s[2], { categoryId: 'TCA-' + s[1], keywords: s[3], defaultImpactId: 'IMP-' + s[4], defaultUrgencyId: 'URG-' + s[5], irFields: s[6], irPortal: true }]) });
      d.settings.branding = d.settings.branding || {};
      d.settings.branding.SAVEMOR = Object.assign({}, DEF, d.settings.branding.SAVEMOR || {});
      d.settings.seeds.savemor1 = today();
    }
    return d;
  };
  // store brand on every location
  (function () {
    const m = metaOf('locations'); if (!m || m.fields.some(f => f.k === 'brand')) return;
    m.fields.push(E('brand', 'Brand', [{ v: 'SPAR', l: 'SPAR (company store)' }, { v: 'SAVEMOR', l: 'SPAR SaveMor (independent retailer)' }]), T('irOwner', 'Independent retailer – owner / company'), T('irContact', 'Independent retailer – contact person and phone'));
  })();

  /* ---------------------------------------------------------------- modules and navigation */
  IC.store = IC.store || '<path d="M3 9l1.5-5h15L21 9M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM5 13v8h14v-8M10 21v-5h4v5"/>';
  IC.pos = IC.pos || '<path d="M6 3h12v8H6zM4 15h16v6H4zM12 11v4M8 18h8M9 7h6"/>';
  IC.brush = IC.brush || '<path d="M14 4l6 6-9 9H5v-6zM12 6l6 6"/>';
  MODULES.push({ k: 'ir-home', l: 'Store Helpdesk', i: 'store', p: ['IR_PORTAL'], g: 'Overview' });
  MODULES.push({ k: 'ir-admin', l: 'SaveMor Stores & Users', i: 'store', p: ['USER_ACCOUNTS_MANAGE'], g: 'Administration' });
  MODULES.push({ k: 'branding', l: 'Branding (SPAR / SaveMor)', i: 'brush', p: ['CONFIG_EDIT_ALL'], g: 'Administration' });
  sortModules();
  const HIDE_FOR_IR = new Set(['hd-report', 'dashboard', 'directory', 'doclib', 'eforms', 'svc-catalogue']);
  const baseCanSee = canSeeModule;
  canSeeModule = function (m) { if (m && HIDE_FOR_IR.has(m.k) && isIR()) return false; return baseCanSee.apply(this, arguments); };
  const baseGo = go;
  go = function (m, p) { if (CU && isIR() && (m === 'dashboard' || m === 'hd-report')) { m = 'ir-home'; p = p || {}; arguments[0] = m; arguments[1] = p; } return baseGo.apply(this, arguments); };

  // "SaveMor" badge next to SaveMor ticket numbers in IT screens
  const style = document.createElement('style');
  style.textContent = `.sm-badge{display:inline-block;margin-left:6px;padding:0 6px;border-radius:9px;font-size:10.5px;font-weight:700;line-height:17px;vertical-align:middle;background:#EC303F;color:#fff;letter-spacing:.02em}
  .ir-hero{display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:16px 18px;border-radius:10px;color:#fff;margin-bottom:14px}.ir-hero h2{margin:0;font-size:20px}.ir-hero p{margin:2px 0 0;opacity:.92}
  .ir-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;margin-bottom:14px}.ir-tile{border:1px solid var(--line);border-radius:10px;background:var(--panel);padding:14px;text-align:left;cursor:pointer;font:inherit;color:var(--ink);display:flex;flex-direction:column;gap:6px}.ir-tile:hover{border-color:var(--green);box-shadow:var(--shadow)}.ir-tile b{font-size:15px}.ir-tile span{color:var(--muted);font-size:12.5px}.ir-tile svg{width:26px;height:26px;stroke:var(--green)}
  .ir-kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:14px}.ir-kpis div{border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:var(--panel)}.ir-kpis b{display:block;font-size:22px}
  .ir-chips{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 10px}.ir-chips button{border:1px solid var(--line-s);background:var(--panel);border-radius:16px;padding:5px 12px;cursor:pointer;font:inherit;font-size:13px;color:var(--ink)}.ir-chips button[aria-pressed=true]{background:var(--green);border-color:var(--green);color:#fff}
  .ir-assist{border:1px dashed var(--green-m);border-radius:8px;padding:10px 12px;background:var(--green-l);margin:8px 0;font-size:13px}.ir-assist:empty{display:none}.ir-assist h4{margin:0 0 4px;font-size:13px}
  .ir-sev label{display:flex;gap:8px;align-items:flex-start;border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin:4px 0;cursor:pointer}.ir-sev input{margin-top:3px}
  [data-theme=dark] .ir-assist{background:rgba(255,255,255,.05)}`;
  document.head.appendChild(style);
  const TNO = /^(INC|SR|CHG|PMR|ASR|AR|PRB)-\d+$/;
  function markTickets() {
    if (!CU || isIR() || !ROUTE || !/^(hd-|dashboard|hd)/.test(ROUTE.m)) return;
    const sm = new Set(list('helpdeskTickets').filter(t => locBrand(t.locationId) === 'SAVEMOR').map(t => t.ticketNo)); if (!sm.size) return;
    const root = document.getElementById('view') || document.querySelector('main'); if (!root) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const hits = [];
    while (w.nextNode()) { const n = w.currentNode, s = n.nodeValue.trim(); if (TNO.test(s) && sm.has(s) && !(n.parentNode.nextSibling && n.parentNode.nextSibling.classList && n.parentNode.nextSibling.classList.contains('sm-badge')) && !(n.nextSibling && n.nextSibling.classList && n.nextSibling.classList.contains('sm-badge'))) hits.push(n); }
    hits.forEach(n => { const b = document.createElement('span'); b.className = 'sm-badge'; b.textContent = 'SaveMor'; b.title = 'SPAR SaveMor independent retailer'; n.parentNode.insertBefore(b, n.nextSibling); });
  }
  const baseRender = render;
  render = function () { const r = baseRender.apply(this, arguments); try { markTickets(); } catch (e) { /* cosmetic */ } return r; };

  /* ---------------------------------------------------------------- store portal home */
  const CATS = [['POS', 'POS – point of sale', 'Tills, card terminal, printer, scanner, scale, POS errors, prices at POS', 'pos'], ['BO', 'Back office', 'GRN, orders, stock counts, reports, day-end and sales upload', 'server'],
    ['MDM', 'Master data', 'New items, price changes, promotions, barcodes, suppliers, POS users', 'file'], ['NET', 'Network & internet', 'Internet down or slow, POS cannot connect, Wi-Fi', 'plug'], ['OTH', 'Other IT', 'E-mail, accounts, PCs and anything else', 'help']];
  const myStores = () => (typeof storeReportLocations === 'function' ? storeReportLocations(CU.id) : []);
  const stName = id => { const s = list('ticketStatuses').find(x => x.id === id); return s ? s.name : ''; };
  const isOpenT = t => { const s = list('ticketStatuses').find(x => x.id === t.statusId); return !s || s.isOpen !== false; };
  const SEV = [['STORE', 'The store cannot trade', 'All tills, card payments or the whole system are down', 'LOCATION', 'CRIT'], ['PART', 'Part of the store is affected', 'One till, one device or one function does not work', 'LOCATION', 'HIGH'],
    ['SLOW', 'Slow or there is a workaround', 'We can still work, but it is slow or awkward', 'SINGLE', 'MED'], ['REQ', 'Request or question', 'Nothing is broken – a change, new item or information', 'SINGLE', 'MED']];
  const sevOf = (imp, urg) => ({ 'URG-CRIT': 'STORE', 'URG-HIGH': 'PART', 'URG-MED': 'SLOW', 'URG-LOW': 'REQ' })[urg] || '';
  const NF = { form: null };

  VIEWS['ir-home'] = function () {
    const b = SM(), stores = myStores();
    if (!stores.length) return pageHead(b.portalTitle, '') + `<div class="alert warn">Your user is not yet linked to a store. Please ask SPAR IT to complete your store access.</div>`;
    if (ROUTE.p.new) return newTicketView(ROUTE.p.new, stores);
    const tks = list('helpdeskTickets').filter(t => stores.includes(t.locationId)).sort((a, c) => String(c.createdDate).localeCompare(String(a.createdDate)));
    const open = tks.filter(isOpenT), waiting = open.filter(t => { const s = list('ticketStatuses').find(x => x.id === t.statusId); return s && s.reporterCanUpdate; });
    const month = today().slice(0, 7), done = tks.filter(t => !isOpenT(t) && String(t.modifiedDate || '').slice(0, 7) === month);
    const tab = ROUTE.p.tab || 'open', rows = tab === 'all' ? tks : tab === 'waiting' ? waiting : open;
    return `<div class="ir-hero" style="background:linear-gradient(120deg,${b.primary},${b.dark})"><img src="${esc(b.logo || wordmark(Object.assign({}, b, { accent: '#fff', primary: '#fff' })))}" alt="" style="height:42px;max-width:220px;object-fit:contain;background:#fff;border-radius:6px;padding:4px 8px">
        <div><h2>${esc(stores.map(l => nm('locations', l)).join(', '))}</h2><p>${esc(b.portalTitle)} · ${esc(b.support)}</p></div></div>
      <h3 style="margin:0 0 8px">Report a problem or request</h3>
      <div class="ir-tiles">${CATS.map(c => `<button class="ir-tile" onclick="go('ir-home',{new:'${c[0]}'})">${ic(c[3])}<b>${esc(c[1])}</b><span>${esc(c[2])}</span></button>`).join('')}</div>
      <div class="ir-kpis"><div><b>${open.length}</b>Open tickets</div><div><b style="color:${waiting.length ? 'var(--amber)' : 'inherit'}">${waiting.length}</b>Waiting for your reply</div><div><b>${done.length}</b>Resolved this month</div><div><b>${tks.length}</b>All tickets</div></div>
      <div class="tabs" role="tablist">${[['open', 'Open'], ['waiting', 'Waiting for you'], ['all', 'All']].map(([k, l]) => `<button class="tab" role="tab" aria-selected="${tab === k}" onclick="go('ir-home',{tab:'${k}'})">${l}</button>`).join('')}</div>
      <div class="panel">${table([{ h: 'Ticket', f: t => `<b>${esc(t.ticketNo)}</b><div class="small muted">${fdt(t.createdDate)}</div>` }, { h: 'Problem', f: t => esc(t.title) + `<div class="small muted">${esc(nm('ticketCategories', t.categoryId))}${t.subcategoryId ? ' › ' + esc(nm('ticketSubcategories', t.subcategoryId)) : ''}</div>` },
        { h: 'Priority', f: t => esc(nm('priorities', t.priorityId)) }, { h: 'Status', f: t => badge(stName(t.statusId), isOpenT(t) ? 'amber' : 'green') }, { h: 'Last update', f: t => fdt(t.modifiedDate || t.createdDate) }], rows,
        { onRow: t => `go('hd-ticket',{id:'${t.id}'})`, empty: tab === 'open' ? 'No open tickets – everything is working.' : 'No tickets.' })}</div>
      <div class="panel"><h3>Self-help</h3><div class="pb"><input class="inp" id="irKb" placeholder="Search solutions, e.g. receipt printer not printing" oninput="irKbSearch(this.value)"><div id="irKbRes" style="margin-top:8px"></div></div></div>`;
  };
  window.irKbSearch = function (q) {
    const box = document.getElementById('irKbRes'); if (!box) return; const words = String(q || '').toLowerCase().split(/\W+/).filter(w => w.length > 2);
    if (!words.length) { box.innerHTML = ''; return; }
    const hits = list('knowledgeArticles').filter(a => !/^GUIDE/i.test(a.articleNo || '')).map(a => ({ a, s: words.filter(w => (a.title + ' ' + (a.keywords || '') + ' ' + (a.symptoms || '')).toLowerCase().includes(w)).length })).filter(x => x.s).sort((x, y) => y.s - x.s).slice(0, 6);
    box.innerHTML = hits.length ? hits.map(({ a }) => kbCard(a)).join('') : '<p class="small muted">No matching articles. Report the problem and IT will help.</p>';
  };
  const kbCard = a => `<details style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin:6px 0"><summary style="cursor:pointer"><b>${esc(a.title)}</b> <span class="small muted">${esc(a.articleNo || '')}</span></summary>${a.workaround ? `<p class="small"><b>Quick fix:</b> ${esc(a.workaround)}</p>` : ''}${a.resolution ? `<p class="small" style="white-space:pre-wrap">${esc(a.resolution)}</p>` : ''}</details>`;

  function newTicketView(catCode, stores) {
    const cat = list('ticketCategories').find(c => c.code === catCode) || list('ticketCategories').find(c => c.code === 'OTH');
    if (!cat) return '<div class="alert err">The helpdesk catalogue is not set up yet. Ask SPAR IT.</div>';
    if (!NF.form || NF.form.cat !== cat.id) NF.form = { cat: cat.id, sub: '', sev: catCode === 'MDM' ? 'REQ' : '', loc: stores[0], vals: {}, title: '', desc: '', contact: '' };
    const f = NF.form, subs = list('ticketSubcategories').filter(s => s.categoryId === cat.id && s.status !== 'INACTIVE').sort((a, b) => (a.order || 0) - (b.order || 0));
    const sub = subs.find(s => s.id === f.sub);
    const fields = (sub && sub.irFields) || [];
    return pageHead('Report – ' + cat.name, 'Choose what it is about, describe it in your own words, and send. You will see every update under Store Helpdesk.', `<button class="btn" onclick="irCancel()">Back</button>`) +
      `<div class="panel"><div class="pb">
        ${stores.length > 1 ? `<label class="f" for="irLoc">Store</label><select class="inp" id="irLoc" onchange="irSet('loc',this.value)">${stores.map(l => `<option value="${l}" ${l === f.loc ? 'selected' : ''}>${esc(nm('locations', l))}</option>`).join('')}</select>` : ''}
        <label class="f">What is it about?</label><div class="ir-chips">${subs.map(s => `<button type="button" aria-pressed="${s.id === f.sub}" onclick="irSub('${s.id}')">${esc(s.name)}</button>`).join('') || '<span class="small muted">General</span>'}</div>
        <label class="f" for="irTitle">Short title *</label><input class="inp" id="irTitle" maxlength="120" value="${esc(f.title)}" placeholder="e.g. Till 2 receipt printer not printing" oninput="irSet('title',this.value);irAssist()">
        <label class="f" for="irDesc" style="margin-top:8px">What happened? *</label><textarea class="inp" id="irDesc" rows="4" placeholder="What you see, since when, any error message, what you already tried" oninput="irSet('desc',this.value);irAssist()">${esc(f.desc)}</textarea>
        <div class="ir-assist" id="irAssist" aria-live="polite"></div>
        ${fields.length ? `<h4 style="margin:12px 0 4px">Details needed for "${esc(sub.name)}"</h4><div class="fgrid">${fields.map(x => `<div><label class="f" for="irF_${x.k}">${esc(x.l)}${x.req ? ' *' : ''}</label><input class="inp" id="irF_${x.k}" ${x.type === 'date' ? 'type="date"' : ''} value="${esc(f.vals[x.k] || '')}" oninput="irVal('${x.k}',this.value)"></div>`).join('')}</div>` : ''}
        ${catCode === 'NET' ? `<label class="f" for="irNet" style="margin-top:8px">Affected service or device *</label><input class="inp" id="irNet" value="${esc(f.vals.__net || '')}" placeholder="e.g. Internet line, router, POS server connection" oninput="irVal('__net',this.value)">` : ''}
        <label class="f" style="margin-top:10px">How badly is the store affected? *</label><div class="ir-sev">${SEV.map(s => `<label><input type="radio" name="irSev" value="${s[0]}" ${f.sev === s[0] ? 'checked' : ''} onchange="irSet('sev','${s[0]}');irSet('sevTouched',1)"><span><b>${esc(s[1])}</b><br><span class="small muted">${esc(s[2])}</span></span></label>`).join('')}</div>
        <div class="fgrid" style="margin-top:8px"><div><label class="f" for="irPhone">Contact number *</label><input class="inp" id="irPhone" value="${esc(f.contact || CU.mobile || '')}" oninput="irSet('contact',this.value)"></div>
          <div><label class="f" for="irFiles">Photos / screenshots (optional)</label><input class="inp" id="irFiles" type="file" multiple accept="image/*,application/pdf"></div></div>
        <div style="margin-top:12px;display:flex;gap:8px"><button class="btn pri" id="irSend" onclick="irSubmit('${catCode}')">Send to SPAR IT</button><button class="btn" onclick="irCancel()">Cancel</button></div>
      </div></div>`;
  }
  window.irSet = (k, v) => { if (NF.form) NF.form[k] = v; };
  window.irVal = (k, v) => { if (NF.form) NF.form.vals[k] = v; };
  window.irCancel = () => { NF.form = null; go('ir-home', {}); };
  window.irSub = function (id) {
    if (!NF.form) return; NF.form.sub = id; const s = list('ticketSubcategories').find(x => x.id === id);
    const fc = list('ticketCategories').find(c => c.id === NF.form.cat);
    if (s && !NF.form.sevTouched && !(fc && fc.code === 'MDM')) { const sv = sevOf(s.defaultImpactId, s.defaultUrgencyId); if (sv) NF.form.sev = sv; }
    render(); setTimeout(irAssist, 50);
  };
  let assistT = null, assistSeq = 0;
  window.irAssist = function () {
    clearTimeout(assistT);
    assistT = setTimeout(async () => {
      const f = NF.form, box = document.getElementById('irAssist'); if (!f || !box) return;
      const text = (f.title + ' ' + f.desc).trim(); if (text.length < 8) { box.innerHTML = ''; return; }
      const my = ++assistSeq;
      try {
        const r = await fetch('api/helpdesk/suggest', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-SPAR-Request': '1' }, body: JSON.stringify({ text, locationId: f.loc }) });
        if (!r.ok || my !== assistSeq) return; const j = await r.json(); if (!NF.form) return;
        const cat = list('ticketCategories').find(c => c.id === f.cat);
        let h = '';
        const portalCat = id => { const c = list('ticketCategories').find(x => x.id === id); return !!c && CATS.some(k => k[0] === c.code); };
        const best = (j.suggestions || []).filter(s => portalCat(s.categoryId)).find(s => s.confidence >= 0.2);
        if (best && best.subcategoryId !== f.sub) h += `<h4>Suggested</h4><div>${esc(best.category)} › <b>${esc(best.subcategory)}</b> <span class="small muted">(${Math.round(best.confidence * 100)}% match)</span> <button class="btn sm" onclick="irUse('${best.categoryId}','${best.subcategoryId}')">Use this</button>${cat && best.categoryId !== cat.id ? ' <span class="small muted">– a different area</span>' : ''}</div>`;
        if (j.severity === 'CRITICAL' && f.sev !== 'STORE') h += `<div style="margin-top:6px">It sounds like the store cannot trade. <button class="btn sm" onclick="irSet('sev','STORE');render();irAssist()">Mark as urgent</button></div>`;
        if ((j.duplicates || []).length) h += `<h4 style="margin-top:8px">Already reported at your store?</h4>${j.duplicates.map(d => `<div><button class="btn link" onclick="go('hd-ticket',{id:'${d.id}'})">${esc(d.ticketNo)}</button> ${esc(d.title)} <span class="small muted">${fdt(d.createdDate)}</span></div>`).join('')}<div class="small muted">If it is the same problem, open that ticket and add a comment instead.</div>`;
        const arts = (j.articles || []).filter(a => !/^GUIDE/i.test(a.articleNo || ''));
        if (arts.length) h += `<h4 style="margin-top:8px">Try this first</h4>${arts.map(a => kbCard(a)).join('')}`;
        box.innerHTML = h;
      } catch (e) { /* assist is optional */ }
    }, 600);
  };
  window.irUse = function (catId, subId) {
    const c = list('ticketCategories').find(x => x.id === catId); if (!c || !NF.form) return;
    const keep = { title: NF.form.title, desc: NF.form.desc, contact: NF.form.contact, loc: NF.form.loc };
    NF.form = Object.assign({ cat: c.id, sub: '', sev: '', vals: {} }, keep);
    const code = CATS.some(x => x[0] === c.code) ? c.code : 'OTH';
    go('ir-home', { new: code }); setTimeout(() => irSub(subId), 0);
  };
  window.irSubmit = async function (catCode) {
    const f = NF.form; if (!f) return; const btn = document.getElementById('irSend');
    try {
      const cat = list('ticketCategories').find(c => c.id === f.cat), sub = list('ticketSubcategories').find(s => s.id === f.sub);
      if (!f.title.trim()) throw new Error('Enter a short title.'); if (!f.desc.trim()) throw new Error('Describe what happened.');
      if (!f.sev) throw new Error('Choose how badly the store is affected.'); if (!String(f.contact || CU.mobile || '').trim()) throw new Error('Enter a contact number.');
      const fields = (sub && sub.irFields) || []; const miss = fields.filter(x => x.req && !String(f.vals[x.k] || '').trim()).map(x => x.l);
      if (miss.length) throw new Error('Please fill in: ' + miss.join(', ') + '.');
      if (catCode === 'NET' && !String(f.vals.__net || '').trim()) throw new Error('Enter the affected service or device.');
      const sv = SEV.find(s => s[0] === f.sev);
      const types = String(cat.ticketTypeCodes || 'INC').split(',').map(s => s.trim()).filter(Boolean);
      const want = sv[0] === 'REQ' || catCode === 'MDM' ? 'SR' : 'INC'; const typeCode = types.includes(want) ? want : types[0];
      const tt = list('ticketTypes').find(t => t.code === typeCode && t.reportable && !t.redirectModule) || list('ticketTypes').find(t => t.code === 'INC');
      const details = fields.filter(x => String(f.vals[x.k] || '').trim()).map(x => `${x.l}: ${f.vals[x.k]}`);
      const desc = f.desc.trim() + (details.length ? '\n\n--- Request details ---\n' + details.join('\n') : '');
      const input = document.getElementById('irFiles');
      if (btn) btn.disabled = true;
      const files = input && input.files && input.files.length ? await FileService.prepare(input.files, Q.id('attachmentCategories', 'SCREENSHOT') || Q.id('attachmentCategories', 'ISSUE_PHOTO')) : [];
      const t = await exec('hd.createTicket', { ticketTypeId: tt.id, categoryId: cat.id, subcategoryId: sub ? sub.id : '', reporterKind: 'STORE', locationId: f.loc, title: f.title.trim(), description: desc, impactId: Q.id('impacts', sv[3]), urgencyId: Q.id('urgencies', sv[4]),
        contactNumber: String(f.contact || CU.mobile || '').trim(), preferredContact: 'PHONE', networkService: f.vals.__net || '', serviceUnavailable: sv[0] === 'STORE', businessImpact: sv[1], files });
      NF.form = null; toast('Sent to SPAR IT – ticket ' + (t && t.ticketNo ? t.ticketNo : 'created') + '.');
      go('hd-ticket', { id: t.id });
    } catch (e) { toast(e.message, 'err'); } finally { if (btn) btn.disabled = false; }
  };

  /* ---------------------------------------------------------------- SaveMor stores and users (SPAR IT) */
  defAction('ir.user.create', () => ['POST', '/api/v1/ir/users'], p => {
    AZ.require('USER_ACCOUNTS_MANAGE');
    const loc = byId('locations', p.locationId); if (!loc) throw new Error('Choose the store.');
    if (loc.brand !== 'SAVEMOR') throw new Error(loc.name + ' is not marked as a SPAR SaveMor store.');
    const code = String(p.code || '').trim().toLowerCase(); if (!/^[a-z0-9][a-z0-9._-]{3,39}$/.test(code)) throw new Error('User name: 4–40 letters, digits, dot, dash or underscore.');
    if (DB.users.some(u => String(u.code).toLowerCase() === code)) throw new Error('The user name ' + code + ' is already used.');
    if (!String(p.name || '').trim()) throw new Error('Enter the person\'s name.');
    const role = Q.id('systemRoles', 'SAVEMOR_IR'); if (!role) throw new Error('The SaveMor store role is missing – a data administrator must sign in once to finish the upgrade.');
    const rt = Q.id('storeReporterRoleTypes', p.roleType || 'IR_MANAGER'); if (!rt) throw new Error('Store role type missing.');
    if (!p.hash || !p.salt) throw new Error('The password could not be prepared.');
    const u = stamp({ id: uid('U'), code, name: String(p.name).trim(), employeeMasterId: '', supplierId: '', accountType: 'IR', status: 'ACTIVE', irLocationId: loc.id, mobile: String(p.mobile || '').trim(), email: String(p.email || '').trim() }, true);
    DB.users.push(u); writeAccess(u, [role], { type: 'LOCATION', regionIds: [], locationIds: [loc.id], departmentIds: [] });
    list('storeReporters').push(stamp({ id: uid('SRP'), code: code.toUpperCase(), name: u.name + ' – ' + loc.name, userId: u.id, reporterTypeId: rt, locationId: loc.id, effFrom: today(), effTo: '', isDelegation: false, status: 'ACTIVE' }, true));
    Object.assign(u, { passwordHash: p.hash, passwordSalt: p.salt, passwordIterations: p.iterations, passwordSetDate: nowIso(), mustChangePassword: true });
    AuditService.log('IR_USER_CREATED', 'User', u.id, `${code} – ${u.name} for SaveMor store ${loc.name}`, loc.id);
    return u;
  }, true);
  const smStores = () => list('locations').filter(l => l.brand === 'SAVEMOR' && l.status !== 'INACTIVE').sort((a, b) => a.name.localeCompare(b.name));
  const irUsers = () => list('users').filter(u => u.accountType === 'IR' || isIR(u.id));
  const portalUrl = () => location.origin + '/savemor';
  VIEWS['ir-admin'] = function () {
    const stores = smStores(), users = irUsers(), st = id => (list('authState').find(x => x.userId === id) || {});
    const openAt = l => list('helpdeskTickets').filter(t => t.locationId === l && isOpenT(t)).length;
    return pageHead('SaveMor Stores & Users', 'Independent retailer (SPAR SaveMor) stores and their store-portal users. Store users only see and raise helpdesk tickets of their own store.', `<button class="btn pri" onclick="irUserNew()">${ic('plus')}New store user</button><button class="btn" onclick="irStoreMark()">Mark a store as SaveMor</button>`) +
      `<div class="panel"><div class="pb"><b>Store portal address:</b> <span class="mono">${esc(portalUrl())}</span> <button class="btn sm" onclick="navigator.clipboard&&navigator.clipboard.writeText('${esc(portalUrl())}');toast('Copied.')">Copy</button>
        <p class="small muted" style="margin:6px 0 0">Stores outside the office must use the internet address on HTTPS (e.g. https://helpdesk.yourdomain/savemor) – see the installation guide, Part T. Never give out plain-HTTP internet links.</p></div></div>
      <div class="panel"><h3>SaveMor stores (${stores.length})</h3>${table([{ h: 'Store', f: l => `<b>${esc(l.name)}</b><div class="small muted">${esc(l.code || '')}</div>` }, { h: 'Owner / company', f: l => esc(l.irOwner || '—') }, { h: 'Contact', f: l => esc(l.irContact || '—') },
        { h: 'Store users', num: 1, f: l => users.filter(u => list('userScopeAssignments').some(s => s.userId === u.id && s.status === 'ACTIVE' && s.locationId === l.id)).length }, { h: 'Open tickets', num: 1, f: l => openAt(l.id) },
        { h: '', f: l => `<button class="btn sm" onclick="stop(event);irUserNew('${l.id}')">Add user</button>` }], stores, { empty: 'No SaveMor stores yet – add the store in Configuration › Locations with Brand = SPAR SaveMor, or click "Mark a store as SaveMor".' })}</div>
      <div class="panel"><h3>Store users (${users.length})</h3>${table([{ h: 'Name', f: u => `<b>${esc(u.name)}</b>` }, { h: 'User name', f: u => `<span class="mono">${esc(u.code)}</span>` }, { h: 'Store', f: u => esc(nm('locations', u.irLocationId || (list('userScopeAssignments').find(s => s.userId === u.id && s.status === 'ACTIVE') || {}).locationId)) },
        { h: 'Contact', f: u => esc([u.mobile, u.email].filter(Boolean).join(' · ') || '—') }, { h: 'Status', f: u => badge(u.status, u.status === 'ACTIVE' ? 'green' : '') }, { h: 'Last sign-in', f: u => st(u.id).lastSignIn ? fdt(st(u.id).lastSignIn) : '<span class="muted">never</span>' },
        { h: '', f: u => `<button class="btn sm" onclick="stop(event);irUserReset('${u.id}')">New password</button> <button class="btn sm" onclick="stop(event);irUserToggle('${u.id}')">${u.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}</button>` }], users, { empty: 'No store users yet.' })}</div>`;
  };
  window.irStoreMark = function () {
    const others = list('locations').filter(l => l.brand !== 'SAVEMOR' && l.status !== 'INACTIVE');
    openModal('Mark a store as SPAR SaveMor', `<p class="small muted" style="margin-top:0">New stores are added in Configuration › Locations (choose Brand = SPAR SaveMor there). Here you can mark an existing location.</p>
      <label class="f" for="smL">Location</label><select class="inp" id="smL"><option value="">Choose…</option>${others.map(l => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select>
      <label class="f" for="smO">Owner / company</label><input class="inp" id="smO"><label class="f" for="smC">Contact person and phone</label><input class="inp" id="smC">`,
    [{ label: 'Cancel' }, { label: 'Mark as SaveMor', cls: 'pri', onClick: ov => {
      const l = byId('locations', $('#smL', ov).value); if (!l) { toast('Choose the location.', 'warn'); return false; }
      Object.assign(l, { brand: 'SAVEMOR', irOwner: $('#smO', ov).value.trim(), irContact: $('#smC', ov).value.trim() }); stamp(l);
      AuditService.log('IR_STORE_MARKED', 'Location', l.id, l.name + ' marked as SPAR SaveMor', l.id); saveDB(); toast(l.name + ' is now a SaveMor store.'); render();
    } }], 'narrow');
  };
  window.irUserNew = function (locId) {
    const stores = smStores(); if (!stores.length) { toast('Mark a store as SPAR SaveMor first.', 'warn'); return; }
    openModal('New SaveMor store user', `<div class="fgrid"><div class="full"><label class="f" for="iuL">Store *</label><select class="inp" id="iuL">${stores.map(l => `<option value="${l.id}" ${l.id === locId ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
      <div><label class="f" for="iuN">Full name *</label><input class="inp" id="iuN" oninput="irSuggestCode()"></div><div><label class="f" for="iuC">User name *</label><input class="inp" id="iuC" placeholder="e.g. sm.kandy.nimal"></div>
      <div><label class="f" for="iuR">Role at the store</label><select class="inp" id="iuR" data-nosearch><option value="IR_OWNER">Owner</option><option value="IR_MANAGER" selected>Manager</option><option value="IR_STAFF">Staff (authorised to report)</option></select></div>
      <div><label class="f" for="iuM">Mobile</label><input class="inp" id="iuM"></div><div class="full"><label class="f" for="iuE">E-mail</label><input class="inp" id="iuE" type="email"></div></div>
      <p class="small muted">A temporary password is shown once; the person must change it at first sign-in at ${esc(portalUrl())}.</p>`,
    [{ label: 'Cancel' }, { label: 'Create and generate password', cls: 'pri', onClick: ov => {
      const v = id => $('#' + id, ov).value;
      Promise.resolve().then(async () => { const sec = await prepareSecret(); const u = await exec('ir.user.create', { locationId: v('iuL'), name: v('iuN'), code: v('iuC'), roleType: v('iuR'), mobile: v('iuM'), email: v('iuE'), hash: sec.hash, salt: sec.salt, iterations: sec.iterations });
        if (sec.pw && String(sec.salt).startsWith('SERVER-')) await setUserPassword(u.id, sec.pw, true); return { u, sec }; })
        .then(({ u, sec }) => { closeModal(ov.id); render(); showSecret('SaveMor store user created – sign in at ' + portalUrl(), u.code, sec.pw); })
        .catch(e => toast(e.message, 'err'));
      return false;
    } }]);
  };
  window.irSuggestCode = function () {
    const n = (document.getElementById('iuN') || {}).value || '', c = document.getElementById('iuC'), l = byId('locations', (document.getElementById('iuL') || {}).value);
    if (!c || c.dataset.touched) return; const first = n.trim().toLowerCase().split(/\s+/)[0] || '';
    c.value = ('sm.' + String((l && (l.code || l.name)) || 'store').toLowerCase().replace(/[^a-z0-9]+/g, '') + '.' + first.replace(/[^a-z0-9]+/g, '')).slice(0, 40);
  };
  document.addEventListener('input', e => { if (e.target && e.target.id === 'iuC') e.target.dataset.touched = '1'; });
  window.irUserReset = function (id) {
    const u = byId('users', id); if (!u) return;
    confirmDlg(`Issue a new temporary password for <b>${esc(u.name)}</b> (${esc(u.code)})? Their current password stops working.`, () => {
      prepareSecret().then(sec => exec('useracct.reset', { userId: u.id, hash: sec.hash, salt: sec.salt, iterations: sec.iterations }).then(() => { render(); showSecret('New temporary password', u.code, sec.pw); })).catch(e => toast(e.message, 'err'));
    }, { title: 'New password', yes: 'Issue password' });
  };
  window.irUserToggle = function (id) {
    const u = byId('users', id); if (!u) return; const on = u.status !== 'ACTIVE';
    confirmDlg(`${on ? 'Activate' : 'Deactivate'} the store user <b>${esc(u.name)}</b>?${on ? '' : ' They can no longer sign in.'}`, () => {
      u.status = on ? 'ACTIVE' : 'INACTIVE'; stamp(u); AuditService.log(on ? 'IR_USER_ACTIVATED' : 'IR_USER_DEACTIVATED', 'User', u.id, u.code, u.irLocationId); saveDB(); render();
    }, { yes: on ? 'Activate' : 'Deactivate', danger: !on });
  };

  /* ---------------------------------------------------------------- branding */
  VIEWS.branding = function () {
    const b = Object.assign({}, DEF, ((DB.settings.branding || {}).SAVEMOR) || {});
    const f = (k, l, ph) => `<div><label class="f" for="bd_${k}">${esc(l)}</label><input class="inp" id="bd_${k}" value="${esc(b[k] || '')}" placeholder="${esc(ph || '')}"></div>`;
    const c = (k, l) => `<div><label class="f" for="bd_${k}">${esc(l)}</label><div style="display:flex;gap:6px"><input type="color" id="bdc_${k}" value="${esc(b[k])}" oninput="document.getElementById('bd_${k}').value=this.value;bdPreview()"><input class="inp" id="bd_${k}" value="${esc(b[k])}" oninput="bdPreview()"></div></div>`;
    return pageHead('Branding', 'How the SPAR SaveMor store portal looks (sign-in page at /savemor and every screen of store users). The SPAR brand of the main system is not changed here.') +
      `<div class="grid2"><div class="panel"><h3>SPAR SaveMor</h3><div class="pb"><div class="fgrid">${f('name', 'Brand name')}${f('portalTitle', 'Portal title')}${f('tagline', 'Sign-in text').replace('<div>', '<div class="full">')}${f('support', 'Support line', 'e.g. SPAR IT Service Desk · 011 234 5678')}
        ${c('primary', 'Main colour')}${c('dark', 'Dark colour (menu)')}${c('accent', 'Accent colour')}</div>
        <h4 style="margin:14px 0 4px">Logo</h4><p class="small muted" style="margin:0 0 6px">The official SPAR SaveMor logo is built in. Upload a newer version from Marketing here (SVG, PNG or JPEG, at most 250 KB); Remove returns to the built-in logo.</p>
        <input type="file" id="bdLogo" accept="image/svg+xml,image/png,image/jpeg,image/webp" onchange="bdFile(this,'logo')"> ${b.logo ? '<button class="btn sm" onclick="bdClear(\'logo\')">Remove logo</button>' : ''}
        <h4 style="margin:14px 0 4px">Small square mark (optional)</h4><input type="file" id="bdMark" accept="image/svg+xml,image/png,image/jpeg,image/webp" onchange="bdFile(this,'mark')"> ${b.mark ? '<button class="btn sm" onclick="bdClear(\'mark\')">Remove</button>' : ''}
        <div style="margin-top:14px"><button class="btn pri" onclick="bdSave()">Save branding</button></div>
        <p class="small muted">Portal address: <span class="mono">${esc(portalUrl())}</span></p></div></div>
      <div class="panel"><h3>Preview – sign-in page</h3><div class="pb"><div id="bdPrev"></div></div></div></div>`;
  };
  const BD = { pending: {} };
  const readBd = () => { const o = Object.assign({}, DEF, ((DB.settings.branding || {}).SAVEMOR) || {}, BD.pending); ['name', 'portalTitle', 'tagline', 'support', 'primary', 'dark', 'accent'].forEach(k => { const el = document.getElementById('bd_' + k); if (el) o[k] = el.value.trim(); }); return o; };
  window.bdPreview = function () {
    const b = readBd(), el = document.getElementById('bdPrev'); if (!el) return;
    el.innerHTML = `<div style="border-radius:10px;overflow:hidden;border:1px solid var(--line)"><div style="background:linear-gradient(160deg,${esc(b.primary)},${esc(b.dark)});color:#fff;padding:18px"><div style="background:#fff;border-radius:8px;padding:8px;display:inline-block"><img src="${esc(b.logo || wordmark(b))}" alt="" style="height:46px;max-width:240px;object-fit:contain"></div><h2 style="margin:12px 0 4px">${esc(b.portalTitle)}</h2><p style="margin:0;opacity:.92">${esc(b.tagline)}</p></div>
      <div style="padding:14px;background:var(--panel)"><b>Store sign in</b><div class="small muted">Use the user name and password given to your store by SPAR IT.</div><button class="btn" style="margin-top:8px;background:${esc(b.primary)};border-color:${esc(b.primary)};color:#fff">Sign in</button></div></div>`;
  };
  window.bdFile = function (input, key) {
    const file = input.files && input.files[0]; if (!file) return;
    if (file.size > 250 * 1024) { toast('The picture is larger than 250 KB. Ask Marketing for a smaller (web) version.', 'err'); input.value = ''; return; }
    if (!/^image\/(svg\+xml|png|jpeg|webp)$/.test(file.type)) { toast('Use an SVG, PNG, JPEG or WebP picture.', 'err'); input.value = ''; return; }
    const r = new FileReader(); r.onload = () => { BD.pending[key] = r.result; bdPreview(); toast('Loaded – click Save branding.'); }; r.readAsDataURL(file);
  };
  window.bdClear = function (key) { BD.pending[key] = ''; bdSave(); };
  window.bdSave = function () {
    const b = readBd(); if (!/^#[0-9a-f]{6}$/i.test(b.primary) || !/^#[0-9a-f]{6}$/i.test(b.dark) || !/^#[0-9a-f]{6}$/i.test(b.accent)) { toast('Colours must be like #EC303F.', 'err'); return; }
    DB.settings.branding = DB.settings.branding || {}; DB.settings.branding.SAVEMOR = b; BD.pending = {};
    AuditService.log('BRANDING_CHANGED', 'Settings', 'branding', 'SPAR SaveMor branding saved'); saveDB(); BRANDS.SAVEMOR = b; try { localStorage.removeItem(CACHE); } catch (e) { /* ignore */ }
    toast('Branding saved. The /savemor sign-in page uses it now.'); render();
  };
  const baseRender2 = render;
  render = function () { const r = baseRender2.apply(this, arguments); if (ROUTE && ROUTE.m === 'branding') setTimeout(bdPreview, 0); return r; };
})();
