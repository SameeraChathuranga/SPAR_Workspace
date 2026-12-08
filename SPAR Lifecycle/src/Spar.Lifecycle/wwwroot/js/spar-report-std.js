/* =====================================================================
   SPAR Lifecycle – the corporate reporting standard on every report
     Employee Lifecycle (REPORTS), Asset Management (AREP) and Helpdesk
     (HREP) reports are drawn by spar-report-core.js: logo, title,
     generated date and time, KPI summary, charts, formatted tables,
     A4 pages with "Page x of y", Excel and CSV. The report data still
     comes from the prototype's own definitions; this file only adds what
     each report summarises. A report without an entry here still works:
     it gets a record count and automatic formatting.
   ===================================================================== */
'use strict';
(function () {
  SparReport.config({
    org: () => (DB.settings && DB.settings.orgName) || 'SPAR Sri Lanka',
    system: () => 'SPAR Central · Enterprise Lifecycle, Asset & Service Management Platform',
    logo: () => { const e = document.getElementById('logoFull'), s = e && e.getAttribute('src'); return s && s !== LOGO_FULL && !/spar-logo\.png$/.test(s) ? s : new URL('img/spar-logo-print.jpg', location.href).href; },   // high-resolution logo for paper (img/spar-logo-print.jpg); an uploaded Branding logo wins
    brand: '#E4253A', by: () => (CU ? CU.name : ''), utcNaive: true,
    t: s => (window.SparI18n && SparI18n.t ? SparI18n.t(s) : s),
    onExport: (doc, format) => { audit('REPORT_EXPORTED', 'Report', doc.key, doc.title + ' exported as ' + format); saveDB(); },
  });

  /* helpers over the report's rows */
  const n = v => Number(v) || 0;
  const sum = (rows, k) => rows.reduce((a, r) => a + n(r[k]), 0);
  const cnt = (rows, k, rx) => rows.filter(r => rx.test(String(r[k] == null ? '' : r[k]))).length;
  const uniq = (rows, k) => new Set(rows.map(r => r[k]).filter(v => v !== '' && v != null)).size;
  const pct = (a, b) => b ? Math.round(a / b * 1000) / 10 + ' %' : null;
  const K = (l, v, sub, tone) => ({ l, v, sub, tone });
  const alert = (l, v, sub) => K(l, v, sub, v ? 'bad' : '');
  const warn = (l, v, sub) => K(l, v, sub, v ? 'warn' : '');
  const bars = (rows, title, by, val, top) => {
    const m = new Map();
    rows.forEach(r => { const x = r[by] === '' || r[by] == null ? '(none)' : String(r[by]); m.set(x, (m.get(x) || 0) + (val ? n(r[val]) : 1)); });
    return { type: 'bars', title, rows: [...m.entries()].map(([label, value]) => ({ label, value })).filter(x => x.value).sort((a, b) => b.value - a.value).slice(0, top || 10) };
  };
  const MONEY = /cost|lkr/i;

  /* what each report summarises: k = KPIs, c = charts, tot = columns with a total, o = page orientation, s = short description */
  const STD = {
    emp: {
      headcount: { s: 'Active, notice, separated and rejoined employees at each location.', k: r => [K('Active employees', sum(r, 'Active')), warn('Serving notice', sum(r, 'Serving notice')), K('Separated', sum(r, 'Separated')), K('Rejoined', sum(r, 'Rejoined')), K('Locations', r.length)], c: r => [bars(r, 'Active employees by location', 'Location', 'Active'), bars(r, 'Active employees by region', 'Region', 'Active')], tot: ['Active', 'Serving notice', 'Separated', 'Rejoined'] },
      limits: { s: 'Accounts in use against the limit set for each location.', k: r => [K('Limits tracked', r.length), alert('At or over limit', cnt(r, 'State', /over limit/i)), warn('Near capacity', cnt(r, 'State', /near/i)), K('Within limit', cnt(r, 'State', /^ok$/i)), K('Accounts in use', sum(r, 'Active accounts'))], c: r => [bars(r, 'Limits by state', 'State'), bars(r, 'Accounts in use by location', 'Location', 'Active accounts')], tot: ['Limit', 'Active accounts', 'Reserved'] },
      accounts: { s: 'Active and disabled accounts for every application and account type.', k: r => [K('Active accounts', sum(r, 'Active')), K('Disabled accounts', sum(r, 'Disabled')), K('Account types', r.length), K('Applications', uniq(r, 'Application')), K('Licensed types', cnt(r, 'Licensed', /yes/i))], c: r => [bars(r, 'Active accounts by application', 'Application', 'Active')], tot: ['Active', 'Disabled'] },
      outstanding: { s: 'Items employees must still return because of a transfer or separation.', k: r => [warn('Items outstanding', r.length), K('Employees', uniq(r, 'Employee')), K('Locations', uniq(r, 'Location')), K('From transfers', cnt(r, 'Reason', /transfer/i)), K('From separations', cnt(r, 'Reason', /separation/i))], c: r => [bars(r, 'By category', 'Category'), bars(r, 'By location', 'Location')] },
      rejoined: { s: 'Former employees who have come back, with their previous record.', k: r => [K('Rejoined employees', r.length), K('Locations', uniq(r, 'Location')), K('Reasons', uniq(r, 'Reason'))], c: r => [bars(r, 'By reason', 'Reason'), bars(r, 'By location', 'Location')] },
      clearance: { s: 'Progress of clearance for every separation.', k: r => [K('Separations', r.length), K('Items to clear', sum(r, 'Items')), K('Resolved', sum(r, 'Resolved')), K('Cleared', pct(sum(r, 'Resolved'), sum(r, 'Items'))), alert('Exceptions', sum(r, 'Exceptions'))], c: r => [bars(r, 'By clearance status', 'Status'), bars(r, 'By separation type', 'Type')], tot: ['Items', 'Resolved', 'Exceptions'] },
      assets: { s: 'Items currently issued to employees.', k: r => [K('Items issued', r.length), K('Employees', uniq(r, 'Employee')), K('Categories', uniq(r, 'Category')), K('Types', uniq(r, 'Type'))], c: r => [bars(r, 'By category', 'Category'), bars(r, 'By type', 'Type')] },
    },
    asset: {
      register: { s: 'Every IT asset with its location, custodian, stage, cost and warranty.', k: r => [K('Assets', r.length), K('Asset types', uniq(r, 'Type')), K('Locations', uniq(r, 'Location')), K('Total cost (LKR)', sum(r, 'Cost')), warn('Warranty expired', cnt(r, 'Warranty', /expired/i))], c: r => [bars(r, 'By asset type', 'Type'), bars(r, 'By lifecycle stage', 'Stage'), bars(r, 'By location', 'Location')], tot: ['Cost'], o: 'landscape' },
      assign: { s: 'Assets issued to employees, and when they came back.', k: r => [K('Assignments', r.length), K('Currently issued', cnt(r, 'State', /issued/i)), K('Returned', r.filter(x => x.Returned).length), K('Employees', uniq(r, 'Employee'))], c: r => [bars(r, 'By state', 'State')] },
      transfer: { s: 'Asset movements between locations with sender and receiver.', k: r => [K('Transfers', r.length), warn('In transit', cnt(r, 'Status', /transit/i)), K('Completed', cnt(r, 'Status', /complete|received|confirmed/i)), K('Assets moved', uniq(r, 'Asset'))], c: r => [bars(r, 'By status', 'Status'), bars(r, 'By transfer type', 'Type')], o: 'landscape' },
      repair: { s: 'Internal and supplier repair jobs and what they cost.', k: r => [K('Repair jobs', r.length), K('Internal', cnt(r, 'Kind', /internal/i)), K('Supplier', cnt(r, 'Kind', /supplier/i)), K('Assets repaired', uniq(r, 'Asset')), K('Total cost (LKR)', sum(r, 'Cost'))], c: r => [bars(r, 'By outcome', 'Outcome'), bars(r, 'By kind', 'Kind')], tot: ['Cost'] },
      warrantyClaims: { s: 'Claims raised against supplier warranties.', k: r => [K('Claims', r.length), K('Suppliers', uniq(r, 'Supplier')), K('Assets', uniq(r, 'Asset'))], c: r => [bars(r, 'By status', 'Status'), bars(r, 'By supplier', 'Supplier')] },
      stx: { s: 'Differences found during asset stocktakes.', k: r => [K('Exceptions', r.length), warn('Still open', r.filter(x => !/resolved|closed/i.test(x.Status)).length), K('Resolved', cnt(r, 'Status', /resolved|closed/i))], c: r => [bars(r, 'By type', 'Type'), bars(r, 'By status', 'Status')] },
      warrantyExp: { s: 'Asset warranties in order of expiry.', k: r => [K('Assets with warranty', r.length), alert('Expired', cnt(r, 'State', /expired/i)), warn('Expiring soon', cnt(r, 'State', /expiring|soon/i)), K('In warranty', cnt(r, 'State', /^in warranty|valid|active/i))], c: r => [bars(r, 'By warranty state', 'State'), bars(r, 'By location', 'Location')] },
      maint: { s: 'Preventive maintenance work orders still to be done.', k: r => [K('Work orders due', r.length), alert('Overdue', cnt(r, 'Overdue', /yes/i)), K('Assets', uniq(r, 'Asset'))], c: r => [bars(r, 'By activity', 'Activity')] },
      loss: { s: 'Assets reported lost, stolen or damaged.', k: r => [alert('Cases', r.length), K('Assets', uniq(r, 'Asset')), K('Types', uniq(r, 'Type'))], c: r => [bars(r, 'By type', 'Type'), bars(r, 'By status', 'Status')] },
      disposal: { s: 'Disposal and write-off requests with data destruction evidence.', k: r => [K('Requests', r.length), K('Completed', r.filter(x => x.Completed).length), alert('Data destruction pending', cnt(r, 'Data destruction', /pending/i))], c: r => [bars(r, 'By method', 'Method'), bars(r, 'By status', 'Status')] },
      lifecycle: { s: 'Every stage change of every asset, in date order.', k: r => [K('Lifecycle events', r.length), K('Assets', uniq(r, 'Asset')), K('Recorded by', uniq(r, 'By'))], c: r => [bars(r, 'Moved to stage', 'To')], o: 'landscape' },
    },
    hd: {
      register: { s: 'All tickets you may see.', k: r => [K('Tickets', r.length), warn('Open', r.filter(x => !x.Resolved).length), K('Resolved', r.filter(x => x.Resolved).length), K('Locations', uniq(r, 'Location')), K('Technicians', uniq(r, 'Technician'))], c: r => [bars(r, 'By priority', 'Priority'), bars(r, 'By category', 'Category'), bars(r, 'By status', 'Status'), bars(r, 'By location', 'Location')], o: 'landscape' },
      aging: { s: 'Open tickets, oldest first.', k: r => { const a = r.map(x => n(x['Age (h)'])); return [K('Open tickets', r.length), alert('SLA breached', cnt(r, 'SLA', /breach/i)), warn('Over 7 days', cnt(r, 'Bucket', /> 7/)), K('Average age', r.length ? Math.round(a.reduce((x, y) => x + y, 0) / r.length) + ' h' : null)]; }, c: r => [bars(r, 'By age', 'Bucket'), bars(r, 'By SLA state', 'SLA')] },
      sla: { s: 'Tickets within and outside their service levels, by priority.', k: r => [K('Tickets', sum(r, 'Tickets')), K('Resolved', sum(r, 'Resolved')), K('SLA met', pct(sum(r, 'Within SLA'), sum(r, 'Resolved'))), alert('Breached', sum(r, 'Breached')), K('Response met', sum(r, 'Response met'))], c: r => [bars(r, 'Tickets by priority', 'Priority', 'Tickets'), bars(r, 'Breached by priority', 'Priority', 'Breached')], tot: ['Tickets', 'Resolved', 'Within SLA', 'Breached', 'Response met'] },
      workload: { s: 'Open, breached and resolved tickets for each technician.', k: r => [K('Technicians', r.length), K('Open tickets', sum(r, 'Open')), alert('Breached open', sum(r, 'Breached open')), K('Resolved', sum(r, 'Resolved')), K('Repair jobs', sum(r, 'Repair jobs'))], c: r => [bars(r, 'Open tickets by technician', 'Technician', 'Open'), bars(r, 'Resolved by technician', 'Technician', 'Resolved')], tot: ['Open', 'Breached open', 'Resolved', 'Repair jobs'] },
      location: { s: 'Where incidents happen and what kind they are.', k: r => [K('Locations affected', r.length), K('Incidents', sum(r, 'Incidents')), warn('Open', sum(r, 'Open')), alert('P1 / P2', sum(r, 'P1/P2')), K('Hardware', sum(r, 'Hardware')), K('System', sum(r, 'System'))], c: r => [bars(r, 'Incidents by location', 'Location', 'Incidents'), bars(r, 'Open by location', 'Location', 'Open')], tot: ['Incidents', 'Open', 'P1/P2', 'Hardware', 'System'] },
      system: { s: 'Incidents for each application or system.', k: r => [K('Systems affected', r.length), K('Incidents', sum(r, 'Incidents')), warn('Open', sum(r, 'Open'))], c: r => [bars(r, 'Incidents by system', 'System', 'Incidents')], tot: ['Incidents', 'Open'] },
      hardware: { s: 'Failures by asset type and how they were handled.', k: r => [K('Asset types', r.length), K('Incidents', sum(r, 'Incidents')), K('Assets affected', sum(r, 'Distinct assets')), K('Sent to IT', sum(r, 'Sent to IT')), K('Supplier repairs', sum(r, 'Supplier repairs'))], c: r => [bars(r, 'Incidents by asset type', 'Asset type', 'Incidents')], tot: ['Incidents', 'Distinct assets', 'Sent to IT', 'Supplier repairs'] },
      suppPerf: { s: 'Supplier repair jobs and turnaround against what was agreed.', k: r => [K('Suppliers', r.filter(x => x.Jobs).length), K('Jobs', sum(r, 'Jobs')), K('Completed', sum(r, 'Completed'))], c: r => [bars(r, 'Jobs by supplier', 'Supplier', 'Jobs')], tot: ['Jobs', 'Completed'] },
      suppCost: { s: 'Estimated and actual supplier repair costs.', k: r => [K('Suppliers', r.filter(x => x.Jobs).length), K('Jobs', sum(r, 'Jobs')), K('Estimated (LKR)', sum(r, 'Estimated (LKR)')), K('Actual (LKR)', sum(r, 'Actual (LKR)')), K('Warranty jobs', sum(r, 'Warranty jobs'))], c: r => [bars(r, 'Actual cost by supplier', 'Supplier', 'Actual (LKR)')], tot: ['Jobs', 'Estimated (LKR)', 'Actual (LKR)', 'Warranty jobs'] },
      transit: { s: 'Items on their way between stores, IT and suppliers.', k: r => [warn('Items in transit', r.length), alert('Past expected arrival', r.filter(x => x.Expected && x.Expected < today()).length)], c: r => [bars(r, 'By direction', 'Direction'), bars(r, 'By transport', 'Transport')], o: 'landscape' },
      custody: { s: 'Who held each item, and when it changed hands.', k: r => [K('Custody events', r.length), K('Assets', uniq(r, 'Asset')), K('Tickets', uniq(r, 'Ticket'))], c: r => [bars(r, 'By event', 'Event')], o: 'landscape' },
      jobcard: { s: 'Whether tickets that need a job card have one.', k: r => [K('Tickets needing a job card', r.length), alert('Missing', cnt(r, 'Job card', /missing/i)), K('Uploaded', r.filter(x => !/missing/i.test(x['Job card'])).length), K('Compliance', pct(r.filter(x => !/missing/i.test(x['Job card'])).length, r.length))], c: r => [bars(r, 'By verification', 'Verification'), bars(r, 'By store', 'Store')] },
      outletPend: { s: 'Items back at stores waiting for the store to confirm.', k: r => { const w = r.map(x => n(x['Waiting (h)'])); return [warn('Confirmations pending', r.length), K('Stores', uniq(r, 'Store')), K('Longest wait', r.length ? Math.max(...w) + ' h' : null)]; }, c: r => [bars(r, 'By store', 'Store')] },
      reopened: { s: 'Tickets that came back after being resolved.', k: r => [warn('Reopened tickets', r.length), K('Times reopened', sum(r, 'Reopened')), K('Technicians', uniq(r, 'Technician'))], c: r => [bars(r, 'By technician', 'Technician')], tot: ['Reopened'] },
      recurring: { s: 'The same issue happening again.', k: r => [K('Patterns', r.length), K('Incidents', sum(r, 'Incidents')), warn('Without a problem record', r.filter(x => !x.Problem).length)], c: r => [bars(r, 'Incidents by pattern', 'Pattern', 'Incidents')], tot: ['Incidents'] },
      problems: { s: 'Root-cause records and the incidents behind them.', k: r => [K('Problems', r.length), K('Linked incidents', sum(r, 'Incidents')), K('Owners', uniq(r, 'Owner'))], c: r => [bars(r, 'By status', 'Status')], tot: ['Incidents'], o: 'landscape' },
      kbUsage: { s: 'How often knowledge articles are used, and whether they help.', k: r => [K('Articles', r.length), K('Times used', sum(r, 'Used')), K('Found helpful', sum(r, 'Helpful')), warn('Not helpful', sum(r, 'Not helpful'))], c: r => [bars(r, 'Most used', 'Title', 'Used'), bars(r, 'By status', 'Status')], tot: ['Used', 'Helpful', 'Not helpful'] },
    },
  };
  const GROUPS = {
    emp: { route: 'reports', page: 'Reports', cat: 'Employee Lifecycle', def: 'headcount', list: () => Object.keys(REPORTS).map(k => [k, REPORTS[k].l, REPORTS[k].run]) },
    asset: { route: 'as-reports', page: 'Asset reports', cat: 'Asset Management', def: 'register', list: () => Object.keys(AREP).map(k => [k, AREP[k][0], AREP[k][1]]) },
    hd: { route: 'hd-reports', page: 'Helpdesk reports', cat: 'IT Helpdesk', def: 'register', list: () => Object.keys(HREP).map(k => [k, HREP[k][0], HREP[k][1]]) },
  };
  function scopeText() {
    try {
      if (locFilterOn()) return nm('locations', LOCF.loc);
      const s = scopeOf(CU.id);
      return s.all ? 'All locations' : s.locations.size + ' location' + (s.locations.size === 1 ? '' : 's') + ' in your scope';
    } catch (e) { return ''; }
  }
  /** One report of a group, as a report document. */
  function buildDoc(group, k) {
    const g = GROUPS[group], item = g.list().find(x => x[0] === k), rep = STD[group][k] || {};
    let rows = [], failure = '';
    try { rows = item[2]() || []; } catch (e) { failure = e.message; }
    const cols = rows.length ? Object.keys(rows[0]).map(c => ({ k: c, l: c, wrap: /^(title|description|details|root cause|tickets|reason|pattern)$/i.test(c), total: (rep.tot || []).includes(c) ? 'sum' : undefined, type: MONEY.test(c) ? 'money' : undefined })) : [];
    const safe = f => { try { return f ? f(rows) : []; } catch (e) { return []; } };
    const kpis = safe(rep.k); if (!kpis.length) kpis.push(K('Records', rows.length));
    const charts = rows.length ? safe(rep.c).filter(b => b.rows.length > 1 || (b.rows.length && rep.c.length === 1)) : [];
    return {
      key: group + ':' + k, category: g.cat, title: item[1], subtitle: rep.s, orientation: rep.o, fileName: 'SPAR ' + item[1],
      meta: [['Scope', scopeText()], ['Report date', SparReport.fmtDate(today())]],
      kpis, sections: charts.concat({ type: 'table', title: 'Details', cols, rows, empty: failure || 'No data in your scope.' }),
    };
  }
  function view(group) {
    const g = GROUPS[group], items = g.list(), k = ROUTE.p.r && items.some(x => x[0] === ROUTE.p.r) ? ROUTE.p.r : g.def;
    const doc = buildDoc(group, k), body = SparReport.html(doc);
    const pick = `<select class="inp" data-nosearch style="width:auto;max-width:320px" aria-label="Choose report" onchange="go('${g.route}',{r:this.value})">${items.map(x => `<option value="${esc(x[0])}" ${x[0] === k ? 'selected' : ''}>${esc(x[1])}</option>`).join('')}</select>`;
    return pageHead(g.page, 'Filtered to the records you can access. Export any report as PDF, Excel or CSV.', pick + SparReport.actions(doc.key)) + body;
  }
  VIEWS.reports = () => view('emp');
  VIEWS['as-reports'] = () => view('asset');
  VIEWS['hd-reports'] = () => view('hd');

  /* ---------------------------------------------------------------- Invoice Reports */
  const NOT_MONEY = /Invoices|Days|days|%|→|review|acknowledgement|Payment$|^Payments$|^By |^On time$|^Late$|^Budgets$|^Version$|^No reference$/;
  const COUNTS = /^(Invoices|Invoices with VAT|Payments|By cheque|By transfer \/ bank|No reference|On time|Late|Budgets)$/;
  const INV_KPI = ['Total', 'Total (LKR)', 'Grand total', 'Sub total', 'Allocated', 'Allocation', 'Committed', 'Actual', 'Remaining', 'Balance', 'Taxable value', 'VAT', 'Tax', 'Total tax', 'Paid', 'Paid (LKR)', 'Amount paid', 'Outstanding', 'Invoices', 'Payments', 'On time', 'Late'];
  /** The 24 invoice, approval, tax, budget and audit reports have many shapes: the summary is worked out from the columns each one has. */
  window.SPAR_INVOICE_DOC = function (r, label, group, rows, meta, note) {
    const keys = rows.length ? Object.keys(rows[0]) : [];
    const isNum = k => rows.some(o => typeof o[k] === 'number') && rows.every(o => typeof o[k] === 'number' || o[k] === '' || o[k] == null);
    const cols = keys.map(k => { const numeric = isNum(k), money = numeric && !NOT_MONEY.test(k); return { k, l: k, type: money ? 'money' : numeric ? (/%/.test(k) ? 'pct' : 'num') : undefined, total: money || COUNTS.test(k) ? 'sum' : undefined, wrap: /comment|note|budgets|reason/i.test(k) }; });
    const sumOf = k => Math.round(sum(rows, k) * 100) / 100;
    const kpis = [K('Records', rows.length)].concat(INV_KPI.filter(k => keys.includes(k) && isNum(k)).slice(0, 5).map(k => K(COUNTS.test(k) ? k : k + (/LKR/.test(k) ? '' : ' (LKR)'), sumOf(k), '', /^Outstanding|^Late/.test(k) && sumOf(k) ? 'warn' : '')));
    if (keys.includes('Days overdue')) kpis.push(alert('Overdue', rows.filter(o => n(o['Days overdue']) > 0).length));
    const value = INV_KPI.find(k => keys.includes(k) && isNum(k)), head = keys.find(k => !isNum(k));
    const charts = [];
    if (rows.length > 1 && rows.length <= 40 && value && head && !/register no/i.test(head)) charts.push(bars(rows, value + ' by ' + head.toLowerCase(), head, value));
    ['Stage', 'Status', 'Department', 'Supplier', 'Action'].filter(k => keys.includes(k) && k !== head).slice(0, 2).forEach(k => { if (rows.length > 1) charts.push(bars(rows, 'By ' + k.toLowerCase(), k)); });
    return { key: 'inv:' + r, category: 'Invoice Management · ' + group, title: label, subtitle: note, fileName: 'SPAR ' + label, meta,
      kpis, sections: charts.filter(b => b.rows.length > 1).concat({ type: 'table', title: 'Details', cols, rows, empty: 'No data for this period.' }), orientation: keys.length > 6 ? 'landscape' : undefined };
  };

  /* ---------------------------------------------------------------- every other list and screen */
  const moduleLabel = () => (MODULES.find(m => m.k === ROUTE.m) || {}).l || 'Report';
  const groupLabel = () => (MODULES.find(m => m.k === ROUTE.m) || {}).g || '';
  const scopeMeta = () => [['Scope', scopeText()], ['Report date', SparReport.fmtDate(today())]];
  const tableTitle = el => { const p = el.closest('.panel'), h = p && p.querySelector('h3'), c = h && h.cloneNode(true); if (c) c.querySelectorAll('button,.badge,.small').forEach(x => x.remove()); const t = c ? c.textContent.trim() : ''; return t || moduleLabel(); };
  const tableDoc = (el, title) => SparReport.fromTable(el, { key: 'table', category: groupLabel(), title: tableTitle(el) === moduleLabel() && title ? title : tableTitle(el), fileName: 'SPAR ' + (title || tableTitle(el)), meta: scopeMeta() });
  /** Every list's Excel button and a new PDF button beside it. */
  exportTableXlsx = function (tid, title) { const el = document.getElementById(tid); if (el) return SparReport.run(tableDoc(el, title), 'xlsx'); };
  window.SPAR_TABLE_PDF = function (tid) { const el = document.getElementById(tid); if (el) return SparReport.run(tableDoc(el), 'pdf'); };
  exportRowsXlsx = function (name, rows) {
    if (!rows.length) { toast('There is nothing to export.', 'warn'); return; }
    return SparReport.run({ key: 'rows', category: groupLabel(), title: name, fileName: 'SPAR ' + name, meta: scopeMeta(), sections: [{ type: 'table', cols: Object.keys(rows[0]).map(k => ({ k, l: k })), rows }] }, 'xlsx');
  };
  const baseTable = table;
  table = function () {
    return String(baseTable.apply(this, arguments)).replace(/<button class="btn sm" onclick="exportTableXlsx\('([^']+)',/, '<button class="btn sm" onclick="SPAR_TABLE_PDF(\'$1\')" title="Print these rows or save them as PDF">PDF</button>$&');
  };
  /** A standard file can come back through Excel import: its title block is skipped and the headings are found as before. */
  const baseRead = readXlsx;
  readXlsx = async function () {
    const sheets = await baseRead.apply(this, arguments);
    (sheets || []).forEach(s => {
      const filled = r => (r || []).filter(v => v !== '' && v != null).length, rows = s.rows || [];
      const gen = rows.slice(0, 14).findIndex(r => filled(r) === 1 && /^generated /i.test(String((r || []).find(v => v !== '' && v != null))));
      if (gen < 0) return;
      const head = rows.findIndex((r, i) => i > gen && filled(r) >= 2);
      if (head > 0) s.rows = rows.slice(head);
    });
    return sheets;
  };
  /** Report button on working screens: what is on screen, with its current tab and filters. */
  const SKIP = new Set(['reports', 'as-reports', 'hd-reports', 'hd-analytics', 'report-builder', 'inv-reports', 'hd-report', 'myprofile', 'help', 'about', 'mobile-app', 'hd-guides', 'appearance', 'branding']);
  const screenRoot = () => document.getElementById('content');
  window.SPAR_ELEMENT_REPORT = function (root, format, opts) { return SparReport.run(SparReport.fromElement(root, Object.assign({ key: 'screen', category: groupLabel(), meta: scopeMeta() }, opts)), format); };
  SparReport.config({
    pageReport: format => {
      const root = screenRoot(), h1 = root && root.querySelector('.page-h h1'); if (!root) return;
      const title = h1 ? h1.textContent.trim() : moduleLabel();
      const doc = SparReport.fromElement(root, { key: 'screen', category: groupLabel(), title, fileName: 'SPAR ' + title, meta: scopeMeta() });
      if (!doc.sections.length && !doc.kpis.length) { toast('There is nothing on this screen to report.', 'warn'); return; }
      return SparReport.run(doc, format);
    },
  });
  const baseRender = render;
  render = function () {
    const out = baseRender.apply(this, arguments);
    try {
      const m = MODULES.find(x => x.k === ROUTE.m), root = screenRoot(), head = root && root.querySelector('.page-h');
      if (m && head && !SKIP.has(m.k) && (m.g !== 'Administration' || m.k === 'audit') && !head.querySelector('.sr-menu') && root.querySelector('table.t, .cards .card .n')) {
        let box = head.querySelector('.actions'); if (!box) { box = document.createElement('div'); box.className = 'actions'; head.appendChild(box); }
        box.insertAdjacentHTML('beforeend', SparReport.pageMenu());
      }
    } catch (e) { /* the screen itself must still work */ }
    return out;
  };
  window.SPAR_REPORT_STD = { buildDoc, STD, GROUPS, SKIP };
})();
