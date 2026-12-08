/* =====================================================================
   SPAR Lifecycle – Budget control (replaces the Excel budget sheets)
     Annual department, monthly repair, annual maintenance, annual
     operational, cost centre and project budgets per financial year;
     Draft → Department review → Management approval → Finance approval
     → Active; revisions are new versions (the old one is kept as
     superseded); monthly allocation, commitment, actual spend, balance
     and variance; thresholds (green / amber / red) and the overrun
     policy (allow with justification, higher approval, block) used by
     the invoice approvals; budget dashboard; paste from Excel.
   Calculation: budgetChecks() below and Data/BudgetCalc.cs on the server
   use the same rules – Department-approved invoices are committed,
   Finance-approved invoices are committed spend, paid invoices are
   actual spend. Server rules: AccessRules.BudgetRule, RecordStore.BudgetError,
   ScopeFilter (budgets), NotificationService (threshold alerts).
   ===================================================================== */
'use strict';
(function () {
  const X = window.SPARX;
  const list = k => (DB[k] || (DB[k] = []));
  const num = v => Number(v) || 0;
  const r2 = v => Math.round(num(v) * 100) / 100;
  const money = v => num(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur == null ? '' : cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  const usersWith = perm => DB.users.filter(u => u.status === 'ACTIVE' && hasPermission(perm, u.id)).map(u => u.id);
  const card = (n, l, tone) => `<div class="card ${tone || ''}" style="cursor:default"><div class="n">${n}</div><div class="l">${l}</div></div>`;

  const TYPES = { ANNUAL_DEPT: 'Annual department budget', MONTHLY_REPAIR: 'Monthly repair budget', ANNUAL_MAINT: 'Annual maintenance budget', ANNUAL_OPEX: 'Annual operational budget', COST_CENTRE: 'Cost centre budget', PROJECT: 'Project budget' };
  const TYPE_CATS = { MONTHLY_REPAIR: ['REPAIR', 'SERVICE'], ANNUAL_MAINT: ['MAINT'], ANNUAL_OPEX: ['OPEX', 'UTILITY', 'RENTAL'] };
  const ST = { DRAFT: ['Draft', ''], DEPT_REVIEW: ['Department review', 'amber'], MGMT_APPROVAL: ['Management approval', 'amber'], FIN_APPROVAL: ['Finance approval', 'amber'], ACTIVE: ['Active', 'green'],
    RETURNED: ['Returned for changes', 'red'], REJECTED: ['Rejected', 'red'], SUPERSEDED: ['Superseded by a new version', ''], CLOSED: ['Closed', ''], CANCELLED: ['Cancelled', ''] };
  const POLICY = { ALLOW: 'Allow with justification', HIGHER_APPROVAL: 'Needs Budget Controller approval', BLOCK: 'Block approval' };
  const LEVEL = { GREEN: ['Within budget', 'green'], AMBER: ['Above threshold', 'amber'], RED: ['Budget exceeded', 'red'], NONE: ['No budget', ''] };
  const COMMITTED = ['FIN_ACK', 'DOCS_REQUESTED', 'FIN_REVIEW', 'INFO_REQUESTED', 'ON_HOLD', 'BUDGET_APPROVAL', 'PAYMENT'], ACTUAL = ['PAID', 'ARCHIVED'];

  /* ---------------------------------------------------------------- settings and financial year */
  const settings = () => Object.assign({ fyStartMonth: 4, basis: 'TOTAL', thresholdPct: 80, overrunPolicy: 'HIGHER_APPROVAL', noBudgetPolicy: 'ALLOW' }, DB.settings.budgetSettings || {});
  const ymOf = d => [+String(d || '').slice(0, 4), +String(d || '').slice(5, 7)];
  const fyOf = (d, st) => { const [y, m] = ymOf(d); if (!y) return 0; st = st || settings().fyStartMonth; return st <= 1 ? y : m >= st ? y + 1 : y; };
  const mIdx = (d, st) => { const [, m] = ymOf(d); st = Math.max(1, st || settings().fyStartMonth); return ((m - st) % 12 + 12) % 12; };
  const fyLabel = y => { const st = settings().fyStartMonth; return st <= 1 ? 'FY' + y : `FY${String(y).slice(2)} (${monthName(st)} ${y - 1} – ${monthName((st + 10) % 12 + 1)} ${y})`; };
  const monthName = m => new Date(2000, m - 1, 1).toLocaleDateString('en-GB', { month: 'short' });
  const fyMonths = y => { const st = settings().fyStartMonth; return Array.from({ length: 12 }, (_, i) => { const m = (st - 1 + i) % 12 + 1, yr = st <= 1 ? y : m >= st ? y - 1 : y; return { i, m, y: yr, label: monthName(m) + ' ' + String(yr).slice(2), key: `${yr}-${String(m).padStart(2, '0')}` }; }); };
  const currentFy = () => fyOf(today());

  /* ---------------------------------------------------------------- calculation (same as Data/BudgetCalc.cs) */
  const rateOf = inv => num(inv.exchangeRate) > 0 ? num(inv.exchangeRate) : 1;
  const amountOf = (inv, net) => r2((net ? num(inv.grandTotal) - num(inv.vatAmount) : num(inv.grandTotal)) * rateOf(inv));
  const matches = (b, inv, s) => b.fiscalYear === fyOf(inv.invoiceDate, s.fyStartMonth) && (b.costCentreId ? inv.costCentreId === b.costCentreId : inv.departmentId === b.departmentId) && (!(b.categoryIds || []).length || b.categoryIds.includes(inv.categoryId));
  /** Open budget commitments of approved requests on this budget (spar-reqtypes.js; same as BudgetCalc.RequestCommitted). */
  const reqCommits = b => list('budgetCommitments').filter(x => x.budgetId === b.id && x.status === 'OPEN').map(x => ({ amount: num(x.amount), date: x.date, formNo: x.sourceNo }));
  /** Budget position for an invoice (new or existing): one entry per applicable active budget. */
  function budgetChecks(inv) {
    const s = settings(), net = s.basis === 'NET', idx = mIdx(inv.invoiceDate, s.fyStartMonth), amount = amountOf(inv, net);
    return list('budgets').filter(b => b.status === 'ACTIVE' && inv.invoiceDate && matches(b, inv, s)).map(b => {
      const monthly = b.type === 'MONTHLY_REPAIR', alloc = monthly ? num((b.months || [])[idx]) : num(b.amount);
      let committed = 0, utilized = 0;
      list('invoices').forEach(x => {
        if (x.id === inv.id || !matches(b, x, s) || (monthly && mIdx(x.invoiceDate, s.fyStartMonth) !== idx)) return;
        if (COMMITTED.includes(x.stage)) committed += amountOf(x, net); else if (ACTUAL.includes(x.stage)) utilized += amountOf(x, net);
      });
      reqCommits(b).forEach(c => { if (!monthly || mIdx(c.date, s.fyStartMonth) === idx) committed += c.amount; });
      const pct = alloc > 0 ? (committed + utilized + amount) / alloc * 100 : amount > 0 ? 999 : 0, thr = num(b.thresholdPct) || s.thresholdPct;
      const level = committed + utilized + amount > alloc + 0.005 ? 'RED' : pct >= thr ? 'AMBER' : 'GREEN';
      return { budgetId: b.id, name: b.name, budgetNo: b.budgetNo, monthly, month: monthly ? fyMonths(b.fiscalYear)[idx].label : '', allocated: r2(alloc), committed: r2(committed), utilized: r2(utilized), amount, pct: Math.round(pct * 10) / 10, threshold: thr, level, policy: b.overrunPolicy || s.overrunPolicy };
    });
  }
  const worst = checks => !checks.length ? 'NONE' : checks.some(c => c.level === 'RED') ? 'RED' : checks.some(c => c.level === 'AMBER') ? 'AMBER' : 'GREEN';
  const strictestRed = checks => { const p = checks.filter(c => c.level === 'RED').map(c => c.policy); return !p.length ? null : p.includes('BLOCK') ? 'BLOCK' : p.includes('HIGHER_APPROVAL') ? 'HIGHER_APPROVAL' : 'ALLOW'; };
  /** Usage of a budget per month of its financial year: committed and actual (all invoices that count against it). */
  function usage(b) {
    const s = settings(), net = s.basis === 'NET', m = Array.from({ length: 12 }, () => ({ committed: 0, actual: 0, invoices: [] }));
    list('invoices').forEach(x => {
      if (!matches(b, x, s)) return; const k = COMMITTED.includes(x.stage) ? 'committed' : ACTUAL.includes(x.stage) ? 'actual' : ''; if (!k) return;
      const i = mIdx(x.invoiceDate, s.fyStartMonth), v = amountOf(x, net); m[i][k] += v; m[i].invoices.push(x);
    });
    reqCommits(b).forEach(c => { const i = mIdx(c.date, s.fyStartMonth); m[i].committed += c.amount; (m[i].requests = m[i].requests || []).push(c.formNo); });
    const allocM = b.type === 'MONTHLY_REPAIR' || (b.months || []).some(v => num(v)) ? (b.months || []).map(num) : Array(12).fill(num(b.amount) / 12);
    const allocated = b.type === 'MONTHLY_REPAIR' ? allocM.reduce((n, v) => n + v, 0) : num(b.amount);
    const committed = m.reduce((n, x) => n + x.committed, 0), actual = m.reduce((n, x) => n + x.actual, 0);
    return { months: m.map((x, i) => Object.assign(x, { allocated: allocM[i] || 0 })), allocated, committed: r2(committed), actual: r2(actual), remaining: r2(allocated - committed - actual), pct: allocated > 0 ? Math.round((committed + actual) / allocated * 1000) / 10 : 0 };
  }
  const levelOf = (b, pct) => pct > 100 ? 'RED' : pct >= (num(b.thresholdPct) || settings().thresholdPct) ? 'AMBER' : 'GREEN';
  const levelBadge = l => badge(...(LEVEL[l] || LEVEL.NONE));
  const bar = (pct, level) => `<div role="img" aria-label="${Math.min(999, pct)}% used" style="background:var(--line);border-radius:4px;height:10px;overflow:hidden;margin:4px 0"><div style="height:100%;width:${Math.min(100, pct)}%;background:${level === 'RED' ? 'var(--red)' : level === 'AMBER' ? 'var(--amber)' : 'var(--green)'};border-radius:0 4px 4px 0"></div></div>`;

  /** The budget widget shown when an invoice is registered and approved. */
  function widget(inv, opts) {
    opts = opts || {};
    if (!inv.departmentId || !inv.invoiceDate || !inv.categoryId) return '<p class="small muted" style="margin:0">Choose the department, category and invoice date to see the budget.</p>';
    const checks = budgetChecks(inv), s = settings();
    if (!checks.length) return `<div class="alert ${s.noBudgetPolicy === 'BLOCK' ? 'err' : 'info'}" style="margin:0">No active budget for ${esc(nm('departments', inv.departmentId))}${inv.costCentreId ? ' / ' + esc(nm('costCentres', inv.costCentreId)) : ''} and this category in ${esc(fyLabel(fyOf(inv.invoiceDate)))}.${s.noBudgetPolicy === 'BLOCK' ? ' Approval is not possible until a budget is approved.' : ''}</div>`;
    return checks.map(c => {
      const avail = r2(c.allocated - c.committed - c.utilized), after = r2(avail - c.amount);
      const row = (l, v, b) => `<tr><td>${l}</td><td style="text-align:right">${b ? '<b>' : ''}Rs. ${money(v)}${b ? '</b>' : ''}</td></tr>`;
      return `<div style="border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin-bottom:6px"><div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap"><b>${esc(c.name)}</b>${levelBadge(c.level)}</div>
        <div class="small muted">${esc(c.budgetNo || '')}${c.monthly ? ' · ' + esc(c.month) : ''} · threshold ${c.threshold}% · policy: ${esc(POLICY[c.policy] || c.policy)}</div>${bar(c.pct, c.level)}
        <table class="small" style="width:100%;border-collapse:collapse">${row(c.monthly ? 'Monthly budget' : 'Annual budget', c.allocated)}${row('Consumed (paid)', c.utilized)}${row('Committed (approved, not paid)', c.committed)}${row('Available', avail)}${row('This invoice', c.amount)}${row('Remaining after approval', after, 1)}</table>
        <div class="small" style="margin-top:2px">${c.pct}% used after this invoice${c.level === 'RED' ? ` – <b>exceeds the budget by Rs. ${money(-after)}</b>` : ''}</div></div>`;
    }).join('') + (opts.note ? `<p class="small muted" style="margin:0">${opts.note}</p>` : '');
  }

  /* ---------------------------------------------------------------- data upgrade */
  const baseMigrate = migrateAll;
  migrateAll = function (d) {
    d = baseMigrate(d);
    if (!Array.isArray(d.budgets)) d.budgets = [];
    d.settings.budgetSettings = Object.assign({ fyStartMonth: 4, basis: 'TOTAL', thresholdPct: 80, overrunPolicy: 'HIGHER_APPROVAL', noBudgetPolicy: 'ALLOW' }, d.settings.budgetSettings || {});
    return d;
  };
  MODULES.push(
    { k: 'budgets', l: 'Budgets', i: 'chart', p: ['INV_BUDGET_MANAGE', 'BUDGET_MGMT_APPROVE', 'INV_FIN_APPROVE', 'INV_VIEW_ALL', 'INV_DEPT_APPROVE', 'INV_VIEW_DEPT'], g: 'Finance' },
    { k: 'budget', l: 'Budget', i: 'chart', p: ['INV_BUDGET_MANAGE', 'BUDGET_MGMT_APPROVE', 'INV_FIN_APPROVE', 'INV_VIEW_ALL', 'INV_DEPT_APPROVE', 'INV_VIEW_DEPT'], g: 'Finance', nav: false },
  );
  sortModules();
  window.SPAR_EXTRA_EVENTS = (window.SPAR_EXTRA_EVENTS || []).concat([['BUDGET_APPROVAL', 'Budget waiting for approval'], ['BUDGET_DECISION', 'Budget approved / returned / rejected'], ['BUDGET_THRESHOLD', 'Budget threshold reached'], ['BUDGET_EXCEEDED', 'Budget exceeded']]);

  /* ---------------------------------------------------------------- budget list, dashboard, monthly repair */
  const nextNo = () => { const y = today().slice(0, 4), k = 'BUD-' + y; DB.settings.counters = DB.settings.counters || {}; DB.settings.counters[k] = (DB.settings.counters[k] || 0) + 1; return `BUD-${y}-${String(DB.settings.counters[k]).padStart(4, '0')}`; };
  const scopeName = b => b.costCentreId ? nm('costCentres', b.costCentreId) : nm('departments', b.departmentId);
  const catNames = b => (b.categoryIds || []).length ? b.categoryIds.map(c => nm('invoiceCategories', c)).join(', ') : 'All categories';
  const canPrepare = () => hasPermission('INV_BUDGET_MANAGE') || hasPermission('INV_DEPT_APPROVE');
  const myBudgetAction = b => (b.status === 'DEPT_REVIEW' && (b.deptHeadUserId ? b.deptHeadUserId === CU.id : hasPermission('INV_DEPT_APPROVE') || hasPermission('INV_BUDGET_MANAGE'))) ||
    (b.status === 'MGMT_APPROVAL' && hasPermission('BUDGET_MGMT_APPROVE') && b.createdBy !== CU.id) || (b.status === 'FIN_APPROVAL' && hasPermission('INV_FIN_APPROVE') && b.createdBy !== CU.id) ||
    (['DRAFT', 'RETURNED'].includes(b.status) && (b.createdBy === CU.id || hasPermission('INV_BUDGET_MANAGE')));
  VIEWS.budgets = function () {
    const tasks = list('budgets').filter(myBudgetAction);
    const tabs = [['dash', 'Dashboard'], ['list', 'Budgets'], ['repair', 'Monthly repair'], ['approvals', `My budget tasks (${tasks.length})`]].concat(hasPermission('INV_BUDGET_MANAGE') ? [['import', 'Import from Excel']] : []).concat([['settings', 'Settings']]);
    const t = tabs.some(x => x[0] === ROUTE.p.t) ? ROUTE.p.t : 'dash', fy = num(ROUTE.p.fy) || currentFy();
    const fySel = `<select class="inp" style="max-width:260px" aria-label="Financial year" onchange="go('budgets',{t:'${t}',fy:this.value})">${opt([fy - 2, fy - 1, fy, fy + 1].map(y => [y, fyLabel(y)]), fy)}</select>`;
    const head = pageHead('Budgets', 'Annual, monthly repair, maintenance, operational and cost centre budgets – approved in the system and checked automatically against every invoice.', canPrepare() ? `<button class="btn pri" onclick="budEdit()">${ic('plus')}New budget</button>` : '') +
      `<div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${k === t}" onclick="go('budgets',{t:'${k}',fy:${fy}})">${l}</button>`).join('')}</div>`;
    if (t === 'approvals') return head + `<div class="panel">${budTable(tasks, 'Nothing is waiting for you.')}</div>`;
    if (t === 'import') return head + importTab(fy);
    if (t === 'settings') return head + settingsTab();
    if (t === 'list') {
      const st = ROUTE.p.st || '', rows = list('budgets').filter(b => b.fiscalYear === fy && (!st || b.status === st) && (st || !['SUPERSEDED', 'CANCELLED'].includes(b.status)));
      return head + `<div class="panel"><div class="t-tools">${fySel}<select class="inp" style="max-width:220px" aria-label="Status" onchange="go('budgets',{t:'list',fy:${fy},st:this.value})"><option value="">Current budgets</option>${opt(Object.entries(ST).map(([k, v]) => [k, v[0]]), st)}</select></div>${budTable(rows, 'No budgets for this year yet.')}</div>`;
    }
    if (t === 'repair') {
      const rb = list('budgets').filter(b => b.fiscalYear === fy && b.type === 'MONTHLY_REPAIR' && b.status === 'ACTIVE'), ms = fyMonths(fy), curKey = today().slice(0, 7);
      return head + `<div class="panel"><div class="t-tools">${fySel}</div></div>` + (rb.length ? rb.map(b => { const u = usage(b);
        return `<div class="panel"><h3><span>${esc(b.name)} <span class="small muted">${esc(scopeName(b))}</span></span><span><button class="btn sm" onclick="go('budget',{id:'${b.id}'})">Open</button></span></h3>${table([{ h: 'Month', f: r => `<b>${esc(r.label)}</b>${r.key === curKey ? ' ' + badge('current', 'blue') : ''}` },
          { h: 'Allocation', num: 1, f: r => money(u.months[r.i].allocated) }, { h: 'Committed', num: 1, f: r => money(u.months[r.i].committed) }, { h: 'Actual (paid)', num: 1, f: r => money(u.months[r.i].actual) },
          { h: 'Balance', num: 1, f: r => { const v = u.months[r.i].allocated - u.months[r.i].committed - u.months[r.i].actual; return `<span style="color:${v < 0 ? 'var(--red)' : 'inherit'}">${money(v)}</span>`; } },
          { h: 'Variance (allocation − actual)', num: 1, f: r => money(u.months[r.i].allocated - u.months[r.i].actual) },
          { h: 'Used', f: r => { const a = u.months[r.i].allocated, p = a > 0 ? Math.round((u.months[r.i].committed + u.months[r.i].actual) / a * 1000) / 10 : 0; return (p || u.months[r.i].committed || u.months[r.i].actual) ? `${p}% ${levelBadge(levelOf(b, p))}` : '—'; } }], ms, { noTools: 0 })}
          <div class="pb small">Year: allocation ${money(u.allocated)} · committed ${money(u.committed)} · actual ${money(u.actual)} · remaining <b>${money(u.remaining)}</b> (${u.pct}% used)</div></div>`; }).join('') : '<div class="alert info">No active monthly repair budget for this year.</div>');
    }
    // dashboard
    const act = list('budgets').filter(b => b.fiscalYear === fy && b.status === 'ACTIVE'), U = act.map(b => ({ b, u: usage(b) }));
    const annual = U.filter(x => x.b.type !== 'MONTHLY_REPAIR'), repair = U.filter(x => x.b.type === 'MONTHLY_REPAIR'), idx = mIdx(today()), curFy = fy === currentFy();
    const sum = (rows, k) => rows.reduce((n, x) => n + num(x.u[k]), 0);
    const tot = { alloc: sum(U, 'allocated'), committed: sum(U, 'committed'), actual: sum(U, 'actual'), annual: sum(annual, 'allocated'), repair: sum(repair, 'allocated') }; tot.remaining = tot.alloc - tot.committed - tot.actual; tot.pct = tot.alloc ? Math.round((tot.committed + tot.actual) / tot.alloc * 1000) / 10 : 0;
    const monthAlloc = repair.reduce((n, x) => n + num(x.u.months[idx].allocated), 0), monthUsed = repair.reduce((n, x) => n + x.u.months[idx].committed + x.u.months[idx].actual, 0);
    const byDept = {}; U.forEach(x => { const k = scopeName(x.b) + (x.b.type === 'MONTHLY_REPAIR' ? ' – repairs' : ''), o = byDept[k] = byDept[k] || { label: k, alloc: 0, used: 0 }; o.alloc += x.u.allocated; o.used += x.u.committed + x.u.actual; });
    const deptRows = Object.values(byDept).map(o => Object.assign(o, { pct: o.alloc ? Math.round(o.used / o.alloc * 1000) / 10 : 0 })).sort((a, b) => b.pct - a.pct);
    const ccRows = U.filter(x => x.b.costCentreId).map(x => ({ label: nm('costCentres', x.b.costCentreId), alloc: x.u.allocated, used: x.u.committed + x.u.actual, pct: x.u.pct }));
    const trend = fyMonths(fy).map(m => ({ label: m.label, alloc: repair.reduce((n, x) => n + x.u.months[m.i].allocated, 0), actual: U.reduce((n, x) => n + (x.b.type === 'MONTHLY_REPAIR' ? x.u.months[m.i].actual : 0), 0), committed: repair.reduce((n, x) => n + x.u.months[m.i].committed, 0) }));
    const alerts = U.map(x => Object.assign(x, { level: levelOf(x.b, x.u.pct) })).filter(x => x.level !== 'GREEN');
    const pctBars = rows => rows.length ? rows.map(r => { const l = r.pct > 100 ? 'RED' : r.pct >= settings().thresholdPct ? 'AMBER' : 'GREEN'; return `<div title="${esc(r.label)}: Rs. ${money(r.used)} of Rs. ${money(r.alloc)}" style="display:grid;grid-template-columns:minmax(100px,34%) 1fr auto;gap:8px;align-items:center;margin:3px 0"><span class="small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.label)}</span>${bar(r.pct, l)}<span class="small muted" style="min-width:110px;text-align:right">${r.pct}% ${l !== 'GREEN' ? levelBadge(l) : ''}</span></div>`; }).join('') : '<p class="small muted">No data.</p>';
    return head + `<div class="panel"><div class="t-tools">${fySel}<span class="small muted">Basis: ${settings().basis === 'NET' ? 'invoice total without VAT' : 'invoice total including tax'} · committed = approved but not paid · where budgets overlap (e.g. an annual department budget and a repair budget), an invoice counts in each</span></div></div>
      <div class="cards">${card('Rs. ' + money(tot.alloc), `Total budget (annual Rs. ${money(tot.annual)} + repair Rs. ${money(tot.repair)})`)}${card('Rs. ' + money(tot.actual), 'Utilized (paid)')}${card('Rs. ' + money(tot.committed), 'Committed')}${card('Rs. ' + money(tot.remaining), 'Remaining', tot.remaining < 0 ? 'bad' : 'good')}${card(tot.pct + '%', 'Consumption', tot.pct > 100 ? 'bad' : tot.pct >= settings().thresholdPct ? 'warn' : 'good')}
        ${curFy ? card('Rs. ' + money(monthUsed) + ' / ' + money(monthAlloc), 'Repair budget this month', monthAlloc && monthUsed > monthAlloc ? 'bad' : '') : ''}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:12px">
        <div class="panel" style="margin:0"><h3>Department usage</h3><div class="pb">${pctBars(deptRows)}</div></div>
        <div class="panel" style="margin:0"><h3>Cost centre usage</h3><div class="pb">${pctBars(ccRows)}</div></div></div>
      <div class="panel"><h3>Repair budget trend – allocation, committed and actual per month</h3>${table([{ h: 'Month', f: r => esc(r.label) }, { h: 'Allocation', num: 1, f: r => money(r.alloc) }, { h: 'Committed', num: 1, f: r => money(r.committed) }, { h: 'Actual', num: 1, f: r => money(r.actual) },
        { h: 'Variance (allocation − actual)', num: 1, f: r => `<span style="color:${r.alloc - r.actual < 0 ? 'var(--red)' : 'inherit'}">${money(r.alloc - r.actual)}</span>` }, { h: 'Used', f: r => r.alloc ? Math.round((r.actual + r.committed) / r.alloc * 1000) / 10 + '%' : '—' }], trend, { noTools: 1 })}</div>
      <div class="panel"><h3>Budgets above threshold or exceeded</h3>${table([{ h: 'Budget', f: x => `<b>${esc(x.b.name)}</b><div class="small muted">${esc(x.b.budgetNo)} · ${esc(scopeName(x.b))}</div>` }, { h: 'Allocated', num: 1, f: x => money(x.u.allocated) }, { h: 'Committed', num: 1, f: x => money(x.u.committed) }, { h: 'Actual', num: 1, f: x => money(x.u.actual) }, { h: 'Remaining', num: 1, f: x => money(x.u.remaining) }, { h: 'Status', f: x => `${x.u.pct}% ${levelBadge(x.level)}` }], alerts, { noTools: 1, onRow: x => `go('budget',{id:'${x.b.id}'})`, empty: 'All budgets are within their threshold.' })}</div>
      <div class="panel"><h3>All active budgets ${esc(fyLabel(fy))}</h3>${budTable(act, 'No active budgets – create them under New budget or Import from Excel.')}</div>`;
  };
  function budTable(rows, empty) {
    return table([{ h: 'Budget', f: b => `<b>${esc(b.name)}</b><div class="small muted mono">${esc(b.budgetNo)} · v${b.version || 1}</div>` }, { h: 'Type', f: b => esc(TYPES[b.type] || b.type) }, { h: 'Department / cost centre', f: b => esc(scopeName(b)) + `<div class="small muted">${esc(catNames(b))}</div>` },
      { h: 'Year', f: b => 'FY' + String(b.fiscalYear).slice(2) }, { h: 'Budget (Rs.)', num: 1, f: b => money(b.type === 'MONTHLY_REPAIR' ? (b.months || []).reduce((n, v) => n + num(v), 0) : b.amount) },
      { h: 'Used', f: b => { if (b.status !== 'ACTIVE') return '—'; const u = usage(b); return `${u.pct}% ${levelBadge(levelOf(b, u.pct))}`; } }, { h: 'Status', f: b => badge(...(ST[b.status] || [b.status])) + (myBudgetAction(b) ? ' ' + badge('Your action', 'amber') : '') }],
      rows.slice().sort((a, b) => String(a.name).localeCompare(b.name)), { onRow: b => `go('budget',{id:'${b.id}'})`, empty });
  }
  function settingsTab() {
    const s = settings(), can = hasPermission('CONFIG_EDIT_ALL');
    return `<div class="panel"><h3>Budget settings</h3><div class="pb"><div class="fgrid">
      <div><label class="f" for="bsFy">Financial year starts in</label><select class="inp" id="bsFy" ${can ? '' : 'disabled'}>${opt(Array.from({ length: 12 }, (_, i) => [i + 1, new Date(2000, i, 1).toLocaleDateString('en-GB', { month: 'long' })]), s.fyStartMonth)}</select></div>
      <div><label class="f" for="bsBasis">Invoice value counted against budgets</label><select class="inp" id="bsBasis" ${can ? '' : 'disabled'}>${opt([['TOTAL', 'Total including all taxes'], ['NET', 'Total without VAT (VAT is recovered)']], s.basis)}</select></div>
      <div><label class="f" for="bsThr">Amber threshold (% of budget used)</label><input class="inp" type="number" min="1" max="100" id="bsThr" value="${esc(s.thresholdPct)}" ${can ? '' : 'disabled'}></div>
      <div><label class="f" for="bsPol">When an invoice would exceed a budget (default)</label><select class="inp" id="bsPol" ${can ? '' : 'disabled'}>${opt(Object.entries(POLICY), s.overrunPolicy)}</select></div>
      <div><label class="f" for="bsNo">When there is no budget</label><select class="inp" id="bsNo" ${can ? '' : 'disabled'}>${opt([['ALLOW', 'Allow approval (show a note)'], ['BLOCK', 'Block approval until a budget is approved']], s.noBudgetPolicy)}</select></div></div>
      <p class="small muted">Each budget can have its own threshold and policy. Policies: <b>Allow</b> – the approver must write a justification and management is told; <b>Needs Budget Controller approval</b> – the invoice goes to a Budget Controller before Finance; <b>Block</b> – it cannot be approved until the budget is revised.</p>
      ${can ? '<div class="actions"><button class="btn pri" onclick="budSaveSettings()">Save</button></div>' : '<p class="small muted">Only configuration administrators can change these settings.</p>'}</div></div>`;
  }
  window.budSaveSettings = function () {
    const n = { fyStartMonth: num($('#bsFy').value) || 4, basis: $('#bsBasis').value, thresholdPct: Math.min(100, Math.max(1, num($('#bsThr').value) || 80)), overrunPolicy: $('#bsPol').value, noBudgetPolicy: $('#bsNo').value };
    const old = settings(); DB.settings.budgetSettings = n;
    audit('BUDGET_SETTINGS_CHANGED', 'Settings', 'budgetSettings', Object.keys(n).filter(k => String(old[k]) !== String(n[k])).map(k => `${k}: ${old[k]} → ${n[k]}`).join('; ') || 'no change');
    commit('Saved.');
  };

  /* ---------------------------------------------------------------- budget page and workflow */
  VIEWS.budget = function () {
    const b = byId('budgets', ROUTE.p.id); if (!b) return pageHead('Budget', '') + '<div class="alert err">This budget is not available to you.</div>';
    const u = usage(b), ms = fyMonths(b.fiscalYear), lvl = levelOf(b, u.pct), act = [];
    const btn = (l, fn, cls) => act.push(`<button class="btn ${cls || ''}" onclick="${fn}">${l}</button>`);
    if (['DRAFT', 'RETURNED'].includes(b.status) && (b.createdBy === CU.id || hasPermission('INV_BUDGET_MANAGE'))) { btn('Edit', `budEdit('${b.id}')`); btn('Submit for approval', `budMove('${b.id}','SUBMIT')`, 'pri'); btn('Cancel', `budMove('${b.id}','CANCEL')`, 'dan'); }
    if (b.status === 'DEPT_REVIEW' && myBudgetAction(b)) { btn('Endorse', `budMove('${b.id}','DEPT_OK')`, 'pri'); btn('Return', `budMove('${b.id}','RETURN')`); btn('Reject', `budMove('${b.id}','REJECT')`, 'dan'); }
    if (b.status === 'MGMT_APPROVAL' && myBudgetAction(b)) { btn('Approve', `budMove('${b.id}','MGMT_OK')`, 'pri'); btn('Return', `budMove('${b.id}','RETURN')`); btn('Reject', `budMove('${b.id}','REJECT')`, 'dan'); }
    if (b.status === 'FIN_APPROVAL' && myBudgetAction(b)) { btn('Approve and activate', `budMove('${b.id}','FIN_OK')`, 'pri'); btn('Return', `budMove('${b.id}','RETURN')`); btn('Reject', `budMove('${b.id}','REJECT')`, 'dan'); }
    if (b.status === 'ACTIVE' && canPrepare() && !list('budgets').some(x => x.replacesId === b.id && !['REJECTED', 'CANCELLED', 'ACTIVE', 'SUPERSEDED'].includes(x.status))) btn('Revise (new version)', `budEdit(null,'${b.id}')`);
    if (b.status === 'ACTIVE' && hasPermission('INV_BUDGET_MANAGE')) btn('Close budget', `budMove('${b.id}','CLOSE')`, 'dan');
    const chain = []; let p = b; while (p && p.replacesId) { p = byId('budgets', p.replacesId); if (p) chain.push(p); }
    const newer = list('budgets').filter(x => x.replacesId === b.id);
    const kv = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`;
    const inv = u.months.flatMap(m => m.invoices).sort((a, c) => String(c.invoiceDate).localeCompare(a.invoiceDate));
    return pageHead(b.name, `${TYPES[b.type] || b.type} · ${fyLabel(b.fiscalYear)}`, '', [`<button onclick="go('budgets',{t:'list',fy:${b.fiscalYear}})">Budgets</button>`, esc(b.budgetNo)]) +
      `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">${badge(...(ST[b.status] || [b.status]))}${b.status === 'ACTIVE' ? levelBadge(lvl) : ''}<span class="small muted">version ${b.version || 1}</span></div>
      <div class="actions" style="justify-content:flex-start;flex-wrap:wrap;margin-bottom:12px">${act.join('')}</div>
      <div class="cards">${card('Rs. ' + money(u.allocated), 'Allocated')}${card('Rs. ' + money(u.actual), 'Utilized (paid)')}${card('Rs. ' + money(u.committed), 'Committed')}${card('Rs. ' + money(u.remaining), 'Remaining', u.remaining < 0 ? 'bad' : 'good')}${card(u.pct + '%', 'Consumption', lvl === 'RED' ? 'bad' : lvl === 'AMBER' ? 'warn' : 'good')}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px"><div class="panel" style="margin:0"><h3>Budget</h3><div class="pb"><dl class="kv">${kv('Number', `<b class="mono">${esc(b.budgetNo)}</b>`)}${kv('Department / cost centre', esc(scopeName(b)))}${kv('Invoice categories', esc(catNames(b)))}
        ${kv('Threshold', (num(b.thresholdPct) || settings().thresholdPct) + '%')}${kv('If exceeded', esc(POLICY[b.overrunPolicy || settings().overrunPolicy]))}${kv('Prepared by', esc(userName(b.createdBy)))}${kv('Department Head', b.deptHeadUserId ? esc(userName(b.deptHeadUserId)) : '—')}${kv('Notes', esc(b.notes || '—'))}${b.revisionReason ? kv('Reason for revision', esc(b.revisionReason)) : ''}</dl></div></div>
        <div class="panel" style="margin:0"><h3>Versions</h3><div class="pb">${[...newer.map(x => [x, 'newer']), [b, 'this'], ...chain.map(x => [x, 'older'])].map(([x, w]) => `<div class="small" style="margin:3px 0">${w === 'this' ? '<b>' : `<a href="#" onclick="event.preventDefault();go('budget',{id:'${x.id}'})">`}v${x.version || 1} – ${esc(x.budgetNo)} – Rs. ${money(x.type === 'MONTHLY_REPAIR' ? (x.months || []).reduce((n, v) => n + num(v), 0) : x.amount)} – ${esc((ST[x.status] || [x.status])[0])}${w === 'this' ? '</b>' : '</a>'}</div>`).join('')}</div></div></div>
      <div class="panel"><h3>Month by month</h3>${table([{ h: 'Month', f: r => esc(r.label) }, { h: 'Allocation', num: 1, f: r => money(u.months[r.i].allocated) }, { h: 'Committed', num: 1, f: r => money(u.months[r.i].committed) }, { h: 'Actual', num: 1, f: r => money(u.months[r.i].actual) },
        { h: 'Balance', num: 1, f: r => money(u.months[r.i].allocated - u.months[r.i].committed - u.months[r.i].actual) }, { h: 'Variance (allocation − actual)', num: 1, f: r => money(u.months[r.i].allocated - u.months[r.i].actual) }], ms, { noTools: 0 })}
        <div class="pb small muted">${b.type === 'MONTHLY_REPAIR' ? 'Monthly repair budget: each invoice is checked against the allocation of its month.' : (b.months || []).some(v => num(v)) ? 'Annual budget with a monthly plan: invoices are checked against the annual amount.' : 'Annual budget: the monthly figures are the annual amount divided by 12, for information.'}</div></div>
      <div class="panel"><h3>Invoices counted against this budget</h3>${table([{ h: 'Register no.', f: x => `<b class="mono">${esc(x.registerNo)}</b>` }, { h: 'Supplier', f: x => esc(x.supplierId ? nm('suppliers', x.supplierId) : x.supplierName) }, { h: 'Invoice date', f: x => fd(x.invoiceDate) }, { h: 'Counted (Rs.)', num: 1, f: x => money(amountOf(x, settings().basis === 'NET')) }, { h: 'Status', f: x => ACTUAL.includes(x.stage) ? badge('Paid', 'green') : badge('Committed', 'amber') }], inv, { onRow: x => `go('inv',{id:'${x.id}'})`, empty: 'No invoices yet.' })}</div>
      <div class="panel"><h3>History</h3>${table([{ h: 'When', f: x => fdt(x.at) }, { h: 'What', f: x => `<b>${esc(x.action)}</b>${x.comment ? `<div class="small">${esc(x.comment)}</div>` : ''}` }, { h: 'By', f: x => esc(userName(x.by)) }, { h: 'Changes (old → new)', f: x => (x.changes || []).map(c => `<div class="small">${esc(c.f)}: <span class="muted">${esc(c.from)}</span> → ${esc(c.to)}</div>`).join('') }], (b.history || []).slice().reverse(), { noTools: 1 })}</div>`;
  };
  function log(b, action, comment, changes) {
    (b.history = b.history || []).push(Object.assign({ at: nowIso(), by: CU.id, action, comment: comment || '' }, changes && changes.length ? { changes } : {}));
    audit('BUDGET_' + action.toUpperCase().replace(/[^A-Z]+/g, '_'), 'Budget', b.id, `${b.budgetNo} ${b.name}: ${action}${comment ? ' – ' + comment : ''}${changes && changes.length ? ' (' + changes.map(c => `${c.f}: ${c.from} → ${c.to}`).join('; ') + ')' : ''}`);
  }
  const MOVES = {
    SUBMIT: ['Submit budget', 'Comment', false, 'DEPT_REVIEW', 'Submitted'], CANCEL: ['Cancel budget', 'Reason', true, 'CANCELLED', 'Cancelled'],
    DEPT_OK: ['Endorse budget', 'Comment', false, 'MGMT_APPROVAL', 'Endorsed by Department Head'], MGMT_OK: ['Approve budget', 'Comment', false, 'FIN_APPROVAL', 'Approved by management'],
    FIN_OK: ['Approve and activate', 'Comment', false, 'ACTIVE', 'Approved by Finance – active'], RETURN: ['Return for changes', 'What needs to change', true, 'RETURNED', 'Returned for changes'],
    REJECT: ['Reject budget', 'Reason', true, 'REJECTED', 'Rejected'], CLOSE: ['Close budget', 'Reason', true, 'CLOSED', 'Closed'],
  };
  window.budMove = function (id, key) {
    const b = byId('budgets', id), [title, label, req, to, action] = MOVES[key];
    if (to === 'ACTIVE') {
      const clash = list('budgets').find(x => x.id !== b.id && x.id !== b.replacesId && x.status === 'ACTIVE' && x.type === b.type && x.fiscalYear === b.fiscalYear && (x.costCentreId || '') === (b.costCentreId || '') && (x.departmentId || '') === (b.departmentId || '') && JSON.stringify((x.categoryIds || []).slice().sort()) === JSON.stringify((b.categoryIds || []).slice().sort()));
      if (clash) return toast(`${clash.budgetNo} is already active for the same scope – revise that budget instead.`, 'err');
    }
    openModal(`${title} – ${b.budgetNo}`, `<p style="margin-top:0">${esc(b.name)} · Rs. ${money(b.type === 'MONTHLY_REPAIR' ? (b.months || []).reduce((n, v) => n + num(v), 0) : b.amount)}</p><label class="f" for="bmNote">${label}${req ? ' <span class="req">*</span>' : ''}</label><textarea class="inp" id="bmNote"></textarea>`, [{ label: 'Cancel' }, {
      label: 'Confirm', cls: 'pri', onClick: o => {
        const note = $('#bmNote', o).value.trim(); if (req && !note) { toast('Enter the ' + label.toLowerCase() + '.', 'err'); return false; }
        const from = b.status;
        if (key === 'SUBMIT') { const dep = byId('departments', b.departmentId); b.deptHeadUserId = dep && dep.headUserId && dep.headUserId !== b.createdBy ? dep.headUserId : ''; }
        b.status = to; stamp(b); log(b, action, note, [{ f: 'Status', from: (ST[from] || [from])[0], to: (ST[to] || [to])[0] }]);
        if (to === 'ACTIVE' && b.replacesId) { const old = byId('budgets', b.replacesId); if (old && old.status === 'ACTIVE') { old.status = 'SUPERSEDED'; old.replacedById = b.id; stamp(old); log(old, 'Superseded', `Replaced by version ${b.version} (${b.budgetNo})`); } }
        const nextWho = { DEPT_REVIEW: b.deptHeadUserId ? [b.deptHeadUserId] : usersWith('INV_DEPT_APPROVE'), MGMT_APPROVAL: usersWith('BUDGET_MGMT_APPROVE'), FIN_APPROVAL: usersWith('INV_FIN_APPROVE') }[to];
        if (nextWho) X.notifyUsers(nextWho.filter(u => u !== b.createdBy), `Budget for approval: ${b.name}`, `${b.budgetNo} ${b.name} (${fyLabel(b.fiscalYear)}, Rs. ${money(b.amount)}) – ${(ST[to] || [to])[0]}.`, { m: 'budget', p: { id: b.id } }, 'BUDGET_APPROVAL');
        if (['ACTIVE', 'RETURNED', 'REJECTED'].includes(to)) X.notifyUsers([b.createdBy], `Budget ${(ST[to] || [to])[0].toLowerCase()}: ${b.name}`, `${b.budgetNo}: ${action}${note ? ' – ' + note : ''}.`, { m: 'budget', p: { id: b.id } }, 'BUDGET_DECISION');
        closeModal(o.id); commit(action + '.'); return false;
      }
    }]);
  };
  window.budEdit = function (id, reviseOf) {
    const b = id ? byId('budgets', id) : null, base = reviseOf ? byId('budgets', reviseOf) : null;
    if (!canPrepare()) return toast('You cannot prepare budgets.', 'err');
    const r = b || (base ? Object.assign({}, base, { revisionReason: '' }) : { type: 'ANNUAL_DEPT', fiscalYear: currentFy(), amount: '', months: Array(12).fill(0), categoryIds: [], departmentId: '', costCentreId: '', thresholdPct: settings().thresholdPct, overrunPolicy: settings().overrunPolicy });
    const ms = fyMonths(r.fiscalYear), cats = activeList('invoiceCategories');
    const ov = openModal(b ? 'Edit ' + b.budgetNo : base ? `Revise ${base.budgetNo} – new version ${(base.version || 1) + 1}` : 'New budget', `${base ? '<div class="alert info" style="margin-top:0">The revision goes through the same approvals. The current version stays active until the new one is approved.</div>' : ''}<div class="fgrid">
      <div class="full"><label class="f" for="bdName">Name <span class="req">*</span></label><input class="inp" id="bdName" value="${esc(r.name || '')}" placeholder="e.g. IT repair budget FY27"></div>
      <div><label class="f" for="bdType">Type <span class="req">*</span></label><select class="inp" id="bdType" ${base ? 'disabled' : ''}>${opt(Object.entries(TYPES), r.type)}</select></div>
      <div><label class="f" for="bdFy">Financial year <span class="req">*</span></label><select class="inp" id="bdFy" ${base ? 'disabled' : ''}>${opt([currentFy() - 1, currentFy(), currentFy() + 1].map(y => [y, fyLabel(y)]), r.fiscalYear)}</select></div>
      <div><label class="f" for="bdDep">Department</label><select class="inp" id="bdDep" ${base ? 'disabled' : ''}><option value="">—</option>${opt(activeList('departments').map(d => [d.id, d.name]), r.departmentId)}</select></div>
      <div><label class="f" for="bdCc">Cost centre (budget for one cost centre only)</label><select class="inp" id="bdCc" ${base ? 'disabled' : ''}><option value="">—</option>${opt(activeList('costCentres').map(c => [c.id, c.code + ' – ' + c.name]), r.costCentreId)}</select></div>
      <div class="full"><span class="f" style="display:block;font-size:12.5px;font-weight:600;color:var(--muted)">Invoice categories counted (none ticked = all)</span><div style="display:flex;flex-wrap:wrap;gap:2px 14px">${cats.map(c => `<label class="chk"><input type="checkbox" class="bdCat" value="${c.id}" ${(r.categoryIds || []).includes(c.id) ? 'checked' : ''} ${base ? 'disabled' : ''}> ${esc(c.name)}</label>`).join('')}</div></div>
      <div><label class="f" for="bdAmt" id="bdAmtL">Annual amount (Rs.) <span class="req">*</span></label><input class="inp" type="number" step="0.01" min="0" id="bdAmt" value="${esc(r.amount)}"></div>
      <div><label class="f" for="bdThr">Amber threshold (%)</label><input class="inp" type="number" min="1" max="100" id="bdThr" value="${esc(r.thresholdPct || '')}"></div>
      <div><label class="f" for="bdPol">If an invoice would exceed it</label><select class="inp" id="bdPol">${opt(Object.entries(POLICY), r.overrunPolicy || settings().overrunPolicy)}</select></div>
      <div class="full"><span class="f" style="display:block;font-size:12.5px;font-weight:600;color:var(--muted)" id="bdMonL">Monthly allocation (Rs.)</span><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:6px">${ms.map(m => `<label class="small">${esc(m.label)}<input class="inp bdM" type="number" step="0.01" min="0" value="${esc(num((r.months || [])[m.i]) || '')}"></label>`).join('')}</div>
        <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap"><button type="button" class="btn sm" id="bdSpread">Spread the annual amount evenly</button><input class="inp" id="bdPaste" style="max-width:360px" placeholder="…or paste 12 values copied from an Excel row"></div><div class="small muted" id="bdSum"></div></div>
      <div class="full"><label class="f" for="bdNotes">Notes / basis of the budget</label><textarea class="inp" id="bdNotes">${esc(r.notes || '')}</textarea></div>
      ${base || (b && b.replacesId) ? `<div class="full"><label class="f" for="bdWhy">Reason for the revision <span class="req">*</span></label><textarea class="inp" id="bdWhy">${esc(r.revisionReason || '')}</textarea></div>` : ''}</div>`, [{ label: 'Cancel' }, { label: 'Save as draft', cls: 'pri', onClick: o => { save(o); return false; } }], 'wide');
    const root = $('.modal-b', ov), months = () => $$('.bdM', root).map(x => num(x.value));
    const refresh = () => {
      const monthly = $('#bdType', root).value === 'MONTHLY_REPAIR', s = months().reduce((n, v) => n + v, 0);
      if (monthly) { $('#bdAmt', root).value = r2(s) || ''; $('#bdAmt', root).readOnly = true; } else $('#bdAmt', root).readOnly = false;
      $('#bdAmtL', root).innerHTML = (monthly ? 'Annual total (sum of the months)' : 'Annual amount (Rs.)') + ' <span class="req">*</span>';
      $('#bdMonL', root).textContent = monthly ? 'Monthly allocation (Rs.) – each invoice is checked against its month' : 'Monthly plan (optional – for monthly reporting; must add up to the annual amount)';
      $('#bdSum', root).textContent = `Months total Rs. ${money(s)}${!monthly && s && Math.abs(s - num($('#bdAmt', root).value)) > 1 ? ' – does not match the annual amount' : ''}`;
    };
    $('#bdType', root).addEventListener('change', () => { const c = TYPE_CATS[$('#bdType', root).value] || []; $$('.bdCat', root).forEach(x => { const code = (byId('invoiceCategories', x.value) || {}).code; x.checked = c.includes(code); }); refresh(); });
    $('#bdSpread', root).addEventListener('click', () => { const a = num($('#bdAmt', root).value), each = Math.floor(a / 12 * 100) / 100; $$('.bdM', root).forEach((x, i) => { x.value = i < 11 ? each : r2(a - each * 11); }); refresh(); });
    $('#bdPaste', root).addEventListener('change', e => { const v = String(e.target.value).split(/[\t;|\s]+/).map(x => num(String(x).replace(/,/g, ''))).filter((x, i, a) => a.length); if (v.length < 12) return toast('Paste 12 values (one Excel row).', 'warn'); $$('.bdM', root).forEach((x, i) => { x.value = v[i]; }); e.target.value = ''; refresh(); });
    root.addEventListener('input', refresh); refresh();
    if (!b && !base) $('#bdType', root).dispatchEvent(new Event('change'));
    function save(o) {
      try {
        const type = base ? base.type : $('#bdType', root).value, monthly = type === 'MONTHLY_REPAIR', mv = months(), msum = r2(mv.reduce((n, v) => n + v, 0));
        const v = { name: $('#bdName', root).value.trim(), type, fiscalYear: base ? base.fiscalYear : num($('#bdFy', root).value), departmentId: base ? base.departmentId : $('#bdDep', root).value, costCentreId: base ? base.costCentreId : $('#bdCc', root).value,
          categoryIds: base ? base.categoryIds : $$('.bdCat:checked', root).map(x => x.value), amount: monthly ? msum : r2($('#bdAmt', root).value), months: mv.map(r2), thresholdPct: num($('#bdThr', root).value) || '', overrunPolicy: $('#bdPol', root).value, notes: $('#bdNotes', root).value.trim() };
        if (!v.name) throw new Error('Enter a name.');
        if (!v.departmentId && !v.costCentreId) throw new Error('Choose the department or the cost centre.');
        if (type === 'COST_CENTRE' && !v.costCentreId) throw new Error('A cost centre budget needs the cost centre.');
        if (!(v.amount > 0)) throw new Error(monthly ? 'Enter the monthly allocations.' : 'Enter the annual amount.');
        if (!monthly && msum && Math.abs(msum - v.amount) > 1) throw new Error('The monthly plan does not add up to the annual amount (or clear the months).');
        const why = $('#bdWhy', root) ? $('#bdWhy', root).value.trim() : ''; if ($('#bdWhy', root) && !why) throw new Error('Enter the reason for the revision.');
        if (b) {
          const ch = [['name', 'Name'], ['amount', 'Amount'], ['thresholdPct', 'Threshold %'], ['overrunPolicy', 'Overrun policy'], ['departmentId', 'Department'], ['costCentreId', 'Cost centre'], ['notes', 'Notes']].filter(([k]) => String(b[k] || '') !== String(v[k] || '')).map(([k, l]) => ({ f: l, from: k === 'amount' ? money(b[k]) : String(b[k] || '—'), to: k === 'amount' ? money(v[k]) : String(v[k] || '—') }));
          v.months.forEach((x, i) => { if (r2((b.months || [])[i]) !== x) ch.push({ f: 'Month ' + ms[i].label, from: money((b.months || [])[i]), to: money(x) }); });
          if (JSON.stringify(b.categoryIds || []) !== JSON.stringify(v.categoryIds)) ch.push({ f: 'Categories', from: catNames(b), to: catNames(v) });
          Object.assign(b, v, why ? { revisionReason: why } : {}); stamp(b); if (ch.length) log(b, 'Edited', '', ch);
          closeModal(o.id); commit('Saved.');
        } else {
          const n = stamp(Object.assign({ id: uid('BUD'), budgetNo: nextNo(), status: 'DRAFT', version: base ? (base.version || 1) + 1 : 1, replacesId: base ? base.id : '', history: [] }, v, base ? { revisionReason: why } : {}), true);
          list('budgets').push(n);
          log(n, base ? 'Revision drafted' : 'Created', base ? `New version of ${base.budgetNo}: ${why}` : '', base ? [{ f: 'Amount', from: money(base.amount), to: money(n.amount) }].concat(n.months.map((x, i) => r2((base.months || [])[i]) !== x ? { f: 'Month ' + ms[i].label, from: money((base.months || [])[i]), to: money(x) } : null).filter(Boolean)) : null);
          if (base) log(base, 'Revision started', `${n.budgetNo} v${n.version}: ${why}`);
          closeModal(o.id); commit('Budget saved as a draft – submit it for approval.'); go('budget', { id: n.id });
        }
      } catch (e) { toast(e.message, 'err'); }
    }
  };
  /* ---- paste from Excel */
  function importTab(fy) {
    return `<div class="panel"><h3>Import budgets from Excel</h3><div class="pb"><p style="margin-top:0">Copy the rows from your Excel budget sheet and paste them below – one budget per row, columns separated by tabs (as Excel copies them):</p>
      <pre class="mono small" style="white-space:pre-wrap;background:var(--bg);padding:6px;border-radius:6px">Name | Type | Department code | Cost centre code | Category codes (comma) | Annual amount | 12 monthly amounts (optional)</pre>
      <p class="small muted">Types: ${Object.keys(TYPES).join(', ')}. Category codes: ${activeList('invoiceCategories').map(c => c.code).join(', ')}. The budgets are created as drafts for ${esc(fyLabel(fy))} and go through the normal approvals.</p>
      <textarea class="inp mono" id="biText" style="min-height:160px" placeholder="IT repairs	MONTHLY_REPAIR	IT		REPAIR,SERVICE	0	50000	50000	…"></textarea>
      <div class="actions" style="margin-top:8px"><button class="btn" onclick="budImport(${fy},false)">Check</button><button class="btn pri" onclick="budImport(${fy},true)">Create drafts</button></div><div id="biOut"></div></div></div>`;
  }
  window.budImport = function (fy, create) {
    const rows = $('#biText').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => l.split(/\t|\s*\|\s*/));
    const out = rows.map((c, i) => {
      const [name, type, depCode, ccCode, catCodes, amt, ...m] = c.map(x => String(x || '').trim()), errs = [];
      const dep = depCode ? activeList('departments').find(d => d.code === depCode || d.id === depCode) : null, cc = ccCode ? activeList('costCentres').find(x => x.code === ccCode || x.id === ccCode) : null;
      const cats = String(catCodes || '').split(',').map(s => s.trim()).filter(Boolean).map(code => activeList('invoiceCategories').find(x => x.code === code));
      const months = m.slice(0, 12).map(x => num(String(x).replace(/,/g, '')));
      if (!name) errs.push('name'); if (!TYPES[type]) errs.push('type'); if (depCode && !dep) errs.push('department ' + depCode); if (ccCode && !cc) errs.push('cost centre ' + ccCode); if (!dep && !cc) errs.push('department or cost centre');
      if (cats.some(x => !x)) errs.push('category code');
      const monthly = type === 'MONTHLY_REPAIR', total = monthly ? months.reduce((n, v) => n + v, 0) : num(String(amt).replace(/,/g, ''));
      if (!(total > 0)) errs.push('amount');
      return { row: i + 1, name, type, dep, cc, cats: cats.filter(Boolean), months: months.length === 12 ? months : Array(12).fill(0), total, errs };
    });
    const bad = out.filter(x => x.errs.length);
    $('#biOut').innerHTML = table([{ h: 'Row', num: 1, f: x => x.row }, { h: 'Budget', f: x => esc(x.name) }, { h: 'Type', f: x => esc(TYPES[x.type] || x.type) }, { h: 'Scope', f: x => esc(x.cc ? x.cc.name : x.dep ? x.dep.name : '') }, { h: 'Amount', num: 1, f: x => money(x.total) }, { h: 'Check', f: x => x.errs.length ? badge('Check: ' + x.errs.join(', '), 'red') : badge('OK', 'green') }], out, { noTools: 1 });
    if (!create) return;
    if (bad.length || !out.length) return toast('Fix the rows marked in red first.', 'err');
    out.forEach(x => { const n = stamp({ id: uid('BUD'), budgetNo: nextNo(), status: 'DRAFT', version: 1, replacesId: '', history: [], name: x.name, type: x.type, fiscalYear: fy, departmentId: x.dep ? x.dep.id : '', costCentreId: x.cc ? x.cc.id : '', categoryIds: x.cats.map(c => c.id), amount: r2(x.total), months: x.months.map(r2), thresholdPct: '', overrunPolicy: settings().overrunPolicy, notes: 'Imported from Excel' }, true); list('budgets').push(n); log(n, 'Created', 'Imported from Excel'); });
    commit(`${out.length} draft budget(s) created – submit them for approval.`); go('budgets', { t: 'list', fy, st: 'DRAFT' });
  };

  window.SPAR_BUDGET = { budgetChecks, worst, strictestRed, widget, usage, settings, fyOf, fyLabel, fyMonths, mIdx, amountOf, levelOf, levelBadge, TYPES, ST, POLICY, LEVEL, scopeName, catNames, currentFy };
})();
