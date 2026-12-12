/* SPAR – Business Requests, phase 4: visibility.
   - Request page: lifecycle bar (submitted → each stage → approved → closed), SLA bar for the stage that is waiting
     (target = the stage's "remind after" hours), approval history with who acted and for whom, and an activity feed.
   - One approvals inbox: Access › Approvals also lists the requests and forms waiting for you, with amount and time waiting.
   - Request reports (Documents & Requests › Request reports): request register, approval turnaround, waiting approvals by
     position, CAPEX register and delegation log – on screen, PDF, Excel and CSV (spar-report-core.js).
   - Management dashboards: CEO, Finance and HR tabs get a "Requests" block; the Documents & Requests workspace shows
     what is waiting for me, my open requests and positions without a holder. Report Maker gets "Requests" as a source.
   Stage start = when the previous stage was acted on (or the request was submitted). Loaded after spar-reqtypes.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || !window.SPAR_FORMS) return;
  const F = window.SPAR_FORMS;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = k => (DB[k] || (DB[k] = []));
  const num = v => Number(v) || 0;
  const money = v => num(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur == null ? '' : cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');
  const D = () => window.SPAR_DOCS || {};
  const defOf = s => safe(() => F.def(s.formKey, s.formVersion) || F.def(s.formKey), null);
  const subs = () => list('formSubmissions').filter(s => s.status !== 'DRAFT' && s.formNo);
  const hrs = (a, b) => a ? Math.max(0, ((b ? new Date(b) : new Date()) - new Date(a)) / 36e5) : 0;
  const fmtH = h => h < 1 ? Math.round(h * 60) + ' min' : h < 48 ? (Math.round(h * 10) / 10) + ' h' : (Math.round(h / 24 * 10) / 10) + ' days';
  const r1 = v => Math.round(v * 10) / 10;
  const catOf = m => m ? (m.category || (/^IT-/i.test(m.docNo || '') ? 'IT' : /^HR-/i.test(m.docNo || '') ? 'HR' : /^FIN-/i.test(m.docNo || '') ? 'FIN' : '')) : '';
  const catName = c => window.SPAR_FX ? window.SPAR_FX.catName(c) : c;
  /** The amount of a request: what it commits, else its line-item total, else its first amount field. */
  function amountOf(s, m) {
    m = m || defOf(s); const d = s.data || {}; if (!m) return '';
    if (m.commit && m.commit.amt && d[m.commit.amt] !== undefined) return num(d[m.commit.amt]);
    const fs = (m.sections || []).flatMap(x => x.fields || []);
    const tb = fs.find(f => f.t === 'table'); if (tb && d[tb.k + '_total'] !== undefined) return num(d[tb.k + '_total']);
    const mo = fs.find(f => f.t === 'money'); return mo && d[mo.k] !== '' && d[mo.k] != null ? num(d[mo.k]) : '';
  }
  const stepStart = (s, i) => i === 0 ? s.submittedAt : ((s.steps[i - 1] || {}).actedDate || s.submittedAt);
  const target = st => num(st && st.remindAfterHours);
  const slaOf = (h, t) => !t ? 'NONE' : h > t ? 'LATE' : h >= t * 0.75 ? 'NEAR' : 'OK';
  const SLA = { OK: ['On time', 'green'], NEAR: ['Due soon', 'amber'], LATE: ['Past target', 'red'], NONE: ['No target', ''] };
  const whoOf = st => st.positionName ? st.positionName + ' (position)' : st.userName || (st.roleId ? nm('systemRoles', st.roleId) + ' (role)' : st.perm ? 'Holders of ' + st.perm : '—');
  const curIdx = s => s.status === 'PENDING' ? (s.currentIndex || 0) : -1;
  /** Pending stage of a request: { st, i, start, h, t, sla } */
  function waiting(s) { const i = curIdx(s), st = i >= 0 && s.steps && s.steps[i]; if (!st) return null; const start = stepStart(s, i), h = hrs(start), t = target(st); return { st, i, start, h, t, sla: slaOf(h, t) }; }

  /* ------------------------------------------------------------------ request page: lifecycle, SLA, history, activity */
  function timeline(s, m) {
    if (!s || s.status === 'DRAFT' || !(s.steps || []).length) return '';
    const steps = s.steps, rejected = steps.some(x => x.state === 'REJECTED'), done = ['COMPLETED', 'PROCESSING', 'RECEIPT'].includes(s.status);
    const node = (label, state, sub) => `<li class="rv-n ${state}"><span class="rv-dot" aria-hidden="true">${state === 'done' ? '✓' : state === 'bad' ? '✕' : state === 'now' ? '●' : ''}</span><span class="rv-l">${esc(label)}</span>${sub ? `<span class="rv-s">${esc(sub)}</span>` : ''}</li>`;
    let bar = node('Submitted', 'done', s.submittedAt ? fd(s.submittedAt) : '');
    steps.forEach((x, i) => {
      const st = x.state === 'APPROVED' || x.state === 'DONE' ? 'done' : x.state === 'REJECTED' ? 'bad' : s.status === 'PENDING' && i === (s.currentIndex || 0) ? 'now' : s.status === 'CANCELLED' ? 'off' : 'todo';
      bar += node(x.name, st, x.actedByName ? x.actedByName.split(' ')[0] + (x.actedVia && x.actedVia !== 'holder' ? ' (' + x.actedVia + ')' : '') : st === 'now' ? whoOf(x) : '');
    });
    bar += node(rejected ? 'Rejected' : s.status === 'CANCELLED' ? 'Withdrawn' : 'Approved', rejected || s.status === 'CANCELLED' ? 'bad' : done ? 'done' : 'todo', s.completedAt ? fd(s.completedAt) : '');
    if (m && m.closure && !rejected && s.status !== 'CANCELLED') bar += node('Closed', s.closure ? 'done' : 'todo', s.closure ? fd(s.closure.closedAt) : '');
    // SLA of the stage that is waiting
    const w = waiting(s);
    const sla = w ? (() => { const pct = w.t ? Math.min(100, Math.round(w.h / w.t * 100)) : 0, col = w.sla === 'LATE' ? 'var(--red)' : w.sla === 'NEAR' ? 'var(--amber,#B7791F)' : 'var(--green)';
      return `<div class="rv-sla"><div class="small"><b>${esc(w.st.name)}</b> – waiting ${esc(fmtH(w.h))}${w.t ? ` of the ${esc(w.t)} h target` : ' (no target set)'} ${badge(...SLA[w.sla])}</div>
        ${w.t ? `<div class="rv-track" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Time used of the stage target"><i style="width:${pct}%;background:${col}"></i></div>` : ''}</div>`; })() : '';
    // approval history and activity
    const hist = steps.map((x, i) => { const start = stepStart(s, i), took = x.actedDate ? hrs(start, x.actedDate) : null, t = target(x);
      return `<tr><td>${esc(x.name)}<div class="small muted">${esc(whoOf(x))}</div></td><td>${x.actedBy ? esc(x.actedByName || userName(x.actedBy)) + ((x.actingFor && x.actingFor !== x.actedByName) || (x.actedVia && x.actedVia !== 'holder') ? `<div class="small muted">${x.actingFor && x.actingFor !== x.actedByName ? 'for ' + esc(x.actingFor) + ' ' : ''}(${esc(x.actedVia || 'acting')}${!x.actingFor && x.positionName ? ' ' + esc(x.positionName) : ''})</div>` : '') : '—'}</td>
        <td>${x.state === 'PENDING' ? (i === curIdx(s) ? badge('Waiting', 'amber') : '<span class="muted">Not yet</span>') : badge(x.state === 'REJECTED' ? 'Rejected' : x.type === 'TASK' ? 'Done' : 'Approved', x.state === 'REJECTED' ? 'red' : 'green')}</td>
        <td>${x.actedDate ? esc(fdt(x.actedDate)) : ''}</td><td>${took != null ? esc(fmtH(took)) + (t ? ` <span class="small ${took > t ? 'red' : 'muted'}">/ ${t} h</span>` : '') : ''}</td><td class="small">${esc(x.comment || '')}</td></tr>`; }).join('');
    const ev = [[s.submittedAt, `Submitted by ${userName(s.requesterId)}`]];
    steps.forEach(x => { if (x.actedDate) ev.push([x.actedDate, `${x.name}: ${x.state === 'REJECTED' ? 'rejected' : x.type === 'TASK' ? 'done' : 'approved'} by ${x.actedByName || userName(x.actedBy)}${x.actingFor ? ' for ' + x.actingFor : ''}${x.comment ? ' – “' + x.comment + '”' : ''}`]); });
    const c = window.SPAR_REQ && window.SPAR_REQ.commitOf(s);
    if (c) { ev.push([c.createdDate, `Budget committed: LKR ${money(c.amount)} on ${c.budgetNo || 'the budget line'}`]); if (c.closedAt) ev.push([c.closedAt, c.status === 'RELEASED' ? 'Budget commitment released' : `Budget commitment closed (actual LKR ${money(c.actual)})`]); }
    (s.links || []).forEach(l => ev.push([l.at, `${l.type === 'APR' ? 'Purchase request' : l.type === 'TICKET' ? 'Maintenance job' : l.type === 'SUPPLIER' ? 'Supplier' : l.type} ${l.no} raised by ${userName(l.by)}`]));
    if (s.closure) ev.push([s.closure.closedAt, `${s.closure.outcome === 'CANCELLED' ? 'Not going ahead' : 'Closed'} by ${s.closure.closedByName || ''}`]);
    safe(() => list('audit').filter(a => a.entityId === s.id && /REMIND|ESCALAT/i.test(a.action)).forEach(a => ev.push([a.ts, a.details || a.action])));
    const feed = ev.filter(e => e[0]).sort((a, b) => String(b[0]).localeCompare(a[0]));
    // who has it now, who is next, how far along
    const nDone = steps.filter(x => x.state === 'APPROVED' || x.state === 'DONE').length, ci = curIdx(s);
    const nxt = ci >= 0 ? steps.slice(ci + 1).find(x => x.state === 'PENDING') : null;
    const who = `<div class="rv-who">${ci >= 0 && steps[ci] ? `<span><span class="k">Now with</span> <b>${esc(whoOf(steps[ci]))}</b> <span class="small muted">(${esc(steps[ci].name)})</span></span>` : ''}
      ${ci >= 0 ? `<span><span class="k">Next</span> ${nxt ? `${esc(whoOf(nxt))} <span class="small muted">(${esc(nxt.name)})</span>` : '<span class="muted">Final stage</span>'}</span>` : ''}
      <span style="flex:1 1 200px"><span class="k">Progress</span> <span class="pg" role="progressbar" aria-valuenow="${nDone}" aria-valuemin="0" aria-valuemax="${steps.length}" aria-label="Stages completed"><i style="width:${Math.round(nDone / steps.length * 100)}%"></i></span> <span class="small">${nDone} of ${steps.length} stages</span></span></div>`;
    return `<div class="rv"><ol class="rv-bar" aria-label="Progress of ${esc(s.formNo)}">${bar}</ol>${who}${sla}
      <details class="rv-d"><summary>Approval history and activity (${feed.length})</summary>
        <table class="tbl" style="width:100%;margin-top:6px"><thead><tr><th>Stage</th><th>Who</th><th>Decision</th><th>When</th><th>Time taken</th><th>Comment</th></tr></thead><tbody>${hist}</tbody></table>
        <ul class="rv-feed">${feed.map(e => `<li><span class="small muted">${esc(fdt(e[0]))}</span> ${esc(e[1])}</li>`).join('')}</ul></details></div>`;
  }

  /* ------------------------------------------------------------------ one approvals inbox */
  const inboxRows = () => safe(() => D().myTasks(), []).filter(s => s.status === 'PENDING').map(s => { const m = defOf(s), w = waiting(s) || {}; return { s, m, w, amt: amountOf(s, m) }; })
    .sort((a, b) => (b.w.h || 0) - (a.w.h || 0));
  function inboxPanel() {
    const rows = inboxRows();
    return `<div class="panel"><h3>Requests and forms waiting for you (${rows.length})</h3>${table([
      { h: 'Request', f: r => `<b>${esc(r.s.formNo)}</b><div class="small muted">${esc(r.m ? r.m.title : r.s.formKey)}</div>` },
      { h: 'Requested by', f: r => esc(userName(r.s.requesterId)) + `<div class="small muted">${esc(nm('locations', r.s.locationId) || '')}</div>` },
      { h: 'Amount', num: 1, f: r => r.amt === '' ? '—' : 'LKR ' + money(r.amt) },
      { h: 'Your step', f: r => esc(r.w.st ? r.w.st.name : '') + (r.w.st && r.w.st.positionName ? `<div class="small muted">as ${esc(r.w.st.positionName)}</div>` : '') },
      { h: 'Waiting', f: r => esc(fmtH(r.w.h || 0)) + ' ' + badge(...SLA[r.w.sla || 'NONE']) },
      { h: '', f: r => `<span class="rv-act" onclick="event.stopPropagation()">${r.w.st && r.w.st.type !== 'TASK' ? `<button type="button" class="btn sm pri" onclick="formDecide('${r.s.id}',true)">Approve</button><button type="button" class="btn sm dan" onclick="formDecide('${r.s.id}',false)">Reject</button>` : ''}<button type="button" class="btn sm" onclick="formView('${r.s.id}')">Open</button></span>` }], rows, { onRow: r => `formView('${r.s.id}')`, empty: 'No requests are waiting for you.', noTools: 1 })}</div>`;
  }
  safe(() => {
    const mod = MODULES.find(x => x.k === 'approvals'); if (mod) ['FORM_APPROVE', 'FORM_PROCESS'].forEach(p => { if (!mod.p.includes(p)) mod.p.push(p); });
    const base = VIEWS.approvals; if (!base || base.__rv) return;
    VIEWS.approvals = function () {
      let h = ''; try { h = base.apply(this, arguments); } catch (e) { h = pageHead('Approvals', '') + ''; }
      const i = h.indexOf('<div class="panel">'); return i < 0 ? h + inboxPanel() : h.slice(0, i) + inboxPanel() + h.slice(i);
    };
    VIEWS.approvals.__rv = true;
  });

  /* ------------------------------------------------------------------ positions without a holder (cached for a minute) */
  let EP = { at: 0, v: [] };
  function emptyPositions() {
    if (Date.now() - EP.at < 60000) return EP.v;
    const P = window.SPAR_POS; if (!P) return [];
    const locs = list('locations').filter(l => l.status === 'ACTIVE');
    EP = { at: Date.now(), v: list('approvalPositions').filter(p => p.status === 'ACTIVE').filter(p => safe(() => ['REGION', 'LOCATION'].includes(p.scope) ? !locs.some(l => P.holders(p.id, { locationId: l.id }).size) : !P.holders(p.id, {}).size, false)) };
    return EP.v;
  }

  /* ------------------------------------------------------------------ the five reports */
  const PERIODS = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last 12 months'], ['', 'All time']];
  const RF = { p: '90', cat: '' };
  window.rvSet = (k, v) => { RF[k] = v; render(); };
  const inPeriod = s => !RF.p || hrs(s.submittedAt) <= num(RF.p) * 24;
  const inCat = (s, m) => !RF.cat || catOf(m) === RF.cat;
  const REPS = [['register', 'Request register'], ['turnaround', 'Approval turnaround'], ['waiting', 'Waiting approvals by position'], ['capex', 'CAPEX register'], ['delegations', 'Delegation log']];
  const groupBars = (rows, keyF, valF) => { const g = {}; rows.forEach(r => { const k = keyF(r) || '—'; g[k] = (g[k] || 0) + (valF ? valF(r) : 1); }); return Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([label, value]) => ({ label, value: r1(value) })); };
  const ST = s => (safe(() => D().FORM_ST[s.status][0], s.status));
  function doc(k) {
    const all = subs().map(s => ({ s, m: defOf(s) })).filter(x => inCat(x.s, x.m));
    const meta = [['Period', (PERIODS.find(p => p[0] === RF.p) || [])[1] || 'All time'], ['Category', RF.cat ? catName(RF.cat) : 'All']];
    if (k === 'register') {
      const rows = all.filter(x => inPeriod(x.s)).map(({ s, m }) => { const w = waiting(s), a = amountOf(s, m);
        return { no: s.formNo, type: m ? m.title : s.formKey, cat: catName(catOf(m)), by: userName(s.requesterId), loc: nm('locations', s.locationId) || '', sub: s.submittedAt, amt: a === '' ? '' : a, status: ST(s), stage: w ? w.st.name + ' – ' + whoOf(w.st) : '', days: r1(hrs(s.submittedAt, s.completedAt || (s.closure && s.closure.closedAt)) / 24) }; });
      const val = rows.reduce((n, r) => n + num(r.amt), 0);
      return { key: 'rv-register', category: 'Requests', title: 'Request register', meta, kpis: [{ l: 'Requests', v: rows.length }, { l: 'In progress', v: rows.filter(r => r.status === ST({ status: 'PENDING' })).length, tone: 'warn' }, { l: 'Approved / completed', v: rows.filter(r => /Completed|Approved/.test(r.status)).length }, { l: 'Rejected', v: rows.filter(r => /Rejected/.test(r.status)).length }, { l: 'Total value (LKR)', v: money(val) }],
        sections: [{ type: 'bars', title: 'Requests by type', rows: groupBars(rows, r => r.type) }, { type: 'bars', title: 'Value by category (LKR)', rows: groupBars(rows.filter(r => r.amt !== ''), r => r.cat || 'Other', r => num(r.amt)) },
          { type: 'table', title: 'Requests', cols: [{ k: 'no', l: 'Request no.' }, { k: 'type', l: 'Type', wrap: 1 }, { k: 'cat', l: 'Category' }, { k: 'by', l: 'Requested by' }, { k: 'loc', l: 'Location' }, { k: 'sub', l: 'Submitted', type: 'date' }, { k: 'amt', l: 'Amount (LKR)', type: 'money', total: 1 }, { k: 'status', l: 'Status', type: 'status' }, { k: 'stage', l: 'Waiting at', wrap: 1 }, { k: 'days', l: 'Days open', type: 'num' }], rows, empty: 'No requests in this period.' }] };
    }
    if (k === 'turnaround') {
      const rows = [];
      all.forEach(({ s, m }) => (s.steps || []).forEach((x, i) => { if (!x.actedDate || !inPeriod(Object.assign({}, s, { submittedAt: x.actedDate }))) return; const h = hrs(stepStart(s, i), x.actedDate), t = target(x);
        rows.push({ no: s.formNo, type: m ? m.title : s.formKey, stage: x.name, who: x.positionName || x.userName || whoOf(x), by: x.actedByName || userName(x.actedBy), via: x.actedVia && x.actedVia !== 'holder' ? x.actedVia : '', start: stepStart(s, i), acted: x.actedDate, h: r1(h), t: t || '', ok: t ? (h <= t ? 'Within target' : 'Late') : 'No target' }); }));
      const withT = rows.filter(r => r.t), ok = withT.filter(r => r.ok === 'Within target').length, avg = rows.length ? rows.reduce((n, r) => n + r.h, 0) / rows.length : 0;
      const byWho = {}; rows.forEach(r => { const o = byWho[r.who] = byWho[r.who] || { n: 0, h: 0 }; o.n++; o.h += r.h; });
      return { key: 'rv-turnaround', category: 'Requests', title: 'Approval turnaround', meta, kpis: [{ l: 'Stages acted on', v: rows.length }, { l: 'Average time', v: fmtH(avg) }, { l: 'Within target', v: withT.length ? Math.round(ok / withT.length * 100) + ' %' : '—', tone: withT.length && ok / withT.length < 0.8 ? 'warn' : '' }, { l: 'Late', v: withT.length - ok, tone: withT.length - ok ? 'bad' : '' }],
        sections: [{ type: 'bars', title: 'Average hours by position / approver', rows: Object.entries(byWho).map(([label, o]) => ({ label, value: r1(o.h / o.n) })).sort((a, b) => b.value - a.value).slice(0, 12), unit: 'h' },
          { type: 'table', title: 'Stages', cols: [{ k: 'no', l: 'Request no.' }, { k: 'stage', l: 'Stage', wrap: 1 }, { k: 'who', l: 'Position / approver' }, { k: 'by', l: 'Acted by' }, { k: 'via', l: 'Acting / delegate' }, { k: 'start', l: 'Reached', type: 'date' }, { k: 'acted', l: 'Acted', type: 'date' }, { k: 'h', l: 'Hours', type: 'num' }, { k: 't', l: 'Target hours', type: 'num' }, { k: 'ok', l: 'SLA', type: 'status' }], rows, empty: 'No stages were acted on in this period.' }] };
    }
    if (k === 'waiting') {
      const P = window.SPAR_POS;
      const rows = all.map(({ s, m }) => ({ s, m, w: waiting(s) })).filter(x => x.w).map(({ s, m, w }) => { const holders = w.st.positionId && P ? safe(() => P.holders(w.st.positionId, P.ctxOf(s)), new Map()) : null;
        const d = w.h / 24; return { pos: w.st.positionName || whoOf(w.st), no: s.formNo, type: m ? m.title : s.formKey, loc: nm('locations', s.locationId) || '', amt: amountOf(s, m), stage: w.st.name, h: r1(w.h), age: d < 1 ? 'Under 1 day' : d < 3 ? '1–3 days' : d < 7 ? '3–7 days' : 'Over 7 days', sla: SLA[w.sla][0], holders: holders ? (holders.size ? P.holderText(holders) : 'NOBODY – no holder') : whoOf(w.st) }; });
      const none = rows.filter(r => /NOBODY/.test(r.holders)).length;
      return { key: 'rv-waiting', category: 'Requests', title: 'Waiting approvals by position', meta: [['As at', fdt(nowIso())], meta[1]], kpis: [{ l: 'Waiting', v: rows.length }, { l: 'Past target', v: rows.filter(r => r.sla === 'Past target').length, tone: 'bad' }, { l: 'Over 7 days', v: rows.filter(r => r.age === 'Over 7 days').length, tone: 'warn' }, { l: 'With no holder', v: none, tone: none ? 'bad' : '' }, { l: 'Positions without a holder', v: emptyPositions().length, tone: emptyPositions().length ? 'warn' : '' }],
        sections: [{ type: 'bars', title: 'Waiting by position / approver', rows: groupBars(rows, r => r.pos) }, { type: 'bars', title: 'Ageing', rows: ['Under 1 day', '1–3 days', '3–7 days', 'Over 7 days'].map(a => ({ label: a, value: rows.filter(r => r.age === a).length })) },
          { type: 'table', title: 'Waiting now', cols: [{ k: 'pos', l: 'Position / approver' }, { k: 'no', l: 'Request no.' }, { k: 'type', l: 'Type', wrap: 1 }, { k: 'loc', l: 'Location' }, { k: 'amt', l: 'Amount (LKR)', type: 'money', total: 1 }, { k: 'stage', l: 'Stage', wrap: 1 }, { k: 'h', l: 'Hours waiting', type: 'num' }, { k: 'age', l: 'Age' }, { k: 'sla', l: 'SLA', type: 'status' }, { k: 'holders', l: 'Who can act today', wrap: 1 }], rows: rows.sort((a, b) => b.h - a.h), empty: 'Nothing is waiting.' },
          { type: 'table', title: 'Positions without a holder', cols: [{ k: 'code', l: 'Code' }, { k: 'name', l: 'Position' }, { k: 'scope', l: 'Scope' }], rows: emptyPositions().map(p => ({ code: p.code, name: p.name, scope: p.scope })), empty: 'Every position has a holder.' }] };
    }
    if (k === 'capex') {
      const rows = subs().map(s => ({ s, m: defOf(s) })).filter(x => catOf(x.m) === 'CAPEX' && inPeriod(x.s)).map(({ s, m }) => {
        const d = s.data || {}, c = window.SPAR_REQ && window.SPAR_REQ.commitOf(s), amt = num(amountOf(s, m)), qf = (m.sections || []).flatMap(x => x.fields || []).find(f => f.t === 'quotes');
        const q = qf ? (d[qf.k] || []) : [], bk = m.commit && m.commit.budget, chk = bk && d[bk + '_check'];
        const actual = s.closure ? num(s.closure.actualCost) : '';
        return { no: s.formNo, type: m.title, subject: d.subject || '', loc: nm('locations', s.locationId) || '', amt, budget: bk ? (d[bk + '_name'] || '') : '', left: chk ? chk.after : '', quotes: q.length, chosen: qf && d[qf.k + '_chosen'] !== '' ? (num(d[qf.k + '_chosen']) > num(d[qf.k + '_lowest']) ? 'Not lowest' : 'Lowest') : '',
          status: ST(s), commit: c ? (c.status === 'OPEN' ? 'Committed' : c.status === 'CLOSED' ? 'Closed' : 'Released') : '', actual, variance: actual === '' ? '' : amt - actual, closure: s.closure ? (s.closure.outcome === 'CANCELLED' ? 'Not going ahead' : 'Closed') : s.status === 'COMPLETED' ? 'Open' : '',
          ...(() => { const R = window.SPAR_REQ, po = R && R.poInfo ? R.poInfo(s) : null, fin = R && R.finalValue ? R.finalValue(s, m) : '', paid = R && R.paidOf ? R.paidOf(s) : 0;
            return { po: po ? po.po || po.no : '', gross: m.payments ? fin : '', paid: m.payments ? paid : '', balance: m.payments && s.status === 'COMPLETED' ? fin - paid : '' }; })() }; });
      const appr = rows.filter(r => /Completed/.test(r.status)), sum = (rs, k) => rs.reduce((n, r) => n + num(r[k]), 0);
      return { key: 'rv-capex', category: 'Requests', title: 'CAPEX register', orientation: 'landscape', meta: [meta[0]], kpis: [{ l: 'CAPEX requests', v: rows.length }, { l: 'Approved value (LKR)', v: money(sum(appr, 'amt')) }, { l: 'Committed now (LKR)', v: money(sum(rows.filter(r => r.commit === 'Committed'), 'amt')) }, { l: 'Actual (LKR)', v: money(sum(rows, 'actual')) }, { l: 'Fewer than 3 quotations', v: rows.filter(r => r.quotes < 3).length, tone: 'warn' }, { l: 'Approved, not closed', v: appr.filter(r => r.closure === 'Open').length }],
        sections: [{ type: 'table', title: 'CAPEX requests', cols: [{ k: 'no', l: 'Request no.' }, { k: 'subject', l: 'Subject', wrap: 1 }, { k: 'loc', l: 'Location' }, { k: 'amt', l: 'Amount (LKR)', type: 'money', total: 1 }, { k: 'budget', l: 'Budget line', wrap: 1 }, { k: 'left', l: 'Budget left after (LKR)', type: 'money' }, { k: 'quotes', l: 'Quotations', type: 'num' }, { k: 'chosen', l: 'Chosen quote' }, { k: 'status', l: 'Status', type: 'status' }, { k: 'commit', l: 'Commitment', type: 'status' }, { k: 'po', l: 'PO / purchase request' }, { k: 'gross', l: 'Final value incl. VAT (LKR)', type: 'money', total: 1 }, { k: 'paid', l: 'Paid (LKR)', type: 'money', total: 1 }, { k: 'balance', l: 'Balance to pay (LKR)', type: 'money', total: 1 }, { k: 'actual', l: 'Actual (LKR)', type: 'money', total: 1 }, { k: 'variance', l: 'Variance (LKR)', type: 'money', total: 1 }, { k: 'closure', l: 'Closure', type: 'status' }], rows, empty: 'No CAPEX requests in this period.' }] };
    }
    // delegation log
    const acts = [];
    all.forEach(({ s, m }) => (s.steps || []).forEach(x => { if (x.actedDate && x.actedVia && x.actedVia !== 'holder' && inPeriod(Object.assign({}, s, { submittedAt: x.actedDate }))) acts.push({ when: x.actedDate, no: s.formNo, type: m ? m.title : s.formKey, stage: x.name, by: x.actedByName || userName(x.actedBy), forWho: x.actingFor || x.positionName || '', via: x.actedVia }); }));
    const t = today(), KIND = { DELEGATE: 'Delegate', ACTING: 'Acting appointment', TEMPORARY: 'Temporary approver' };
    const dl = list('approverDelegations').map(x => ({ kind: KIND[x.kind] || x.kind, from: x.fromPositionId ? nm('approvalPositions', x.fromPositionId) + ' (position)' : userName(x.fromUserId), to: userName(x.toUserId), start: x.from, end: x.to, reason: x.reason || '', by: userName(x.createdBy), state: x.status !== 'ACTIVE' ? 'Cancelled' : x.to < t ? 'Ended' : x.from > t ? 'Future' : 'Active now' }));
    return { key: 'rv-delegations', category: 'Requests', title: 'Delegation log', meta: [meta[0]], kpis: [{ l: 'Approvals by someone acting for another', v: acts.length }, { l: 'Delegations active today', v: dl.filter(x => x.state === 'Active now').length }, { l: 'Delegations and acting (all)', v: dl.length }],
      sections: [{ type: 'table', title: 'Who acted for whom', cols: [{ k: 'when', l: 'When', type: 'date' }, { k: 'no', l: 'Request no.' }, { k: 'stage', l: 'Stage', wrap: 1 }, { k: 'by', l: 'Acted by' }, { k: 'forWho', l: 'For' }, { k: 'via', l: 'How' }], rows: acts.sort((a, b) => String(b.when).localeCompare(a.when)), empty: 'Nobody acted for someone else in this period.' },
        { type: 'table', title: 'Delegations and acting appointments', cols: [{ k: 'kind', l: 'Kind' }, { k: 'from', l: 'For' }, { k: 'to', l: 'Who acts' }, { k: 'start', l: 'From', type: 'date' }, { k: 'end', l: 'To', type: 'date' }, { k: 'reason', l: 'Reason', wrap: 1 }, { k: 'by', l: 'Set up by' }, { k: 'state', l: 'Status', type: 'status' }], rows: dl, empty: 'No delegations.' }] };
  }
  MODULES.push({ k: 'req-reports', l: 'Request Reports', i: 'chart', p: ['FORM_PROCESS', 'FORM_APPROVE', 'REQUEST_CLOSE', 'REPORT_VIEW', 'EXEC_DASH_VIEW', 'APPROVAL_POSITION_MANAGE'], g: 'Documents' });
  if (typeof sortModules === 'function') sortModules();
  VIEWS['req-reports'] = function () {
    const r = REPS.some(x => x[0] === ROUTE.p.r) ? ROUTE.p.r : 'register';
    let d; try { d = doc(r); } catch (e) { console.error(e); return pageHead('Request reports', '') + `<div class="alert err">${esc(e.message)}</div>`; }
    const cats = (window.SPAR_FX ? window.SPAR_FX.CATEGORIES : []).filter(c => c[0]);
    return pageHead('Request reports', 'Requests, approvals and delegations you may see. Choose a report; export it as PDF, Excel or CSV.', SparReport.actions(d.key)) +
      `<div class="tabs" role="tablist">${REPS.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${k === r}" onclick="go('req-reports',{r:'${k}'})">${esc(l)}</button>`).join('')}</div>
      <div class="t-tools">${r !== 'waiting' ? `<select class="inp" style="max-width:200px" aria-label="Period" onchange="rvSet('p',this.value)">${opt(PERIODS, RF.p)}</select>` : ''}${r !== 'capex' && r !== 'delegations' ? `<select class="inp" style="max-width:240px" aria-label="Category" onchange="rvSet('cat',this.value)"><option value="">All categories</option>${opt(cats, RF.cat)}</select>` : ''}</div>` + SparReport.html(d);
  };

  /* ------------------------------------------------------------------ management dashboards */
  const card = (n, l, go_, tone) => `<button type="button" class="card ${tone || ''}" ${go_ ? `onclick="${esc(go_)}"` : ''}><div class="n">${n}</div><div class="l">${esc(l)}</div></button>`;
  function dash(tab) {
    return safe(() => {
      const all = subs().map(s => ({ s, m: defOf(s) }));
      const pend = all.filter(x => x.s.status === 'PENDING').map(x => Object.assign(x, { w: waiting(x.s) })).filter(x => x.w);
      const late = pend.filter(x => x.w.sla === 'LATE');
      if (tab === 'ceo') {
        const ceo = pend.filter(x => x.w.st.positionId === 'POS-CEO'), capex = ceo.filter(x => catOf(x.m) === 'CAPEX');
        return `<h3 style="margin:18px 0 8px">Requests</h3><div class="cards">${card(capex.length, 'CAPEX waiting for the CEO', "go('req-reports',{r:'waiting'})", capex.length ? 'warn' : '')}${card('LKR ' + money(capex.reduce((n, x) => n + num(amountOf(x.s, x.m)), 0)), 'Value of CAPEX waiting for the CEO', "go('req-reports',{r:'capex'})")}
          ${card(ceo.length, 'All requests waiting for the CEO', "go('req-reports',{r:'waiting'})")}${card(late.length, 'Approvals past target', "go('req-reports',{r:'waiting'})", late.length ? 'warn' : '')}${card(pend.length, 'Requests waiting for approval', "go('req-reports',{r:'register'})")}</div>`;
      }
      if (tab === 'fin') {
        const B = window.SPAR_BUDGET, fy = B ? B.currentFy() : 0, open = list('budgetCommitments').filter(c => c.status === 'OPEN');
        const byCat = cat => open.filter(c => catOf(defOf(byId('formSubmissions', c.sourceId) || {})) === cat);
        const capex = byCat('CAPEX'), opex = byCat('OPEX'), sumA = cs => cs.reduce((n, c) => n + num(c.amount), 0);
        const alloc = cs => [...new Set(cs.map(c => c.budgetId))].reduce((n, id) => n + num((Q.get('budgets', id) || {}).amount), 0);
        const nb = all.filter(x => (x.s.data || {}).budgeted === 'NO' && B && B.fyOf(String(x.s.submittedAt || '').slice(0, 10)) === fy);
        return `<h3 style="margin:18px 0 8px">Requests and budget commitments</h3><div class="cards">${card('LKR ' + money(sumA(capex)), 'CAPEX committed' + (alloc(capex) ? ' of LKR ' + money(alloc(capex)) + ' budget' : ''), "go('req-reports',{r:'capex'})")}
          ${card('LKR ' + money(sumA(opex)), 'OPEX committed' + (alloc(opex) ? ' of LKR ' + money(alloc(opex)) + ' budget' : ''), "go('budgets')")}${card(nb.length, 'Non-budgeted requests this year', "go('req-reports',{r:'register'})", nb.length ? 'warn' : '')}
          ${card('LKR ' + money(nb.reduce((n, x) => n + num(amountOf(x.s, x.m)), 0)), 'Value of non-budgeted requests')}${card(all.filter(x => x.s.status === 'COMPLETED' && x.m && x.m.closure && !x.s.closure).length, 'Approved, waiting to be closed', "go('req-reports',{r:'capex'})")}</div>`;
      }
      if (tab === 'hr') {
        const rec = all.filter(x => x.s.formKey === 'REQ_RECRUIT' && (x.s.status === 'PENDING' || (x.s.status === 'COMPLETED' && !x.s.closure))), t = today();
        const dl = list('approverDelegations').filter(x => x.status === 'ACTIVE' && (!x.from || x.from <= t) && (!x.to || x.to >= t));
        return `<h3 style="margin:18px 0 8px">Requests</h3><div class="cards">${card(rec.filter(x => x.s.status === 'PENDING').length, 'Recruitment requests waiting for approval', "go('req-reports',{r:'register'})")}${card(rec.filter(x => x.s.status === 'COMPLETED').length, 'Approved vacancies not yet filled', "go('req-reports',{r:'register'})")}
          ${card(dl.length, 'Delegations and acting active today', "go('positions',{tab:'delegations'})")}${card(emptyPositions().length, 'Approval positions without a holder', "go('positions')", emptyPositions().length ? 'warn' : '')}</div>`;
      }
      return '';
    }, '');
  }

  /* ------------------------------------------------------------------ Report Maker: requests as a data source */
  const addSource = () => safe(() => {
  safe(() => {
    const S = window.SPAR_REPORTS && window.SPAR_REPORTS.SOURCES; if (!S || S.requests) return;
    const Df = (k, l, type, f) => ({ k, l, type, f });
    S.requests = { l: 'Requests and forms', perm: ['FORM_PROCESS', 'FORM_APPROVE', 'REPORT_VIEW'], rows: () => subs(), fields: [
      Df('no', 'Request no.', 'text', s => s.formNo), Df('type', 'Type', 'text', s => (defOf(s) || {}).title || s.formKey), Df('cat', 'Category', 'text', s => catName(catOf(defOf(s)))),
      Df('by', 'Requested by', 'text', s => userName(s.requesterId)), Df('loc', 'Location', 'text', s => nm('locations', s.locationId) || ''), Df('dept', 'Department', 'text', s => s.departmentId ? nm('departments', s.departmentId) : ''),
      Df('status', 'Status', 'text', s => ST(s)), Df('stage', 'Waiting at', 'text', s => { const w = waiting(s); return w ? w.st.name : ''; }), Df('submitted', 'Submitted', 'date', s => String(s.submittedAt || '').slice(0, 10)),
      Df('completed', 'Completed', 'date', s => String(s.completedAt || '').slice(0, 10)), Df('amount', 'Amount', 'number', s => num(amountOf(s))), Df('days', 'Days open', 'number', s => r1(hrs(s.submittedAt, s.completedAt) / 24)),
      Df('late', 'Waiting past target', 'text', s => { const w = waiting(s); return w && w.sla === 'LATE' ? 'Yes' : 'No'; }), Df('actual', 'Actual cost', 'number', s => s.closure ? num(s.closure.actualCost) : '')] };
  });
  });
  if (document.readyState === 'complete') addSource(); else window.addEventListener('load', addSource);

  const css = document.createElement('style');
  css.textContent = `.rv{margin:0 0 10px}.rv-bar{list-style:none;margin:0 0 8px;padding:0;display:flex;flex-wrap:wrap;gap:0}
  .rv-n{position:relative;display:flex;flex-direction:column;align-items:center;text-align:center;min-width:92px;flex:1;padding:0 4px;font-size:12px}
  .rv-n:not(:first-child)::before{content:'';position:absolute;top:11px;right:50%;width:100%;height:2px;background:var(--line);z-index:0}
  .rv-n.done:not(:first-child)::before,.rv-n.now:not(:first-child)::before,.rv-n.bad:not(:first-child)::before{background:var(--green)}
  .rv-dot{position:relative;z-index:1;width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:700;border:2px solid var(--line);background:var(--bg,#fff);color:var(--muted)}
  .rv-n.done .rv-dot{background:var(--green);border-color:var(--green);color:#fff}.rv-n.now .rv-dot{border-color:var(--amber,#B7791F);color:var(--amber,#B7791F)}.rv-n.bad .rv-dot{background:var(--red);border-color:var(--red);color:#fff}
  .rv-l{margin-top:4px;font-weight:600;line-height:1.2}.rv-s{color:var(--muted);font-size:11px}.rv-n.off{opacity:.5}
  .rv-sla{margin:4px 0 8px}.rv-track{height:8px;border-radius:4px;background:var(--line);overflow:hidden;margin-top:4px}.rv-track i{display:block;height:100%}
  .rv-act{display:inline-flex;gap:6px;flex-wrap:wrap}.rv-act .btn{min-height:34px}
  .rv-d summary{cursor:pointer;font-weight:600;font-size:13px}.rv-feed{margin:8px 0 0;padding-left:18px;font-size:13px}.rv-feed li{margin:2px 0}.small.red{color:var(--red)}`;
  document.head.appendChild(css);

  window.SPAR_REQVIS = { timeline, dash, emptyPositions, inboxRows, amountOf, waiting, doc };
})();
