/* The SPAR corporate reporting standard. One report engine, two identical copies: js/report-core.js (SaveMor Partner Portal) and
   js/spar-report-core.js (SPAR Workplace) – change one, copy it to the other.
   A report is a plain description (a "doc"); the engine draws it the same way everywhere:
     screen  SparReport.html(doc)    logo, title, generated date and time, KPI summary, charts, tables (search, sort, pages)
     PDF     SparReport.print(key)   real A4 pages with a running header and "Page x of y"; the browser's Save as PDF or printer
     Excel   SparReport.xlsx(key)    summary sheet + one sheet per table, with the logo (needs SparXlsx)
     CSV     SparReport.csv(key)
   doc = { key, category, title, subtitle, meta: [[label, value]], kpis: [{ l, v, sub, tone }], sections: [...], orientation, fileName }
   sections: { type: 'table', title, note, cols: [{ k, l, type, total, wrap }], rows: [{...}], link, empty }   (type: text num money pct date status)
             { type: 'bars', title, rows: [{ label, value }], unit } – placed two to a row
             { type: 'trend', title, x: [...], series: [{ l, vals }] }
             { type: 'kv', title, rows: [[label, value]] }   { type: 'text', title, text }
   Any screen can become a report as well: SparReport.fromElement(root, opts) reads its KPI cards, tables, charts and detail lists,
   and SparReport.fromTable(table, opts) one table; SparReport.run(doc, 'pdf' | 'xlsx' | 'csv') produces the file.
   No inline handlers (the helpdesk's content security policy forbids them): every control uses data-sr and one listener. */
(function (root) {
  'use strict';
  const CFG = { org: '', system: '', logo: '', brand: '#E4253A', notice: 'Confidential – for internal use. Contains personal data: handle under the Personal Data Protection Act No. 9 of 2022.', by: '', t: s => s, utcNaive: false, onExport: null };
  const DOCS = new Map(), UI = new Map();
  const PAGE = 50;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const T = s => { try { return CFG.t(s); } catch (e) { return s; } };
  const value = c => typeof c === 'function' ? c() : c;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p2 = n => String(n).padStart(2, '0');
  const fmtD = d => `${p2(d.getDate())} ${MON[d.getMonth()]} ${d.getFullYear()}`;
  const fmtT = d => `${fmtD(d)}, ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const DATE_RX = /^(\d{4})-(\d{2})-(\d{2})(?:([T ])(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
  /** One date style in every report. Date-only values stay as they are (no time-zone shift). */
  function fmtDate(v) {
    const m = DATE_RX.exec(String(v == null ? '' : v).trim()); if (!m) return v == null ? '' : String(v);
    if (!m[5]) return `${m[3]} ${MON[+m[2] - 1] || m[2]} ${m[1]}`;
    const utc = m[7] || (m[4] === 'T' && CFG.utcNaive);
    const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[5]}:${m[6]}:00${m[7] || (utc ? 'Z' : '')}`);
    return isNaN(d) ? String(v) : fmtT(d);
  }
  const NOT_NUM = /\b(id|no|no\.|ref|tag|code|serial|phone|mobile|ticket|nic|transfer|case|claim|request|problem|article|version|sequence)\b/i;
  const isNumText = s => typeof s === 'string' && /^-?\d+(\.\d+)?$/.test(s.trim());
  /** Works out the column type from its heading and values, so any row shape comes out properly formatted. */
  function colType(c, rows) {
    if (c.type) return c.type;
    const h = String(c.l || c.k), vals = rows.map(r => r[c.k]).filter(v => v !== '' && v != null);
    if (/status|state|^sla$|stage|overdue|verification|^outcome$|^warranty$/i.test(h)) return 'status';
    if (!vals.length) return 'text';
    if (vals.every(v => typeof v === 'string' && DATE_RX.test(v.trim()))) return 'date';
    const numeric = vals.every(v => typeof v === 'number' || (isNumText(v) && !NOT_NUM.test(h)));
    if (numeric && /lkr|cost|amount|\brs\b|value/i.test(h)) return 'money';
    if (numeric && /%/.test(h)) return 'pct';
    return numeric ? 'num' : 'text';
  }
  const nf = (n, d) => Number(n).toLocaleString('en-LK', { minimumFractionDigits: d || 0, maximumFractionDigits: d == null ? 2 : d });
  function fmt(v, type) {
    if (v === '' || v == null) return '';
    const n = Number(v);
    if (type === 'num') return isNaN(n) ? String(v) : nf(n);
    if (type === 'money') return isNaN(n) ? String(v) : nf(n, 2);
    if (type === 'pct') return isNaN(n) ? String(v) : nf(n, n % 1 ? 1 : 0) + ' %';
    if (type === 'date') return fmtDate(v);
    return String(v);
  }
  const RIGHT = { num: 1, money: 1, pct: 1 };
  const toneOf = s => {
    const x = String(s || '').toLowerCase();
    if (/breach|overdue|missing|at or over|lost|stolen|reject|fail|expired|critical|^yes$|write|cancel/.test(x)) return 'bad';
    if (/near|pending|wait|transit|progress|open|expir|repair|notice|high|in use by/.test(x)) return 'warn';
    if (/^ok$|within|met|complete|closed|resolved|active|verified|valid|in warranty|returned|^no$|available/.test(x)) return 'good';
    return '';
  };
  const statusHtml = v => { if (v === '' || v == null) return ''; const t = toneOf(v); return `<span class="sr-st ${t}">${esc(v)}</span>`; };
  function totalOf(c, rows) {
    if (!c.total) return '';
    const vals = rows.map(r => Number(r[c.k])).filter(n => !isNaN(n));
    if (typeof c.total === 'function') return c.total(rows);
    if (!vals.length) return '';
    const s = vals.reduce((a, b) => a + b, 0);
    return c.total === 'avg' ? Math.round(s / vals.length * 10) / 10 : s;
  }
  const hasTotal = sec => sec.cols.some(c => c.total);
  function prepare(doc) {
    (doc.sections || []).forEach(s => {
      if (s.type !== 'table') return;
      s.rows = s.rows || [];
      if (!s.cols) s.cols = s.rows.length ? Object.keys(s.rows[0]).filter(k => !k.startsWith('__')).map(k => ({ k, l: k })) : [];
      s.cols.forEach(c => { if (c.l == null) c.l = c.k; c.t = colType(c, s.rows); });
    });
    doc.generatedAt = fmtT(new Date());
    doc.generatedBy = doc.generatedBy || value(CFG.by) || '';
    return doc;
  }

  /* ---------------------------------------------------------------- shared pieces */
  function headHtml(doc) {
    const logo = value(CFG.logo);
    const meta = (doc.meta || []).filter(m => m && m[1] != null && m[1] !== '');
    return `<header class="sr-head"><div class="sr-brand">${logo ? `<img src="${esc(logo)}" alt="${esc(value(CFG.org))}">` : ''}<div class="sr-org"><b>${esc(value(CFG.org))}</b><span>${esc(T(value(CFG.system)))}</span></div></div>
      <dl class="sr-gen"><dt>${esc(T('Generated'))}</dt><dd>${esc(doc.generatedAt)}</dd>${doc.generatedBy ? `<dt>${esc(T('By'))}</dt><dd>${esc(doc.generatedBy)}</dd>` : ''}</dl></header>
      <div class="sr-title">${doc.category ? `<div class="sr-cat">${esc(T(doc.category))}</div>` : ''}<h1>${esc(T(doc.title))}</h1>${doc.subtitle ? `<p>${esc(T(doc.subtitle))}</p>` : ''}</div>
      ${meta.length ? `<dl class="sr-meta">${meta.map(m => `<div><dt>${esc(T(m[0]))}</dt><dd>${esc(m[1])}</dd></div>`).join('')}</dl>` : ''}`;
  }
  function kpiHtml(doc) {
    const k = (doc.kpis || []).filter(Boolean); if (!k.length) return '';
    return `<section class="sr-kpis" aria-label="${esc(T('Summary'))}">${k.map(x => `<div class="sr-kpi ${x.tone || ''}"><span>${esc(T(x.l))}</span><b>${esc(x.v == null || x.v === '' ? '—' : typeof x.v === 'number' ? nf(x.v) : x.v)}</b>${x.sub ? `<small>${esc(T(x.sub))}</small>` : ''}</div>`).join('')}</section>`;
  }
  function barsHtml(s) {
    const rows = (s.rows || []).filter(r => r); if (!rows.length) return `<div class="sr-empty">${esc(T('No data.'))}</div>`;
    const max = Math.max(1, ...rows.map(r => Number(r.value) || 0)), sum = rows.reduce((a, r) => a + (Number(r.value) || 0), 0);
    return `<div class="sr-bars">${rows.map(r => { const n = Number(r.value) || 0, pc = sum ? Math.round(n / sum * 100) : 0; return `${s.drill ? `<button type="button" class="sr-bl sr-drill" data-act="rs-drill" data-q="${esc(r.label)}" title="${esc(r.label)}">${esc(r.label)}</button>` : `<div class="sr-bl" title="${esc(r.label)}">${esc(r.label)}</div>`}<div class="sr-bt" title="${esc(r.label)}: ${esc(nf(n))}${s.unit ? ' ' + esc(s.unit) : ''} (${pc} %)"><i style="width:${Math.max(n ? 1.5 : 0, n / max * 100)}%"></i></div><div class="sr-bv">${esc(nf(n))}${s.unit ? ' ' + esc(s.unit) : ''}</div>`; }).join('')}</div>`;
  }
  function trendHtml(s) {
    const x = s.x || [], n = x.length; if (!n) return `<div class="sr-empty">${esc(T('No data.'))}</div>`;
    const W = 1000, H = 210, L = 38, B = 24, R = 10, all = s.series.flatMap(a => a.vals), max = Math.max(1, ...all);
    const px = i => L + (n === 1 ? (W - L - R) / 2 : i * (W - L - R) / (n - 1)), py = v => H - B - v / max * (H - B - 12);
    const step = Math.max(1, Math.ceil(n / 9));
    return `<svg class="sr-trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(T(s.title || ''))}">
      ${[0, Math.round(max / 2), max].filter((v, i, a) => a.indexOf(v) === i).map(t => `<line class="g" x1="${L}" x2="${W - R}" y1="${py(t)}" y2="${py(t)}"/><text class="a" x="${L - 7}" y="${py(t) + 4}" text-anchor="end">${t}</text>`).join('')}
      ${x.map((d, i) => i % step === 0 ? `<text class="a" x="${px(i)}" y="${H - 6}" text-anchor="middle">${esc(String(fmtDate(d)).slice(0, 6))}</text>` : '').join('')}
      ${s.series.map((a, j) => `<path class="s s${j + 1}" d="${a.vals.map((v, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)} ${py(v).toFixed(1)}`).join('')}"/>${n <= 45 ? a.vals.map((v, i) => v ? `<circle class="d s${j + 1}" cx="${px(i).toFixed(1)}" cy="${py(v).toFixed(1)}" r="4"/>` : '').join('') : ''}`).join('')}
      ${x.map((d, i) => `<rect class="h" x="${(px(i) - (W - L - R) / Math.max(n, 1) / 2).toFixed(1)}" y="0" width="${Math.max(8, (W - L - R) / Math.max(n, 1)).toFixed(1)}" height="${H - B}"><title>${esc(fmtDate(d))} – ${s.series.map(a => esc(T(a.l)) + ': ' + a.vals[i]).join(', ')}</title></rect>`).join('')}</svg>
      <div class="sr-legend">${s.series.map((a, j) => `<span><i class="s${j + 1}"></i>${esc(T(a.l))}</span>`).join('')}</div>`;
  }
  const kvHtml = s => `<dl class="sr-kv">${(s.rows || []).map(r => `<dt>${esc(T(r[0]))}</dt><dd>${esc(r[1])}</dd>`).join('')}</dl>`;
  function cellHtml(c, r, sec, plain) {
    const v = r[c.k], txt = fmt(v, c.t);
    const inner = c.t === 'status' ? statusHtml(v) : esc(txt);
    if (!plain && sec.link && c === sec.cols[0] && sec.link(r)) return `<a href="${esc(sec.link(r))}">${inner}</a>`;
    return inner;
  }
  const cls = c => (RIGHT[c.t] ? 'n' : '') + (c.wrap ? ' w' : '');
  const totalRow = (sec, rows) => hasTotal(sec) ? `<tfoot><tr>${sec.cols.map((c, i) => `<td class="${cls(c)}">${i === 0 && !c.total ? esc(T('Total')) : esc(fmt(totalOf(c, rows), c.t === 'text' ? 'num' : c.t))}</td>`).join('')}</tr></tfoot>` : '';

  /* ---------------------------------------------------------------- on screen */
  function tableRowsFor(key, i) {
    const doc = DOCS.get(key), sec = doc.sections[i], ui = UI.get(key + ':' + i) || {};
    let rows = sec.rows;
    if (ui.q) { const q = ui.q.toLowerCase(); rows = rows.filter(r => sec.cols.some(c => String(fmt(r[c.k], c.t)).toLowerCase().includes(q))); }
    if (ui.sort != null) {
      const c = sec.cols[ui.sort], dir = ui.dir === 'asc' ? 1 : -1;
      rows = rows.slice().sort((a, b) => {
        const x = a[c.k], y = b[c.k];
        if (RIGHT[c.t]) return ((Number(x) || 0) - (Number(y) || 0)) * dir;
        return String(x == null ? '' : x).localeCompare(String(y == null ? '' : y), undefined, { numeric: true }) * dir;
      });
    }
    return rows;
  }
  function tableBody(key, i) {
    const doc = DOCS.get(key), sec = doc.sections[i], ui = UI.get(key + ':' + i) || {}, rows = tableRowsFor(key, i);
    const pages = Math.max(1, Math.ceil(rows.length / PAGE)), page = Math.min(ui.page || 0, pages - 1), shown = rows.slice(page * PAGE, page * PAGE + PAGE);
    const arrow = n => ui.sort === n ? (ui.dir === 'asc' ? ' ▲' : ' ▼') : '';
    const aria = n => ui.sort === n ? (ui.dir === 'asc' ? 'ascending' : 'descending') : 'none';
    const count = rows.length === sec.rows.length ? `${nf(rows.length)} ${T(rows.length === 1 ? 'record' : 'records')}` : `${nf(rows.length)} ${T('of')} ${nf(sec.rows.length)} ${T('records')}`;
    return `<div class="sr-scroll" tabindex="0"><table class="sr-t"><thead><tr>${sec.cols.map((c, n) => `<th class="${cls(c)}" aria-sort="${aria(n)}"><button type="button" data-sr="sort" data-key="${esc(key)}" data-i="${i}" data-n="${n}">${esc(T(c.l))}${arrow(n)}</button></th>`).join('')}</tr></thead>
      <tbody>${shown.map(r => `<tr>${sec.cols.map(c => `<td class="${cls(c)}">${cellHtml(c, r, sec)}</td>`).join('')}</tr>`).join('') || `<tr><td class="sr-none" colspan="${sec.cols.length || 1}">${esc(T(sec.empty || 'No records for this report.'))}</td></tr>`}</tbody>${rows.length ? totalRow(sec, rows) : ''}</table></div>
      <div class="sr-pager"><span>${esc(count)}</span>${pages > 1 ? `<span class="sr-pg"><button type="button" class="sr-btn" data-sr="page" data-key="${esc(key)}" data-i="${i}" data-p="${page - 1}" ${page ? '' : 'disabled'}>${esc(T('Previous'))}</button><span>${esc(T('Page'))} ${page + 1} ${esc(T('of'))} ${pages}</span><button type="button" class="sr-btn" data-sr="page" data-key="${esc(key)}" data-i="${i}" data-p="${page + 1}" ${page < pages - 1 ? '' : 'disabled'}>${esc(T('Next'))}</button></span>` : ''}</div>`;
  }
  function sectionScreen(doc, s, i) {
    const head = s.title ? `<div class="sr-sech"><h2>${esc(T(s.title))}</h2>${s.note ? `<p>${esc(T(s.note))}</p>` : ''}</div>` : '';
    if (s.type === 'table') return `<section class="sr-sec">${head}${s.rows.length > 8 ? `<div class="sr-find"><input type="search" class="sr-q" data-sr-q data-key="${esc(doc.key)}" data-i="${i}" placeholder="${esc(T('Search this table'))}" aria-label="${esc(T('Search this table'))}" value="${esc((UI.get(doc.key + ':' + i) || {}).q || '')}"></div>` : ''}<div data-sr-body="${esc(doc.key)}:${i}">${tableBody(doc.key, i)}</div></section>`;
    if (s.type === 'trend') return `<section class="sr-sec">${head}${trendHtml(s)}</section>`;
    if (s.type === 'bars') return `<section class="sr-sec sr-half">${head}${barsHtml(s)}</section>`;
    if (s.type === 'kv') return `<section class="sr-sec">${head}${kvHtml(s)}</section>`;
    return `<section class="sr-sec">${head}<p class="sr-text">${esc(s.text || '')}</p></section>`;
  }
  /** Consecutive bar charts share a row. */
  function sectionsHtml(doc, one) {
    let out = '', i = 0; const secs = doc.sections || [];
    while (i < secs.length) {
      if (secs[i].type === 'bars') { let g = ''; while (i < secs.length && secs[i].type === 'bars') { g += one(doc, secs[i], i); i++; } out += `<div class="sr-grid">${g}</div>`; } else { out += one(doc, secs[i], i); i++; }
    }
    return out;
  }
  function html(doc) {
    doc.key = doc.key || 'report';
    const prev = DOCS.get(doc.key); if (!prev || prev.title !== doc.title) [...UI.keys()].filter(k => k.startsWith(doc.key + ':')).forEach(k => UI.delete(k));
    prepare(doc); DOCS.set(doc.key, doc); injectCss();
    return `<article class="sr-doc" data-no-i18n>${headHtml(doc)}${kpiHtml(doc)}${sectionsHtml(doc, sectionScreen)}<footer class="sr-foot"><span>${esc(T(CFG.notice))}</span><span>${esc(T('Generated'))} ${esc(doc.generatedAt)}</span></footer></article>`;
  }
  const ICON = { pdf: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h6M9 17h6"/>', xlsx: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M4 15h16M10 4v16"/>', csv: '<path d="M12 3v12M7 11l5 5 5-5M5 21h14"/>' };
  const icon = k => `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
  /** The three export buttons, for the page's action bar. */
  const actions = key => { injectCss(); return actionsHtml(key); };
  const actionsHtml = key => `<span class="sr-actions" data-no-i18n><button type="button" class="btn" data-sr="pdf" data-key="${esc(key)}">${icon('pdf')} ${esc(T('PDF / Print'))}</button><button type="button" class="btn" data-sr="xlsx" data-key="${esc(key)}">${icon('xlsx')} ${esc(T('Excel'))}</button><button type="button" class="btn" data-sr="csv" data-key="${esc(key)}">${icon('csv')} ${esc(T('CSV'))}</button></span>`;

  /* ---------------------------------------------------------------- A4 pages */
  function chooseOrientation(doc) {
    if (doc.orientation) return doc.orientation;
    let width = 0, longText = false;
    (doc.sections || []).forEach(s => {
      if (s.type !== 'table') return;
      const w = s.cols.reduce((n, c) => n + Math.min(30, Math.max(String(c.l).length, ...s.rows.slice(0, 200).map(r => String(fmt(r[c.k], c.t)).length))), 0);
      width = Math.max(width, w);
      if (s.cols.length > 2 && s.cols.some(c => s.rows.slice(0, 200).some(r => String(r[c.k] == null ? '' : r[c.k]).length > 70))) longText = true;
    });
    return width > 95 || longText ? 'landscape' : 'portrait';
  }
  function runningHead(doc) {
    const logo = value(CFG.logo);
    return `<div class="sr-run">${logo ? `<img src="${esc(logo)}" alt="">` : ''}<b>${esc(T(doc.title))}</b><span>${esc(value(CFG.org))}</span></div>`;
  }
  const pageShell = (doc, first) => `<div class="sr-page">${first ? '' : runningHead(doc)}<div class="sr-pb"></div><div class="sr-pf"><span class="l">${esc(T(CFG.notice))}</span><span class="c">${esc(T('Generated'))} ${esc(doc.generatedAt)}</span><span class="r"></span></div></div>`;
  const whenImages = box => Promise.all([...box.querySelectorAll('img')].map(i => i.complete ? null : new Promise(ok => { i.onload = i.onerror = ok; setTimeout(ok, 3000); })));
  /** Lays the report out on real A4 sheets inside #srPrint: blocks stay whole, long tables split between rows and repeat their heading. */
  async function layout(doc) {
    let box = document.getElementById('srPrint'); if (box) box.remove();
    box = document.createElement('div'); box.id = 'srPrint'; box.setAttribute('data-no-i18n', ''); document.body.appendChild(box);
    const orient = chooseOrientation(doc); box.className = 'sr-doc-print ' + orient;
    let page, body, first = true;
    const newPage = () => { box.insertAdjacentHTML('beforeend', pageShell(doc, first)); first = false; page = box.lastElementChild; body = page.querySelector('.sr-pb'); };
    const used = () => [...body.children].reduce((n, e) => Math.max(n, e.offsetTop + e.offsetHeight), 0);
    const room = () => body.clientHeight - used();
    /** Adds a whole block; moves it to a new page when it does not fit (a block taller than a page stays where it is). */
    const add = htmlText => { const t = document.createElement('div'); t.className = 'sr-blk'; t.innerHTML = htmlText; body.appendChild(t); if (used() > body.clientHeight && body.children.length > 1) { t.remove(); newPage(); body.appendChild(t); } return t; };
    newPage();
    add(headHtml(doc)); await whenImages(box);
    if (doc.kpis && doc.kpis.length) add(kpiHtml(doc));
    const secs = doc.sections || [];
    for (let i = 0; i < secs.length; i++) {
      const s = secs[i], head = s.title ? `<div class="sr-sech"><h2>${esc(T(s.title))}</h2>${s.note ? `<p>${esc(T(s.note))}</p>` : ''}</div>` : '';
      if (s.type === 'bars') { let g = ''; while (i < secs.length && secs[i].type === 'bars') { const b = secs[i], h = b.title ? `<div class="sr-sech"><h2>${esc(T(b.title))}</h2></div>` : ''; g += `<section class="sr-sec sr-half">${h}${barsHtml(b)}</section>`; i++; } i--; add(`<div class="sr-grid">${g}</div>`); continue; }
      if (s.type === 'trend') { add(`<section class="sr-sec">${head}${trendHtml(s)}</section>`); continue; }
      if (s.type === 'kv') { add(`<section class="sr-sec">${head}${kvHtml(s)}</section>`); continue; }
      if (s.type === 'text') { add(`<section class="sr-sec">${head}<p class="sr-text">${esc(s.text || '')}</p></section>`); continue; }
      await tablePages(doc, s, head, () => body, room, newPage, add);
    }
    const pages = [...box.querySelectorAll('.sr-page')];
    pages.forEach((p, n) => { p.querySelector('.r').textContent = `${T('Page')} ${n + 1} ${T('of')} ${pages.length}`; });
    return { box, orient, pages: pages.length };
  }
  async function tablePages(doc, s, head, getBody, room, newPage, add) {
    const thead = `<thead><tr>${s.cols.map(c => `<th class="${cls(c)}">${esc(T(c.l))}</th>`).join('')}</tr></thead>`;
    const rowsHtml = s.rows.map(r => `<tr>${s.cols.map(c => `<td class="${cls(c)}">${cellHtml(c, r, s, true)}</td>`).join('')}</tr>`);
    if (!rowsHtml.length) { add(`<section class="sr-sec">${head}<table class="sr-t">${thead}<tbody><tr><td class="sr-none" colspan="${s.cols.length || 1}">${esc(T(s.empty || 'No records for this report.'))}</td></tr></tbody></table></section>`); return; }
    const tfoot = totalRow(s, s.rows);
    // measure once: natural column widths, then the height of every row at those widths
    const m = document.createElement('div'); m.className = 'sr-measure'; getBody().appendChild(m);
    m.innerHTML = `<table class="sr-t">${thead}<tbody>${rowsHtml.join('')}</tbody>${tfoot}</table>`;
    const t = m.firstElementChild, total = t.offsetWidth || 1;
    const widths = [...t.tHead.rows[0].cells].map(c => c.offsetWidth / total * 100);
    const colgroup = `<colgroup>${widths.map(w => `<col style="width:${w.toFixed(2)}%">`).join('')}</colgroup>`;
    m.innerHTML = `<table class="sr-t fixed">${colgroup}${thead}<tbody>${rowsHtml.join('')}</tbody>${tfoot}</table>`;
    const f = m.firstElementChild, hh = f.tHead.offsetHeight, fh = f.tFoot ? f.tFoot.offsetHeight : 0, heights = [...f.tBodies[0].rows].map(r => r.offsetHeight);
    m.remove();
    const SEC_GAP = 14; // .sr-sec top margin on paper
    const probe = document.createElement('div'); probe.className = 'sr-measure'; probe.innerHTML = head; getBody().appendChild(probe); const headH = head ? probe.offsetHeight + 8 : 0; probe.remove();
    let i = 0, part = 0;
    while (i < rowsHtml.length) {
      let avail = room() - hh - 2 - SEC_GAP - (part === 0 ? headH : 0);
      // keep at least a few rows under a section title, otherwise start on a new page
      const need = heights.slice(i, i + 3).reduce((a, b) => a + b, 0);
      if (avail < need && getBody().children.length) { newPage(); avail = room() - hh - 2 - SEC_GAP - (part === 0 ? headH : 0); }
      let j = i, h = 0;
      while (j < rowsHtml.length && h + heights[j] <= avail) { h += heights[j]; j++; }
      if (j === i) j = i + 1; // a row taller than the page still prints
      const last = j >= rowsHtml.length;
      if (last && h + fh > avail && j - i > 1) { j--; }
      const end = j >= rowsHtml.length;
      const title = part === 0 ? head : '';
      const wrap = document.createElement('div'); wrap.className = 'sr-blk';
      wrap.innerHTML = `<section class="sr-sec">${title}<table class="sr-t fixed">${colgroup}${thead}<tbody>${rowsHtml.slice(i, j).join('')}</tbody>${end ? tfoot : ''}</table></section>`;
      getBody().appendChild(wrap);
      i = j; part++;
      if (i < rowsHtml.length) newPage();
    }
  }
  async function print(key) {
    const doc = DOCS.get(key); if (!doc) return;
    injectCss();
    const { orient } = await layout(doc);
    let st = document.getElementById('srPageRule'); if (!st) { st = document.createElement('style'); st.id = 'srPageRule'; }
    st.textContent = `@page{size:A4 ${orient};margin:0}`; document.head.appendChild(st); // last in <head>: wins over any other @page rule
    const oldTitle = document.title; document.title = fileBase(doc);
    document.documentElement.classList.add('sr-printing');
    const done = () => { document.documentElement.classList.remove('sr-printing'); document.title = oldTitle; const b = document.getElementById('srPrint'); if (b) b.remove(); st.remove(); removeEventListener('afterprint', done); };
    addEventListener('afterprint', done);
    if (CFG.onExport) { try { CFG.onExport(doc, 'PDF'); } catch (e) { /* the export itself must not fail */ } }
    setTimeout(() => window.print(), 60);
  }

  /* ---------------------------------------------------------------- files */
  const fileBase = doc => ((doc.fileName || doc.title) + ' ' + new Date().getFullYear() + '-' + p2(new Date().getMonth() + 1) + '-' + p2(new Date().getDate())).replace(/[\\/:*?"<>|]+/g, ' ');
  function saveBlob(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000); }
  const tables = doc => (doc.sections || []).filter(s => s.type === 'table');
  function csv(key) {
    const doc = DOCS.get(key); if (!doc) return;
    const q = v => { const s = String(v == null ? '' : v), risky = typeof v !== 'number' && /^[=+\-@]/.test(s) && !isNumText(s); return /[",\r\n]/.test(s) || risky ? '"' + (risky ? "'" : '') + s.replace(/"/g, '""') + '"' : s; }; // a leading ' stops a spreadsheet running a cell as a formula
    const out = [q(doc.title), q(T('Generated') + ' ' + doc.generatedAt)];
    (doc.meta || []).forEach(m => { if (m && m[1]) out.push(q(T(m[0]) + ': ' + m[1])); });
    (doc.kpis || []).filter(Boolean).forEach(k => out.push([q(T(k.l)), q(k.v)].join(',')));
    tables(doc).forEach(s => { out.push(''); if (s.title) out.push(q(T(s.title))); out.push(s.cols.map(c => q(T(c.l))).join(',')); s.rows.forEach(r => out.push(s.cols.map(c => q(c.t === 'date' ? fmtDate(r[c.k]) : r[c.k])).join(','))); });
    if (!tables(doc).length) (doc.sections || []).filter(s => s.type === 'bars').forEach(s => { out.push('', q(T(s.title))); s.rows.forEach(r => out.push([q(r.label), q(r.value)].join(','))); });
    saveBlob(fileBase(doc) + '.csv', new Blob(['﻿' + out.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    if (CFG.onExport) { try { CFG.onExport(doc, 'CSV'); } catch (e) { /* see print */ } }
  }
  async function xlsx(key) {
    const doc = DOCS.get(key); if (!doc || !root.SparXlsx) return;
    const X = root.SparXlsx, logoUrl = value(CFG.logo), logo = logoUrl ? await X.image(logoUrl, 46) : null;
    const start = (name, n, withLogo) => {
      const last = X.colName(Math.max(4, n) - 1), rows = [], merges = [], heights = {};
      if (withLogo) { rows.push([], [], []); heights[0] = heights[1] = heights[2] = 18; }
      const line = (v, s, h) => { const r = rows.length; rows.push([{ v, s }]); merges.push(`A${r + 1}:${last}${r + 1}`); if (h) heights[r] = h; };
      line(`${value(CFG.org)} · ${T(doc.title)}`, 'title', 24);
      if (doc.category) line(T(doc.category), 'sub');
      line(`${T('Generated')} ${doc.generatedAt}${doc.generatedBy ? ' · ' + T('By') + ' ' + doc.generatedBy : ''}`, 'sub');
      (doc.meta || []).forEach(m => { if (m && m[1] != null && m[1] !== '') line(`${T(m[0])}: ${m[1]}`, 'sub', Math.min(90, 15 * Math.ceil(String(m[1]).length / (Math.max(4, n) * 15)))); });
      rows.push([]);
      return { name, rows, merges, heights, image: withLogo ? logo : null };
    };
    const sheets = [], kp = (doc.kpis || []).filter(Boolean), bars = (doc.sections || []).filter(s => s.type === 'bars' || s.type === 'kv');
    if (kp.length || bars.length) {
      const sh = start(T('Summary'), 3, true); sh.cols = [42, 18, 34, 12];
      if (kp.length) { sh.rows.push([{ v: T('Measure'), s: 'head' }, { v: T('Value'), s: 'head' }, { v: T('Note'), s: 'head' }]); kp.forEach(k => sh.rows.push([{ v: T(k.l), s: 'cell' }, { v: k.v == null ? '' : k.v, s: typeof k.v === 'number' ? 'num' : 'cell' }, { v: k.sub ? T(k.sub) : '', s: 'cell' }])); sh.rows.push([]); }
      bars.forEach(b => { sh.rows.push([{ v: T(b.title || ''), s: 'head' }, { v: T(b.type === 'kv' ? 'Value' : 'Count'), s: 'head' }]); (b.rows || []).forEach(r => { const l = b.type === 'kv' ? r[0] : r.label, v = b.type === 'kv' ? r[1] : Number(r.value); sh.rows.push([{ v: l, s: 'cell' }, { v, s: typeof v === 'number' ? 'num' : 'cell' }]); }); sh.rows.push([]); });
      sheets.push(sh);
    }
    tables(doc).forEach((s, n) => {
      const sh = start(s.title || T(doc.title), s.cols.length, !sheets.length);
      const hr = sh.rows.length; sh.rows.push(s.cols.map(c => ({ v: T(c.l), s: 'head' })));
      const cell = (c, v) => { if (v === '' || v == null) return { v: '', s: 'cell' }; if (RIGHT[c.t] && !isNaN(Number(v))) return { v: Number(v), s: c.t === 'pct' ? 'pct' : 'num' }; return { v: c.t === 'date' ? fmtDate(v) : String(v), s: 'cell' }; };
      s.rows.forEach(r => sh.rows.push(s.cols.map(c => cell(c, r[c.k]))));
      if (hasTotal(s)) sh.rows.push(s.cols.map((c, i) => i === 0 && !c.total ? { v: T('Total'), s: 'bold' } : c.total ? { v: totalOf(c, s.rows), s: 'bold' } : { v: '', s: 'bold' }));
      sh.cols = s.cols.map(c => Math.min(60, Math.max(10, String(T(c.l)).length + 3, ...s.rows.slice(0, 300).map(r => String(fmt(r[c.k], c.t)).length * 1.05 + 2))));
      while (sh.cols.length < 4) sh.cols.push(14);
      sh.freeze = hr + 1; if (s.rows.length) sh.autoFilter = `A${hr + 1}:${X.colName(s.cols.length - 1)}${hr + 1 + s.rows.length}`;
      sh.name = (s.title || T(doc.title)) + (n && !s.title ? ' ' + (n + 1) : '');
      sheets.push(sh);
    });
    if (!sheets.length) return;
    const seen = new Set(); sheets.forEach((sh, n) => { let nm = String(sh.name).replace(/[\\/?*[\]:]/g, ' ').slice(0, 28); if (seen.has(nm.toLowerCase())) nm = nm.slice(0, 25) + ' ' + (n + 1); seen.add(nm.toLowerCase()); sh.name = nm; });
    X.download(fileBase(doc) + '.xlsx', sheets, { brand: value(CFG.brand), title: T(doc.title), author: doc.generatedBy || value(CFG.org) });
    if (CFG.onExport) { try { CFG.onExport(doc, 'Excel'); } catch (e) { /* see print */ } }
  }

  /* ---------------------------------------------------------------- any screen as a report */
  /** The text a person reads in a cell: controls left out, lines joined. */
  function cellText(cell) {
    const c = cell.cloneNode(true);
    c.querySelectorAll('button,input,select,textarea,svg,script,style,.no-print').forEach(x => x.remove());
    c.querySelectorAll('div,p,br,li').forEach(e => e.before(' · '));
    return c.textContent.replace(/\s+/g, ' ').replace(/^( · | )+/, '').replace(/( · | )+$/, '').replace(/( · )+/g, ' · ').trim();
  }
  /** Rows the person can see in a table on screen (a row hidden by its filter stays out); plain figures become real numbers. */
  function fromTable(el, opts) {
    const heads = [...el.tHead.rows[0].cells].map(c => cellText(c).replace(/[▲▼↑↓]/g, '').trim());
    const raw = [...el.tBodies[0].rows].filter(r => r.style.display !== 'none' && r.cells.length === heads.length).map(r => [...r.cells].map(cellText));
    const used = heads.map((h, i) => h !== '' || raw.some(r => r[i] !== '')).map((x, i) => x ? i : -1).filter(i => i >= 0);
    const figure = (h, s) => { if (s === '—' || s === '-') return ''; return /^-?[\d,]+(\.\d+)?$/.test(s) && !/^0\d/.test(s) && !NOT_NUM.test(h) ? Number(s.replace(/,/g, '')) : s; };
    const cols = used.map(i => { const long = raw.slice(0, 50).some(r => r[i].length > 45); return { k: 'c' + i, l: heads[i] || ' ', wrap: long }; });
    const rows = raw.map(r => { const o = {}; used.forEach(i => { o['c' + i] = figure(heads[i], r[i]); }); return o; });
    return Object.assign({ key: 'table', sections: [{ type: 'table', title: (opts || {}).sectionTitle, cols, rows }] }, opts || {});
  }
  const ownText = e => { if (!e) return ''; const c = e.cloneNode(true); c.querySelectorAll('button,input,select,a.btn,.badge,.small,svg').forEach(x => x.remove()); return c.textContent.replace(/\s+/g, ' ').trim(); };
  /** KPI cards, tables, bar charts and detail lists of a screen, in the order they appear. */
  function fromElement(root, opts) {
    const kpis = [...root.querySelectorAll('.cards .card, .kpis .kpi, .kpi-row .kpi')].map(c => {
      const v = c.querySelector('.n, b'), l = c.querySelector('.l, span'), s = c.querySelector('small, .small'); if (!v || !l) return null;
      const tone = /\b(bad|red)\b/.test(c.className) ? 'bad' : /\b(warn|amber)\b/.test(c.className) ? 'warn' : /\b(good|green)\b/.test(c.className) ? 'good' : '';
      return { l: l.textContent.trim(), v: v.textContent.trim(), sub: s ? s.textContent.trim() : '', tone };
    }).filter(Boolean);
    const sections = [];
    root.querySelectorAll('table.t, dl.kv, .hb').forEach(el => {
      const panel = el.closest('.panel'), title = panel ? ownText(panel.querySelector('h3')) : '';
      if (el.matches('table') && el.tHead && el.tBodies[0]) { const d = fromTable(el, { sectionTitle: title }).sections[0]; if (d.rows.length) sections.push(d); return; }
      if (el.matches('dl')) { const dt = [...el.querySelectorAll('dt')]; if (dt.length) sections.push({ type: 'kv', title, rows: dt.map(x => [x.textContent.trim(), x.nextElementSibling ? cellText(x.nextElementSibling) : '']) }); return; }
      const lb = [...el.querySelectorAll('.lb')], vl = [...el.querySelectorAll('.vl')];
      if (lb.length) sections.push({ type: 'bars', title, rows: lb.map((x, i) => ({ label: x.textContent.trim(), value: Number((vl[i] ? vl[i].textContent : '0').replace(/,/g, '')) || 0 })) });
    });
    const meta = [];
    const tab = root.querySelector('.tabs .tab[aria-selected="true"]'); if (tab) meta.push(['View', tab.textContent.trim()]);
    root.querySelectorAll('.t-tools select, .t-tools input[type=date], .t-tools input[type=month], .rf-bar select, .rf-bar input[type=date]').forEach(f => {
      if (f.closest('table') || meta.length > 6) return;
      const lab = f.getAttribute('aria-label') || (f.id && root.querySelector(`label[for="${CSS.escape(f.id)}"]`) ? root.querySelector(`label[for="${CSS.escape(f.id)}"]`).textContent.trim() : '');
      const val = f.tagName === 'SELECT' ? (f.selectedOptions[0] ? f.selectedOptions[0].textContent.trim() : '') : f.value;
      if (lab && val && !/^(all|custom…|)$/i.test(val)) meta.push([lab, f.type === 'date' ? fmtDate(val) : val]);
    });
    const o = Object.assign({}, opts); o.meta = meta.concat(o.meta || []);
    return Object.assign({ key: 'screen', kpis, sections }, o);
  }
  function run(doc, format) {
    prepare(doc); DOCS.set(doc.key, doc); injectCss();
    return format === 'pdf' ? print(doc.key) : format === 'csv' ? csv(doc.key) : xlsx(doc.key);
  }
  /** One "Report" button for a working screen: opens PDF, Excel and CSV. The system answers with pageReport(format). */
  // the menu's own styles must be on the page before it is shown (they were only added after the first report)
  const pageMenu = () => { injectCss(); return pageMenuHtml(); };
  const pageMenuHtml = () => `<details class="sr-menu" data-no-i18n><summary class="btn">${icon('pdf')} ${esc(T('Report'))}</summary><div>${[['pdf', 'PDF / Print'], ['xlsx', 'Excel'], ['csv', 'CSV']].map(f => `<button type="button" data-sr="page-${f[0]}">${icon(f[0])} ${esc(T(f[1]))}</button>`).join('')}</div></details>`;

  /* ---------------------------------------------------------------- controls */
  // marks the buttons as working (aria-busy) while a file is built; the export itself starts after the next paint
  function busy(els, fn, done) {
    els = els.filter(Boolean); if (els.some(e => e.getAttribute('aria-busy') === 'true')) return;
    els.forEach(e => { e.classList.add('is-busy'); e.setAttribute('aria-busy', 'true'); });
    const end = () => { els.forEach(e => { e.classList.remove('is-busy'); e.removeAttribute('aria-busy'); }); if (done) done(); };
    requestAnimationFrame(() => setTimeout(() => { Promise.resolve().then(fn).catch(e => console.error(e)).then(end); }, 0));
  }
  const refresh = (key, i) => { const b = document.querySelector(`[data-sr-body="${CSS.escape(key + ':' + i)}"]`); if (b) b.innerHTML = tableBody(key, i); };
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-sr]'); if (!b) return;
    e.preventDefault();
    const key = b.dataset.key, i = +b.dataset.i, act = b.dataset.sr, id = key + ':' + i, ui = UI.get(id) || {};
    if (act.startsWith('page-')) {
      const m = b.closest('details'), f = act.slice(5);
      // PDF / Print opens a window, so it must run straight away inside the click; Excel and CSV show "working" until the file is ready
      if (f === 'pdf' || !CFG.pageReport) { if (m) m.open = false; if (CFG.pageReport) CFG.pageReport(f); return; }
      return void busy([b, m && m.querySelector('summary')], () => CFG.pageReport(f), () => { if (m) m.open = false; });
    }
    if (act === 'pdf') return void print(key);
    if (act === 'csv') return void busy([b], () => csv(key));
    if (act === 'xlsx') return void busy([b], () => xlsx(key));
    if (act === 'sort') { const n = +b.dataset.n; ui.dir = ui.sort === n && ui.dir === 'asc' ? 'desc' : 'asc'; ui.sort = n; ui.page = 0; UI.set(id, ui); refresh(key, i); return; }
    if (act === 'page') { ui.page = +b.dataset.p; UI.set(id, ui); refresh(key, i); }
  });
  document.addEventListener('input', e => {
    const q = e.target.closest && e.target.closest('[data-sr-q]'); if (!q) return;
    const key = q.dataset.key, i = +q.dataset.i, id = key + ':' + i, ui = UI.get(id) || {}; ui.q = q.value; ui.page = 0; UI.set(id, ui); refresh(key, i);
  });

  /* ---------------------------------------------------------------- appearance: light and dark on screen, always black on white on paper */
  const LIGHT = '--sr-paper:#fff;--sr-ink:#14181a;--sr-2:#4f5a58;--sr-3:#6e7775;--sr-line:#e2e6e4;--sr-line2:#14181a;--sr-tint:#f5f7f6;--sr-s1:#2a78d6;--sr-s2:#eb6834;--sr-grid:#e6e9e8;--sr-good:#0a7a43;--sr-warn:#9a5b00;--sr-bad:#b42318;--sr-goodb:#e6f4ec;--sr-warnb:#fdf1dc;--sr-badb:#fdecea;';
  const DARK = '--sr-paper:#17191a;--sr-ink:#f4f5f4;--sr-2:#c3c6c3;--sr-3:#9ca19e;--sr-line:#31353a;--sr-line2:#c3c6c3;--sr-tint:#212427;--sr-s1:#3987e5;--sr-s2:#d95926;--sr-grid:#31353a;--sr-good:#5fce93;--sr-warn:#eab765;--sr-bad:#f08a80;--sr-goodb:#17342a;--sr-warnb:#3a2c12;--sr-badb:#3d1c1a;';
  const CSS_TEXT = `
  .sr-doc{${LIGHT}background:var(--sr-paper);color:var(--sr-ink);border:1px solid var(--sr-line);border-radius:14px;padding:26px 28px;margin:0 0 16px;font-size:13.5px;line-height:1.45;box-shadow:0 1px 3px rgba(0,0,0,.05)}
  @media (prefers-color-scheme:dark){html[data-mode=auto] .sr-doc,html:not([data-mode]) .sr-doc{${DARK}}}
  html[data-mode=dark] .sr-doc{${DARK}}
  .sr-menu{position:relative;display:inline-block}.sr-menu summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap}.sr-menu summary::-webkit-details-marker{display:none}.sr-menu>div{position:absolute;right:0;top:calc(100% + 4px);z-index:50;min-width:150px;padding:4px;display:flex;flex-direction:column;background:var(--panel,#fff);color:var(--ink,#14181a);border:1px solid var(--line,#e2e6e4);border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.18)}.sr-menu button{all:unset;display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:7px;cursor:pointer;font-size:13px}.sr-menu button:hover,.sr-menu button:focus-visible{background:rgba(120,130,130,.16)}
  .sr-actions{display:inline-flex;flex-wrap:wrap;gap:6px}.sr-actions .btn{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;flex:none}
  .sr-head{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;padding-bottom:14px;border-bottom:2px solid var(--sr-brand,#E4253A)}
  .sr-brand{display:flex;align-items:center;gap:14px;min-width:0}.sr-brand img{height:40px;width:auto;max-width:170px;object-fit:contain;flex:none;background:#fff;border-radius:4px}
  .sr-org{display:flex;flex-direction:column;min-width:0}.sr-org b{font-size:13.5px;font-weight:650}.sr-org span{font-size:12px;color:var(--sr-2)}
  .sr-gen{display:grid;grid-template-columns:auto auto;gap:1px 10px;margin:0;font-size:11.5px;text-align:right;flex:none}.sr-gen dt{color:var(--sr-3)}.sr-gen dd{margin:0;font-variant-numeric:tabular-nums}
  .sr-title{margin:16px 0 0}.sr-cat{font-size:11.5px;font-weight:650;letter-spacing:.04em;color:var(--sr-2)}.sr-title h1{margin:2px 0 0;font-size:23px;line-height:1.2;font-weight:700;letter-spacing:-.01em;color:var(--sr-ink)}.sr-title p{margin:4px 0 0;color:var(--sr-2);font-size:13px}
  .sr-meta{display:flex;flex-wrap:wrap;gap:6px 26px;margin:12px 0 0;font-size:12px}.sr-meta div{min-width:0}.sr-meta dt{display:inline;color:var(--sr-3)}.sr-meta dt::after{content:": "}.sr-meta dd{display:inline;margin:0}
  .sr-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(132px,1fr));gap:0;margin:18px 0 0;border-top:1px solid var(--sr-line);border-bottom:1px solid var(--sr-line)}
  .sr-kpi{padding:12px 14px 12px 0;min-width:0}.sr-kpi span{display:block;font-size:11.5px;color:var(--sr-2);line-height:1.25}.sr-kpi b{display:block;font-size:24px;line-height:1.2;font-weight:700;margin-top:3px;font-variant-numeric:tabular-nums;letter-spacing:-.01em;color:var(--sr-ink)}.sr-kpi small{display:block;font-size:11px;color:var(--sr-3);margin-top:1px}
  .sr-kpi.bad b{color:var(--sr-bad)}.sr-kpi.warn b{color:var(--sr-warn)}.sr-kpi.good b{color:var(--sr-good)}
  .sr-sec{margin:22px 0 0}.sr-sech{margin:0 0 8px}.sr-sech h2{margin:0;font-size:14.5px;font-weight:650;color:var(--sr-ink)}.sr-sech p{margin:2px 0 0;font-size:12px;color:var(--sr-2)}
  .sr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:0 34px}
  .sr-bars{display:grid;grid-template-columns:minmax(80px,38%) 1fr auto;gap:6px 10px;align-items:center;font-size:12.5px}.sr-bl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.sr-bt{height:10px;background:var(--sr-tint);border-radius:0 4px 4px 0}.sr-bt i{display:block;height:100%;background:var(--sr-s1);border-radius:0 4px 4px 0}.sr-drill{all:unset;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-decoration:underline;text-decoration-color:var(--sr-line);text-underline-offset:2px}.sr-drill:hover{color:var(--sr-s1)}#srPrint .sr-drill{text-decoration:none}.sr-bv{text-align:right;font-variant-numeric:tabular-nums;color:var(--sr-2);min-width:30px}
  .sr-trend{display:block;width:100%;height:auto;max-height:240px;font-size:12px}.sr-trend .g{stroke:var(--sr-grid);stroke-width:1}.sr-trend .a{fill:var(--sr-3)}.sr-trend .s{fill:none;stroke-width:2.4;stroke-linejoin:round;stroke-linecap:round}.sr-trend .s.s1{stroke:var(--sr-s1)}.sr-trend .s.s2{stroke:var(--sr-s2)}.sr-trend .d{stroke:var(--sr-paper);stroke-width:1.5}.sr-trend .d.s1{fill:var(--sr-s1)}.sr-trend .d.s2{fill:var(--sr-s2)}.sr-trend .h{fill:transparent}.sr-trend .h:hover{fill:rgba(120,130,130,.1)}
  .sr-legend{display:flex;gap:16px;font-size:12px;color:var(--sr-2);margin-top:4px}.sr-legend i{display:inline-block;width:14px;height:3px;border-radius:2px;vertical-align:middle;margin-right:6px}.sr-legend i.s1{background:var(--sr-s1)}.sr-legend i.s2{background:var(--sr-s2)}
  .sr-kv{display:grid;grid-template-columns:minmax(120px,30%) 1fr;gap:4px 14px;margin:0;font-size:13px}.sr-kv dt{color:var(--sr-2)}.sr-kv dd{margin:0}.sr-text{margin:0;white-space:pre-wrap}
  .sr-find{margin:0 0 8px}.sr-q{width:100%;max-width:280px;padding:7px 10px;border:1px solid var(--sr-line);border-radius:8px;background:var(--sr-paper);color:var(--sr-ink);font:inherit;font-size:13px}
  .sr-scroll{overflow-x:auto}.sr-t{width:100%;border-collapse:collapse;font-size:12.5px;font-variant-numeric:tabular-nums}.sr-t.fixed{table-layout:fixed}
  .sr-t th{padding:0;text-align:left;font-weight:650;font-size:11.5px;color:var(--sr-ink);border-bottom:1.5px solid var(--sr-line2);vertical-align:bottom;white-space:nowrap}.sr-t th.n{text-align:right}
  .sr-t th button{all:unset;display:block;padding:7px 10px 7px 0;cursor:pointer;width:100%;box-sizing:border-box}.sr-t th:last-child button{padding-right:0}.sr-t th button:hover{color:var(--sr-s1)}.sr-t th button:focus-visible{outline:2px solid var(--sr-s1);outline-offset:-2px}
  .sr-t td{padding:7px 10px 7px 0;border-bottom:1px solid var(--sr-line);vertical-align:top;color:var(--sr-ink);overflow-wrap:anywhere}.sr-t td:last-child{padding-right:0}.sr-t td.n{text-align:right;white-space:nowrap}.sr-t td.w{min-width:200px}
  .sr-t tbody tr:hover td{background:var(--sr-tint)}.sr-t a{color:inherit;font-weight:650;text-decoration:underline;text-underline-offset:2px}
  .sr-t tfoot td{font-weight:700;border-top:1.5px solid var(--sr-line2);border-bottom:0}.sr-none{text-align:center;color:var(--sr-3);padding:22px 0!important}
  .sr-st{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11.5px;font-weight:550;background:var(--sr-tint);color:var(--sr-2);white-space:nowrap}.sr-st.good{background:var(--sr-goodb);color:var(--sr-good)}.sr-st.warn{background:var(--sr-warnb);color:var(--sr-warn)}.sr-st.bad{background:var(--sr-badb);color:var(--sr-bad)}
  .sr-pager{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding-top:8px;font-size:12px;color:var(--sr-2)}.sr-pg{display:inline-flex;align-items:center;gap:8px}.sr-btn{padding:4px 10px;border:1px solid var(--sr-line);border-radius:8px;background:transparent;color:var(--sr-ink);font:inherit;font-size:12px;cursor:pointer}.sr-btn:disabled{opacity:.45;cursor:default}
  .sr-empty{padding:16px 0;color:var(--sr-3);font-size:12.5px}
  .sr-foot{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-top:22px;padding-top:10px;border-top:1px solid var(--sr-line);font-size:11px;color:var(--sr-3)}
  @media (max-width:640px){.sr-doc{padding:16px 14px;border-radius:12px}.sr-head{flex-direction:column;gap:10px}.sr-gen{text-align:left}.sr-title h1{font-size:20px}.sr-kpis{grid-template-columns:repeat(2,1fr)}.sr-kpi b{font-size:21px}.sr-grid{grid-template-columns:1fr}}
  /* the printed sheets: laid out off screen, shown only on paper */
  #srPrint{${LIGHT}position:absolute;left:-20000px;top:0;background:#fff;color:#14181a;font-family:"Segoe UI","Noto Sans Sinhala","Noto Sans Tamil","Nirmala UI",system-ui,sans-serif;font-size:11.5px;line-height:1.38}
  #srPrint .sr-page{box-sizing:border-box;display:flex;flex-direction:column;width:210mm;height:296.6mm;padding:12mm 13mm 8mm;background:#fff;overflow:hidden;break-after:page;page-break-after:always}
  #srPrint.landscape .sr-page{width:297mm;height:209.6mm}
  #srPrint .sr-page:last-child{break-after:auto;page-break-after:auto}
  #srPrint .sr-pb{flex:1 1 0;min-height:0;overflow:hidden;position:relative}
  #srPrint .sr-run{display:flex;align-items:center;gap:10px;padding-bottom:6px;margin-bottom:10px;border-bottom:1px solid #14181a;font-size:11px}#srPrint .sr-run img{height:18px;width:auto;max-width:90px;object-fit:contain}#srPrint .sr-run b{font-weight:650}#srPrint .sr-run span{margin-left:auto;color:#4f5a58}
  #srPrint .sr-pf{display:grid;grid-template-columns:1fr auto auto;gap:14px;align-items:baseline;padding-top:5px;margin-top:6px;border-top:1px solid #c9cfcc;font-size:9px;color:#4f5a58}#srPrint .sr-pf .r{font-weight:650;color:#14181a;white-space:nowrap;font-size:9.5px}#srPrint .sr-pf .c{white-space:nowrap}
  #srPrint .sr-head{border-bottom:2px solid var(--sr-brand,#E4253A);padding-bottom:10px}#srPrint .sr-title{margin-top:12px}#srPrint .sr-title h1{font-size:20px}#srPrint .sr-kpis{margin-top:12px;grid-template-columns:repeat(auto-fit,minmax(100px,1fr))}#srPrint .sr-kpi{padding:8px 10px 8px 0}#srPrint .sr-kpi b{font-size:18px}#srPrint .sr-kpi span{font-size:10px}#srPrint .sr-kpi small{font-size:9.5px}
  #srPrint .sr-sec{margin-top:14px}#srPrint .sr-blk:first-child .sr-sec:first-child{margin-top:0}#srPrint .sr-sech h2{font-size:12.5px}#srPrint .sr-sech p{font-size:10.5px}
  #srPrint .sr-t{font-size:10.5px}#srPrint .sr-t th{font-size:10px;padding:5px 8px 5px 0;white-space:normal;background:#f0f2f1;padding-left:6px}#srPrint .sr-t td{padding:4px 8px 4px 6px;border-bottom:1px solid #dfe3e1}#srPrint .sr-t td.n{white-space:normal}#srPrint .sr-t td.w{min-width:0}#srPrint .sr-t tbody tr:hover td{background:none}#srPrint .sr-t tbody tr:nth-child(even) td{background:#f8f9f8}
  #srPrint .sr-st{padding:0;background:none!important;font-size:10px;white-space:normal;font-weight:650}#srPrint .sr-bars{font-size:10.5px;gap:4px 8px}#srPrint .sr-bt{height:8px}#srPrint .sr-grid{grid-template-columns:1fr 1fr;gap:0 24px}#srPrint .sr-trend{max-height:190px}
  #srPrint .sr-measure{position:absolute;left:0;top:0;width:100%;visibility:hidden}
  @media print{html.sr-printing,html.sr-printing body{height:auto!important;min-height:0!important;overflow:visible!important;background:#fff!important;margin:0!important;padding:0!important}html.sr-printing body::before,html.sr-printing body::after{display:none!important}html.sr-printing body>*:not(#srPrint){display:none!important}html.sr-printing #srPrint{position:static;left:auto}html.sr-printing *{-webkit-print-color-adjust:exact;print-color-adjust:exact}}`;
  function injectCss() {
    let s = document.getElementById('srCss');
    if (!s) { s = document.createElement('style'); s.id = 'srCss'; s.textContent = CSS_TEXT; document.head.appendChild(s); }
    document.documentElement.style.setProperty('--sr-brand', value(CFG.brand));
  }

  root.SparReport = {
    config(o) { Object.assign(CFG, o); },
    html, actions, print, csv, xlsx, layout, fromTable, fromElement, run, pageMenu,
    fmtDate,
    get(key) { return DOCS.get(key); },
    /** Builds a report once a page's result is known (for callers outside html()). */
    register(doc) { prepare(doc); DOCS.set(doc.key, doc); injectCss(); return doc; },
  };
})(typeof window !== 'undefined' ? window : globalThis);
